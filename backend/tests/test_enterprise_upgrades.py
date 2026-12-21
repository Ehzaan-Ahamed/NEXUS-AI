from __future__ import annotations

import io
import os
import pytest
from fastapi.testclient import TestClient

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
        "email": "upgrade_qa@nexus.test",
        "full_name": "Upgrade QA",
        "password": "TestPassword123!",
    })
    if r.status_code == 409:
        r = client.post("/api/auth/login", json={
            "email": "upgrade_qa@nexus.test",
            "password": "TestPassword123!",
        })
    assert r.status_code in (200, 201), r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_email_oauth_honest_unconfigured_and_approval_flow(client: TestClient):
    h = _headers(client)
    st = client.get("/api/email/status", headers=h)
    assert st.status_code == 200
    assert st.json()["gmail_connected"] is False

    # OAuth start fails honestly when GOOGLE_CLIENT_ID / SECRET missing
    oauth = client.get("/api/email/oauth/start", headers=h)
    assert oauth.status_code == 400
    assert "GOOGLE_CLIENT_ID" in oauth.json()["detail"]

    # Draft creation works
    dr = client.post("/api/email/draft", headers=h, json={
        "recipient_email": "exec@example.com",
        "subject": "Q4 Report Draft",
        "body": "Summary attached.",
    })
    assert dr.status_code == 201
    assert dr.json()["status"] == "draft"

    # Approval-gated send + duplicate prevention
    req_payload = {
        "recipient_email": "exec@example.com",
        "subject": "Unique Approved Report 999",
        "body": "Executive report attached.",
    }
    first = client.post("/api/email/request-send", headers=h, json=req_payload)
    assert first.status_code == 201
    assert first.json()["duplicate_prevented"] is False
    assert first.json()["record"]["status"] == "pending_approval"
    apr_id = first.json()["approval_id"]

    dup = client.post("/api/email/request-send", headers=h, json=req_payload)
    assert dup.status_code == 201
    assert dup.json()["duplicate_prevented"] is True

    # Approving without configured Gmail/SMTP records honest 'failed' delivery (never fakes 'sent'!)
    dec = client.post(f"/api/approvals/{apr_id}/decide", headers=h, json={"decision": "approved"})
    assert dec.status_code == 200
    assert dec.json()["email_delivery"]["status"] == "failed"


def test_business_reports_pdf_docx_xlsx_csv_md(client: TestClient):
    h = _headers(client)
    for fmt, prefix in [
        ("pdf", b"%PDF"),
        ("docx", b"PK"),
        ("xlsx", b"PK"),
        ("csv", b"Section,Content"),
        ("markdown", b"# "),
    ]:
        r = client.post("/api/reports/generate", headers=h, json={
            "title": f"Enterprise QA {fmt.upper()}",
            "format": fmt,
            "summary": "Real automated verification summary.",
            "key_findings": ["Finding A: Verified metric"],
            "recommendations": ["Recommendation 1: Continue monitoring"],
        })
        assert r.status_code == 201, r.text
        dl = client.get(r.json()["download_url"])
        assert dl.status_code == 200
        assert dl.content.startswith(prefix), f"Bad magic bytes for {fmt}"


def test_anomaly_detection_trends_keywords_and_templates(client: TestClient):
    h = _headers(client)
    csv_data = (
        b"Date,Product,Revenue\n"
        b"2026-10-01,Alpha,100\n"
        b"2026-10-02,Alpha,105\n"
        b"2026-10-03,Beta,98\n"
        b"2026-10-04,Beta,102\n"
        b"2026-10-05,Gamma,101\n"
        b"2026-10-06,Gamma,99\n"
        b"2026-10-07,Alpha,9500\n"  # obvious IQR outlier!
    )
    up = client.post("/api/documents/upload", headers=h, files={"file": ("anomaly_qa.csv", io.BytesIO(csv_data), "text/csv")})
    assert up.status_code == 201
    doc_id = up.json()["id"]

    prof = client.get(f"/api/data-lab/profile/{doc_id}", headers=h)
    assert prof.status_code == 200
    pdata = prof.json()
    assert len(pdata["trend_series"]) >= 5
    assert any(a["value"] == 9500.0 for a in pdata["anomalies"])

    kw = client.get(f"/api/documents/{doc_id}/keywords", headers=h)
    assert kw.status_code == 200
    assert kw.json()["classification"] == "tabular_dataset"

    tpls = client.get("/api/templates", headers=h)
    assert tpls.status_code == 200
    assert len(tpls.json()["templates"]) >= 4


def test_email_draft_edit_delete_and_submit_for_approval(client: TestClient):
    h = _headers(client)
    dr = client.post("/api/email/draft", headers=h, json={
        "recipient_email": "initial@example.com",
        "subject": "Initial Draft",
        "body": "Original body.",
    })
    assert dr.status_code == 201
    eid = dr.json()["id"]

    # Edit draft
    ed = client.patch(f"/api/email/records/{eid}", headers=h, json={
        "recipient_email": "final@example.com",
        "subject": "Updated Executive Draft",
        "body": "Refined body text.",
    })
    assert ed.status_code == 200
    assert ed.json()["subject"] == "Updated Executive Draft"
    assert ed.json()["recipient_email"] == "final@example.com"

    # Submit edited draft for approval
    sub = client.post(f"/api/email/records/{eid}/send-approved", headers=h)
    assert sub.status_code == 200
    assert sub.json()["record"]["status"] == "pending_approval"

    # Cannot delete pending-approval audit record
    dele = client.delete(f"/api/email/records/{eid}", headers=h)
    assert dele.status_code == 400

    # Generate-draft fails honestly when no live LLM key configured
    gen = client.post("/api/email/generate-draft", headers=h, json={
        "instruction": "Draft an executive summary email.",
    })
    assert gen.status_code == 400
