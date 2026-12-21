from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.agents.memory_agent import retrieve_relevant_memory, store_task_memory
from app.agents.planner import create_execution_plan
from app.agents.verifier import run_verification
from app.core.database import get_session_factory
from app.core.logging import get_logger, sanitize_obj
from app.core.security import inspect_prompt_injection
from app.llm.base import LLMError, LLMMessage, LLMProvider, TokenUsage
from app.llm.registry import build_provider
from app.models.entities import ApprovalRequest, Document, EmailRecord, Workflow, WorkflowStep
from app.rag.store import retrieve_relevant_chunks
from app.services.audit_service import log_llm_request, record_security_audit
from app.services.event_bus import event_bus
from app.tools.base import ToolContext
from app.tools.registry import get_tool_registry


logger = get_logger(__name__)


def _sum_usage(acc: Dict[str, Optional[int]], usage: Optional[TokenUsage]) -> None:
    if not usage:
        return
    for field_name, attr in (
        ("prompt", "prompt_tokens"),
        ("completion", "completion_tokens"),
        ("total", "total_tokens"),
    ):
        val = getattr(usage, attr, None)
        if val is not None:
            acc[field_name] = (acc[field_name] or 0) + int(val)


def _doc_summaries(db: Session, doc_ids: List[str]) -> List[Dict[str, Any]]:
    if not doc_ids:
        return []
    docs = db.query(Document).filter(Document.id.in_(doc_ids)).all()
    return [
        {
            "id": d.id,
            "filename": d.filename,
            "file_type": d.file_type,
            "page_count": d.page_count,
            "row_count": d.row_count,
            "columns": d.columns_json,
            "chunk_count": d.chunk_count,
            "index_method": d.index_method,
        }
        for d in docs
    ]


