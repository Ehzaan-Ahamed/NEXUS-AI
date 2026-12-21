from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import Document, Report, User, utc_iso
from app.services.report_service import generate_business_report
from app.tools.data_tools import compute_dataframe_profile, load_dataframe_for_document


router = APIRouter(prefix="/api/reports", tags=["reports"])


class GenerateReportRequest(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    format: str = Field(default="pdf", pattern="^(pdf|docx|xlsx|csv|markdown|html|json)$")
    report_type: str = Field(default="executive_summary")
    summary: Optional[str] = None
    document_id: Optional[str] = None
    key_findings: List[str] = Field(default_factory=list)
    recommendations: List[str] = Field(default_factory=list)


def _serialize(r: Report) -> dict:
    return {
        "id": r.id,
        "workflow_id": r.workflow_id,
        "document_id": r.document_id,
        "title": r.title,
        "format": r.format,
        "download_url": f"/api/tasks/reports/{r.id}/download",
        "created_at": utc_iso(r.created_at),
    }


@router.get("")
def list_all_reports(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    rows = db.query(Report).order_by(Report.created_at.desc()).all()
    return {"reports": [_serialize(r) for r in rows]}


@router.post("/generate", status_code=201)
def generate_report(
    req: GenerateReportRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    summary = (req.summary or "").strip()
    findings = list(req.key_findings)
    recs = list(req.recommendations)
    table_rows = None
    sources = []

    if req.document_id:
        doc = db.query(Document).filter(Document.id == req.document_id).first()
        if not doc:
            raise HTTPException(status_code=404, detail="Referenced document not found.")
        sources.append(f"Uploaded file: {doc.filename} ({doc.file_type.upper()})")
        if doc.file_type.lower() in ("csv", "xlsx", "xls"):
            df = load_dataframe_for_document(doc)
            prof = compute_dataframe_profile(df, top_n=5)
            if not summary:
                summary = (
                    f"Automated analytics report generated from '{doc.filename}' containing "
                    f"{prof['row_count']} rows, {prof['column_count']} columns, {prof['duplicate_rows']} duplicate rows, "
                    f"and {sum(prof['missing_values'].values())} missing values."
                )
            if not findings:
                for item in prof["top_rankings"][:5]:
                    findings.append(f"Top {item['dimension']}: {item['label']} ({item['metric']} = {item['value']:,.2f})")
                if prof["anomalies"]:
                    findings.append(f"Detected {len(prof['anomalies'])} statistical outlier(s) via IQR analysis.")
            if not recs:
                if prof["duplicate_rows"] > 0:
                    recs.append(f"Review and deduplicate {prof['duplicate_rows']} duplicate row(s) before executive distribution.")
                missing_total = sum(prof["missing_values"].values())
                if missing_total > 0:
                    recs.append(f"Impute or validate {missing_total} missing cell(s) identified in profiling.")
                if not recs:
                    recs.append("Dataset passed duplicate and missing-value quality checks.")
            table_rows = prof["top_rankings"] if prof["top_rankings"] else prof["sample_rows"][:25]
        elif not summary:
            summary = doc.summary or f"Report generated from indexed document '{doc.filename}' ({doc.chunk_count} chunk(s))."

    if not summary:
        summary = "Business report compiled directly from NEXUS AI workspace records."

    report = generate_business_report(
        db=db,
        title=req.title.strip(),
        summary=summary,
        fmt=req.format,
        report_type=req.report_type,
        key_findings=findings,
        recommendations=recs,
        table_rows=table_rows,
        sources=sources,
        document_id=req.document_id,
    )
    return _serialize(report)
