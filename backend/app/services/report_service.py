from __future__ import annotations

import csv
import html
import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.core.config import REPORT_DIR
from app.models.entities import Report


def _wrap_text(text: str, max_chars: int = 92) -> List[str]:
    out: List[str] = []
    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            out.append("")
            continue
        while len(line) > max_chars:
            cut = line.rfind(" ", 0, max_chars)
            if cut <= 20:
                cut = max_chars
            out.append(line[:cut])
            line = line[cut:].strip()
        out.append(line)
    return out


def generate_business_report(
    db: Session,
    title: str,
    summary: str,
    fmt: str = "markdown",
    report_type: str = "executive_summary",
    key_findings: Optional[List[str]] = None,
    recommendations: Optional[List[str]] = None,
    table_rows: Optional[List[Dict[str, Any]]] = None,
    sources: Optional[List[str]] = None,
    workflow_id: Optional[str] = None,
    document_id: Optional[str] = None,
) -> Report:
    """Generate a real persisted business report in PDF, DOCX, XLSX, CSV, HTML, JSON, or Markdown."""
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    report_id = f"rpt_{uuid.uuid4().hex[:10]}"
    fmt_clean = (fmt or "markdown").lower().strip(".")
    if fmt_clean == "md":
        fmt_clean = "markdown"
    if fmt_clean not in ("pdf", "docx", "xlsx", "csv", "markdown", "html", "json"):
        fmt_clean = "markdown"

    ext = "md" if fmt_clean == "markdown" else fmt_clean
    file_path = REPORT_DIR / f"{report_id}.{ext}"
    created_str = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    findings = [str(f) for f in (key_findings or [])]
    recs = [str(r) for r in (recommendations or [])]
    refs = [str(s) for s in (sources or [])]
    rows = table_rows or []

    # ---- Build canonical Markdown text ----
    md_lines = [
        f"# {title}",
        f"*Report Type:* {report_type.replace('_', ' ').title()}  |  *Generated:* {created_str}",
        "",
        "## Executive Summary",
        summary.strip(),
    ]
    if findings:
        md_lines += ["", "## Key Findings"] + [f"- {f}" for f in findings]
    if rows:
        cols = list(rows[0].keys())
        md_lines += ["", "## Calculations & Data Table", "| " + " | ".join(cols) + " |", "| " + " | ".join(["---"] * len(cols)) + " |"]
        for r in rows[:50]:
            md_lines.append("| " + " | ".join(str(r.get(c, "")) for c in cols) + " |")
    if recs:
        md_lines += ["", "## Recommendations"] + [f"- {r}" for r in recs]
    if refs:
        md_lines += ["", "## Source References"] + [f"- {s}" for s in refs]
    md_text = "\n".join(md_lines) + "\n"

    if fmt_clean == "markdown":
        file_path.write_text(md_text, encoding="utf-8")

    elif fmt_clean == "json":
        file_path.write_text(
            json.dumps(
                {
                    "id": report_id,
                    "title": title,
                    "report_type": report_type,
                    "created_at": created_str,
                    "summary": summary,
                    "key_findings": findings,
                    "table_rows": rows,
                    "recommendations": recs,
                    "sources": refs,
                },
                indent=2,
                default=str,
            ),
            encoding="utf-8",
        )

    elif fmt_clean == "html":
        file_path.write_text(
            "<!doctype html><html><head><meta charset='utf-8'/>"
            f"<title>{html.escape(title)}</title>"
            "<style>body{font-family:Inter,system-ui,sans-serif;max-width:920px;margin:2rem auto;padding:2rem;"
            "background:#070B1E;color:#E2E8F0;line-height:1.65}h1,h2{color:#22D3EE}pre{background:#0C122E;padding:1rem;border-radius:12px;overflow:auto}</style>"
            f"</head><body><pre>{html.escape(md_text)}</pre></body></html>",
            encoding="utf-8",
        )

    elif fmt_clean == "csv":
        with file_path.open("w", newline="", encoding="utf-8") as fh:
            if rows:
                cols = list(rows[0].keys())
                writer = csv.DictWriter(fh, fieldnames=cols)
                writer.writeheader()
                for r in rows:
                    writer.writerow({c: r.get(c, "") for c in cols})
            else:
                writer = csv.writer(fh)
                writer.writerow(["Section", "Content"])
                writer.writerow(["Title", title])
                writer.writerow(["Generated", created_str])
                writer.writerow(["Executive Summary", summary])
                for f in findings:
                    writer.writerow(["Key Finding", f])
                for r in recs:
                    writer.writerow(["Recommendation", r])

    elif fmt_clean == "xlsx":
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill

        wb = Workbook()
        ws = wb.active
        ws.title = "Executive Summary"
        hdr_fill = PatternFill(start_color="312E81", end_color="312E81", fill_type="solid")
        hdr_font = Font(color="FFFFFF", bold=True, size=12)

        ws.append(["NEXUS AI Business Report", title])
        ws["A1"].fill = hdr_fill
        ws["A1"].font = hdr_font
        ws["B1"].fill = hdr_fill
        ws["B1"].font = hdr_font
        ws.append(["Report Type", report_type.replace("_", " ").title()])
        ws.append(["Generated", created_str])
        ws.append(["Executive Summary", summary])
        for f in findings:
            ws.append(["Key Finding", f])
        for r in recs:
            ws.append(["Recommendation", r])
        for s in refs:
            ws.append(["Source", s])
        ws.column_dimensions["A"].width = 24
        ws.column_dimensions["B"].width = 90

        if rows:
            ws2 = wb.create_sheet(title="Data Table")
            cols = list(rows[0].keys())
            ws2.append(cols)
            for cell in ws2[1]:
                cell.fill = hdr_fill
                cell.font = Font(color="FFFFFF", bold=True)
            for r in rows:
                ws2.append([r.get(c, "") for c in cols])
        wb.save(str(file_path))

    elif fmt_clean == "docx":
        import docx

        doc = docx.Document()
        doc.add_heading(title, level=0)
        doc.add_paragraph(f"Report Type: {report_type.replace('_', ' ').title()}  |  Generated: {created_str}")
        doc.add_heading("Executive Summary", level=1)
        doc.add_paragraph(summary.strip())
        if findings:
            doc.add_heading("Key Findings", level=1)
            for f in findings:
                doc.add_paragraph(f, style="List Bullet")
        if rows:
            doc.add_heading("Calculations & Data Table", level=1)
            cols = list(rows[0].keys())
            tbl = doc.add_table(rows=1, cols=len(cols))
            for i, c in enumerate(cols):
                tbl.rows[0].cells[i].text = str(c)
            for r in rows[:50]:
                cells = tbl.add_row().cells
                for i, c in enumerate(cols):
                    cells[i].text = str(r.get(c, ""))
        if recs:
            doc.add_heading("Recommendations", level=1)
            for r in recs:
                doc.add_paragraph(r, style="List Bullet")
        if refs:
            doc.add_heading("Source References", level=1)
            for s in refs:
                doc.add_paragraph(s, style="List Bullet")
        doc.save(str(file_path))

    elif fmt_clean == "pdf":
        import pymupdf

        pdf = pymupdf.open()
        page = pdf.new_page(width=612, height=792)
        y = 56
        page.insert_text((48, y), title[:75], fontsize=15, fontname="hebo", color=(0.12, 0.14, 0.45))
        y += 16
        page.draw_line((48, y), (564, y), color=(0.35, 0.25, 0.85), width=1.4)
        y += 18
        page.insert_text((48, y), f"Type: {report_type.replace('_', ' ').title()} | Generated: {created_str}", fontsize=9, fontname="helv", color=(0.35, 0.4, 0.5))
        y += 22

        plain_lines = []
        plain_lines += ["EXECUTIVE SUMMARY"] + _wrap_text(summary)
        if findings:
            plain_lines += ["", "KEY FINDINGS"] + [l for f in findings for l in _wrap_text(f"- {f}")]
        if rows:
            cols = list(rows[0].keys())
            plain_lines += ["", "DATA TABLE"] + [" | ".join(cols)]
            for r in rows[:30]:
                plain_lines.append(" | ".join(str(r.get(c, "")) for c in cols)[:96])
        if recs:
            plain_lines += ["", "RECOMMENDATIONS"] + [l for r in recs for l in _wrap_text(f"- {r}")]
        if refs:
            plain_lines += ["", "SOURCE REFERENCES"] + [l for s in refs for l in _wrap_text(f"- {s}")]

        section_titles = {"EXECUTIVE SUMMARY", "KEY FINDINGS", "DATA TABLE", "RECOMMENDATIONS", "SOURCE REFERENCES"}
        for ln in plain_lines:
            if y > 745:
                page = pdf.new_page(width=612, height=792)
                y = 52
            if not ln:
                y += 8
                continue
            is_sec = ln in section_titles
            page.insert_text(
                (48, y),
                ln[:105],
                fontsize=11 if is_sec else 9.8,
                fontname="hebo" if is_sec else "helv",
                color=(0.28, 0.16, 0.65) if is_sec else (0.1, 0.12, 0.22),
            )
            y += 16 if is_sec else 13.5

        pdf.save(str(file_path))
        pdf.close()

    report = Report(
        id=report_id,
        workflow_id=workflow_id,
        document_id=document_id,
        title=title[:255],
        format=fmt_clean,
        file_path=str(file_path),
    )
    db.add(report)
    db.commit()
    db.refresh(report)
    return report