async def _run_step(
    db: Session,
    workflow: Workflow,
    step: WorkflowStep,
    provider: LLMProvider,
    user_role: str,
    user_id: Optional[int],
    user_email: Optional[str],
    prior_outputs: Dict[str, Any],
    attached_docs: List[Dict[str, Any]],
    approved_step_keys: set,
    usage_acc: Dict[str, Optional[int]],
    latencies: List[float],
) -> str:
    """Execute one workflow step. Returns 'completed' | 'awaiting_approval' | 'failed' | 'cancelled'."""
    if event_bus.is_cancelled(workflow.id):
        step.status = "cancelled"
        db.commit()
        return "cancelled"

    # Approval checkpoint BEFORE running sensitive actions
    if step.requires_approval and step.step_key not in approved_step_keys:
        step.status = "awaiting_approval"
        db.commit()
        existing = (
            db.query(ApprovalRequest)
            .filter(
                ApprovalRequest.workflow_id == workflow.id,
                ApprovalRequest.step_key == step.step_key,
                ApprovalRequest.status == "pending",
            )
            .first()
        )
        if not existing:
            approval = ApprovalRequest(
                id=f"apr_{uuid.uuid4().hex[:10]}",
                workflow_id=workflow.id,
                step_key=step.step_key,
                action_type=step.tool_name or "sensitive_step",
                title=f"Approve: {step.title}",
                description=step.description or f"Agent '{step.agent_name}' requests approval to execute '{step.tool_name or step.title}'.",
                risk_level="high" if step.tool_name == "email_send" else "medium",
                requested_by_agent=step.agent_name,
                payload=sanitize_obj({"tool_name": step.tool_name, "inputs": step.input_data or {}}),
                status="pending",
            )
            db.add(approval)
            db.commit()
        await event_bus.publish(
            db,
            workflow.id,
            "approval_required",
            f"Human approval required before executing '{step.title}' ({step.tool_name or step.agent_name}).",
            agent_name=step.agent_name,
            step_key=step.step_key,
            level="warning",
            payload={"tool_name": step.tool_name},
        )
        return "awaiting_approval"

    step.status = "running"
    step.started_at = datetime.now(timezone.utc)
    db.commit()
    t0 = time.perf_counter()

    await event_bus.publish(
        db,
        workflow.id,
        "step_started",
        f"[{step.agent_name}] Started: {step.title}",
        agent_name=step.agent_name,
        step_key=step.step_key,
        payload={"tool_name": step.tool_name},
    )

    try:
        output: Dict[str, Any] = {}
        registry = get_tool_registry()
        ctx = ToolContext(
            db=db,
            user_id=user_id,
            user_email=user_email,
            user_role=user_role,
            workflow_id=workflow.id,
            agent_name=step.agent_name,
            approved=(step.step_key in approved_step_keys),
        )

        # ---- Verifier Agent ----
        if step.agent_name == "verifier":
            verification, resp = await run_verification(
                db,
                provider,
                workflow.id,
                workflow.instruction,
                list(prior_outputs.values()),
            )
            _sum_usage(usage_acc, resp.usage)
            latencies.append(resp.latency_ms)
            output = {"verification": verification, "summary": verification["confidence_note"]}

        # ---- Document Intelligence Agent ----
        elif step.agent_name == "document_agent":
            doc_ids = [d["id"] for d in attached_docs]
            if step.tool_name and registry.get(step.tool_name):
                inputs = dict(step.input_data or {})
                if step.tool_name == "document_read" and not inputs.get("document_id") and doc_ids:
                    inputs["document_id"] = doc_ids[0]
                if step.tool_name == "document_summarize" and not inputs.get("document_ids") and doc_ids:
                    inputs["document_ids"] = doc_ids
                tr = await registry.execute(step.tool_name, inputs, ctx)
                output["tool_result"] = {"ok": tr.ok, "summary": tr.summary, "data": tr.data, "error": tr.error}
            rag = await retrieve_relevant_chunks(db, workflow.instruction, document_ids=doc_ids or None, top_k=5)
            output["rag_retrieval"] = rag
            output["summary"] = (
                f"Retrieved {len(rag['chunks'])} passage(s) using {rag['retrieval_method']}."
                if rag["chunks"]
                else "No indexed document passages matched."
            )

        # ---- Research Agent ----
        elif step.agent_name == "researcher":
            query = str((step.input_data or {}).get("query") or workflow.instruction[:180])
            tr = await registry.execute("web_search", {"query": query, "max_results": 5}, ctx)
            output["tool_result"] = {"ok": tr.ok, "summary": tr.summary, "data": tr.data, "error": tr.error}
            if tr.ok:
                sources_txt = "\n".join(
                    f"- {r['title']} ({r['url']}): {r['snippet']}" for r in tr.data.get("results", [])
                )
                resp = await provider.generate(
                    [
                        LLMMessage(
                            role="system",
                            content=(
                                "You are the Research Agent. Summarize ONLY the retrieved web sources below. "
                                "Include source URLs inline and explicitly separate verified findings from assumptions."
                            ),
                        ),
                        LLMMessage(role="user", content=f"Research Goal: {workflow.instruction}\n\nSources:\n{sources_txt}"),
                    ],
                    temperature=0.2,
                    max_tokens=900,
                )
                log_llm_request(
                    db, resp.provider, resp.model, "success", resp.latency_ms, resp.usage,
                    workflow_id=workflow.id, agent_name="researcher", is_dev_mode=resp.is_dev_mode,
                )
                _sum_usage(usage_acc, resp.usage)
                latencies.append(resp.latency_ms)
                output["research_summary"] = resp.content
                output["summary"] = tr.summary
            else:
                output["summary"] = tr.error or "Web search unavailable."

        # ---- Data Agent (Real Pandas Analytics, Anomalies & Trends) ----
        elif step.agent_name == "data_agent":
            tabular = next((d for d in attached_docs if d["file_type"] in ("csv", "xlsx", "xls")), None)
            inputs = dict(step.input_data or {})
            if not inputs.get("document_id") and tabular:
                inputs["document_id"] = tabular["id"]
            tool_to_run = step.tool_name if (step.tool_name and registry.get(step.tool_name)) else "data_stats_analysis"
            if inputs.get("document_id"):
                tr = await registry.execute(tool_to_run, inputs, ctx)
                output["tool_result"] = {"ok": tr.ok, "summary": tr.summary, "data": tr.data, "error": tr.error}
                output["summary"] = tr.summary if tr.ok else (tr.error or "Data analysis failed.")
            else:
                output["summary"] = "No CSV/XLSX dataset attached for Data Agent analysis."

        # ---- Execution Agent ----
        else:
            if step.tool_name and registry.get(step.tool_name):
                inputs = dict(step.input_data or {})
                # Smart autofill of attached document_id for data tools
                if step.tool_name in ("data_stats_analysis", "data_clean", "sql_readonly_query") and not inputs.get("document_id"):
                    tabular = next((d for d in attached_docs if d["file_type"] in ("csv", "xlsx", "xls")), None)
                    if tabular:
                        inputs["document_id"] = tabular["id"]
                if step.tool_name == "report_generator" and not inputs.get("content"):
                    inputs["title"] = inputs.get("title") or f"NEXUS Report — {workflow.title}"
                    inputs["content"] = json.dumps(prior_outputs, indent=2, default=str)[:12000]
                if step.tool_name == "email_draft" and (not inputs.get("subject") or not inputs.get("body")):
                    draft_resp = await provider.generate(
                        [
                            LLMMessage(role="system", content="Draft a concise executive email based ONLY on the verified analysis provided. Return plain text body."),
                            LLMMessage(role="user", content=f"Request: {workflow.instruction}\n\nAnalysis:\n{json.dumps(prior_outputs, default=str)[:8000]}"),
                        ],
                        temperature=0.3,
                        max_tokens=600,
                    )
                    log_llm_request(
                        db, draft_resp.provider, draft_resp.model, "success", draft_resp.latency_ms, draft_resp.usage,
                        workflow_id=workflow.id, agent_name="executor", is_dev_mode=draft_resp.is_dev_mode,
                    )
                    _sum_usage(usage_acc, draft_resp.usage)
                    latencies.append(draft_resp.latency_ms)
                    inputs.setdefault("subject", f"Executive Summary: {workflow.title}")
                    inputs.setdefault("body", draft_resp.content)

                tr = await registry.execute(step.tool_name, inputs, ctx)
                if tr.requires_approval:
                    step.requires_approval = True
                    step.status = "awaiting_approval"
                    db.commit()
                    return "awaiting_approval"
                # Persist drafted emails into Email Centre ledger automatically
                if step.tool_name == "email_draft" and tr.ok and tr.data.get("draft"):
                    d_info = tr.data["draft"]
                    db.add(
                        EmailRecord(
                            id=f"eml_{uuid.uuid4().hex[:10]}",
                            workflow_id=workflow.id,
                            created_by_id=user_id,
                            recipient_email=str(d_info.get("to") or user_email or "recipient-pending@local"),
                            is_external_recipient=False,
                            subject=str(d_info.get("subject") or f"Draft: {workflow.title}"),
                            body=str(d_info.get("body") or ""),
                            status="draft",
                        )
                    )
                    db.commit()
                output["tool_result"] = {"ok": tr.ok, "summary": tr.summary, "data": tr.data, "error": tr.error}
                output["summary"] = tr.summary if tr.ok else (tr.error or "Tool execution failed.")
                if not tr.ok:
                    step.error_message = tr.error
            else:
                resp = await provider.generate(
                    [
                        LLMMessage(
                            role="system",
                            content=(
                                "You are the NEXUS AI Execution Agent. Complete the assigned step using ONLY "
                                "verified prior context. Never invent tool data or external results."
                            ),
                        ),
                        LLMMessage(
                            role="user",
                            content=(
                                f"Overall Request: {workflow.instruction}\n"
                                f"Step Task: {step.title} — {step.description}\n"
                                f"Prior Context:\n{json.dumps(prior_outputs, default=str)[:9000]}"
                            ),
                        ),
                    ],
                    temperature=0.2,
                    max_tokens=1200,
                )
                log_llm_request(
                    db, resp.provider, resp.model, "success", resp.latency_ms, resp.usage,
                    workflow_id=workflow.id, agent_name="executor", is_dev_mode=resp.is_dev_mode,
                )
                _sum_usage(usage_acc, resp.usage)
                latencies.append(resp.latency_ms)
                output["content"] = resp.content
                output["summary"] = resp.content[:240]

        dur = round((time.perf_counter() - t0) * 1000, 2)
        step.duration_ms = dur
        step.output_data = sanitize_obj(output)
        step.status = "completed"
        step.completed_at = datetime.now(timezone.utc)
        db.commit()
        prior_outputs[step.step_key] = output

        await event_bus.publish(
            db,
            workflow.id,
            "step_completed",
            f"[{step.agent_name}] Completed: {step.title} ({dur} ms)",
            agent_name=step.agent_name,
            step_key=step.step_key,
            payload={"summary": output.get("summary", ""), "duration_ms": dur, "tool_name": step.tool_name},
        )
        return "completed"

    except Exception as exc:
        dur = round((time.perf_counter() - t0) * 1000, 2)
        step.duration_ms = dur
        step.status = "failed"
        step.error_message = str(exc)
        step.completed_at = datetime.now(timezone.utc)
        db.commit()
        await event_bus.publish(
            db,
            workflow.id,
            "step_failed",
            f"[{step.agent_name}] Failed: {step.title} — {exc}",
            agent_name=step.agent_name,
            step_key=step.step_key,
            level="error",
        )
        return "failed"


