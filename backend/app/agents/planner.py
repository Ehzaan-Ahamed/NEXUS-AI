from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.llm.base import LLMMessage, LLMProvider, LLMResponse
from app.services.audit_service import log_llm_request
from app.tools.registry import get_tool_registry


VALID_AGENTS = {"researcher", "document_agent", "data_agent", "executor", "verifier"}


def _extract_json_block(raw: str) -> Optional[dict]:
    raw = (raw or "").strip()
    try:
        return json.loads(raw)
    except Exception:
        pass
    m = re.search(r"\{[\s\S]*\}", raw)
    if m:
        try:
            return json.loads(m.group(0))
        except Exception:
            pass
    return None


async def create_execution_plan(
    db: Session,
    provider: LLMProvider,
    workflow_id: str,
    instruction: str,
    attached_docs: List[Dict[str, Any]],
    memory_context: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], LLMResponse]:
    """Use the connected LLM to generate a structured DAG execution plan."""
    tools = get_tool_registry().list_tools()
    tool_catalog = "\n".join(
        f"- {t['name']} ({t['category']}, approval_required={t['requires_approval']}): {t['description']}"
        for t in tools
    )
    doc_catalog = (
        "\n".join(
            f"- id={d['id']} | name={d['filename']} | type={d['file_type']} | rows={d.get('row_count')} | cols={d.get('columns')}"
            for d in attached_docs
        )
        or "None attached."
    )
    mem_catalog = (
        "\n".join(f"- [{m['memory_type']}] {m['title']}: {m['content'][:160]}" for m in memory_context)
        or "None."
    )

    system_prompt = (
        "You are the NEXUS AI Planning Agent. Decompose the user instruction into a minimal, realistic, "
        "executable DAG plan using ONLY the provided agents and tools.\n"
        "Available agents: researcher, document_agent, data_agent, executor, verifier.\n"
        "Use data_agent for CSV/XLSX Pandas statistics, anomaly detection, trends, and read-only SQL.\n"
        "Always include a final 'verifier' step depending on all prior execution steps.\n"
        "Sensitive external actions like 'email_send' MUST set requires_approval=true.\n"
        "Never fabricate document IDs or tool results. Use attached document IDs verbatim when available.\n"
        "Output STRICT JSON matching:\n"
        "{\n"
        '  "goal": "short summary of intended outcome",\n'
        '  "reasoning": "brief explanation of plan strategy",\n'
        '  "steps": [\n'
        "    {\n"
        '      "step_key": "step_1",\n'
        '      "agent_name": "document_agent|researcher|executor|verifier",\n'
        '      "title": "Human readable step title",\n'
        '      "description": "What this step accomplishes",\n'
        '      "tool_name": "exact_tool_name_or_null",\n'
        '      "tool_inputs": {},\n'
        '      "depends_on": [],\n'
        '      "parallel_group": null,\n'
        '      "requires_approval": false\n'
        "    }\n"
        "  ]\n"
        "}"
    )
    user_prompt = (
        f"USER INSTRUCTION:\n{instruction}\n\n"
        f"ATTACHED DOCUMENTS:\n{doc_catalog}\n\n"
        f"RELEVANT MEMORY:\n{mem_catalog}\n\n"
        f"AVAILABLE TOOLS:\n{tool_catalog}\n\n"
        "Create the execution plan JSON now."
    )

    resp = await provider.generate(
        [
            LLMMessage(role="system", content=system_prompt),
            LLMMessage(role="user", content=user_prompt),
        ],
        temperature=0.1,
        max_tokens=1600,
        json_mode=True,
    )
    log_llm_request(
        db,
        provider=resp.provider,
        model=resp.model,
        status="success",
        latency_ms=resp.latency_ms,
        usage=resp.usage,
        workflow_id=workflow_id,
        agent_name="planner",
        is_dev_mode=resp.is_dev_mode,
    )

    parsed = _extract_json_block(resp.content) or {}
    raw_steps = parsed.get("steps") or []
    allowed_tools = {t["name"] for t in tools}

    cleaned_steps: List[Dict[str, Any]] = []
    seen_keys = set()
    for idx, s in enumerate(raw_steps[:8], start=1):
        key = str(s.get("step_key") or f"step_{idx}")
        if key in seen_keys:
            key = f"{key}_{idx}"
        seen_keys.add(key)
        agent = str(s.get("agent_name") or "executor")
        if agent not in VALID_AGENTS:
            agent = "executor"
        tool_name = s.get("tool_name")
        if tool_name and tool_name not in allowed_tools:
            tool_name = None
        req_approval = bool(s.get("requires_approval", False))
        if tool_name == "email_send":
            req_approval = True
        cleaned_steps.append({
            "step_key": key,
            "agent_name": agent,
            "title": str(s.get("title") or f"Step {idx}")[:200],
            "description": str(s.get("description") or "")[:1000],
            "tool_name": tool_name,
            "tool_inputs": s.get("tool_inputs") if isinstance(s.get("tool_inputs"), dict) else {},
            "depends_on": [str(d) for d in (s.get("depends_on") or []) if str(d) in seen_keys],
            "parallel_group": str(s["parallel_group"]) if s.get("parallel_group") else None,
            "requires_approval": req_approval,
        })

    if not cleaned_steps:
        # Honest minimal plan strictly relying on attached files + LLM verification
        if attached_docs:
            cleaned_steps.append({
                "step_key": "step_docs",
                "agent_name": "document_agent",
                "title": "Analyze Attached Documents",
                "description": "Retrieve grounded passages from attached files.",
                "tool_name": "document_summarize",
                "tool_inputs": {"document_ids": [d["id"] for d in attached_docs]},
                "depends_on": [],
                "parallel_group": None,
                "requires_approval": False,
            })
        cleaned_steps.append({
            "step_key": "step_execute",
            "agent_name": "executor",
            "title": "Synthesize Task Response",
            "description": "Execute core reasoning for the user instruction.",
            "tool_name": None,
            "tool_inputs": {},
            "depends_on": [s["step_key"] for s in cleaned_steps],
            "parallel_group": None,
            "requires_approval": False,
        })
        cleaned_steps.append({
            "step_key": "step_verify",
            "agent_name": "verifier",
            "title": "Verify Accuracy & Completeness",
            "description": "Audit findings against original instruction and tool outputs.",
            "tool_name": None,
            "tool_inputs": {},
            "depends_on": [s["step_key"] for s in cleaned_steps],
            "parallel_group": None,
            "requires_approval": False,
        })

    plan = {
        "goal": str(parsed.get("goal") or instruction[:200]),
        "reasoning": str(parsed.get("reasoning") or "Structured multi-agent plan generated by Planning Agent."),
        "steps": cleaned_steps,
    }
    return plan, resp
