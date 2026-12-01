from fastapi.testclient import TestClient

from app import health
from app.main import app

client = TestClient(app)


async def _ok() -> None:
    return None


async def _fail() -> None:
    raise ConnectionError("caído")


def test_health_all_ok(monkeypatch):
    monkeypatch.setattr(health, "CHECKS", {"postgres": _ok, "redis": _ok, "storage": _ok})
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is True
    assert set(body["services"]) == {"postgres", "redis", "storage"}


def test_health_reports_failing_service(monkeypatch):
    monkeypatch.setattr(health, "CHECKS", {"postgres": _ok, "redis": _fail})
    response = client.get("/health")
    assert response.status_code == 503
    body = response.json()
    assert body["ok"] is False
    redis_status = body["services"]["redis"]
    assert redis_status["ok"] is False
    assert redis_status["error"] == "ConnectionError"
    assert body["services"]["postgres"]["ok"] is True
