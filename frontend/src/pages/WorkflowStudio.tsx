import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { GitBranch, ArrowRight, ShieldAlert, RotateCcw, StopCircle, Wrench } from 'lucide-react';
import { apiFetch, formatMs, relativeTime } from '../lib/api';
import { WorkflowItem, WorkflowStep, WorkflowTemplateItem } from '../types/nexus';
import { EmptyState, PageHeader, StatusPill } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

interface Props {
  initialWorkflowId: string | null;
}

export const WorkflowStudio: React.FC<Props> = ({ initialWorkflowId }) => {
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplateItem[]>([]);
  const [selected, setSelected] = useState<WorkflowItem | null>(null);
  const [selectedStep, setSelectedStep] = useState<WorkflowStep | null>(null);

  const loadList = async () => {
    const [res, tplRes] = await Promise.all([
      apiFetch<{ workflows: WorkflowItem[] }>('/api/workflows?limit=40'),
      apiFetch<{ templates: WorkflowTemplateItem[] }>('/api/templates'),
    ]);
    setWorkflows(res.workflows);
    setTemplates(tplRes.templates);
    const targetId = initialWorkflowId || selected?.id || res.workflows[0]?.id;
    if (targetId) {
      const detail = await apiFetch<WorkflowItem>(`/api/workflows/${targetId}`);
      setSelected(detail);
      if (detail.steps && detail.steps.length > 0) setSelectedStep(detail.steps[0]);
    }
  };

  useEffect(() => {
    loadList();
  }, [initialWorkflowId]);

  const openWorkflow = async (id: string) => {
    const detail = await apiFetch<WorkflowItem>(`/api/workflows/${id}`);
    setSelected(detail);
    setSelectedStep(detail.steps?.[0] || null);
  };

  const handleRetry = async () => {
    if (!selected) return;
    await apiFetch(`/api/workflows/${selected.id}/retry`, { method: 'POST' });
    setTimeout(() => openWorkflow(selected.id), 800);
  };

  const handleCancel = async () => {
    if (!selected) return;
    await apiFetch(`/api/workflows/${selected.id}/cancel`, { method: 'POST' });
    openWorkflow(selected.id);
  };

  const runTemplate = async (tpl: WorkflowTemplateItem) => {
    const wf = await apiFetch<WorkflowItem>('/api/workflows', {
      method: 'POST',
      body: JSON.stringify({ title: tpl.name, instruction: tpl.instruction_template }),
    });
    await loadList();
    openWorkflow(wf.id);
  };

  return (
    <div>
      <PageHeader
        eyebrow="DAG Orchestration Engine"
        title="Workflow Studio"
        subtitle="Inspect real multi-agent execution plans, step dependencies, tool bindings, human approval gates, and measured durations."
      />

      {templates.length > 0 && (
        <div className="mb-6">
          <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-300 mb-2">
            Enterprise Workflow Templates
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {templates.map((tpl) => (
              <div key={tpl.id} className="glass-panel rounded-2xl p-4 flex flex-col border border-white/10">
                <div className="text-xs font-bold text-white">{tpl.name}</div>
                <p className="text-[11px] text-slate-400 mt-1 flex-1 line-clamp-2">{tpl.description}</p>
                <div className="flex items-center justify-between gap-2 mt-3">
                  <span className="text-[10px] font-mono uppercase text-violet-300">{tpl.category}</span>
                  <button
                    onClick={() => runTemplate(tpl)}
                    className="px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/35 text-[11px] text-cyan-200 hover:bg-cyan-500/30"
                  >
                    Launch
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {workflows.length === 0 ? (
        <EmptyState
          icon={<GitBranch className="w-6 h-6" />}
          title="No Workflows Executed Yet"
          description="Launch a mission from the Command Centre to visualize its live Planning Agent DAG, tool calls, and verification steps here."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-4 gap-6">
          {/* History column */}
          <div className="glass-panel rounded-2xl p-4 space-y-2 max-h-[640px] overflow-y-auto">
            <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 px-1 mb-2">
              Workflow History ({workflows.length})
            </div>
            {workflows.map((wf) => (
              <button
                key={wf.id}
                onClick={() => openWorkflow(wf.id)}
                className={`w-full text-left rounded-xl p-3 border transition ${
                  selected?.id === wf.id
                    ? 'bg-violet-500/20 border-violet-400/50'
                    : 'bg-navy-950/50 border-white/5 hover:border-white/20'
                }`}
              >
                <div className="text-xs font-semibold text-white line-clamp-1">{wf.title}</div>
                <div className="flex items-center justify-between gap-2 mt-2">
                  <StatusPill status={wf.status} />
                  <span className="text-[10px] font-mono text-slate-400">{relativeTime(wf.created_at)}</span>
                </div>
              </button>
            ))}
          </div>

          {/* Visual DAG Node Flow + Inspector */}
          <div className="xl:col-span-3 space-y-5">
            {selected && (
              <>
                <div className="glass-panel-glow rounded-3xl p-5">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="font-display text-lg font-bold text-white">{selected.title}</h2>
                        <StatusPill status={selected.status} />
                        {selected.is_dev_mode && (
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 border border-rose-400/40">
                            DEV ECHO
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-1 font-mono">
                        {selected.id} · {selected.provider || '—'} / {selected.model || '—'} · Duration: {formatMs(selected.duration_ms)} · Tokens:{' '}
                        {selected.total_tokens !== null ? selected.total_tokens : 'Not reported'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {['queued', 'planning', 'running', 'awaiting_approval'].includes(selected.status) && (
                        <button onClick={handleCancel} className="px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200 flex items-center gap-1.5">
                          <StopCircle className="w-3.5 h-3.5" /> Cancel
                        </button>
                      )}
                      <button onClick={handleRetry} className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-xs text-cyan-200 flex items-center gap-1.5">
                        <RotateCcw className="w-3.5 h-3.5" /> Re-run
                      </button>
                    </div>
                  </div>

                  {/* Visual Nodes */}
                  {selected.steps && selected.steps.length > 0 ? (
                    <div className="flex items-stretch gap-3 overflow-x-auto pb-2 pt-1">
                      {selected.steps.map((step, i) => (
                        <React.Fragment key={step.id}>
                          <motion.button
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: 1, scale: 1 }}
                            transition={{ delay: i * 0.05 }}
                            onClick={() => setSelectedStep(step)}
                            className={`min-w-[215px] max-w-[235px] text-left rounded-2xl p-4 border transition shrink-0 ${
                              selectedStep?.id === step.id
                                ? 'bg-indigo-500/25 border-cyan-400/70 shadow-cyan'
                                : 'bg-navy-950/70 border-white/10 hover:border-violet-400/45'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <span className="text-[10px] font-mono uppercase text-cyan-300">{step.agent_name}</span>
                              <StatusPill status={step.status} />
                            </div>
                            <div className="font-display text-sm font-semibold text-white line-clamp-2">{step.title}</div>
                            <div className="flex items-center gap-2 mt-3 flex-wrap">
                              {step.tool_name && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/30">
                                  <Wrench className="w-2.5 h-2.5" /> {step.tool_name}
                                </span>
                              )}
                              {step.requires_approval && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 border border-amber-400/35">
                                  <ShieldAlert className="w-2.5 h-2.5" /> Approval
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 mt-2">
                              {step.depends_on?.length ? `Deps: ${step.depends_on.join(', ')}` : 'Root node'} · {formatMs(step.duration_ms)}
                            </div>
                          </motion.button>
                          {i < selected.steps!.length - 1 && (
                            <div className="flex items-center text-cyan-400/60 shrink-0">
                              <ArrowRight className="w-5 h-5" />
                            </div>
                          )}
                        </React.Fragment>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-navy-950/60 border border-dashed border-slate-700 p-6 text-xs text-slate-400">
                      {selected.error_message || 'No execution steps generated yet.'}
                    </div>
                  )}
                </div>

                {/* Step Inspector */}
                {selectedStep && (
                  <div className="glass-panel rounded-2xl p-5">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <h3 className="font-display text-base font-semibold text-white">
                        Step Inspector · {selectedStep.title}
                      </h3>
                      <StatusPill status={selectedStep.status} />
                    </div>
                    <p className="text-xs text-slate-300 mb-3">{selectedStep.description}</p>
                    {selectedStep.error_message && (
                      <div className="rounded-xl bg-rose-500/15 border border-rose-400/35 p-3 text-xs text-rose-200 mb-3">
                        {selectedStep.error_message}
                      </div>
                    )}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <div className="text-[10px] font-mono uppercase text-slate-400 mb-1.5">Input Payload</div>
                        <pre className="rounded-xl bg-navy-950/80 border border-white/10 p-3 text-[11px] font-mono text-cyan-200 overflow-auto max-h-56">
                          {JSON.stringify(selectedStep.input_data || {}, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[10px] font-mono uppercase text-slate-400 mb-1.5">Actual Output</div>
                        <pre className="rounded-xl bg-navy-950/80 border border-white/10 p-3 text-[11px] font-mono text-emerald-200 overflow-auto max-h-56">
                          {JSON.stringify(selectedStep.output_data || {}, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </div>
                )}

                {selected.final_output && (
                  <div className="glass-panel rounded-2xl p-5">
                    <div className="text-[11px] font-mono uppercase text-cyan-300 mb-2">Final Orchestrator Result</div>
                    <MarkdownView content={selected.final_output} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
