from __future__ import annotations

import json
import time
from typing import AsyncIterator, List

from app.llm.base import (
    ConnectionState,
    ConnectionTestResult,
    LLMMessage,
    LLMProvider,
    LLMResponse,
    LLMStreamChunk,
)


class DevEchoProvider(LLMProvider):
    """Explicitly labelled development/testing adapter.

    DISABLED by default (requires NEXUS_ENABLE_DEV_ECHO=true).
    Never reports itself as a real LLM, never fabricates token counts,
    and clearly prefixes every response with [DEV_MODE_NO_LLM].
    """

    provider_id = "dev_echo"
    display_name = "Dev Test Echo (No LLM)"
    env_var_name = "NEXUS_ENABLE_DEV_ECHO"
    supported_models = ["dev-pipeline-echo-v1"]
    is_dev_mode = True

    def is_configured(self) -> bool:
        return True

    async def generate(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> LLMResponse:
        t0 = time.perf_counter()
        last_user = next((m.content for m in reversed(messages) if m.role == "user"), "")
        if json_mode:
            payload = {
                "dev_mode": True,
                "note": "No live LLM connected; structural dev-test plan generated solely for pipeline testing.",
                "steps": [
                    {
                        "step_key": "step_docs",
                        "agent_name": "document_agent",
                        "title": "Inspect Attached Documents",
                        "description": "Retrieve real content from any attached files.",
                        "tool_name": "document_summarize",
                        "depends_on": [],
                        "requires_approval": False,
                    },
                    {
                        "step_key": "step_verify",
                        "agent_name": "verifier",
                        "title": "Validate Pipeline Output",
                        "description": "Verify collected tool outputs against the request.",
                        "tool_name": None,
                        "depends_on": ["step_docs"],
                        "requires_approval": False,
                    },
                ],
            }
            content = json.dumps(payload)
        else:
            content = (
                "[DEV_MODE_NO_LLM] This output is from the explicitly enabled development test adapter, "
                "NOT a real AI model. Configure OPENAI_API_KEY, GEMINI_API_KEY, or ANTHROPIC_API_KEY "
                f"in Connection Centre for live LLM reasoning.\n\nEchoed input preview: {last_user[:300]}"
            )
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)
        return LLMResponse(
            content=content,
            provider=self.provider_id,
            model=self.model,
            latency_ms=latency_ms,
            usage=None,  # NEVER fabricate token counts
            is_dev_mode=True,
        )

    async def stream(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> AsyncIterator[LLMStreamChunk]:
        resp = await self.generate(messages, temperature=temperature, max_tokens=max_tokens)
        yield LLMStreamChunk(delta=resp.content, done=True, usage=None, model=self.model)

    async def test_connection(self) -> ConnectionTestResult:
        return ConnectionTestResult(
            provider=self.provider_id,
            model=self.model,
            state=ConnectionState.NOT_CONFIGURED,
            ok=False,
            error="Dev Test Echo is NOT a live LLM provider. Configure a real API key to establish a connected status.",
            env_var_hint="OPENAI_API_KEY / GEMINI_API_KEY / ANTHROPIC_API_KEY",
            is_dev_mode=True,
        )
