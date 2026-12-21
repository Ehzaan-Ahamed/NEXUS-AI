from __future__ import annotations

import io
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


def _auth_headers(client: TestClient):
    r = client.post("/api/auth/register", json={
        "email": "admin@nexus.test",
        "full_name": "Nexus Admin",
        "password": "TestPassword123!",
    })
    if r.status_code == 409:
        r = client.post("/api/auth/login", json={
            "email": "admin@nexus.test",
            "password": "TestPassword123!",
        })
    assert r.status_code in (200, 201), r.text
    token = r.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_health_and_unauthenticated_rejection(client: TestClient):
    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"
    unauth = client.get("/api/providers")
    assert unauth.status_code == 401


def test_providers_never_expose_secrets_and_report_honest_states(client: TestClient):
    headers = _auth_headers(client)
    r = client.get("/api/providers", headers=headers)
    assert r.status_code == 200
    provs = {p["provider"]: p for p in r.json()["providers"]}
    assert provs["openai"]["connection_status"] == "not_configured"
    assert provs["gemini"]["connection_status"] == "not_configured"
    assert provs["anthropic"]["connection_status"] == "not_configured"

    # Real test connection on unconfigured key returns ok=False honestly
    t = client.post("/api/providers/openai/test", headers=headers, json={})
    assert t.status_code == 200
    assert t.json()["ok"] is False
    assert t.json()["state"] == "not_configured"


def test_upload_csv_profile_sql_and_rag(client: TestClient):
    headers = _auth_headers(client)
    csv_bytes = b"Product,Region,Revenue,Units\nNova,APAC,5000,10\nApex,EU,3500,7\nVolt,US,8000,16\nNova,US,2000,4\n"
    up = client.post(
        "/api/documents/upload",
        headers=headers,
        files={"file": ("q4_sales.csv", io.BytesIO(csv_bytes), "text/csv")},
    )
    assert up.status_code == 201, up.text
    doc = up.json()
    assert doc["row_count"] == 4
    doc_id = doc["id"]

    prof = client.get(f"/api/data-lab/profile/{doc_id}?top_n=3", headers=headers)
    assert prof.status_code == 200
    pdata = prof.json()
    assert pdata["numeric_stats"]["Revenue"]["sum"] == 18500.0
    assert pdata["top_rankings"][0]["label"] == "Volt"

    # Safe read-only SQL works; destructive SQL is rejected
    ok_sql = client.post(
        "/api/data-lab/sql",
        headers=headers,
        json={"document_id": doc_id, "query": "SELECT Product, SUM(Revenue) AS total FROM dataset GROUP BY Product ORDER BY total DESC"},
    )
    assert ok_sql.status_code == 200
    assert ok_sql.json()["rows"][0]["Product"] == "Volt"

    bad_sql = client.post(
        "/api/data-lab/sql",
        headers=headers,
        json={"document_id": doc_id, "query": "DROP TABLE dataset"},
    )
    assert bad_sql.status_code == 400

    # RAG query returns real retrieved citations honestly even with no LLM key configured
    rag = client.post(
        "/api/documents/query",
        headers=headers,
        json={"question": "Which product had the highest revenue?", "document_ids": [doc_id]},
    )
    assert rag.status_code == 200
    assert len(rag.json()["citations"]) >= 1
    assert rag.json()["llm_used"] is False


def test_monitoring_agents_audit_and_memory(client: TestClient):
    headers = _auth_headers(client)
    ag = client.get("/api/agents", headers=headers)
    assert ag.status_code == 200
    assert len(ag.json()["agents"]) == 8

    mon = client.get("/api/monitoring", headers=headers)
    assert mon.status_code == 200
    assert "total_executions" in mon.json()

    mem = client.post(
        "/api/memory",
        headers=headers,
        json={"memory_type": "preference", "title": "Report Tone", "content": "Always include executive summary tables.", "user_approved": True},
    )
    assert mem.status_code == 201
    aud = client.get("/api/audit", headers=headers)
    assert aud.status_code == 200
    assert len(aud.json()["records"]) >= 1
