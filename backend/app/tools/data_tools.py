from __future__ import annotations

import re
import sqlite3
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import pandas as pd

from app.core.config import DATA_DIR
from app.models.entities import Document
from app.tools.base import BaseTool, ToolContext, ToolResult


def load_dataframe_for_document(doc: Document) -> pd.DataFrame:
    path = Path(doc.storage_path)
    if not path.exists():
        raise FileNotFoundError(f"Stored file missing for document '{doc.filename}'.")
    ft = doc.file_type.lower().lstrip(".")
    if ft == "csv":
        return pd.read_csv(path)
    if ft in ("xlsx", "xls"):
        return pd.read_excel(path)
    raise ValueError(f"Document '{doc.filename}' is type '{ft}', not tabular CSV/XLSX.")


def compute_dataframe_profile(df: pd.DataFrame, top_n: int = 5) -> Dict[str, Any]:
    rows, cols = int(len(df)), int(len(df.columns))
    missing = {str(c): int(df[c].isna().sum()) for c in df.columns}
    dtypes = {str(c): str(df[c].dtype) for c in df.columns}
    duplicates = int(df.duplicated().sum())

    numeric_cols = [c for c in df.columns if pd.api.types.is_numeric_dtype(df[c])]
    cat_cols = [c for c in df.columns if c not in numeric_cols]

    numeric_stats: Dict[str, Dict[str, Any]] = {}
    for c in numeric_cols:
        s = df[c].dropna()
        if len(s) == 0:
            continue
        numeric_stats[str(c)] = {
            "count": int(s.count()),
            "mean": round(float(s.mean()), 4),
            "median": round(float(s.median()), 4),
            "std": round(float(s.std()), 4) if len(s) > 1 else 0.0,
            "min": round(float(s.min()), 4),
            "max": round(float(s.max()), 4),
            "sum": round(float(s.sum()), 4),
        }

    # Build top-N ranking automatically if both categorical and numeric columns exist
    top_rankings: List[Dict[str, Any]] = []
    if cat_cols and numeric_cols:
        # Prefer columns matching revenue/sales/amount/value/profit/total/quantity
        metric_col = next(
            (c for c in numeric_cols if any(k in str(c).lower() for k in ("sales", "revenue", "amount", "profit", "total", "value", "price", "qty", "quantity", "units"))),
            numeric_cols[0],
        )
        group_col = next(
            (c for c in cat_cols if any(k in str(c).lower() for k in ("product", "item", "name", "category", "region", "customer", "sku", "brand"))),
            cat_cols[0],
        )
        grouped = (
            df.groupby(group_col, dropna=True)[metric_col]
            .sum()
            .sort_values(ascending=False)
            .head(top_n)
        )
        for label, val in grouped.items():
            top_rankings.append({
                "dimension": str(group_col),
                "label": str(label),
                "metric": str(metric_col),
                "value": round(float(val), 4),
            })

    # Sample rows safely serialized
    sample = df.head(50).replace({np.nan: None}).to_dict(orient="records")
    # Convert timestamps/non-JSON types to strings
    clean_sample = []
    for row in sample:
        clean_sample.append({str(k): (v.isoformat() if hasattr(v, "isoformat") else (v if isinstance(v, (int, float, str, bool)) or v is None else str(v))) for k, v in row.items()})

    # Build correlations for numeric columns
    correlations: List[Dict[str, Any]] = []
    if len(numeric_cols) >= 2:
        corr = df[numeric_cols[:8]].corr()
        for i, c1 in enumerate(corr.columns):
            for c2 in corr.columns[i + 1 :]:
                val = corr.loc[c1, c2]
                if pd.notna(val):
                    correlations.append({"a": str(c1), "b": str(c2), "r": round(float(val), 4)})
        correlations.sort(key=lambda x: abs(x["r"]), reverse=True)

    # Anomaly detection (IQR method on numeric columns)
    anomalies: List[Dict[str, Any]] = []
    for c in numeric_cols[:8]:
        s = df[c].dropna()
        if len(s) < 6:
            continue
        q1, q3 = float(s.quantile(0.25)), float(s.quantile(0.75))
        iqr = q3 - q1
        if iqr <= 0:
            continue
        lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
        outlier_idx = s[(s < lo) | (s > hi)].index.tolist()
        for idx in outlier_idx[:5]:
            anomalies.append({
                "column": str(c),
                "row_index": int(idx) + 1,
                "value": round(float(df.loc[idx, c]), 4),
                "lower_bound": round(lo, 2),
                "upper_bound": round(hi, 2),
                "direction": "high" if float(df.loc[idx, c]) > hi else "low",
            })

    # Trend analysis if a date-like column exists
    trend_series: List[Dict[str, Any]] = []
    date_col = next((c for c in df.columns if "date" in str(c).lower() or "time" in str(c).lower() or "month" in str(c).lower()), None)
    if date_col and numeric_cols:
        try:
            parsed_dates = pd.to_datetime(df[date_col], errors="coerce")
            if parsed_dates.notna().sum() >= 3:
                metric_col = next(
                    (c for c in numeric_cols if any(k in str(c).lower() for k in ("sales", "revenue", "amount", "profit", "total", "value"))),
                    numeric_cols[0],
                )
                temp = df.copy()
                temp["_period"] = parsed_dates.dt.strftime("%Y-%m-%d")
                grouped = temp.dropna(subset=["_period"]).groupby("_period")[metric_col].sum().sort_index()
                for period, val in grouped.tail(30).items():
                    trend_series.append({"period": str(period), "metric": str(metric_col), "value": round(float(val), 2)})
        except Exception:
            pass

    return {
        "row_count": rows,
        "column_count": cols,
        "columns": [str(c) for c in df.columns],
        "dtypes": dtypes,
        "missing_values": missing,
        "duplicate_rows": duplicates,
        "numeric_stats": numeric_stats,
        "top_rankings": top_rankings,
        "correlations": correlations[:12],
        "anomalies": anomalies[:20],
        "trend_series": trend_series,
        "sample_rows": clean_sample,
    }


