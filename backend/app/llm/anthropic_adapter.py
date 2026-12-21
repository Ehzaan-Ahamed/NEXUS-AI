from __future__ import annotations

import time
from typing import AsyncIterator, List, Optional

from app.llm.base import (
    ConnectionState,
    ConnectionTestResult,
    LLMError,
    LLMMessage,
    LLMProvider,
    LLMResponse,
    LLMStreamChunk,
    TokenUsage,
)


class AnthropicProvider(LLMProvider):
    provider_id = "anthropic"
    display_name = "Anthropic Claude"
    env_var_name = "ANTHROPIC_API_KEY"
    supported_models = [
        "claude-sonnet-4-20250514",
        "claude-3-5-sonnet-20241022",
        "claude-3-5-haiku-20241022",
        "claude-3-opus-20240229",
    ]

    def _client(self):
        try:
            from anthropic import AsyncAnthropic
        except ImportError as exc:
            raise LLMError("Anthropic SDK (`anthropic`) is not installed.", ConnectionState.UNAVAILABLE) from exc
        if not self.is_configured():
            raise LLMError(
                f"Anthropic API key is missing. Set {self.env_var_name} or configure it in Connection Centre.",
                ConnectionState.NOT_CONFIGURED,
            )
        return AsyncAnthropic(
            api_key=self.api_key,
            timeout=self.timeout_seconds,
            max_retries=self.max_retries,
        )

    def _classify_error(self, exc: Exception) -> LLMError:
        msg = str(exc)
        status = getattr(exc, "status_code", None)
        name = type(exc).__name__
        if status == 401 or "AuthenticationError" in name:
            return LLMError(f"Anthropic authentication failed: verify your {self.env_var_name}.", ConnectionState.AUTH_FAILED, 401)
        if status == 429 or "RateLimitError" in name:
            return LLMError(f"Anthropic rate limit exceeded: {msg}", ConnectionState.RATE_LIMITED, 429)
        if "timeout" in name.lower():
            return LLMError(f"Anthropic request timed out after {self.timeout_seconds}s.", ConnectionState.UNAVAILABLE, 504)
        return LLMError(f"Anthropic provider error ({name}): {msg}", ConnectionState.UNAVAILABLE, status)

    async def generate(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> LLMResponse:
        client = self._client()
        sys_parts = [m.content for m in messages if m.role == "system"]
        convo = [{"role": m.role, "content": m.content} for m in messages if m.role != "system"]
        if not convo:
            convo = [{"role": "user", "content": "Hello"}]
        kwargs = {
            "model": self.model,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "messages": convo,
        }
        if sys_parts:
            kwargs["system"] = "\n\n".join(sys_parts)
        if json_mode:
            kwargs["system"] = (kwargs.get("system", "") + "\nReturn strictly valid JSON only.").strip()

        t0 = time.perf_counter()
        try:
            resp = await client.messages.create(**kwargs)
        except Exception as exc:
            raise self._classify_error(exc) from exc
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)

        usage: Optional[TokenUsage] = None
        if getattr(resp, "usage", None):
            inp = getattr(resp.usage, "input_tokens", None)
            outp = getattr(resp.usage, "output_tokens", None)
            tot = (inp + outp) if (inp is not None and outp is not None) else None
            usage = TokenUsage(prompt_tokens=inp, completion_tokens=outp, total_tokens=tot)
        content = "".join(block.text for block in resp.content if getattr(block, "type", "") == "text")
        return LLMResponse(
            content=content,
            provider=self.provider_id,
            model=resp.model or self.model,
            latency_ms=latency_ms,
            usage=usage,
            finish_reason=getattr(resp, "stop_reason", None),
            is_dev_mode=False,
            raw_metadata={"response_id": getattr(resp, "id", None)},
        )

    async def stream(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> AsyncIterator[LLMStreamChunk]:
        client = self._client()
        sys_parts = [m.content for m in messages if m.role == "system"]
        convo = [{"role": m.role, "content": m.content} for m in messages if m.role != "system"]
        kwargs = {
            "model": self.model,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "messages": convo or [{"role": "user", "content": "Hello"}],
        }
        if sys_parts:
            kwargs["system"] = "\n\n".join(sys_parts)
        try:
            async with client.messages.stream(**kwargs) as stream:
                async for text in stream.text_stream:
                    yield LLMStreamChunk(delta=text, done=False, model=self.model)
                final = await stream.get_final_message()
                usage = None
                if getattr(final, "usage", None):
                    inp = getattr(final.usage, "input_tokens", None)
                    outp = getattr(final.usage, "output_tokens", None)
                    tot = (inp + outp) if (inp is not None and outp is not None) else None
                    usage = TokenUsage(prompt_tokens=inp, completion_tokens=outp, total_tokens=tot)
                yield LLMStreamChunk(delta="", done=True, usage=usage, model=self.model)
        except Exception as exc:
            raise self._classify_error(exc) from exc

    async def test_connection(self) -> ConnectionTestResult:
        if not self.is_configured():
            return ConnectionTestResult(
                provider=self.provider_id,
                model=self.model,
                state=ConnectionState.NOT_CONFIGURED,
                ok=False,
                error=f"API key not configured. Add {self.env_var_name} in .env or Connection Centre.",
                env_var_hint=self.env_var_name,
            )
        try:
            resp = await self.generate(
                [LLMMessage(role="user", content="Reply with exactly: OK")],
                temperature=0.0,
                max_tokens=16,
            )
            return ConnectionTestResult(
                provider=self.provider_id,
                model=resp.model,
                state=ConnectionState.CONNECTED,
                ok=True,
                latency_ms=resp.latency_ms,
                usage=resp.usage,
                response_preview=resp.content.strip()[:80],
                env_var_hint=self.env_var_name,
            )
        except LLMError as exc:
            return ConnectionTestResult(
                provider=self.provider_id,
                model=self.model,
                state=exc.state,
                ok=False,
                error=exc.message,
                env_var_hint=self.env_var_name,
            )
