from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


def test_public_config_exposes_idea_limit_and_file_types() -> None:
    client = TestClient(app)
    response = client.get("/api/config")
    assert response.status_code == 200
    data = response.json()
    assert data["idea_max_chars"] == 10000
    assert data["allowed_file_extensions"] == [
        ".pdf",
        ".docx",
        ".doc",
        ".xlsx",
        ".xls",
    ]


def test_idea_exactly_10000_characters_is_accepted() -> None:
    client = TestClient(app)
    idea = "a" * 10000
    response = client.post(
        "/api/runs",
        data={
            "text": idea,
            "target_customer": "Developers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    )
    assert response.status_code == 200
    assert response.json()["idea"]["text"] == idea
    assert len(response.json()["idea"]["text"]) == 10000


def test_idea_10001_characters_is_rejected_with_clear_422() -> None:
    client = TestClient(app)
    response = client.post(
        "/api/runs",
        data={
            "text": "a" * 10001,
            "target_customer": "Developers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert "10,000" in str(detail)
    assert "10,001" in str(detail)


def test_idea_limit_comes_from_config(monkeypatch) -> None:
    monkeypatch.setattr(settings, "IDEA_MAX_CHARS", 12000)
    client = TestClient(app)
    response = client.post(
        "/api/runs",
        data={
            "text": "a" * 10001,
            "target_customer": "Developers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    )
    assert response.status_code == 200
    assert len(response.json()["idea"]["text"]) == 10001


def test_patch_idea_enforces_config_limit() -> None:
    client = TestClient(app)
    run_id = client.post(
        "/api/runs",
        data={
            "text": "Short idea",
            "target_customer": "Developers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    ).json()["id"]
    too_long = client.patch(f"/api/runs/{run_id}", data={"text": "b" * 10001})
    assert too_long.status_code == 422
    assert "10,000" in str(too_long.json()["detail"])
    ok = client.patch(f"/api/runs/{run_id}", data={"text": "c" * 10000})
    assert ok.status_code == 200
    assert len(ok.json()["idea"]["text"]) == 10000