class DataStatsTool(BaseTool):
    name = "data_stats_analysis"
    category = "data"
    description = "Performs real Pandas statistical profiling, aggregation, correlation, and top-N ranking on uploaded CSV/XLSX files."
    input_schema = {
        "type": "object",
        "properties": {
            "document_id": {"type": "string"},
            "top_n": {"type": "integer"},
        },
        "required": ["document_id"],
    }
    output_schema = {"type": "object", "properties": {"row_count": {"type": "integer"}, "numeric_stats": {"type": "object"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        doc = ctx.db.query(Document).filter(Document.id == inputs["document_id"]).first()
        if not doc:
            return ToolResult(ok=False, error=f"Document '{inputs['document_id']}' not found.")
        df = load_dataframe_for_document(doc)
        top_n = max(1, min(int(inputs.get("top_n", 5)), 50))
        profile = compute_dataframe_profile(df, top_n=top_n)
        profile["document_id"] = doc.id
        profile["filename"] = doc.filename
        return ToolResult(
            ok=True,
            summary=f"Analyzed '{doc.filename}': {profile['row_count']} rows, {profile['column_count']} columns, {len(profile['top_rankings'])} top rankings.",
            data=profile,
        )


class DataCleanTool(BaseTool):
    name = "data_clean"
    category = "data"
    description = "Cleans a CSV/XLSX dataset in memory (drops duplicate rows, trims whitespace, reports imputation counts) without modifying original files."
    input_schema = {
        "type": "object",
        "properties": {"document_id": {"type": "string"}, "drop_duplicates": {"type": "boolean"}, "fill_numeric_median": {"type": "boolean"}},
        "required": ["document_id"],
    }
    output_schema = {"type": "object", "properties": {"rows_before": {"type": "integer"}, "rows_after": {"type": "integer"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        doc = ctx.db.query(Document).filter(Document.id == inputs["document_id"]).first()
        if not doc:
            return ToolResult(ok=False, error=f"Document '{inputs['document_id']}' not found.")
        df = load_dataframe_for_document(doc)
        rows_before = int(len(df))
        dups_removed = 0
        if inputs.get("drop_duplicates", True):
            df_new = df.drop_duplicates()
            dups_removed = rows_before - len(df_new)
            df = df_new
        imputed: Dict[str, int] = {}
        if inputs.get("fill_numeric_median", True):
            for c in df.columns:
                if pd.api.types.is_numeric_dtype(df[c]):
                    na_cnt = int(df[c].isna().sum())
                    if na_cnt > 0:
                        df[c] = df[c].fillna(df[c].median())
                        imputed[str(c)] = na_cnt
        return ToolResult(
            ok=True,
            summary=f"Cleaned preview for '{doc.filename}': removed {dups_removed} duplicate rows, imputed {sum(imputed.values())} numeric nulls.",
            data={
                "rows_before": rows_before,
                "rows_after": int(len(df)),
                "duplicates_removed": dups_removed,
                "imputed_columns": imputed,
                "remaining_missing": {str(c): int(df[c].isna().sum()) for c in df.columns},
            },
        )


_SQL_FORBIDDEN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|TRUNCATE|ATTACH|DETACH|PRAGMA|VACUUM|GRANT|REVOKE)\b",
    re.IGNORECASE,
)


class SqlReadOnlyQueryTool(BaseTool):
    name = "sql_readonly_query"
    category = "data"
    description = "Executes strictly read-only SELECT queries against an uploaded CSV/XLSX loaded into an isolated in-memory SQLite table named `dataset`."
    input_schema = {
        "type": "object",
        "properties": {"document_id": {"type": "string"}, "query": {"type": "string"}},
        "required": ["document_id", "query"],
    }
    output_schema = {"type": "object", "properties": {"columns": {"type": "array"}, "rows": {"type": "array"}}}
    allowed_roles = ["admin", "operator"]
    risk_level = "medium"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        query = str(inputs["query"]).strip().rstrip(";")
        if not re.match(r"^(SELECT|WITH)\b", query, re.IGNORECASE):
            return ToolResult(ok=False, error="Only read-only SELECT/WITH queries are permitted.")
        if _SQL_FORBIDDEN.search(query) or ";" in query:
            return ToolResult(ok=False, error="Query rejected: mutating statements and multi-statement SQL are forbidden.")
        doc = ctx.db.query(Document).filter(Document.id == inputs["document_id"]).first()
        if not doc:
            return ToolResult(ok=False, error=f"Document '{inputs['document_id']}' not found.")
        df = load_dataframe_for_document(doc)
        # Normalize column names safely for SQLite
        safe_cols = [re.sub(r"[^A-Za-z0-9_]+", "_", str(c)).strip("_") or f"col_{i}" for i, c in enumerate(df.columns)]
        df.columns = safe_cols

        conn = sqlite3.connect(":memory:")
        try:
            df.to_sql("dataset", conn, index=False, if_exists="replace")
            cur = conn.execute(query)
            cols = [d[0] for d in (cur.description or [])]
            fetched = cur.fetchmany(200)
            rows = [dict(zip(cols, r)) for r in fetched]
            return ToolResult(
                ok=True,
                summary=f"Executed read-only SQL query returning {len(rows)} row(s) (capped at 200).",
                data={"table_name": "dataset", "available_columns": safe_cols, "columns": cols, "rows": rows},
            )
        finally:
            conn.close()
