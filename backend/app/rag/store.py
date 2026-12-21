from __future__ import annotations

import math
import re
from collections import Counter
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models.entities import Document, DocumentChunk
from app.rag.embeddings import cosine_similarity, generate_embeddings


_TOKEN_RE = re.compile(r"[A-Za-z0-9_]{2,}")


def _tokenize(text: str) -> List[str]:
    return [t.lower() for t in _TOKEN_RE.findall(text or "")]


def _lexical_scores(query: str, chunks: List[DocumentChunk]) -> List[float]:
    q_tokens = _tokenize(query)
    if not q_tokens or not chunks:
        return [0.0] * len(chunks)
    docs_tokens = [_tokenize(c.content) for c in chunks]
    n_docs = len(chunks)
    df: Counter = Counter()
    for dt in docs_tokens:
        for tok in set(dt):
            df[tok] += 1
    q_set = Counter(q_tokens)
    scores: List[float] = []
    for dt in docs_tokens:
        if not dt:
            scores.append(0.0)
            continue
        tf = Counter(dt)
        doc_len = len(dt)
        score = 0.0
        for tok, qf in q_set.items():
            if tf[tok] > 0:
                idf = math.log((n_docs + 1) / (df[tok] + 1)) + 1.0
                score += (tf[tok] / doc_len) * idf * qf
        scores.append(score)
    return scores


async def retrieve_relevant_chunks(
    db: Session,
    query: str,
    document_ids: Optional[List[str]] = None,
    top_k: int = 5,
) -> Dict[str, Any]:
    """Retrieve relevant chunks using real embeddings when available, else honest TF-IDF."""
    q = db.query(DocumentChunk, Document.filename).join(Document, Document.id == DocumentChunk.document_id)
    if document_ids:
        q = q.filter(DocumentChunk.document_id.in_(document_ids))
    rows = q.all()
    if not rows:
        return {"chunks": [], "retrieval_method": "none"}

    chunks = [r[0] for r in rows]
    filenames = {r[0].id: r[1] for r in rows}

    has_embeddings = all(bool(c.embedding_json) for c in chunks)
    retrieval_method = "lexical_tfidf"
    scores: List[float]

    if has_embeddings:
        q_vecs, method = await generate_embeddings(db, [query])
        if q_vecs and len(q_vecs) == 1 and len(q_vecs[0]) == len(chunks[0].embedding_json or []):
            scores = [cosine_similarity(q_vecs[0], c.embedding_json or []) for c in chunks]
            retrieval_method = method
        else:
            scores = _lexical_scores(query, chunks)
    else:
        scores = _lexical_scores(query, chunks)

    ranked = sorted(zip(chunks, scores), key=lambda x: x[1], reverse=True)
    # If all scores are 0, still return leading chunks as context fallback
    top = ranked[:top_k]
    results = []
    for chunk, score in top:
        results.append({
            "chunk_id": chunk.id,
            "document_id": chunk.document_id,
            "filename": filenames[chunk.id],
            "page_number": chunk.page_number,
            "chunk_index": chunk.chunk_index,
            "score": round(float(score), 4),
            "content": chunk.content,
            "embedding_provider": chunk.embedding_provider,
        })
    return {"chunks": results, "retrieval_method": retrieval_method}
