from __future__ import annotations

from typing import Dict, List


AGENT_REGISTRY: List[Dict] = [
    {
        "name": "orchestrator",
        "display_name": "Orchestrator Agent",
        "role": "Command & Workflow Coordinator",
        "color": "#7C3AED",
        "description": "Receives user instructions, coordinates all specialised agents, enforces dependencies, retries, cancellation, human approvals, and synthesizes the final response.",
        "capabilities": ["task_routing", "dag_scheduling", "parallel_dispatch", "retry_control", "approval_gating", "final_synthesis"],
        "connections": ["planner", "researcher", "executor", "document_agent", "verifier", "memory_agent"],
    },
    {
        "name": "planner",
        "display_name": "Planning Agent",
        "role": "LLM Strategic Decomposer",
        "color": "#06B6D4",
        "description": "Uses the connected LLM to transform natural-language instructions into structured DAG execution plans with tool assignments, dependencies, parallel groups, and human approval checkpoints.",
        "capabilities": ["structured_planning", "tool_selection", "dependency_analysis", "approval_detection"],
        "connections": ["orchestrator", "executor", "researcher", "document_agent"],
    },
    {
        "name": "researcher",
        "display_name": "Research Agent",
        "role": "Live Web Intelligence Analyst",
        "color": "#14B8A6",
        "description": "Executes real web searches via configured search APIs (Tavily), records verified source URLs, separates verified evidence from assumptions, and summarizes findings.",
        "capabilities": ["web_search", "source_verification", "citation_tracking", "evidence_synthesis"],
        "connections": ["orchestrator", "verifier"],
    },
    {
        "name": "document_agent",
        "display_name": "Document Intelligence Agent",
        "role": "Multi-Document RAG Specialist",
        "color": "#4F46E5",
        "description": "Reads PDF, DOCX, TXT, CSV, and XLSX files, retrieves grounded passages with page metadata using embeddings (or clearly labelled lexical TF-IDF), and prevents fabricated claims.",
        "capabilities": ["pdf_extraction", "docx_parsing", "tabular_preview", "rag_retrieval", "page_citations"],
        "connections": ["orchestrator", "executor", "verifier"],
    },
    {
        "name": "executor",
        "display_name": "Execution Agent",
        "role": "Permission-Aware Tool Operator",
        "color": "#E879F9",
        "description": "Runs authorised tools under strict RBAC and schema validation: report generation (PDF/DOCX/XLSX/CSV/MD), email drafting & approved sending, AST analysis, restricted Python, and task creation.",
        "capabilities": ["report_generation", "email_drafting", "restricted_python", "task_creation", "code_analysis"],
        "connections": ["orchestrator", "verifier"],
    },
    {
        "name": "data_agent",
        "display_name": "Data Agent",
        "role": "Pandas Analytics & Anomaly Specialist",
        "color": "#38BDF8",
        "description": "Executes real Pandas calculations on uploaded CSV/XLSX datasets: profiling, top-N leaderboards, IQR anomaly detection, time-series trends, cleaning previews, and read-only SQL queries.",
        "capabilities": ["pandas_analysis", "anomaly_detection", "trend_analysis", "data_cleaning", "safe_sql"],
        "connections": ["orchestrator", "executor", "verifier"],
    },
    {
        "name": "verifier",
        "display_name": "Verification Agent",
        "role": "Quality, Fact & Calculation Auditor",
        "color": "#F59E0B",
        "description": "Cross-checks generated outputs against raw tool results and the original instruction, flags unsupported claims or calculation mismatches, and requests retries when needed.",
        "capabilities": ["calculation_validation", "hallucination_check", "requirement_coverage", "retry_recommendation"],
        "connections": ["orchestrator", "memory_agent"],
    },
    {
        "name": "memory_agent",
        "display_name": "Memory Agent",
        "role": "Context & Long-Term Knowledge Curator",
        "color": "#10B981",
        "description": "Retrieves relevant conversation and task context prior to planning, persists completed task summaries, and manages user-approved long-term workspace preferences.",
        "capabilities": ["context_retrieval", "task_memory", "preference_storage", "searchable_vault"],
        "connections": ["orchestrator", "planner"],
    },
]

AGENT_MAP = {a["name"]: a for a in AGENT_REGISTRY}
