"""Small demo only. Each request works on an isolated SQLite snapshot.
A conditional PUT must succeed before a mutation is acknowledged.
"""
import gzip
import logging
import os
import re
import sqlite3
import tempfile
from pathlib import Path
from contextlib import closing
from threading import local

import requests
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import NullPool

logger = logging.getLogger(__name__)


# Keep one immutable database image per worker. Always revalidate the
# version with Blob. Each request still gets its own writable SQLite file.
_cached = None
_thread = local()


def transport():
    if not hasattr(_thread, "session"):
        _thread.session = requests.Session()
    return _thread.session


class Snapshot:
    def __init__(self):
        self.headers = {}
        token = os.environ["BLOB_READ_WRITE_TOKEN"]
        store = token.split("_")[3]
        if not re.fullmatch(r"[A-Za-z0-9-]+", store):
            raise ValueError("Invalid blob store identifier")
        self.headers["Authorization"] = f"Bearer {token}"
        env = os.getenv("VERCEL_ENV", "development")
        self.key = f"routine/{env}/v1.sqlite.gz"
        self.url = f"https://{store}.private.blob.vercel-storage.com/{self.key}"
        self.etag = None
        self.http = transport()

    def load(self, path, template):
        # Use the storage API's version for conditional writes. The delivery
        # endpoint can rewrite ETags when serving encoded responses.
        global _cached
        metadata = self.http.get(
            "https://vercel.com/api/blob", params={"url": self.key},
            headers={**self.headers, "x-api-version": "13"}, timeout=8,
        )
        if metadata.status_code != 404:
            metadata.raise_for_status()
            self.etag = metadata.json()["etag"]
            cached = _cached
            if cached and cached[:2] == (self.url, self.etag):
                path.write_bytes(cached[2])
                return
        response = self.http.get(self.url, params={"cache": "0"},
                                headers={**self.headers, "Accept-Encoding": "identity"}, timeout=8)
        if response.status_code == 404 and metadata.status_code == 404:
            with closing(sqlite3.connect(path)) as target:
                source = template.raw_connection()
                try:
                    source.driver_connection.backup(target)
                finally:
                    source.close()
            return
        response.raise_for_status()
        if not self.etag:
            raise HTTPException(409, "snapshot_conflict")
        if self.etag != response.headers.get("ETag"):
            logger.info("Using storage API version instead of delivery ETag")
        data = gzip.decompress(response.content)
        if not data.startswith(b"SQLite format 3"):
            raise HTTPException(503, "저장된 데이터를 읽을 수 없어요.")
        path.write_bytes(data)
        _cached = (self.url, self.etag, data)

    def save(self, path):
        headers = {
            **self.headers,
            "x-api-version": "13",
            "x-vercel-blob-access": "private",
            "x-add-random-suffix": "0",
            "x-allow-overwrite": "1" if self.etag else "0",
            "x-content-type": "application/octet-stream",
        }
        if self.etag:
            headers["x-if-match"] = self.etag
        global _cached
        data = path.read_bytes()
        response = self.http.put(
            "https://vercel.com/api/blob", params={"pathname": self.key},
            headers=headers, data=gzip.compress(data, compresslevel=1, mtime=0), timeout=10,
        )
        if response.status_code in (409, 412) or (
            response.status_code == 400 and "already exists" in response.text.lower()
        ):
            logger.warning("Snapshot conflict HTTP %s, conditional=%s", response.status_code, bool(self.etag))
            raise HTTPException(409, "snapshot_conflict")
        response.raise_for_status()
        self.etag = response.json().get("etag") or response.headers.get("ETag")
        if self.etag:
            _cached = (self.url, self.etag, data)


def snapshot_session(template):
    snapshot = Snapshot()
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "request.db"
        engine = create_engine(f"sqlite:///{path.as_posix()}", poolclass=NullPool,
                               connect_args={"check_same_thread": False})

        class DurableSession(Session):
            def commit(self):
                super().commit()
                snapshot.save(path)

        try:
            snapshot.load(path, template)
            with DurableSession(engine) as db:
                yield db
        except requests.RequestException as exc:
            logger.error("Blob storage failed (%s, HTTP %s)", type(exc).__name__,
                         getattr(exc.response, "status_code", None))
            raise HTTPException(503, "저장소 연결에 실패했어요. 다시 시도해 주세요.") from None
        finally:
            engine.dispose()
