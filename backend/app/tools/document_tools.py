from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any, Dict, List, Tuple

import pandas as pd

from app.core.config import REPORT_DIR
from app.models.entities import Document, DocumentChunk, Report
from app.tools.base import BaseTool, ToolContext, ToolResult


def extract_document_content(file_path: Path, file_type: str) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Extract real content with page/sheet metadata from PDF, DOCX, TXT, CSV, XLSX."""
    ft = file_type.lower().lstrip(".")
    segments: List[Dict[str, Any]] = []
    meta: Dict[str, Any] = {"page_count": None, "row_count": None, "column_count": None, "columns": None}

    if ft == "txt" or ft == "md":
        text = file_path.read_text(encoding="utf-8", errors="replace")
        segments.append({"page_number": 1, "content": text})
        meta["page_count"] = 1

    elif ft == "pdf":
        extracted = False
        try:
            import pymupdf
            with pymupdf.open(str(file_path)) as doc:
                meta["page_count"] = len(doc)
                for idx, page in enumerate(doc, start=1):
                    segments.append({"page_number": idx, "content": page.get_text("text") or ""})
                extracted = True
        except Exception:
            pass
        if not extracted:
            from pypdf import PdfReader
            reader = PdfReader(str(file_path))
            meta["page_count"] = len(reader.pages)
            for idx, page in enumerate(reader.pages, start=1):
                segments.append({"page_number": idx, "content": page.extract_text() or ""})

    elif ft == "docx":
        import docx
        d = docx.Document(str(file_path))
        paras = [p.text for p in d.paragraphs if p.text.strip()]
        table_lines = []
        for table in d.tables:
            for row in table.rows:
                table_lines.append(" | ".join(c.text.strip() for c in row.cells))
        combined = "\n".join(paras)
        if table_lines:
            combined += "\n\n[Tables]\n" + "\n".join(table_lines)
        segments.append({"page_number": 1, "content": combined})
        meta["page_count"] = 1

    elif ft == "csv":
        df = pd.read_csv(file_path)
        meta["row_count"] = int(len(df))
        meta["column_count"] = int(len(df.columns))
        meta["columns"] = [str(c) for c in df.columns]
        preview = f"CSV Dataset ({len(df)} rows x {len(df.columns)} columns)\nColumns: {', '.join(meta['columns'])}\n\n"
        preview += df.head(200).to_csv(index=False)
        segments.append({"page_number": 1, "content": preview})

    elif ft in ("xlsx", "xls"):
        xls = pd.ExcelFile(file_path)
        meta["page_count"] = len(xls.sheet_names)
        total_rows = 0
        cols_all: List[str] = []
        for s_idx, sheet in enumerate(xls.sheet_names, start=1):
            df = xls.parse(sheet)
            total_rows += len(df)
            if not cols_all:
                cols_all = [str(c) for c in df.columns]
            text = f"Sheet: {sheet} ({len(df)} rows x {len(df.columns)} columns)\nColumns: {', '.join(map(str, df.columns))}\n\n"
            text += df.head(200).to_csv(index=False)
            segments.append({"page_number": s_idx, "content": text})
        meta["row_count"] = int(total_rows)
        meta["column_count"] = len(cols_all)
        meta["columns"] = cols_all

    else:
        raise ValueError(f"Unsupported file type: {file_type}")

    return segments, meta


class DocumentReadTool(BaseTool):
    name = "document_read"
    category = "document"
    description = "Reads extracted text or tabular preview from an uploaded document (PDF, DOCX, TXT, CSV, XLSX)."
    input_schema = {
        "type": "object",
        "properties": {"document_id": {"type": "string"}, "max_chars": {"type": "integer"}},
        "required": ["document_id"],
    }
    output_schema = {"type": "object", "properties": {"filename": {"type": "string"}, "content": {"type": "string"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        doc = ctx.db.query(Document).filter(Document.id == inputs["document_id"]).first()
        if not doc:
            return ToolResult(ok=False, error=f"Document '{inputs['document_id']}' not found.")
        max_chars = min(int(inputs.get("max_chars", 8000)), 40000)
        chunks = (
            ctx.db.query(DocumentChunk)
            .filter(DocumentChunk.document_id == doc.id)
            .order_by(DocumentChunk.chunk_index.asc())
            .all()
        )
        content = "\n\n".join(f"[p.{c.page_number or 1}] {c.content}" for c in chunks)[:max_chars]
        return ToolResult(
            ok=True,
            summary=f"Read {len(content)} characters from '{doc.filename}'.",
            data={
                "document_id": doc.id,
                "filename": doc.filename,
                "file_type": doc.file_type,
                "page_count": doc.page_count,
                "row_count": doc.row_count,
                "columns": doc.columns_json,
                "content": content,
            },
        )


class DocumentSummarizeTool(BaseTool):
    name = "document_summarize"
    category = "document"
    description = "Extracts structural metrics and key passages from one or more uploaded documents."
    input_schema = {
        "type": "object",
        "properties": {"document_ids": {"type": "array", "items": {"type": "string"}}},
        "required": [],
    }
    output_schema = {"type": "object", "properties": {"documents": {"type": "array"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        doc_ids = inputs.get("document_ids") or []
        q = ctx.db.query(Document)
        if doc_ids:
            q = q.filter(Document.id.in_(doc_ids))
        docs = q.order_by(Document.created_at.desc()).limit(10).all()
        if not docs:
            return ToolResult(ok=True, summary="No documents currently indexed.", data={"documents": []})
        items = []
        for doc in docs:
            first_chunk = (
                ctx.db.query(DocumentChunk)
                .filter(DocumentChunk.document_id == doc.id)
                .order_by(DocumentChunk.chunk_index.asc())
                .first()
            )
            items.append({
                "id": doc.id,
                "filename": doc.filename,
                "file_type": doc.file_type,
                "size_bytes": doc.file_size_bytes,
                "page_count": doc.page_count,
                "row_count": doc.row_count,
                "columns": doc.columns_json,
                "chunk_count": doc.chunk_count,
                "index_method": doc.index_method,
                "preview": (first_chunk.content[:600] if first_chunk else ""),
            })
        return ToolResult(
            ok=True,
            summary=f"Summarized metadata and previews for {len(items)} document(s).",
            data={"documents": items},
        )


class ReportGeneratorTool(BaseTool):
    name = "report_generator"
    category = "document"
    description = "Generates and persists a downloadable PDF, DOCX, XLSX, CSV, Markdown, HTML, or JSON business report from real analysis results."
    input_schema = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "content": {"type": "string"},
            "format": {"type": "string"},
            "report_type": {"type": "string"},
            "key_findings": {"type": "array", "items": {"type": "string"}},
            "recommendations": {"type": "array", "items": {"type": "string"}},
            "document_id": {"type": "string"},
        },
        "required": ["title", "content"],
    }
    output_schema = {"type": "object", "properties": {"report_id": {"type": "string"}, "download_url": {"type": "string"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        from app.services.report_service import generate_business_report

        fmt = (inputs.get("format") or "markdown").lower()
        report = generate_business_report(
            db=ctx.db,
            title=str(inputs["title"]),
            summary=str(inputs["content"]),
            fmt=fmt,
            report_type=str(inputs.get("report_type") or "executive_summary"),
            key_findings=inputs.get("key_findings") if isinstance(inputs.get("key_findings"), list) else None,
            recommendations=inputs.get("recommendations") if isinstance(inputs.get("recommendations"), list) else None,
            table_rows=inputs.get("table_rows") if isinstance(inputs.get("table_rows"), list) else None,
            sources=inputs.get("sources") if isinstance(inputs.get("sources"), list) else None,
            workflow_id=ctx.workflow_id,
            document_id=inputs.get("document_id"),
        )
        return ToolResult(
            ok=True,
            summary=f"Generated {report.format.upper()} report '{report.title}' ({report.id}).",
            data={
                "report_id": report.id,
                "title": report.title,
                "format": report.format,
                "download_url": f"/api/tasks/reports/{report.id}/download",
            },
        )
