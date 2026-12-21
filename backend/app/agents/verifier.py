from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Tuple

from sqlalchemy.orm import Session

from app.llm.base import LLMMessage, LLMProvider, LLMResponse
from app.services.audit_service import log_llm_request


def _parse_json(raw: str) -> Dict[str, Any]:
    try:
        return json.loads((raw or "").strip())
    except Exception:
        m = re.search(r"\{[\s\S]*\}", raw or "")
        if m:
            try:
                return json.loads(m.group(0))
            except Exception:
                pass
    return {}


async def run_verification(
    db: Session,
    provider: LLMProvider,
    workflow_id: str,
    instruction: str,
    step_outputs: List[Dict[str, Any]],
) -> Tuple[Dict[str, Any], LLMResponse]:
    """Audit generated outputs & tool results against original instruction."""
    evidence = json.dumps(step_outputs, default=str)[:14000]
    system_prompt = (
        "You are the NEXUS AI Verification Agent. Audit whether the collected tool results and outputs "
        "genuinely satisfy the user instruction. Flag unsupported claims, failed tools, missing citations, "
        "or calculation mismatches. Do NOT invent missing data.\n"
        "Return STRICT JSON:\n"
        "{\n"
        '  "passed": true,\n'
        '  "confidence_note": "brief grounded justification",\n'
        '  "issues": [],\n'
        '  "verified_facts": [],\n'
        '  "needs_retry": false\n'
        "}"
    )
    user_prompt = (
        f"ORIGINAL INSTRUCTION:\n{instruction}\n\n"
        f"COLLECTED STEP OUTPUTS:\n{evidence}\n\n"
        "Verify now."
    )
    resp = await provider.generate(
        [
            LLMMessage(role="system", content=system_prompt),
            LLMMessage(role="user", content=user_prompt),
        ],
        temperature=0.0,
        max_tokens=900,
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
        agent_name="verifier",
        is_dev_mode=resp.is_dev_mode,
    )
    parsed = _parse_json(resp.content)
    return {
        "passed": bool(parsed.get("passed", True)),
        "confidence_note": str(parsed.get("confidence_note") or resp.content[:400]),
        "issues": parsed.get("issues") if isinstance(parsed.get("issues"), list) else [],
        "verified_facts": parsed.get("verified_facts") if isinstance(parsed.get("verified_facts"), list) else [],
        "needs_retry": bool(parsed.get("needs_retry", False)),
    }, resp
