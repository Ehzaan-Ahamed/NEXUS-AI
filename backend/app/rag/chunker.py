from __future__ import annotations

from typing import Dict, List


def chunk_segments(
    segments: List[Dict],
    chunk_size: int = 1100,
    overlap: int = 180,
) -> List[Dict]:
    """Split extracted document segments into overlapping chunks with page numbers."""
    chunks: List[Dict] = []
    chunk_idx = 0
    for seg in segments:
        page_num = seg.get("page_number")
        text = (seg.get("content") or "").strip()
        if not text:
            continue
        start = 0
        length = len(text)
        while start < length:
            end = min(start + chunk_size, length)
            if end < length:
                # Try breaking cleanly on newline or sentence boundary
                nl = text.rfind("\n", start + chunk_size // 2, end)
                sp = text.rfind(" ", start + chunk_size // 2, end)
                if nl > start:
                    end = nl
                elif sp > start:
                    end = sp
            piece = text[start:end].strip()
            if piece:
                chunks.append({
                    "chunk_index": chunk_idx,
                    "page_number": page_num,
                    "content": piece,
                    "token_estimate": max(1, len(piece) // 4),
                })
                chunk_idx += 1
            if end >= length:
                break
            start = max(end - overlap, start + 1)
    return chunks
