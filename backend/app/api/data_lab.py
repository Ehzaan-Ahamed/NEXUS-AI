from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.entities import Document, User
from app.schemas.api import DataCleanRequest, SqlQueryRequest
from app.tools.base import ToolContext
from app.tools.data_tools import compute_dataframe_profile, load_dataframe_for_document
from app.tools.registry import get_tool_registry


router = APIRouter(prefix="/api/data-lab", tags=["data-lab"])


@router.get("/datasets")
def list_datasets(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    docs = (
        db.query(Document)
        .filter(Document.file_type.in_(["csv", "xlsx", "xls"]))
        .order_by(Document.created_at.desc())
        .all()
    )
    return {
        "datasets": [
            {
                "id": d.id,
                "filename": d.filename,
                "file_type": d.file_type,
                "file_size_bytes": d.file_size_bytes,
                "row_count": d.row_count,
                "column_count": d.column_count,
                "columns": d.columns_json,
                "created_at": d.created_at.isoformat() if d.created_at else None,
            }
            for d in docs
        ]
    }


@router.get("/profile/{document_id}")
def profile_dataset(
    document_id: str,
    top_n: int = Query(default=5, ge=1, le=25),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    doc = db.query(Document).filter(Document.id == document_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    try:
        df = load_dataframe_for_document(doc)
        prof = compute_dataframe_profile(df, top_n=top_n)
        prof["document_id"] = doc.id
        prof["filename"] = doc.filename
        return prof
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Failed to profile dataset: {exc}")


@router.post("/clean")
async def clean_dataset_preview(
    req: DataCleanRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    ctx = ToolContext(db=db, user_id=user.id, user_email=user.email, user_role=user.role, agent_name="data_lab")
    res = await get_tool_registry().execute("data_clean", req.model_dump(), ctx)
    if not res.ok:
        raise HTTPException(status_code=400, detail=res.error or "Cleaning failed.")
    return {"summary": res.summary, **res.data}


import json
from pydantic import BaseModel, Field

from app.llm.base import LLMError, LLMMessage
from app.llm.registry import build_provider
from app.services.audit_service import log_llm_request


class DatasetAskRequest(BaseModel):
    document_id: str
    question: str = Field(min_length=2, max_length=2000)


@router.post("/ask")
async def ask_dataset_nl(
    req: DatasetAskRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    doc = db.query(Document).filter(Document.id == req.document_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    df = load_dataframe_for_document(doc)
    prof = compute_dataframe_profile(df, top_n=10)
    try:
        provider = build_provider(db, allow_dev_echo=False)
        resp = await provider.generate(
            [
                LLMMessage(
                    role="system",
                    content=(
                        "You are the NEXUS AI Data Agent. Answer the user's question using ONLY the verified "
                        "Pandas profiling JSON provided below. Cite exact numbers. If a value cannot be computed "
                        "from the profile, state that honestly without guessing."
                    ),
                ),
                LLMMessage(
                    role="user",
                    content=(
                        f"DATASET: {doc.filename}\n"
                        f"VERIFIED PANDAS PROFILE:\n{json.dumps({k: v for k, v in prof.items() if k != 'sample_rows'}, default=str)[:12000]}\n\n"
                        f"QUESTION: {req.question}"
                    ),
                ),
            ],
            temperature=0.1,
            max_tokens=900,
        )
        log_llm_request(db, resp.provider, resp.model, "success", resp.latency_ms, resp.usage, agent_name="data_agent")
        return {
            "answer": resp.content,
            "provider": resp.provider,
            "model": resp.model,
            "latency_ms": resp.latency_ms,
        }
    except LLMError as exc:
        raise HTTPException(status_code=400, detail=exc.message)


@router.post("/sql")
async def run_readonly_sql(
    req: SqlQueryRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    ctx = ToolContext(db=db, user_id=user.id, user_email=user.email, user_role=user.role, agent_name="data_lab")
    res = await get_tool_registry().execute("sql_readonly_query", req.model_dump(), ctx)
    if not res.ok:
        raise HTTPException(status_code=400, detail=res.error or "SQL query rejected.")
    return {"summary": res.summary, **res.data}
