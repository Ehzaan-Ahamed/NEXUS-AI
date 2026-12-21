from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.core.config import UPLOAD_DIR, get_settings
from app.core.database import get_db
from app.core.security import get_current_user, require_roles, sanitize_filename
from app.llm.base import LLMError, LLMMessage
from app.llm.registry import build_provider
from app.models.entities import Document, DocumentChunk, User
from app.rag.chunker import chunk_segments
from app.rag.embeddings import generate_embeddings
from app.rag.store import retrieve_relevant_chunks
from app.schemas.api import DocumentQueryRequest
from app.services.audit_service import log_llm_request, record_security_audit
from app.tools.document_tools import extract_document_content


router = APIRouter(prefix="/api/documents", tags=["documents"])

ALLOWED_EXTS = {"pdf", "docx", "txt", "md", "csv", "xlsx", "xls"}


def _serialize_doc(d: Document) -> dict:
    return {
        "id": d.id,
        "filename": d.filename,
        "file_type": d.file_type,
        "file_size_bytes": d.file_size_bytes,
        "page_count": d.page_count,
        "row_count": d.row_count,
        "column_count": d.column_count,
        "columns": d.columns_json,
        "chunk_count": d.chunk_count,
        "index_method": d.index_method,
        "summary": d.summary,
        "created_at": d.created_at.isoformat() if d.created_at else None,
    }


