from __future__ import annotations

from typing import Any, Dict

import httpx

from app.llm.registry import get_tavily_key
from app.models.entities import ResearchSource
from app.tools.base import BaseTool, ToolContext, ToolResult


class WebSearchTool(BaseTool):
    name = "web_search"
    category = "research"
    description = "Performs real web research via Tavily Search API and records verified source URLs."
    input_schema = {
        "type": "object",
        "properties": {"query": {"type": "string"}, "max_results": {"type": "integer"}},
        "required": ["query"],
    }
    output_schema = {"type": "object", "properties": {"results": {"type": "array"}, "configured": {"type": "boolean"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        api_key, _ = get_tavily_key(ctx.db)
        if not api_key:
            return ToolResult(
                ok=False,
                error="Web search is not configured. Set TAVILY_API_KEY in .env or Connection Centre to enable live web research.",
                data={"configured": False, "results": []},
            )
        query = str(inputs["query"])
        max_results = max(1, min(int(inputs.get("max_results", 5)), 10))
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                "https://api.tavily.com/search",
                json={
                    "api_key": api_key,
                    "query": query,
                    "max_results": max_results,
                    "search_depth": "basic",
                    "include_answer": False,
                },
            )
        if resp.status_code == 401:
            return ToolResult(ok=False, error="Tavily API authentication failed. Verify TAVILY_API_KEY.")
        if resp.status_code == 429:
            return ToolResult(ok=False, error="Tavily API rate limit exceeded.")
        if resp.status_code >= 400:
            return ToolResult(ok=False, error=f"Tavily API returned HTTP {resp.status_code}.")

        data = resp.json()
        raw_results = data.get("results", []) or []
        results = []
        for item in raw_results:
            title = str(item.get("title") or "Untitled source")
            url = str(item.get("url") or "")
            snippet = str(item.get("content") or "")[:600]
            if url:
                ctx.db.add(
                    ResearchSource(
                        workflow_id=ctx.workflow_id,
                        query=query,
                        title=title,
                        url=url,
                        snippet=snippet,
                        verified_provider="tavily",
                    )
                )
            results.append({"title": title, "url": url, "snippet": snippet, "score": item.get("score")})
        ctx.db.commit()
        return ToolResult(
            ok=True,
            summary=f"Retrieved {len(results)} verified web source(s) via Tavily for '{query}'.",
            data={"configured": True, "provider": "tavily", "query": query, "results": results},
        )
