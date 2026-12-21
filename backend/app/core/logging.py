from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Any


SECRET_PATTERNS = [
    re.compile(r"(sk-[A-Za-z0-9\-_]{16,})"),
    re.compile(r"(sk-ant-[A-Za-z0-9\-_]{16,})"),
    re.compile(r"(AIza[A-Za-z0-9\-_]{20,})"),
    re.compile(r"(tvly-[A-Za-z0-9\-_]{12,})"),
    re.compile(r"(Bearer\s+[A-Za-z0-9\-_\.=]{16,})", re.IGNORECASE),
]


def redact_secrets(text: str) -> str:
    if not text:
        return text
    out = str(text)
    for pat in SECRET_PATTERNS:
        out = pat.sub("[REDACTED]", out)
    return out


def sanitize_obj(obj: Any) -> Any:
    if isinstance(obj, str):
        return redact_secrets(obj)
    if isinstance(obj, dict):
        sanitized = {}
        for k, v in obj.items():
            kl = str(k).lower()
            if any(tok in kl for tok in ("api_key", "apikey", "password", "secret", "token", "authorization")):
                if isinstance(v, str) and len(v) > 0:
                    sanitized[k] = "[REDACTED]"
                    continue
            sanitized[k] = sanitize_obj(v)
        return sanitized
    if isinstance(obj, list):
        return [sanitize_obj(i) for i in obj]
    return obj


class StructuredFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": redact_secrets(record.getMessage()),
        }
        if record.exc_info:
            payload["exception"] = redact_secrets(self.formatException(record.exc_info))
        return json.dumps(payload, ensure_ascii=False)


def configure_logging() -> None:
    root = logging.getLogger()
    if root.handlers:
        return
    handler = logging.StreamHandler()
    handler.setFormatter(StructuredFormatter())
    root.addHandler(handler)
    root.setLevel(logging.INFO)


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