@router.get("")
def list_documents(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    docs = db.query(Document).order_by(Document.created_at.desc()).all()
    return {"documents": [_serialize_doc(d) for d in docs]}


@router.post("/upload", status_code=201)
async def upload_document(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    settings = get_settings()
    orig_name = sanitize_filename(file.filename or "upload.txt")
    ext = orig_name.rsplit(".", 1)[-1].lower() if "." in orig_name else ""
    if ext not in ALLOWED_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '.{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTS))}.",
        )

    raw = await file.read()
    max_bytes = settings.nexus_max_upload_mb * 1024 * 1024
    if len(raw) > max_bytes:
        raise HTTPException(status_code=413, detail=f"File exceeds {settings.nexus_max_upload_mb} MB limit.")
    if len(raw) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    doc_id = f"doc_{uuid.uuid4().hex[:12]}"
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    storage_path = UPLOAD_DIR / f"{doc_id}_{orig_name}"
    storage_path.write_bytes(raw)
    digest = hashlib.sha256(raw).hexdigest()

    try:
        segments, meta = extract_document_content(storage_path, ext)
    except Exception as exc:
        storage_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Failed to parse document: {exc}")

    chunks = chunk_segments(segments)
    vectors, index_method = await generate_embeddings(db, [c["content"] for c in chunks])

    preview_text = (chunks[0]["content"][:320] if chunks else "")
    doc = Document(
        id=doc_id,
        filename=orig_name,
        file_type=ext,
        file_size_bytes=len(raw),
        storage_path=str(storage_path),
        content_hash=digest,
        page_count=meta.get("page_count"),
        row_count=meta.get("row_count"),
        column_count=meta.get("column_count"),
        columns_json=meta.get("columns"),
        chunk_count=len(chunks),
        index_method=index_method,
        summary=preview_text,
        uploaded_by_id=user.id,
    )
    db.add(doc)
    db.commit()

    for idx, ch in enumerate(chunks):
        emb = vectors[idx] if (vectors and idx < len(vectors)) else None
        db.add(
            DocumentChunk(
                document_id=doc_id,
                chunk_index=ch["chunk_index"],
                page_number=ch["page_number"],
                content=ch["content"],
                embedding_json=emb,
                embedding_provider=index_method if emb is not None else None,
                token_estimate=ch["token_estimate"],
            )
        )
    db.commit()

    record_security_audit(
        db, "document_intelligence", "upload", "success", "low",
        user_id=user.id, user_email=user.email, user_role=user.role,
        input_summary={"document_id": doc_id, "filename": orig_name, "bytes": len(raw), "index_method": index_method},
    )
    return _serialize_doc(doc)


@router.get("/{document_id}")
def get_document(document_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    doc = db.query(Document).filter(Document.id == document_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    chunks = (
        db.query(DocumentChunk)
        .filter(DocumentChunk.document_id == document_id)
        .order_by(DocumentChunk.chunk_index.asc())
        .limit(30)
        .all()
    )
    out = _serialize_doc(doc)
    out["chunks"] = [
        {"chunk_index": c.chunk_index, "page_number": c.page_number, "content": c.content}
        for c in chunks
    ]
    return out


@router.post("/query")
async def query_documents_rag(
    req: DocumentQueryRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    retrieved = await retrieve_relevant_chunks(
        db,
        req.question,
        document_ids=req.document_ids or None,
        top_k=req.top_k,
    )
    if not retrieved["chunks"]:
        return {
            "answer": "No indexed documents matched your query. Upload a PDF, DOCX, TXT, CSV, or XLSX file first.",
            "citations": [],
            "retrieval_method": "none",
            "llm_used": False,
        }

    context_blocks = "\n\n".join(
        f"[SOURCE {i+1}: {c['filename']} p.{c['page_number'] or 1}]\n{c['content']}"
        for i, c in enumerate(retrieved["chunks"])
    )

    try:
        provider = build_provider(
            db,
            provider_id="dev_echo" if req.use_dev_echo else req.provider,
            model_override=req.model,
            allow_dev_echo=req.use_dev_echo,
        )
        resp = await provider.generate(
            [
                LLMMessage(
                    role="system",
                    content=(
                        "Answer the user question strictly from the provided document sources. "
                        "Cite sources inline as [filename p.X]. If the answer is not in the sources, "
                        "state that clearly without inventing information."
                    ),
                ),
                LLMMessage(role="user", content=f"SOURCES:\n{context_blocks}\n\nQUESTION: {req.question}"),
            ],
            temperature=0.1,
            max_tokens=1000,
        )
        log_llm_request(
            db, resp.provider, resp.model, "success", resp.latency_ms, resp.usage,
            agent_name="document_agent", is_dev_mode=resp.is_dev_mode,
        )
        return {
            "answer": resp.content,
            "citations": retrieved["chunks"],
            "retrieval_method": retrieved["retrieval_method"],
            "llm_used": True,
            "provider": resp.provider,
            "model": resp.model,
            "latency_ms": resp.latency_ms,
            "is_dev_mode": resp.is_dev_mode,
        }
    except LLMError as exc:
        # Still return real retrieved citations honestly — NEVER invent an AI answer!
        return {
            "answer": None,
            "llm_error": exc.message,
            "citations": retrieved["chunks"],
            "retrieval_method": retrieved["retrieval_method"],
            "llm_used": False,
        }


import re
from collections import Counter
from typing import List
from pydantic import BaseModel, Field


_STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "from", "are", "was", "were", "have", "has",
    "had", "not", "but", "you", "your", "all", "can", "will", "into", "more", "than", "then",
    "also", "been", "such", "when", "which", "their", "there", "these", "those", "about", "after",
    "over", "under", "each", "other", "page", "report", "sample", "document", "total", "using",
}


class CompareDocumentsRequest(BaseModel):
    document_ids: List[str] = Field(min_length=2, max_length=5)
    focus: str = Field(default="Compare key metrics, risks, themes, and differences across these documents.")


@router.get("/{document_id}/keywords")
def extract_document_keywords(document_id: str, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    doc = db.query(Document).filter(Document.id == document_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    chunks = db.query(DocumentChunk).filter(DocumentChunk.document_id == document_id).all()
    full_text = " ".join(c.content for c in chunks)
    tokens = [t.lower() for t in re.findall(r"[A-Za-z][A-Za-z0-9\-]{3,}", full_text) if t.lower() not in _STOPWORDS]
    top = [{"term": k, "count": int(v)} for k, v in Counter(tokens).most_common(18)]
    classification = (
        "tabular_dataset" if doc.file_type in ("csv", "xlsx", "xls")
        else ("financial_report" if any(w in full_text.lower() for w in ("revenue", "margin", "profit", "budget"))
              else ("policy_or_contract" if any(w in full_text.lower() for w in ("policy", "agreement", "compliance"))
                    else "general_document"))
    )
    return {"document_id": doc.id, "filename": doc.filename, "classification": classification, "keywords": top}


@router.post("/compare")
async def compare_documents(
    req: CompareDocumentsRequest,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    docs = db.query(Document).filter(Document.id.in_(req.document_ids)).all()
    if len(docs) < 2:
        raise HTTPException(status_code=400, detail="Select at least 2 indexed documents to compare.")
    blocks = []
    for d in docs:
        chunks = (
            db.query(DocumentChunk)
            .filter(DocumentChunk.document_id == d.id)
            .order_by(DocumentChunk.chunk_index.asc())
            .limit(4)
            .all()
        )
        blocks.append(f"=== {d.filename} ({d.file_type.upper()}) ===\n" + "\n".join(c.content[:1400] for c in chunks))
    try:
        provider = build_provider(db, allow_dev_echo=False)
        resp = await provider.generate(
            [
                LLMMessage(
                    role="system",
                    content=(
                        "Compare the provided documents objectively using ONLY their actual text. "
                        "Highlight similarities, differences, key numbers, and missing info with document names."
                    ),
                ),
                LLMMessage(role="user", content=f"FOCUS: {req.focus}\n\n" + "\n\n".join(blocks)[:14000]),
            ],
            temperature=0.15,
            max_tokens=1200,
        )
        log_llm_request(db, resp.provider, resp.model, "success", resp.latency_ms, resp.usage, agent_name="document_agent")
        return {
            "comparison": resp.content,
            "documents": [d.filename for d in docs],
            "provider": resp.provider,
            "model": resp.model,
            "latency_ms": resp.latency_ms,
        }
    except LLMError as exc:
        raise HTTPException(status_code=400, detail=exc.message)


@router.delete("/{document_id}")
def delete_document(
    document_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(require_roles("admin", "operator")),
):
    doc = db.query(Document).filter(Document.id == document_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    path = Path(doc.storage_path)
    filename = doc.filename
    db.delete(doc)
    db.commit()
    path.unlink(missing_ok=True)
    record_security_audit(
        db, "document_intelligence", "delete", "success", "high",
        user_id=user.id, user_email=user.email, user_role=user.role,
        input_summary={"document_id": document_id, "filename": filename},
    )
    return {"ok": True, "deleted_id": document_id}
