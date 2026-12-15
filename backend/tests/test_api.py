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

def test_run_state_sample_defer_and_patch():
    from app.llm.client import LLMClient, set_client

    client = TestClient(app)
    set_client(LLMClient(test_mode=True))
    create_resp = client.post(
        "/api/runs",
        data={
            "text": "Test idea",
            "target_customer": "Developers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    )
    run_id = create_resp.json()["id"]
    state = client.get(f"/api/runs/{run_id}/state").json()
    assert state["evidence"] == []
    assert state["progress"] == []

    sample_resp = client.post(f"/api/runs/{run_id}/evidence/sample")
    assert sample_resp.status_code == 200
    state = client.get(f"/api/runs/{run_id}/state").json()
    assert len(state["evidence"]) == 1
    assert state["evidence"][0]["meta"]["char_count"] > 0

    patch_resp = client.patch(
        f"/api/runs/{run_id}",
        data={"text": "Updated idea", "target_customer": "Updated customers"},
    )
    assert patch_resp.status_code == 200
    state = client.get(f"/api/runs/{run_id}/state").json()
    assert state["run"]["idea"]["text"] == "Updated idea"
    assert state["run"]["idea"]["target_customer"] == "Updated customers"

    missing = client.get("/api/runs/missing/state")
    assert missing.status_code == 404


def test_mining_progress_dropped_details_and_decisions_in_state():
    from app.llm.client import FakeLLM, LLMClient, set_client

    client = TestClient(app)
    fake = FakeLLM()
    llm = LLMClient(test_mode=True)
    llm.set_fake_llm(fake)
    set_client(llm)

    run_id = client.post(
        "/api/runs",
        data={
            "text": "A dependency-aware project tracker",
            "target_customer": "Startup engineering managers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    ).json()["id"]
    client.post(f"/api/runs/{run_id}/evidence/sample")
    mine_resp = client.post(f"/api/runs/{run_id}/mine")
    assert mine_resp.status_code == 200
    assert mine_resp.json() == {"pain_points": 3, "dropped": 0, "clusters": 2}

    state = client.get(f"/api/runs/{run_id}/state").json()
    stages = [event["stage"] for event in state["progress"]]
    assert stages == ["read", "extract", "verify", "cluster"]
    assert len(state["pipeline"]["pain_points"]) == 3
    assert all(point["verified"] for point in state["pipeline"]["pain_points"])

    cluster_id = state["pipeline"]["clusters"][0]["id"]
    keep_resp = client.post(
        f"/api/runs/{run_id}/clusters/{cluster_id}/decision",
        data={"action": "keep", "note": "Relevant"},
    )
    assert keep_resp.status_code == 200
    state = client.get(f"/api/runs/{run_id}/state").json()
    assert state["pipeline"]["clusters"][0]["status"] == "kept"
    assert state["decisions"][-1]["checkpoint"] == "1"


def test_checkpoint1_allows_continuing_without_kept_clusters():
    from app.llm.client import FakeLLM, LLMClient, set_client

    client = TestClient(app)
    fake = FakeLLM()
    llm = LLMClient(test_mode=True)
    llm.set_fake_llm(fake)
    set_client(llm)

    run_id = client.post(
        "/api/runs",
        data={
            "text": "An automated compliance checklist for clinics",
            "target_customer": "Small clinic managers",
            "mode": "sample",
            "include_sample_evidence": "false",
        },
    ).json()["id"]
    client.post(f"/api/runs/{run_id}/evidence/sample")
    mine_resp = client.post(f"/api/runs/{run_id}/mine")
    assert mine_resp.status_code == 200

    # Pending clusters still block assumption generation.
    blocked = client.post(f"/api/runs/{run_id}/generate-assumptions")
    assert blocked.status_code == 400

    # Reject all clusters so zero clusters are kept.
    clusters = client.get(f"/api/runs/{run_id}/clusters").json()
    for cluster in clusters:
        resp = client.post(
            f"/api/runs/{run_id}/clusters/{cluster['id']}/decision",
            data={"action": "reject", "note": "Not relevant"},
        )
        assert resp.status_code == 200

    # Now continuing without any kept clusters succeeds and evaluates the idea directly.
    assumptions_resp = client.post(f"/api/runs/{run_id}/generate-assumptions")
    assert assumptions_resp.status_code == 200
    assert assumptions_resp.json()["assumptions"] > 0

    assumptions = client.get(f"/api/runs/{run_id}/assumptions").json()
    assert len(assumptions) > 0
    assert all(a["strength"] == "untested" for a in assumptions)
    assert all(a["evidence_ids"] == [] for a in assumptions)

    # Complete Checkpoint 2 and brief with zero kept clusters.
    for a in assumptions:
        dec = client.post(
            f"/api/runs/{run_id}/assumptions/{a['id']}/decision",
            data={"action": "accept", "reason": "Worth testing directly"},
        )
        assert dec.status_code == 200
    brief_resp = client.post(f"/api/runs/{run_id}/brief")
    assert brief_resp.status_code == 200
    brief = client.get(f"/api/runs/{run_id}/brief").json()
    assert "No pain-point clusters were kept" in brief["markdown"]
