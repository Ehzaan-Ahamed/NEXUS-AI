from __future__ import annotations

import pandas as pd
import pytest

from app.rag.chunker import chunk_segments
from app.tools.data_tools import compute_dataframe_profile
from app.tools.document_tools import extract_document_content


def test_chunk_segments_preserves_page_numbers():
    segments = [
        {"page_number": 1, "content": "Alpha " * 300},
        {"page_number": 2, "content": "Beta " * 120},
    ]
    chunks = chunk_segments(segments, chunk_size=500, overlap=80)
    assert len(chunks) >= 4
    assert chunks[0]["page_number"] == 1
    assert any(c["page_number"] == 2 for c in chunks)


def test_real_dataframe_profile_top_n_and_stats():
    df = pd.DataFrame({
        "Product": ["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Alpha"],
        "Sales": [100, 500, 300, 200, 400, 150],
        "Units": [2, 10, 6, 4, 8, 3],
    })
    prof = compute_dataframe_profile(df, top_n=5)
    assert prof["row_count"] == 6
    assert prof["column_count"] == 3
    assert prof["numeric_stats"]["Sales"]["sum"] == 1650.0
    assert prof["top_rankings"][0]["label"] == "Beta"
    assert prof["top_rankings"][0]["value"] == 500.0
    assert len(prof["top_rankings"]) == 5


def test_csv_and_txt_extraction(tmp_path):
    csv_file = tmp_path / "sales.csv"
    csv_file.write_text("product,revenue\nWidget,1200\nGadget,800\n", encoding="utf-8")
    segs, meta = extract_document_content(csv_file, "csv")
    assert meta["row_count"] == 2
    assert meta["columns"] == ["product", "revenue"]
    assert "Widget" in segs[0]["content"]

    txt_file = tmp_path / "notes.txt"
    txt_file.write_text("Enterprise AI architecture notes.", encoding="utf-8")
    t_segs, t_meta = extract_document_content(txt_file, "txt")
    assert t_meta["page_count"] == 1
    assert "Enterprise AI" in t_segs[0]["content"]
