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


# Only reuse a write precondition when the latest downloaded bytes match
# the exact bytes acknowledged by a successful PUT in this worker.
_last_write = None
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

    def download(self):
        response = self.http.get(self.url, params={"cache": "0"},
                                 headers={**self.headers, "Accept-Encoding": "identity"}, timeout=8)
        if response.status_code == 404:
            return None
        response.raise_for_status()
        data = gzip.decompress(response.content)
        if not data.startswith(b"SQLite format 3"):
            raise HTTPException(503, "저장된 데이터를 읽을 수 없어요.")
        return data

    def load(self, path, template):
        self.original = self.download()
        if self.original is not None:
            path.write_bytes(self.original)
            return
        with closing(sqlite3.connect(path)) as target:
            source = template.raw_connection()
            try:
                source.driver_connection.backup(target)
            finally:
                source.close()

    def version_for_write(self):
        if self.original is None:
            return None  # create-only
        cached = _last_write
        if cached and cached[:2] == (self.url, self.original):
            return cached[2]
        # The delivery endpoint can rewrite ETags. On a cache miss, get the
        # storage API version and make sure it still describes our input.
        metadata = self.http.get(
            "https://vercel.com/api/blob", params={"url": self.key},
            headers={**self.headers, "x-api-version": "13"}, timeout=8,
        )
        metadata.raise_for_status()
        version = metadata.json()["etag"]
        if not version or self.download() != self.original:
            raise HTTPException(409, "snapshot_conflict")
        return version

    def save(self, path):
        global _last_write
        self.etag = self.version_for_write()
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
        data = path.read_bytes()
        response = self.http.put(
            "https://vercel.com/api/blob", params={"pathname": self.key},
            headers=headers, data=gzip.compress(data, compresslevel=1, mtime=0), timeout=10,
        )
        if response.status_code in (409, 412) or (
            response.status_code == 400 and "already exists" in response.text.lower()
        ):
            _last_write = None
            logger.warning("Snapshot conflict HTTP %s, conditional=%s", response.status_code, bool(self.etag))
            raise HTTPException(409, "snapshot_conflict")
        response.raise_for_status()
        self.etag = response.json().get("etag") or response.headers.get("ETag")
        if self.etag:
            _last_write = (self.url, data, self.etag)
        self.original = data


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
            with DurableSession(engine, info={"snapshot": True}) as db:
                yield db
        except requests.RequestException as exc:
            logger.error("Blob storage failed (%s, HTTP %s)", type(exc).__name__,
                         getattr(exc.response, "status_code", None))
            raise HTTPException(503, "저장소 연결에 실패했어요. 다시 시도해 주세요.") from None
        finally:
            engine.dispose()
