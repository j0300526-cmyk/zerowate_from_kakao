from datetime import datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient
from auth import KST
from main import app

client = TestClient(app)


def guest():
    return {"X-Guest-Id": str(uuid4())}


def test_personal_history_and_score():
    h = guest()
    uid = client.get("/api/users/me", headers=h).json()["id"]
    today = datetime.now(KST).date()
    day = today.isoformat()
    item = {"missionId": 1, "submission": "텀블러 사용하기"}
    payload = {"start": day, "items": [item]}
    result = client.post("/api/routines", headers=h, json=payload).json()
    assert len(result) == 7 - today.weekday()
    assert client.post("/api/routines", headers=h, json=payload).status_code == 409
    mid = result[day][0]["dayMissionId"]
    url = f"/api/days/{day}/missions/{mid}/complete"

    def ranking():
        users = client.get("/api/ranking/personal", headers=h).json()
        user = next(u for u in users if u["id"] == uid)
        return user["score"], user["streak"]

    assert ranking() == (0, 0)
    assert client.patch(url, headers=h, json={"completed": True}).status_code == 200
    assert ranking() == (1, 1)
    other = guest()
    assert client.get("/api/routines", headers=other).json() == {}
    assert client.patch(url, headers=other, json={"completed": False}).status_code == 404
    assert client.get("/api/routines", headers=h).json()[day][0]["completed"]
    assert client.delete(f"/api/routines/{mid}", headers=h).json() == {}
    assert ranking() == (0, 0)
    legacy = [dict(item, date=day, completed=True)]
    for _ in range(2):
        assert len(client.post("/api/routines/import", headers=h, json=legacy).json()[day]) == 1
    assert ranking() == (1, 1)


def test_group_points_are_daily_and_health_works():
    for path in ["/health", "/api/health"]:
        assert client.get(path).json()["status"] == "healthy"
    h = guest()
    group = client.post("/api/group-missions/", headers=h,
                        json={"name": "Daily points", "color": "bg-green-300"}).json()["id"]
    assert client.post(f"/api/group-missions/{group}/join", headers=h).status_code == 200
    for i in range(3):
        day = (datetime.now(KST).date() - timedelta(days=i)).isoformat()
        assert client.post(f"/api/group-missions/{group}/check", headers=h,
                           json={"date": day, "completed": True}).status_code == 200
        ranking = client.get("/api/ranking/group", headers=h).json()
        assert next(g for g in ranking if g["id"] == group)["total_score"] == (i+1)*2


def test_snapshot_restores_and_rejects_conflict(monkeypatch):
    import requests
    import snapshot

    store = {}
    reads = []
    monkeypatch.setattr(snapshot, "_last_write", None)
    monkeypatch.setattr(snapshot, "transport", lambda: requests)

    def get(*args, **kwargs):
        reads.append(args[0])
        response = requests.Response()
        response.status_code = 200 if store else 404
        response._content = store.get("data")
        if "url" in kwargs["params"] and store:
            response._content = ('{"etag":"%s"}' % store["version"]).encode()
        response.headers["ETag"] = str(store.get("version", 0))
        return response

    def put(*args, headers, data, **kwargs):
        response = requests.Response()
        assert headers["x-vercel-blob-access"] == "private"
        if store and headers.get("x-if-match") != str(store["version"]):
            response.status_code = 412
        else:
            store.update(data=data, version=store.get("version", 0)+1)
            response.status_code = 200
            response._content = ('{"etag":"%s"}' % store["version"]).encode()
        return response

    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setenv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_mock_example")
    monkeypatch.setattr(snapshot.requests, "get", get)
    monkeypatch.setattr(snapshot.requests, "put", put)
    h = guest()
    user = client.get("/api/users/me", headers=h).json()
    assert client.get("/api/users/me", headers=h).json() == user
    assert not store  # visiting the home page never writes to Blob
    assert len(reads) == 2
    assert client.put("/api/users/me", headers=h, json={"name":"Changed"}).status_code == 200
    assert store["version"] == 1
    assert client.get("/api/users/me", headers=h).json()["name"] == "Changed"
    assert client.get("/api/users/me", headers=h).json()["id"] == user["id"]
    assert client.get("/api/home?day=2026-12-23", headers=guest()).json()["user"]["id"] != user["id"]
    assert store["version"] == 1
    assert all("private.blob" in url for url in reads)
    monkeypatch.setattr(snapshot, "_last_write", None)
    assert client.put("/api/users/me", headers=h, json={"name":"Restored"}).status_code == 200
    assert store["version"] == 2
    assert client.get("/api/users/me", headers=h).json()["name"] == "Restored"
    def conflict(*args, **kwargs):
        response = requests.Response()
        response.status_code = 412
        return response
    monkeypatch.setattr(snapshot.requests, "put", conflict)
    assert client.put("/api/users/me", headers=h, json={"name":"Ignored"}).status_code == 409
    assert client.get("/api/users/me", headers=h).json()["name"] == "Restored"

def test_single_request_home_and_rankings():
    h = guest()
    day = datetime.now(KST).date().isoformat()
    item = {"missionId": 1, "submission": "개인 기록"}
    saved = client.post("/api/routines", headers=h, json={"start": day, "items": [item]}).json()
    result = client.get("/api/home", headers=h, params={"day": day})
    assert result.status_code == 200
    assert "no-store" in result.headers["cache-control"]
    data = result.json()
    assert data["user"]["id"] == client.get("/api/users/me", headers=h).json()["id"]
    assert "email" not in data["user"]
    assert data["missions"] == saved
    assert data["groups"] == client.get("/api/group-missions/my?date=" + day, headers=h).json()
    assert client.get("/api/home?day=" + day, headers=guest()).json()["missions"] == {}
    summary = client.get("/api/ranking/summary", headers=h).json()
    for key, route in [("personal", "personal"), ("groups", "group")]:
        assert summary[key] == client.get("/api/ranking/" + route, headers=h).json()


def test_batched_checks_preserve_last_choice_and_isolate_guests():
    h = guest()
    day = datetime.now(KST).date().isoformat()
    items = [{"missionId": 1, "submission": label} for label in ("텀블러", "장바구니")]
    assert client.post("/api/routines", headers=h, json={"start": day, "items": items}).is_success
    group = client.post("/api/group-missions/", headers=h,
                        json={"name": "Checks", "color": "bg-green-300"}).json()["id"]
    assert client.post(f"/api/group-missions/{group}/join", headers=h).is_success
    first = dict(kind="personal", id=1, day=day, submission="텀블러", completed=True)
    second = dict(first, submission="장바구니")
    shared = dict(kind="group", id=group, day=day, completed=True)
    payload = {"changes": [first, second, shared, dict(first, completed=False)]}
    for _ in range(2):
        assert client.patch("/api/checks", json=payload, headers=h).json() == {"rejected": []}
    bad = {"changes": [first, dict(second, completed=False), dict(shared, completed=False)]}
    assert client.patch("/api/checks", json=bad, headers=guest()).json()["rejected"] == [0, 1, 2]
    home = client.get("/api/home?day=" + day, headers=h).json()
    assert [m["completed"] for m in home["missions"][day]] == [False, True]
    assert home["groups"][0]["checked"] is True
    payload = {"changes": [dict(first, submission="없음"), first, dict(shared, completed=False)]}
    assert client.patch("/api/checks", json=payload, headers=h).json()["rejected"] == [0]
    home = client.get("/api/home?day=" + day, headers=h).json()
    assert all(m["completed"] for m in home["missions"][day])
    assert not home["groups"][0]["checked"]
