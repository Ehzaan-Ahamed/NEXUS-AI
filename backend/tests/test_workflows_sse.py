from __future__ import annotations

import os
import pytest
from fastapi.testclient import TestClient

os.environ["NEXUS_ENABLE_DEV_ECHO"] = "true"
os.environ["NEXUS_RATE_LIMIT_PER_MINUTE"] = "500"

from app.core.config import get_settings
get_settings.cache_clear()

from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _headers(client: TestClient):
    r = client.post("/api/auth/register", json={
        "email": "workflow_test@nexus.test",
        "full_name": "Workflow Tester",
        "password": "TestPassword123!",
    })
    if r.status_code == 409:
        r = client.post("/api/auth/login", json={
            "email": "workflow_test@nexus.test",
            "password": "TestPassword123!",
        })
    assert r.status_code in (200, 201), r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}", "token": r.json()["access_token"]}


def test_workflow_dev_echo_runs_and_persists_honest_events(client: TestClient):
    h = _headers(client)
    headers = {"Authorization": h["Authorization"]}
    r = client.post(
        "/api/workflows",
        headers=headers,
        json={
            "instruction": "Smoke test the multi-agent pipeline.",
            "use_dev_echo": True,
        },
    )
    assert r.status_code == 201, r.text
    wf = r.json()
    wf_id = wf["id"]
    assert wf["is_dev_mode"] is True

    # TestClient runs BackgroundTasks synchronously before returning
    detail = client.get(f"/api/workflows/{wf_id}", headers=headers)
    assert detail.status_code == 200
    data = detail.json()
    assert data["status"] == "completed"
    assert data["total_tokens"] is None  # NEVER fabricate token counts!
    assert "[DEV_MODE_NO_LLM]" in (data["final_output"] or "")
    assert len(data["steps"]) >= 1
    assert len(data["events"]) >= 2

    # Verify SSE endpoint replays persisted events and terminates cleanly
    sse = client.get(f"/api/workflows/{wf_id}/stream?token={h['token']}")
    assert sse.status_code == 200
    assert "text/event-stream" in sse.headers["content-type"]
    assert "workflow_completed" in sse.text
    assert "stream_end" in sse.text


def test_unconfigured_real_llm_workflow_fails_honestly(client: TestClient):
    h = _headers(client)
    headers = {"Authorization": h["Authorization"]}
    r = client.post(
        "/api/workflows",
        headers=headers,
        json={
            "instruction": "Analyze my market competitors.",
            "provider": "openai",
            "use_dev_echo": False,
        },
    )
    assert r.status_code == 201
    wf_id = r.json()["id"]
    detail = client.get(f"/api/workflows/{wf_id}", headers=headers).json()
    assert detail["status"] == "failed"
    assert "OPENAI_API_KEY" in (detail["error_message"] or "")
    assert detail["final_output"] is None


def test_email_send_tool_blocked_without_human_approval(client: TestClient):
    h = _headers(client)
    headers = {"Authorization": h["Authorization"]}
    r = client.post(
        "/api/tools/execute",
        headers=headers,
        json={
            "tool_name": "email_send",
            "inputs": {"to": "ceo@company.com", "subject": "Report", "body": "Attached"},
        },
    )
    assert r.status_code == 403
    assert "approval" in r.json()["detail"].lower()


def test_report_generation_and_download(client: TestClient):
    h = _headers(client)
    headers = {"Authorization": h["Authorization"]}
    r = client.post(
        "/api/tools/execute",
        headers=headers,
        json={
            "tool_name": "report_generator",
            "inputs": {"title": "Q4 Test Summary", "content": "Verified test content.", "format": "markdown"},
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    dl = client.get(body["data"]["download_url"])
    assert dl.status_code == 200
    assert "Q4 Test Summary" in dl.text
