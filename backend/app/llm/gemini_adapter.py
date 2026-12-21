from __future__ import annotations

import asyncio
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


class GeminiProvider(LLMProvider):
    provider_id = "gemini"
    display_name = "Google Gemini"
    env_var_name = "GEMINI_API_KEY"
    supported_models = [
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.5-pro",
        "gemini-2.5-flash",
        "gemini-2.5-pro",
    ]

    def _client(self):
        try:
            from google import genai
        except ImportError as exc:
            raise LLMError("Google Gen AI SDK (`google-genai`) is not installed.", ConnectionState.UNAVAILABLE) from exc
        if not self.is_configured():
            raise LLMError(
                f"Gemini API key is missing. Set {self.env_var_name} or configure it in Connection Centre.",
                ConnectionState.NOT_CONFIGURED,
            )
        return genai.Client(api_key=self.api_key)

    def _classify_error(self, exc: Exception) -> LLMError:
        msg = str(exc)
        low = msg.lower()
        name = type(exc).__name__
        if any(k in low for k in ("api_key_invalid", "api key not valid", "unauthenticated", "401", "permission_denied", "403")):
            return LLMError(f"Gemini authentication failed: verify your {self.env_var_name}.", ConnectionState.AUTH_FAILED, 401)
        if any(k in low for k in ("resource_exhausted", "429", "quota", "rate limit")):
            return LLMError(f"Gemini rate limit or quota exceeded: {msg}", ConnectionState.RATE_LIMITED, 429)
        if "timeout" in low or "deadline" in low:
            return LLMError(f"Gemini request timed out after {self.timeout_seconds}s.", ConnectionState.UNAVAILABLE, 504)
        return LLMError(f"Gemini provider error ({name}): {msg}", ConnectionState.UNAVAILABLE)

    def _split_messages(self, messages: List[LLMMessage]):
        system_parts = [m.content for m in messages if m.role == "system"]
        convo = [f"{m.role.upper()}: {m.content}" for m in messages if m.role != "system"]
        return ("\n\n".join(system_parts) if system_parts else None), "\n\n".join(convo)

    async def generate(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
        json_mode: bool = False,
    ) -> LLMResponse:
        from google.genai import types

        client = self._client()
        sys_inst, prompt = self._split_messages(messages)
        config_kwargs = {
            "temperature": temperature,
            "max_output_tokens": max_tokens,
        }
        if sys_inst:
            config_kwargs["system_instruction"] = sys_inst
        if json_mode:
            config_kwargs["response_mime_type"] = "application/json"
        config = types.GenerateContentConfig(**config_kwargs)

        t0 = time.perf_counter()
        last_exc: Optional[Exception] = None
        resp = None
        attempts = max(1, self.max_retries + 1)
        for attempt in range(attempts):
            try:
                resp = await asyncio.wait_for(
                    asyncio.to_thread(
                        client.models.generate_content,
                        model=self.model,
                        contents=prompt,
                        config=config,
                    ),
                    timeout=self.timeout_seconds,
                )
                break
            except Exception as exc:
                last_exc = exc
                classified = self._classify_error(exc)
                if classified.state in (ConnectionState.RATE_LIMITED, ConnectionState.UNAVAILABLE) and attempt < attempts - 1:
                    await asyncio.sleep(0.8 * (2 ** attempt))
                    continue
                raise classified from exc
        if resp is None and last_exc is not None:
            raise self._classify_error(last_exc) from last_exc
        latency_ms = round((time.perf_counter() - t0) * 1000, 2)

        usage: Optional[TokenUsage] = None
        meta = getattr(resp, "usage_metadata", None)
        if meta is not None:
            usage = TokenUsage(
                prompt_tokens=getattr(meta, "prompt_token_count", None),
                completion_tokens=getattr(meta, "candidates_token_count", None),
                total_tokens=getattr(meta, "total_token_count", None),
            )
        text = getattr(resp, "text", None) or ""
        return LLMResponse(
            content=text,
            provider=self.provider_id,
            model=self.model,
            latency_ms=latency_ms,
            usage=usage,
            is_dev_mode=False,
        )

    async def stream(
        self,
        messages: List[LLMMessage],
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> AsyncIterator[LLMStreamChunk]:
        from google.genai import types

        client = self._client()
        sys_inst, prompt = self._split_messages(messages)
        config_kwargs = {
            "temperature": temperature,
            "max_output_tokens": max_tokens,
        }
        if sys_inst:
            config_kwargs["system_instruction"] = sys_inst
        config = types.GenerateContentConfig(**config_kwargs)

        def _fetch_chunks():
            return list(
                client.models.generate_content_stream(
                    model=self.model,
                    contents=prompt,
                    config=config,
                )
            )

        try:
            chunks = await asyncio.wait_for(asyncio.to_thread(_fetch_chunks), timeout=self.timeout_seconds)
            last_usage = None
            for chunk in chunks:
                txt = getattr(chunk, "text", None) or ""
                meta = getattr(chunk, "usage_metadata", None)
                if meta is not None:
                    last_usage = TokenUsage(
                        prompt_tokens=getattr(meta, "prompt_token_count", None),
                        completion_tokens=getattr(meta, "candidates_token_count", None),
                        total_tokens=getattr(meta, "total_token_count", None),
                    )
                if txt:
                    yield LLMStreamChunk(delta=txt, done=False, model=self.model)
            yield LLMStreamChunk(delta="", done=True, usage=last_usage, model=self.model)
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
