import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Wrench,
  RotateCcw,
  StopCircle,
  ArrowRight,
  ShieldAlert,
  Activity,
  GitBranch,
  Play,
  Cpu,
} from 'lucide-react';
import { apiFetch, formatMs, parseUtcDate, relativeTime } from '../lib/api';
import { AgentInfo, TaskEvent, WorkflowItem, WorkflowStep, WorkflowTemplateItem } from '../types/nexus';
import { EmptyBlock, LoadingSkeleton, PageIntro, SectionTabs, StatusBadge } from '../components/DesignSystem';
import { MarkdownView } from '../components/MarkdownView';

interface ToolMeta {
  name: string;
  category: string;
  description: string;
  allowed_roles: string[];
  risk_level: string;
  requires_approval: boolean;
}

interface Props {
  initialTab?: string;
  initialWorkflowId?: string | null;
  onTabChange: (tab: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export const OperationsPage: React.FC<Props> = ({ initialTab, initialWorkflowId, onTabChange, onNotify }) => {
  const [tab, setTab] = useState(initialTab || 'workflows');
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<AgentInfo | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplateItem[]>([]);
  const [selectedWf, setSelectedWf] = useState<WorkflowItem | null>(null);
  const [selectedStep, setSelectedStep] = useState<WorkflowStep | null>(null);
  const [tools, setTools] = useState<ToolMeta[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (initialTab && ['agents', 'workflows', 'logs', 'tools'].includes(initialTab)) {
      setTab(initialTab);
    }
  }, [initialTab]);

  const loadAll = async (focusWfId?: string | null) => {
    setLoading(true);
    try {
      const [agRes, wfRes, tplRes, toolRes] = await Promise.all([
        apiFetch<{ agents: AgentInfo[] }>('/api/agents'),
        apiFetch<{ workflows: WorkflowItem[] }>('/api/workflows?limit=40'),
        apiFetch<{ templates: WorkflowTemplateItem[] }>('/api/templates'),
        apiFetch<{ tools: ToolMeta[] }>('/api/tools'),
      ]);
      setAgents(agRes.agents);
      if (agRes.agents.length > 0 && !selectedAgent) setSelectedAgent(agRes.agents[0]);
      setWorkflows(wfRes.workflows);
      setTemplates(tplRes.templates);
      setTools(toolRes.tools);

      const targetId = focusWfId || initialWorkflowId || selectedWf?.id || wfRes.workflows[0]?.id;
      if (targetId) {
        const detail = await apiFetch<WorkflowItem>(`/api/workflows/${targetId}`);
        setSelectedWf(detail);
        setSelectedStep(detail.steps?.[0] || null);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll(initialWorkflowId);
  }, [initialWorkflowId]);

  const openWorkflow = async (id: string) => {
    const detail = await apiFetch<WorkflowItem>(`/api/workflows/${id}`);
    setSelectedWf(detail);
    setSelectedStep(detail.steps?.[0] || null);
  };

  const launchTemplate = async (tpl: WorkflowTemplateItem) => {
    try {
      const wf = await apiFetch<WorkflowItem>('/api/workflows', {
        method: 'POST',
        body: JSON.stringify({ title: tpl.name, instruction: tpl.instruction_template }),
      });
      onNotify('info', `Started template: ${tpl.name}`);
      await loadAll(wf.id);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Could not launch template.');
    }
  };

  const switchTab = (next: string) => {
    setTab(next);
    onTabChange(next);
  };

  const handleCancel = async () => {
    if (!selectedWf) return;
    await apiFetch(`/api/workflows/${selectedWf.id}/cancel`, { method: 'POST' });
    onNotify('info', 'Cancellation requested.');
    openWorkflow(selectedWf.id);
  };

  const handleRetry = async () => {
    if (!selectedWf) return;
    await apiFetch(`/api/workflows/${selectedWf.id}/retry`, { method: 'POST' });
    onNotify('info', 'Workflow re-queued for execution.');
    setTimeout(() => openWorkflow(selectedWf.id), 900);
  };

  return (
    <div>
      <PageIntro
        title="AI Operations"
        description="Manage specialised agents, inspect multi-step workflow execution graphs, review real execution logs, and audit the controlled tool registry."
        actions={
          <button onClick={() => loadAll(selectedWf?.id)} className="ent-btn-secondary text-xs">
            <RotateCcw className="w-3.5 h-3.5" /> Refresh state
          </button>
        }
      />

      <SectionTabs
        layoutKey="ops"
        active={tab}
        onChange={switchTab}
        tabs={[
          { id: 'workflows', label: 'Workflows & History', count: workflows.length },
          { id: 'agents', label: 'Agent Fleet', count: agents.length },
          { id: 'logs', label: 'Execution Logs' },
          { id: 'tools', label: 'Tool Registry', count: tools.length },
        ]}
      />

      {loading ? (
        <LoadingSkeleton rows={5} />
      ) : tab === 'agents' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 ent-panel divide-y divide-stone-line overflow-hidden">
            {agents.map((a) => (
              <button
                key={a.name}
                onClick={() => setSelectedAgent(a)}
                className={`w-full text-left p-4 flex items-center justify-between gap-3 transition ${
                  selectedAgent?.name === a.name ? 'bg-stone-soft' : 'hover:bg-canvas'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: a.color }} />
                    <span className="text-sm font-semibold text-navy-900 truncate">{a.display_name}</span>
                  </div>
                  <div className="text-xs text-ink-muted mt-0.5 truncate">{a.role}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-mono text-ink-muted">{a.metrics.completed_steps} runs</span>
                  <StatusBadge status={a.current_status} />
                </div>
              </button>
            ))}
          </div>

          <div className="lg:col-span-7">
            {selectedAgent ? (
              <motion.div key={selectedAgent.name} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="ent-panel p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono uppercase tracking-wider text-ink-muted">{selectedAgent.role}</p>
                    <h2 className="font-display text-xl font-bold text-navy-900 mt-1">{selectedAgent.display_name}</h2>
                  </div>
                  <StatusBadge status={selectedAgent.current_status} />
                </div>
                <p className="text-sm text-ink-secondary leading-relaxed">{selectedAgent.description}</p>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { label: 'Total steps', val: selectedAgent.metrics.total_steps },
                    { label: 'Completed', val: selectedAgent.metrics.completed_steps },
                    { label: 'Failed', val: selectedAgent.metrics.failed_steps },
                    { label: 'Avg duration', val: formatMs(selectedAgent.metrics.avg_duration_ms) },
                  ].map((m) => (
                    <div key={m.label} className="bg-canvas border border-stone-line rounded-lg p-3">
                      <div className="text-[11px] text-ink-muted">{m.label}</div>
                      <div className="font-mono text-base font-semibold text-navy-900 mt-0.5">{m.val}</div>
                    </div>
                  ))}
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-2">Capabilities</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedAgent.capabilities.map((c) => (
                      <span key={c} className="px-2.5 py-1 rounded-md bg-stone-soft border border-stone-line text-xs font-mono text-ink">
                        {c}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-2">Recent Execution History</h3>
                  {selectedAgent.recent_history.length === 0 ? (
                    <p className="text-xs text-ink-muted">No recorded steps yet for this agent.</p>
                  ) : (
                    <div className="divide-y divide-stone-line border border-stone-line rounded-lg overflow-hidden">
                      {selectedAgent.recent_history.map((h, i) => (
                        <div key={i} className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs bg-white">
                          <span className="font-medium text-ink truncate">{h.title}</span>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-ink-muted">{formatMs(h.duration_ms)}</span>
                            <StatusBadge status={h.status} />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </motion.div>
            ) : (
              <EmptyBlock icon={<Cpu className="w-5 h-5" />} title="Select an agent" description="Choose an agent from the list to inspect its metrics." />
            )}
          </div>
        </div>
      ) : tab === 'workflows' ? (
        <div className="space-y-6">
          {/* Templates row */}
          {templates.length > 0 && (
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted mb-2.5">Workflow Templates</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {templates.map((tpl) => (
                  <div key={tpl.id} className="ent-panel p-4 flex flex-col">
                    <div className="text-sm font-semibold text-navy-900">{tpl.name}</div>
                    <p className="text-xs text-ink-muted mt-1 flex-1 line-clamp-2">{tpl.description}</p>
                    <div className="mt-3 pt-3 border-t border-stone-line flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase text-ink-muted">{tpl.category}</span>
                      <button onClick={() => launchTemplate(tpl)} className="text-xs font-semibold text-brand-teal hover:underline inline-flex items-center gap-1">
                        <Play className="w-3 h-3" /> Launch
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {workflows.length === 0 ? (
            <EmptyBlock icon={<GitBranch className="w-5 h-5" />} title="No workflows yet" description="Launch a mission from Workspace or select a template above." />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-4 ent-panel divide-y divide-stone-line max-h-[600px] overflow-y-auto">
                {workflows.map((wf) => (
                  <button
                    key={wf.id}
                    onClick={() => openWorkflow(wf.id)}
                    className={`w-full text-left p-4 transition ${selectedWf?.id === wf.id ? 'bg-stone-soft' : 'hover:bg-canvas'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-ink line-clamp-1">{wf.title}</span>
                      <StatusBadge status={wf.status} />
                    </div>
                    <div className="flex items-center gap-2 mt-1.5 text-[11px] font-mono text-ink-muted">
                      <span>{wf.provider || '—'}</span>
                      <span>·</span>
                      <span>{formatMs(wf.duration_ms)}</span>
                      <span className="ml-auto">{relativeTime(wf.created_at)}</span>
                    </div>
                  </button>
                ))}
              </div>

              <div className="lg:col-span-8 space-y-5">
                {selectedWf && (
                  <>
                    <div className="ent-panel p-5">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="font-display text-lg font-bold text-navy-900">{selectedWf.title}</h2>
                            <StatusBadge status={selectedWf.status} />
                          </div>
                          <p className="text-xs font-mono text-ink-muted mt-1">
                            {selectedWf.id} · {selectedWf.provider || '—'} / {selectedWf.model || '—'} · {formatMs(selectedWf.duration_ms)} · Tokens: {selectedWf.total_tokens ?? 'Not reported'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {['queued', 'planning', 'running', 'awaiting_approval'].includes(selectedWf.status) && (
                            <button onClick={handleCancel} className="ent-btn-danger text-xs py-1.5">
                              <StopCircle className="w-3.5 h-3.5" /> Cancel
                            </button>
                          )}
                          <button onClick={handleRetry} className="ent-btn-secondary text-xs py-1.5">
                            <RotateCcw className="w-3.5 h-3.5" /> Retry
                          </button>
                        </div>
                      </div>

                      {/* Step Timeline */}
                      {selectedWf.steps && selectedWf.steps.length > 0 ? (
                        <div className="flex items-stretch gap-2.5 overflow-x-auto pb-2">
                          {selectedWf.steps.map((s, idx) => (
                            <React.Fragment key={s.id}>
                              <button
                                onClick={() => setSelectedStep(s)}
                                className={`min-w-[200px] max-w-[220px] shrink-0 text-left rounded-lg p-3.5 border transition ${
                                  selectedStep?.id === s.id
                                    ? 'bg-brand-teal-soft/60 border-brand-teal'
                                    : 'bg-canvas border-stone-line hover:border-navy-900/40'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <span className="text-[10px] font-mono uppercase font-semibold text-navy-900">{s.agent_name}</span>
                                  <StatusBadge status={s.status} />
                                </div>
                                <div className="text-xs font-semibold text-ink line-clamp-2">{s.title}</div>
                                <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                                  {s.tool_name && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-stone-line text-ink-secondary">
                                      <Wrench className="w-2.5 h-2.5" /> {s.tool_name}
                                    </span>
                                  )}
                                  {s.requires_approval && (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                                      <ShieldAlert className="w-2.5 h-2.5" /> Gate
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] font-mono text-ink-muted mt-2">{formatMs(s.duration_ms)}</div>
                              </button>
                              {idx < selectedWf.steps!.length - 1 && (
                                <div className="flex items-center text-stone-strong shrink-0">
                                  <ArrowRight className="w-4 h-4" />
                                </div>
                              )}
                            </React.Fragment>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-ink-muted">{selectedWf.error_message || 'No steps recorded.'}</p>
                      )}
                    </div>

                    {selectedStep && (
                      <div className="ent-panel p-5">
                        <div className="flex items-center justify-between mb-2">
                          <h3 className="text-sm font-bold text-navy-900">Step Inspection · {selectedStep.title}</h3>
                          <StatusBadge status={selectedStep.status} />
                        </div>
                        <p className="text-xs text-ink-secondary mb-3">{selectedStep.description}</p>
                        {selectedStep.error_message && (
                          <div className="mb-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
                            {selectedStep.error_message}
                          </div>
                        )}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                            <div className="text-[11px] font-mono uppercase text-ink-muted mb-1">Input Payload</div>
                            <pre className="rounded-lg bg-canvas border border-stone-line p-3 text-[11px] font-mono text-ink overflow-auto max-h-52">
                              {JSON.stringify(selectedStep.input_data || {}, null, 2)}
                            </pre>
                          </div>
                          <div>
                            <div className="text-[11px] font-mono uppercase text-ink-muted mb-1">Execution Output</div>
                            <pre className="rounded-lg bg-canvas border border-stone-line p-3 text-[11px] font-mono text-ink overflow-auto max-h-52">
                              {JSON.stringify(selectedStep.output_data || {}, null, 2)}
                            </pre>
                          </div>
                        </div>
                      </div>
                    )}

                    {selectedWf.final_output && (
                      <div className="ent-panel p-5">
                        <h3 className="text-xs font-mono uppercase tracking-wider text-brand-teal font-semibold mb-2">
                          Final Mission Result
                        </h3>
                        <MarkdownView content={selectedWf.final_output} />
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      ) : tab === 'logs' ? (
        <div className="ent-panel p-5">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <h2 className="text-sm font-bold text-navy-900 flex items-center gap-2">
              <Activity className="w-4 h-4 text-brand-teal" />
              Real Execution Events {selectedWf ? `— ${selectedWf.title}` : ''}
            </h2>
            {workflows.length > 0 && (
              <select
                value={selectedWf?.id || ''}
                onChange={(e) => openWorkflow(e.target.value)}
                className="ent-input w-auto text-xs py-1.5"
              >
                {workflows.map((w) => (
                  <option key={w.id} value={w.id}>{w.title} ({w.status})</option>
                ))}
              </select>
            )}
          </div>
          {!selectedWf?.events || selectedWf.events.length === 0 ? (
            <p className="text-sm text-ink-muted py-6 text-center">No execution events recorded for the selected workflow.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-ink-muted font-mono border-b border-stone-line">
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="py-2 pr-3">Agent</th>
                    <th className="py-2 pr-3">Event</th>
                    <th className="py-2">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-line">
                  {selectedWf.events.map((ev: TaskEvent, idx: number) => (
                    <tr key={ev.id ?? idx}>
                      <td className="py-2.5 pr-3 font-mono text-ink-muted whitespace-nowrap">
                        {ev.timestamp ? parseUtcDate(ev.timestamp).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-navy-900">{ev.agent_name || 'system'}</td>
                      <td className="py-2.5 pr-3 font-mono text-ink-secondary">{ev.event_type}</td>
                      <td className="py-2.5 text-ink">{ev.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="ent-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left font-mono text-ink-muted bg-stone-soft border-b border-stone-line">
                  <th className="py-3 px-4">Tool</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4">Allowed Roles</th>
                  <th className="py-3 px-4">Risk</th>
                  <th className="py-3 px-4">Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-line">
                {tools.map((t) => (
                  <tr key={t.name} className="hover:bg-canvas">
                    <td className="py-3 px-4 font-mono font-semibold text-navy-900 whitespace-nowrap">{t.name}</td>
                    <td className="py-3 px-4 uppercase font-mono text-[10px] text-ink-muted">{t.category}</td>
                    <td className="py-3 px-4 text-ink-secondary max-w-md">{t.description}</td>
                    <td className="py-3 px-4 font-mono text-[11px]">{t.allowed_roles.join(', ')}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium border capitalize ${
                        t.risk_level === 'high' ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : t.risk_level === 'medium' ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-stone-soft text-ink-secondary border-stone-line'
                      }`}>
                        {t.risk_level}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px]">
                      {t.requires_approval ? <span className="text-amber-700 font-semibold">Required</span> : <span className="text-ink-muted">Auto</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
