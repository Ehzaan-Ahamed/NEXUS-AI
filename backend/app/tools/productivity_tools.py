from __future__ import annotations

import smtplib
import uuid
from email.message import EmailMessage
from typing import Any, Dict

from app.llm.registry import get_smtp_config
from app.models.entities import TaskItem
from app.tools.base import BaseTool, ToolContext, ToolResult


class TaskCreateTool(BaseTool):
    name = "task_create"
    category = "productivity"
    description = "Creates a persistent task item in the NEXUS Workspace task tracker."
    input_schema = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "description": {"type": "string"},
            "priority": {"type": "string"},
            "due_date": {"type": "string"},
        },
        "required": ["title"],
    }
    output_schema = {"type": "object", "properties": {"task_id": {"type": "string"}}}
    allowed_roles = ["admin", "operator"]
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        task_id = f"tsk_{uuid.uuid4().hex[:10]}"
        item = TaskItem(
            id=task_id,
            title=str(inputs["title"])[:255],
            description=str(inputs.get("description") or ""),
            priority=str(inputs.get("priority") or "medium"),
            due_date=inputs.get("due_date"),
            workflow_id=ctx.workflow_id,
        )
        ctx.db.add(item)
        ctx.db.commit()
        return ToolResult(
            ok=True,
            summary=f"Created task '{item.title}' ({task_id}).",
            data={"task_id": task_id, "title": item.title, "priority": item.priority, "status": item.status},
        )


class EmailDraftTool(BaseTool):
    name = "email_draft"
    category = "productivity"
    description = "Prepares a structured email draft for human review. Never sends automatically."
    input_schema = {
        "type": "object",
        "properties": {
            "to": {"type": "string"},
            "subject": {"type": "string"},
            "body": {"type": "string"},
        },
        "required": ["subject", "body"],
    }
    output_schema = {"type": "object", "properties": {"draft": {"type": "object"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        draft = {
            "to": str(inputs.get("to") or "[recipient required before sending]"),
            "subject": str(inputs["subject"]),
            "body": str(inputs["body"]),
            "status": "draft_ready_for_approval",
        }
        return ToolResult(
            ok=True,
            summary=f"Prepared email draft: '{draft['subject']}'. Human approval required before sending.",
            data={"draft": draft},
        )


class EmailSendTool(BaseTool):
    name = "email_send"
    category = "productivity"
    description = "Sends an email through the configured SMTP gateway. ALWAYS requires human approval."
    input_schema = {
        "type": "object",
        "properties": {
            "to": {"type": "string"},
            "subject": {"type": "string"},
            "body": {"type": "string"},
        },
        "required": ["to", "subject", "body"],
    }
    output_schema = {"type": "object", "properties": {"sent": {"type": "boolean"}}}
    allowed_roles = ["admin", "operator"]
    risk_level = "high"
    requires_approval = True

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        smtp_cfg = get_smtp_config(ctx.db)
        if not smtp_cfg["configured"]:
            return ToolResult(
                ok=False,
                error="SMTP email gateway is not configured. Configure SMTP credentials in Connection Centre or .env before sending emails.",
                data={"sent": False, "configured": False},
            )
        msg = EmailMessage()
        msg["From"] = smtp_cfg["from_email"]
        msg["To"] = str(inputs["to"])
        msg["Subject"] = str(inputs["subject"])
        msg.set_content(str(inputs["body"]))

        with smtplib.SMTP(smtp_cfg["host"], smtp_cfg["port"], timeout=20) as server:
            if smtp_cfg["use_tls"]:
                server.starttls()
            server.login(smtp_cfg["username"], smtp_cfg["password"])
            server.send_message(msg)

        return ToolResult(
            ok=True,
            summary=f"Sent approved email to {inputs['to']} via {smtp_cfg['host']}.",
            data={"sent": True, "to": inputs["to"], "subject": inputs["subject"]},
        )


class CalendarEventExportTool(BaseTool):
    name = "calendar_event_export"
    category = "productivity"
    description = "Creates a valid iCalendar (.ics) event payload from structured meeting details."
    input_schema = {
        "type": "object",
        "properties": {
            "title": {"type": "string"},
            "start_utc": {"type": "string"},
            "end_utc": {"type": "string"},
            "description": {"type": "string"},
        },
        "required": ["title", "start_utc", "end_utc"],
    }
    output_schema = {"type": "object", "properties": {"ics": {"type": "string"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        uid = f"{uuid.uuid4().hex}@nexus-ai.local"
        s = str(inputs["start_utc"]).replace("-", "").replace(":", "").split(".")[0]
        e = str(inputs["end_utc"]).replace("-", "").replace(":", "").split(".")[0]
        if not s.endswith("Z"):
            s += "Z"
        if not e.endswith("Z"):
            e += "Z"
        ics = "\r\n".join([
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//NEXUS AI//Workspace//EN",
            "BEGIN:VEVENT",
            f"UID:{uid}",
            f"DTSTART:{s}",
            f"DTEND:{e}",
            f"SUMMARY:{inputs['title']}",
            f"DESCRIPTION:{inputs.get('description', '')}",
            "END:VEVENT",
            "END:VCALENDAR",
        ])
        return ToolResult(ok=True, summary=f"Generated calendar event '{inputs['title']}'.", data={"ics": ics})
