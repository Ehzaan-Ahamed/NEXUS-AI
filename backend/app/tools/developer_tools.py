from __future__ import annotations

import ast
import io
import math
import re
import statistics
from contextlib import redirect_stdout
from typing import Any, Dict

from app.tools.base import BaseTool, ToolContext, ToolResult


class CodeAnalysisTool(BaseTool):
    name = "code_analysis"
    category = "developer"
    description = "Performs static AST analysis on Python source code (syntax check, functions, classes, imports, risky calls)."
    input_schema = {
        "type": "object",
        "properties": {"code": {"type": "string"}},
        "required": ["code"],
    }
    output_schema = {"type": "object", "properties": {"valid_syntax": {"type": "boolean"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        code = str(inputs["code"])
        try:
            tree = ast.parse(code)
        except SyntaxError as exc:
            return ToolResult(
                ok=True,
                summary=f"Syntax error on line {exc.lineno}: {exc.msg}.",
                data={"valid_syntax": False, "error": exc.msg, "lineno": exc.lineno},
            )
        functions = [n.name for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
        classes = [n.name for n in ast.walk(tree) if isinstance(n, ast.ClassDef)]
        imports = []
        risky_calls = []
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imports.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.append(node.module)
            elif isinstance(node, ast.Call):
                if isinstance(node.func, ast.Name) and node.func.id in ("eval", "exec", "compile", "__import__", "open"):
                    risky_calls.append(node.func.id)
                elif isinstance(node.func, ast.Attribute) and node.func.attr in ("system", "popen", "rmtree"):
                    risky_calls.append(node.func.attr)
        return ToolResult(
            ok=True,
            summary=f"Valid Python syntax: {len(functions)} function(s), {len(classes)} class(es), {len(risky_calls)} risky call(s).",
            data={
                "valid_syntax": True,
                "lines": len(code.splitlines()),
                "functions": functions,
                "classes": classes,
                "imports": sorted(set(imports)),
                "risky_calls": sorted(set(risky_calls)),
            },
        )


_FORBIDDEN_NAMES = {
    "open", "exec", "eval", "compile", "__import__", "input", "breakpoint",
    "globals", "locals", "vars", "getattr", "setattr", "delattr", "memoryview",
    "os", "sys", "subprocess", "socket", "shutil", "pathlib", "urllib", "requests", "httpx",
}


class RestrictedPythonTool(BaseTool):
    name = "python_restricted_exec"
    category = "developer"
    description = "Executes pure computational Python snippets inside a strict AST-allowlisted sandbox (no imports, file I/O, or network)."
    input_schema = {
        "type": "object",
        "properties": {"code": {"type": "string"}},
        "required": ["code"],
    }
    output_schema = {"type": "object", "properties": {"stdout": {"type": "string"}, "result": {"type": "string"}}}
    allowed_roles = ["admin", "operator"]
    risk_level = "medium"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        code = str(inputs["code"])
        if len(code) > 6000:
            return ToolResult(ok=False, error="Code exceeds maximum allowed sandbox length (6000 chars).")
        try:
            tree = ast.parse(code, mode="exec")
        except SyntaxError as exc:
            return ToolResult(ok=False, error=f"Syntax error at line {exc.lineno}: {exc.msg}")

        for node in ast.walk(tree):
            if isinstance(node, (ast.Import, ast.ImportFrom, ast.Global, ast.Nonlocal, ast.Lambda)):
                return ToolResult(ok=False, error=f"Sandbox blocked disallowed syntax: {type(node).__name__}.")
            if isinstance(node, ast.Name) and (node.id in _FORBIDDEN_NAMES or node.id.startswith("__")):
                return ToolResult(ok=False, error=f"Sandbox blocked forbidden identifier: '{node.id}'.")
            if isinstance(node, ast.Attribute) and node.attr.startswith("_"):
                return ToolResult(ok=False, error=f"Sandbox blocked dunder/private attribute access: '{node.attr}'.")

        safe_builtins = {
            "abs": abs, "all": all, "any": any, "bool": bool, "dict": dict,
            "enumerate": enumerate, "float": float, "int": int, "len": len,
            "list": list, "max": max, "min": min, "pow": pow, "print": print,
            "range": range, "round": round, "set": set, "sorted": sorted,
            "str": str, "sum": sum, "tuple": tuple, "zip": zip,
        }
        sandbox_globals: Dict[str, Any] = {"__builtins__": safe_builtins, "math": math, "statistics": statistics}
        sandbox_locals: Dict[str, Any] = {}
        buf = io.StringIO()
        try:
            with redirect_stdout(buf):
                exec(compile(tree, "<nexus_sandbox>", "exec"), sandbox_globals, sandbox_locals)
        except Exception as exc:
            return ToolResult(ok=False, error=f"Sandbox runtime error: {type(exc).__name__}: {exc}")

        out = buf.getvalue()[:8000]
        serializable_vars = {
            k: repr(v)[:500]
            for k, v in sandbox_locals.items()
            if not k.startswith("_")
        }
        return ToolResult(
            ok=True,
            summary=f"Executed restricted Python snippet ({len(out)} stdout chars, {len(serializable_vars)} variable(s)).",
            data={"stdout": out, "variables": serializable_vars},
        )


class LogAnalysisTool(BaseTool):
    name = "log_analysis"
    category = "developer"
    description = "Parses application logs to count severities, extract unique errors, and highlight stack traces."
    input_schema = {
        "type": "object",
        "properties": {"logs": {"type": "string"}},
        "required": ["logs"],
    }
    output_schema = {"type": "object", "properties": {"counts": {"type": "object"}, "errors": {"type": "array"}}}
    risk_level = "low"

    async def execute(self, inputs: Dict[str, Any], ctx: ToolContext) -> ToolResult:
        lines = str(inputs["logs"]).splitlines()
        counts = {"ERROR": 0, "WARN": 0, "INFO": 0, "DEBUG": 0, "CRITICAL": 0}
        errors = []
        for line in lines:
            up = line.upper()
            for lvl in counts:
                if re.search(rf"\b{lvl}\b", up):
                    counts[lvl] += 1
                    if lvl in ("ERROR", "CRITICAL") and len(errors) < 25:
                        errors.append(line.strip()[:300])
                    break
        return ToolResult(
            ok=True,
            summary=f"Analyzed {len(lines)} log line(s): {counts['ERROR'] + counts['CRITICAL']} error/critical entries.",
            data={"line_count": len(lines), "counts": counts, "sample_errors": errors},
        )
