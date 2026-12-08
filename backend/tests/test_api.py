from fastapi.testclient import TestClient

from app.main import app


def test_create_run_with_sample_mode():
    client = TestClient(app)
    response = client.post(
        "/api/runs",
        data={
            "text": "Test idea",
            "target_customer": "Developers",
            "mode": "sample",
        },
    )
    assert response.status_code == 200
    data = response.json()
    assert "id" in data
    assert data["idea"]["text"] == "Test idea"


def test_add_evidence_paste():
    client = TestClient(app)
    
    create_resp = client.post(
        "/api/runs",
        data={
            "text": "Test idea",
            "target_customer": "Developers",
        },
    )
    run_id = create_resp.json()["id"]
    
    evidence_resp = client.post(
        f"/api/runs/{run_id}/evidence",
        data={
            "text": "Test evidence content for testing",
            "title": "Test Title",
        },
    )
    
    assert evidence_resp.status_code == 200
    data = evidence_resp.json()
    assert "source_id" in data
    assert data["chunks"] >= 1


def test_get_evidence():
    client = TestClient(app)
    
    create_resp = client.post(
        "/api/runs",
        data={
            "text": "Test idea",
            "target_customer": "Developers",
        },
    )
    run_id = create_resp.json()["id"]
    
    client.post(
        f"/api/runs/{run_id}/evidence",
        data={
            "text": "Test evidence",
            "title": "Test",
        },
    )
    
    get_resp = client.get(f"/api/runs/{run_id}/evidence")
    assert get_resp.status_code == 200
    data = get_resp.json()
    assert len(data) > 0


def test_delete_evidence():
    client = TestClient(app)
    
    create_resp = client.post(
        "/api/runs",
        data={
            "text": "Test idea",
            "target_customer": "Developers",
            "mode": "live",
        },
    )
    run_id = create_resp.json()["id"]
    
    assert create_resp.json()["mode"] == "live"
    
    evidence_resp = client.post(
        f"/api/runs/{run_id}/evidence",
        data={
            "text": "Test evidence",
            "title": "Test",
        },
    )
    source_id = evidence_resp.json()["source_id"]
    
    delete_resp = client.delete(f"/api/runs/{run_id}/evidence/{source_id}")
    assert delete_resp.status_code == 200
    
    get_resp = client.get(f"/api/runs/{run_id}/evidence")
    assert len(get_resp.json()) == 0


def test_run_not_found():
    client = TestClient(app)
    response = client.get("/api/runs/nonexistent/evidence")
    assert response.status_code == 404


def test_oversize_file_rejected():
    client = TestClient(app)
    
    create_resp = client.post(
        "/api/runs",
        data={
            "text": "Test idea",
            "target_customer": "Developers",
        },
    )
    run_id = create_resp.json()["id"]
    
    large_text = "x" * 200000
    evidence_resp = client.post(
        f"/api/runs/{run_id}/evidence",
        data={
            "text": large_text,
            "title": "Large",
        },
    )
    
    assert evidence_resp.status_code == 400
    assert "character limit" in evidence_resp.json()["detail"]
