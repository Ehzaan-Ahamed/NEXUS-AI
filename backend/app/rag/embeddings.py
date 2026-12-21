from __future__ import annotations

import asyncio
import math
from typing import List, Optional, Tuple

from sqlalchemy.orm import Session

from app.llm.registry import get_api_key_for_provider


async def generate_embeddings(db: Session, texts: List[str]) -> Tuple[Optional[List[List[float]]], str]:
    """Generate real embeddings when OpenAI or Gemini API keys are configured.

    Returns (vectors_or_None, index_method). When no embedding key is available,
    returns (None, 'lexical_tfidf') so the platform never fabricates embeddings.
    """
    if not texts:
        return [], "lexical_tfidf"

    # Try OpenAI embeddings if key configured
    openai_key, _ = get_api_key_for_provider(db, "openai")
    if openai_key:
        try:
            from openai import AsyncOpenAI
            client = AsyncOpenAI(api_key=openai_key, timeout=30)
            resp = await client.embeddings.create(model="text-embedding-3-small", input=texts)
            return [item.embedding for item in resp.data], "openai_embedding"
        except Exception:
            pass

    # Try Gemini embeddings if key configured
    gemini_key, _ = get_api_key_for_provider(db, "gemini")
    if gemini_key:
        try:
            from google import genai
            client = genai.Client(api_key=gemini_key)

            def _embed():
                out = []
                for t in texts:
                    r = client.models.embed_content(model="text-embedding-004", contents=t)
                    emb = getattr(r, "embeddings", None)
                    if emb and len(emb) > 0:
                        out.append(list(emb[0].values))
                    else:
                        return None
                return out

            vecs = await asyncio.wait_for(asyncio.to_thread(_embed), timeout=30)
            if vecs is not None:
                return vecs, "gemini_embedding"
        except Exception:
            pass

    return None, "lexical_tfidf"


def cosine_similarity(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)