async def execute_workflow_background(
    workflow_id: str,
    user_id: Optional[int] = None,
    user_email: Optional[str] = None,
    user_role: str = "admin",
    resume: bool = False,
) -> None:
    """Run (or resume after approval) an entire multi-agent workflow asynchronously."""
    SessionLocal = get_session_factory()
    db = SessionLocal()
    t_start = time.perf_counter()
    usage_acc: Dict[str, Optional[int]] = {"prompt": None, "completion": None, "total": None}
    latencies: List[float] = []

    try:
        workflow = db.query(Workflow).filter(Workflow.id == workflow_id).first()
        if not workflow:
            return

        event_bus.clear_cancel(workflow_id)
        if not resume:
            workflow.started_at = datetime.now(timezone.utc)
        workflow.status = "running" if resume else "planning"
        workflow.error_message = None
        db.commit()

        await event_bus.publish(
            db,
            workflow_id,
            "workflow_started" if not resume else "workflow_resumed",
            f"Orchestrator received instruction: {workflow.title}" if not resume else "Orchestrator resuming workflow after human approval.",
            agent_name="orchestrator",
        )

        # Prompt injection inspection
        inj = inspect_prompt_injection(workflow.instruction)
        if inj["flagged"]:
            record_security_audit(
                db,
                tool_name="prompt_injection_guard",
                action="inspect_instruction",
                status="success",
                risk_level=inj["risk"],
                user_id=user_id,
                user_email=user_email,
                user_role=user_role,
                workflow_id=workflow_id,
                agent_name="orchestrator",
                input_summary={"matches": inj["matches"]},
            )
            await event_bus.publish(
                db,
                workflow_id,
                "security_notice",
                f"Security guard detected potential prompt-injection pattern (risk: {inj['risk']}). RBAC and approvals remain strictly enforced.",
                agent_name="orchestrator",
                level="warning",
            )

        # Resolve real LLM provider (or explicitly allowed dev_echo)
        try:
            provider = build_provider(
                db,
                provider_id=workflow.provider,
                model_override=workflow.model,
                allow_dev_echo=workflow.is_dev_mode,
            )
        except LLMError as exc:
            workflow.status = "failed"
            workflow.error_message = exc.message
            workflow.completed_at = datetime.now(timezone.utc)
            db.commit()
            await event_bus.publish(db, workflow_id, "workflow_failed", exc.message, agent_name="orchestrator", level="error")
            return

        workflow.provider = provider.provider_id
        workflow.model = provider.model
        workflow.is_dev_mode = provider.is_dev_mode
        db.commit()

        attached_docs = _doc_summaries(db, workflow.attached_document_ids or [])

        # Gather approved step keys when resuming
        approved_rows = (
            db.query(ApprovalRequest)
            .filter(ApprovalRequest.workflow_id == workflow_id, ApprovalRequest.status == "approved")
            .all()
        )
        approved_step_keys = {r.step_key for r in approved_rows if r.step_key}

        if not resume:
            # 1) Memory Agent context retrieval
            mem_ctx = retrieve_relevant_memory(db, workflow.instruction)
            await event_bus.publish(
                db,
                workflow_id,
                "agent_status",
                f"[memory_agent] Retrieved {len(mem_ctx)} relevant memory item(s).",
                agent_name="memory_agent",
            )

            # 2) Planning Agent calls real LLM
            await event_bus.publish(
                db,
                workflow_id,
                "agent_status",
                f"[planner] Calling {provider.display_name} ({provider.model}) to build execution DAG...",
                agent_name="planner",
                payload={"provider": provider.provider_id, "model": provider.model, "is_dev_mode": provider.is_dev_mode},
            )
            try:
                plan, plan_resp = await create_execution_plan(
                    db, provider, workflow_id, workflow.instruction, attached_docs, mem_ctx
                )
            except LLMError as exc:
                log_llm_request(
                    db, provider.provider_id, provider.model, exc.state.value,
                    error_message=exc.message, workflow_id=workflow_id, agent_name="planner", is_dev_mode=provider.is_dev_mode,
                )
                workflow.status = "failed"
                workflow.error_message = exc.message
                workflow.completed_at = datetime.now(timezone.utc)
                db.commit()
                await event_bus.publish(db, workflow_id, "workflow_failed", exc.message, agent_name="planner", level="error")
                return

            _sum_usage(usage_acc, plan_resp.usage)
            latencies.append(plan_resp.latency_ms)
            workflow.plan_json = plan
            workflow.status = "running"

            # Remove any stale steps & persist plan steps
            db.query(WorkflowStep).filter(WorkflowStep.workflow_id == workflow_id).delete()
            for idx, s in enumerate(plan["steps"], start=1):
                db.add(
                    WorkflowStep(
                        workflow_id=workflow_id,
                        step_key=s["step_key"],
                        order_index=idx,
                        agent_name=s["agent_name"],
                        title=s["title"],
                        description=s["description"],
                        tool_name=s.get("tool_name"),
                        depends_on=s.get("depends_on") or [],
                        parallel_group=s.get("parallel_group"),
                        requires_approval=bool(s.get("requires_approval", False)),
                        input_data=s.get("tool_inputs") or {},
                        status="pending",
                    )
                )
            db.commit()

            await event_bus.publish(
                db,
                workflow_id,
                "plan_created",
                f"[planner] Generated {len(plan['steps'])}-step execution plan: {plan['goal']}",
                agent_name="planner",
                payload={"goal": plan["goal"], "step_count": len(plan["steps"]), "latency_ms": plan_resp.latency_ms},
            )

        # 3) Execute DAG steps honoring dependencies and parallel groups
        steps = (
            db.query(WorkflowStep)
            .filter(WorkflowStep.workflow_id == workflow_id)
            .order_by(WorkflowStep.order_index.asc())
            .all()
        )
        prior_outputs: Dict[str, Any] = {
            s.step_key: s.output_data for s in steps if s.status == "completed" and s.output_data
        }
        completed_keys = {s.step_key for s in steps if s.status == "completed"}

        paused_for_approval = False
        max_loops = len(steps) + 4
        for _ in range(max_loops):
            if event_bus.is_cancelled(workflow_id):
                workflow.status = "cancelled"
                workflow.completed_at = datetime.now(timezone.utc)
                db.commit()
                await event_bus.publish(db, workflow_id, "workflow_cancelled", "Workflow cancelled by user.", agent_name="orchestrator", level="warning")
                return

            pending = [s for s in steps if s.status in ("pending", "awaiting_approval")]
            if not pending:
                break

            ready = [
                s for s in pending
                if all(dep in completed_keys for dep in (s.depends_on or []))
            ]
            if not ready:
                # Fallback break for cyclic/failed dependency
                break

            # Run ready steps (approval steps run immediately to gate cleanly)
            for s in ready:
                res = await _run_step(
                    db, workflow, s, provider, user_role, user_id, user_email,
                    prior_outputs, attached_docs, approved_step_keys, usage_acc, latencies,
                )
                if res == "completed":
                    completed_keys.add(s.step_key)
                elif res == "awaiting_approval":
                    paused_for_approval = True
                elif res == "cancelled":
                    workflow.status = "cancelled"
                    workflow.completed_at = datetime.now(timezone.utc)
                    db.commit()
                    await event_bus.publish(db, workflow_id, "workflow_cancelled", "Workflow cancelled by user.", agent_name="orchestrator", level="warning")
                    return
            if paused_for_approval:
                workflow.status = "awaiting_approval"
                db.commit()
                return

        # 4) Orchestrator Final Synthesis with real token streaming!
        await event_bus.publish(
            db,
            workflow_id,
            "agent_status",
            f"[orchestrator] Streaming final executive synthesis from {provider.display_name} ({provider.model})...",
            agent_name="orchestrator",
        )
        synthesis_prompt = (
            f"USER REQUEST:\n{workflow.instruction}\n\n"
            f"EXECUTED STEP RESULTS (REAL DATA):\n{json.dumps(prior_outputs, indent=2, default=str)[:14000]}\n\n"
            "Write a clear, structured, honest final answer citing actual numbers, filenames, URLs, "
            "or draft outputs from the step results. Explicitly disclose any tools that were unconfigured "
            "or failed. Never fabricate facts, metrics, or sources."
        )

        final_chunks: List[str] = []
        synth_t0 = time.perf_counter()
        stream_usage: Optional[TokenUsage] = None
        try:
            async for chunk in provider.stream(
                [
                    LLMMessage(role="system", content="You are the NEXUS AI Orchestrator delivering the final verified response."),
                    LLMMessage(role="user", content=synthesis_prompt),
                ],
                temperature=0.25,
                max_tokens=1800,
            ):
                if event_bus.is_cancelled(workflow_id):
                    workflow.status = "cancelled"
                    workflow.completed_at = datetime.now(timezone.utc)
                    db.commit()
                    await event_bus.publish(db, workflow_id, "workflow_cancelled", "Workflow cancelled during synthesis.", agent_name="orchestrator", level="warning")
                    return
                if chunk.delta:
                    final_chunks.append(chunk.delta)
                    await event_bus.publish(
                        db,
                        workflow_id,
                        "llm_token",
                        chunk.delta,
                        agent_name="orchestrator",
                        persist=False,
                    )
                if chunk.usage:
                    stream_usage = chunk.usage
            synth_lat = round((time.perf_counter() - synth_t0) * 1000, 2)
            latencies.append(synth_lat)
            _sum_usage(usage_acc, stream_usage)
            log_llm_request(
                db, provider.provider_id, provider.model, "success", synth_lat, stream_usage,
                workflow_id=workflow_id, agent_name="orchestrator", is_dev_mode=provider.is_dev_mode,
            )
        except LLMError as exc:
            log_llm_request(
                db, provider.provider_id, provider.model, exc.state.value,
                error_message=exc.message, workflow_id=workflow_id, agent_name="orchestrator", is_dev_mode=provider.is_dev_mode,
            )
            workflow.status = "failed"
            workflow.error_message = exc.message
            workflow.completed_at = datetime.now(timezone.utc)
            db.commit()
            await event_bus.publish(db, workflow_id, "workflow_failed", exc.message, agent_name="orchestrator", level="error")
            return

        final_text = "".join(final_chunks)
        total_dur = round((time.perf_counter() - t_start) * 1000, 2)
        workflow.final_output = final_text
        workflow.status = "completed"
        workflow.duration_ms = total_dur
        workflow.provider_latency_ms = round(sum(latencies) / len(latencies), 2) if latencies else None
        workflow.total_prompt_tokens = usage_acc["prompt"]
        workflow.total_completion_tokens = usage_acc["completion"]
        workflow.total_tokens = usage_acc["total"]
        workflow.completed_at = datetime.now(timezone.utc)
        db.commit()

        # Persist summary into Memory Agent
        store_task_memory(
            db,
            workflow_id=workflow_id,
            title=workflow.title,
            summary=final_text[:2000],
            user_id=user_id,
            tags=["workflow", provider.provider_id],
        )

        await event_bus.publish(
            db,
            workflow_id,
            "workflow_completed",
            f"Workflow completed in {round(total_dur / 1000, 2)}s.",
            agent_name="orchestrator",
            payload={
                "duration_ms": total_dur,
                "provider_latency_ms": workflow.provider_latency_ms,
                "total_tokens": workflow.total_tokens,
                "is_dev_mode": workflow.is_dev_mode,
            },
        )
    except Exception as exc:
        logger.exception("Unhandled workflow execution error")
        try:
            wf = db.query(Workflow).filter(Workflow.id == workflow_id).first()
            if wf:
                wf.status = "failed"
                wf.error_message = f"{type(exc).__name__}: {exc}"
                wf.completed_at = datetime.now(timezone.utc)
                db.commit()
            await event_bus.publish(db, workflow_id, "workflow_failed", f"Unexpected error: {exc}", agent_name="orchestrator", level="error")
        except Exception:
            pass
    finally:
        db.close()
