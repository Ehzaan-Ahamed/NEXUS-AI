import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Send,
  Paperclip,
  ArrowRight,
  FileText,
  X,
  AlertTriangle,
  Clock,
  CheckCircle2,
  StopCircle,
  RotateCcw,
  Bell,
  ChevronRight,
  Workflow,
  Mail,
} from 'lucide-react';
import { apiFetch, formatMs, getToken, parseUtcDate, relativeTime } from '../lib/api';
import {
  ApprovalItem,
  DocumentItem,
  ProviderInfo,
  TaskEvent,
  User,
  WorkflowItem,
  WorkflowTemplateItem,
} from '../types/nexus';
import { EmptyBlock, StatusBadge } from '../components/DesignSystem';
import { MarkdownView } from '../components/MarkdownView';

interface Props {
  user: User;
  providers: ProviderInfo[];
  devEchoEnabled: boolean;
  onNavigate: (route: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
  onRefreshMeta: () => void;
}

export const WorkspacePage: React.FC<Props> = ({
  user,
  providers,
  devEchoEnabled,
  onNavigate,
  onNotify,
  onRefreshMeta,
}) => {
  const [instruction, setInstruction] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplateItem[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [selectedProvider, setSelectedProvider] = useState('');
  const [useDevEcho, setUseDevEcho] = useState(false);

  const [activeWf, setActiveWf] = useState<WorkflowItem | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const sseRef = useRef<EventSource | null>(null);

  const llmProviders = providers.filter((p) => p.category === 'llm');
  const connected = llmProviders.find((p) => p.connection_status === 'connected');
  const defaultProv = llmProviders.find((p) => p.is_active_default) || llmProviders[0];

  const loadWorkspace = async () => {
    try {
      const [wfRes, docRes, tplRes, aprRes] = await Promise.all([
        apiFetch<{ workflows: WorkflowItem[] }>('/api/workflows?limit=8'),
        apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
        apiFetch<{ templates: WorkflowTemplateItem[] }>('/api/templates'),
        apiFetch<{ approvals: ApprovalItem[] }>('/api/approvals?status=pending'),
      ]);
      setWorkflows(wfRes.workflows);
      setDocuments(docRes.documents);
      setTemplates(tplRes.templates);
      setApprovals(aprRes.approvals);
    } catch {
      // handled cleanly
    }
  };

  useEffect(() => {
    loadWorkspace();
    return () => sseRef.current?.close();
  }, []);

  useEffect(() => {
    if (!selectedProvider && defaultProv) setSelectedProvider(defaultProv.provider);
  }, [defaultProv, selectedProvider]);

  const attachStream = (workflowId: string) => {
    sseRef.current?.close();
    const token = getToken();
    if (!token) return;
    const es = new EventSource(`/api/workflows/${workflowId}/stream?token=${encodeURIComponent(token)}`);
    sseRef.current = es;

    es.onmessage = (e) => {
      try {
        const evt = JSON.parse(e.data) as TaskEvent;
        if (evt.event_type === 'llm_token') {
          setStreamingText((p) => p + evt.message);
          return;
        }
        setEvents((prev) => (evt.id && prev.some((x) => x.id === evt.id) ? prev : [...prev, evt]));
        if (['workflow_completed', 'workflow_failed', 'workflow_cancelled', 'approval_required'].includes(evt.event_type)) {
          apiFetch<WorkflowItem>(`/api/workflows/${workflowId}`).then((wf) => {
            setActiveWf(wf);
            if (wf.final_output) setStreamingText(wf.final_output);
          }).catch(() => {});
          loadWorkspace();
          onRefreshMeta();
        }
      } catch {
        // skip invalid packet
      }
    };
    es.addEventListener('stream_end', () => es.close());
    es.onerror = () => es.close();
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const doc = await apiFetch<DocumentItem>('/api/documents/upload', { method: 'POST', body: fd });
      setDocuments((p) => [doc, ...p]);
      setSelectedDocs((p) => [...p, doc.id]);
      onNotify('success', `Uploaded and indexed ${doc.filename}`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const launchMission = async (e?: React.FormEvent, overrideText?: string) => {
    e?.preventDefault();
    const text = (overrideText ?? instruction).trim();
    if (!text) return;
    setSubmitting(true);
    setEvents([]);
    setStreamingText('');
    try {
      const wf = await apiFetch<WorkflowItem>('/api/workflows', {
        method: 'POST',
        body: JSON.stringify({
          instruction: text,
          provider: useDevEcho ? undefined : selectedProvider || undefined,
          attached_document_ids: selectedDocs,
          use_dev_echo: useDevEcho,
        }),
      });
      setActiveWf(wf);
      if (!overrideText) setInstruction('');
      attachStream(wf.id);
      loadWorkspace();
      onNotify('info', 'Mission dispatched to orchestrator.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to start mission.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeRunningCount = workflows.filter((w) => ['queued', 'planning', 'running', 'awaiting_approval'].includes(w.status)).length;
  const firstName = user.full_name.split(' ')[0] || user.full_name;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  return (
    <div className="space-y-8">
      {/* Welcome header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-ink-muted">
            {new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight text-navy-900 mt-1">
            {greeting}, {firstName}
          </h1>
          <p className="text-sm text-ink-secondary mt-1">
            Launch autonomous missions, track active operations, and act on items requiring your approval.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={() => onNavigate('connections')}
            className="ent-btn-secondary text-xs py-1.5"
          >
            <span className="text-ink-muted">Provider:</span>
            <span className="font-semibold text-navy-900">{connected ? connected.display_name : 'Not configured'}</span>
            <StatusBadge status={connected ? 'connected' : 'not_configured'} />
          </button>
          <button onClick={() => onNavigate('email')} className="ent-btn-secondary text-xs py-1.5">
            <Mail className="w-3.5 h-3.5 text-brand-teal" />
            Email Centre
          </button>
        </div>
      </div>

      {/* Warning banner when no live LLM is verified */}
      {!connected && !useDevEcho && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              <strong>No live LLM connected.</strong> Add a Google Gemini, OpenAI, or Anthropic API key in Connections to run real AI missions.
            </span>
          </div>
          <button onClick={() => onNavigate('connections')} className="ent-btn-secondary text-xs py-1.5 shrink-0">
            Configure provider
          </button>
        </div>
      )}

      {/* Main Asymmetric Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Command Workspace + Live Output */}
        <div className="lg:col-span-8 space-y-6">
          <form onSubmit={launchMission} className="ent-panel p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
              <label className="text-sm font-semibold text-navy-900">New AI Mission</label>
              <div className="flex items-center gap-2">
                <select
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  disabled={useDevEcho}
                  className="bg-stone-soft border border-stone-line rounded-lg px-2.5 py-1 text-xs font-medium text-ink focus:outline-none focus:border-navy-900"
                >
                  {llmProviders.map((p) => (
                    <option key={p.provider} value={p.provider}>
                      {p.display_name} · {p.selected_model}
                    </option>
                  ))}
                </select>
                {devEchoEnabled && (
                  <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-800 cursor-pointer">
                    <input type="checkbox" checked={useDevEcho} onChange={(e) => setUseDevEcho(e.target.checked)} className="accent-rose-600" />
                    Dev Mode
                  </label>
                )}
              </div>
            </div>

            <textarea
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              rows={3}
              placeholder="Describe what you want NEXUS to accomplish — e.g., Analyze the attached sales CSV, highlight top 5 products, generate an executive PDF report, and prepare a summary email."
              className="ent-input resize-none text-sm leading-relaxed py-3"
            />

            {selectedDocs.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-3">
                {selectedDocs.map((id) => {
                  const doc = documents.find((d) => d.id === id);
                  return (
                    <span key={id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-brand-teal-soft border border-teal-200 text-xs text-teal-900 font-medium">
                      <FileText className="w-3.5 h-3.5 text-brand-teal" />
                      {doc?.filename || id}
                      <button type="button" onClick={() => setSelectedDocs((p) => p.filter((x) => x !== id))}>
                        <X className="w-3 h-3 hover:text-rose-700" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-4 pt-4 border-t border-stone-line">
              <div className="flex items-center gap-2 flex-wrap">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleUpload(f);
                    e.target.value = '';
                  }}
                />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="ent-btn-secondary text-xs py-1.5">
                  <Paperclip className="w-3.5 h-3.5" />
                  {uploading ? 'Indexing...' : 'Attach file'}
                </button>
                {documents.length > 0 && (
                  <select
                    value=""
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v && !selectedDocs.includes(v)) setSelectedDocs((p) => [...p, v]);
                    }}
                    className="bg-white border border-stone-line rounded-lg px-2.5 py-1.5 text-xs text-ink-secondary focus:outline-none"
                  >
                    <option value="">Use indexed document...</option>
                    {documents.map((d) => (
                      <option key={d.id} value={d.id}>{d.filename}</option>
                    ))}
                  </select>
                )}
              </div>

              <button type="submit" disabled={submitting || !instruction.trim()} className="ent-btn-primary px-5">
                <Send className="w-3.5 h-3.5" />
                {submitting ? 'Launching...' : 'Run Mission'}
              </button>
            </div>
          </form>

          {/* Live Execution Panel (only expands richly when active/has events) */}
          {(activeWf || events.length > 0 || streamingText) && (
            <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="ent-panel overflow-hidden">
              <div className="px-5 py-3.5 border-b border-stone-line bg-stone-soft/60 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <span className="text-sm font-semibold text-navy-900">Execution Feed</span>
                  {activeWf && <StatusBadge status={activeWf.status} />}
                  {activeWf?.is_dev_mode && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                      DEV ECHO
                    </span>
                  )}
                </div>
                {activeWf && (
                  <div className="flex items-center gap-2">
                    {['queued', 'planning', 'running', 'awaiting_approval'].includes(activeWf.status) && (
                      <button
                        onClick={() => apiFetch(`/api/workflows/${activeWf.id}/cancel`, { method: 'POST' }).then(loadWorkspace)}
                        className="ent-btn-danger text-xs py-1 px-2.5"
                      >
                        <StopCircle className="w-3.5 h-3.5" /> Cancel
                      </button>
                    )}
                    {['failed', 'cancelled'].includes(activeWf.status) && (
                      <button
                        onClick={async () => {
                          setEvents([]);
                          setStreamingText('');
                          const wf = await apiFetch<WorkflowItem>(`/api/workflows/${activeWf.id}/retry`, { method: 'POST' });
                          setActiveWf(wf);
                          attachStream(wf.id);
                        }}
                        className="ent-btn-secondary text-xs py-1 px-2.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Retry
                      </button>
                    )}
                    <button
                      onClick={() => onNavigate(`operations/workflows?id=${activeWf.id}`)}
                      className="text-xs font-semibold text-brand-teal hover:underline inline-flex items-center gap-1"
                    >
                      Inspect in Operations <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              <div className="p-5 space-y-4">
                {events.length > 0 && (
                  <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                    <AnimatePresence>
                      {events.map((evt, i) => (
                        <motion.div
                          key={evt.id ?? `${evt.event_type}-${i}`}
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          className={`flex items-start gap-3 text-xs rounded-lg px-3 py-2 border ${
                            evt.level === 'error'
                              ? 'bg-rose-50 border-rose-200 text-rose-800'
                              : evt.level === 'warning'
                              ? 'bg-amber-50 border-amber-200 text-amber-900'
                              : 'bg-stone-soft/60 border-stone-line text-ink-secondary'
                          }`}
                        >
                          <span className="font-mono text-[10px] uppercase font-semibold text-navy-900 w-24 shrink-0 mt-0.5 truncate">
                            {evt.agent_name || evt.event_type}
                          </span>
                          <span className="flex-1 text-ink">{evt.message}</span>
                          <span className="font-mono text-[10px] text-ink-muted shrink-0">
                            {evt.timestamp ? parseUtcDate(evt.timestamp).toLocaleTimeString() : ''}
                          </span>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                )}

                {streamingText && (
                  <div className="rounded-lg bg-canvas border border-stone-line p-4">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-brand-teal font-semibold mb-2">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Mission Result
                    </div>
                    <MarkdownView content={streamingText} />
                  </div>
                )}

                {activeWf?.error_message && (
                  <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2.5 text-xs text-rose-800">
                    <strong>Error:</strong> {activeWf.error_message}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* Quick Workflow Templates */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold text-navy-900 uppercase tracking-wider">Quick Launch Templates</h2>
              <button onClick={() => onNavigate('operations/workflows')} className="text-xs font-medium text-brand-teal hover:underline">
                View all workflows
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {templates.slice(0, 4).map((tpl) => (
                <button
                  key={tpl.id}
                  onClick={() => setInstruction(tpl.instruction_template)}
                  className="text-left bg-white border border-stone-line hover:border-navy-900/40 rounded-xl p-4 shadow-card transition group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-ink group-hover:text-navy-900">{tpl.name}</span>
                    <ChevronRight className="w-4 h-4 text-ink-muted group-hover:text-brand-teal group-hover:translate-x-0.5 transition" />
                  </div>
                  <p className="text-xs text-ink-muted mt-1 line-clamp-2">{tpl.description}</p>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Attention Queue & Recent Missions */}
        <div className="lg:col-span-4 space-y-6">
          {/* Active Operations Summary */}
          <div className="ent-panel p-5">
            <h2 className="font-display text-sm font-bold text-navy-900 mb-3 flex items-center justify-between">
              <span>Status Overview</span>
              <Workflow className="w-4 h-4 text-ink-muted" />
            </h2>
            <div className="divide-y divide-stone-line text-sm">
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-ink-secondary">Active workflows</span>
                <span className="font-mono font-semibold text-navy-900">{activeRunningCount}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-ink-secondary">Pending approvals</span>
                <button
                  onClick={() => onNavigate('intelligence/approvals')}
                  className={`font-mono font-semibold ${approvals.length > 0 ? 'text-amber-700 underline' : 'text-ink-muted'}`}
                >
                  {approvals.length}
                </button>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-ink-secondary">Indexed documents</span>
                <button onClick={() => onNavigate('intelligence/documents')} className="font-mono font-semibold text-brand-teal hover:underline">
                  {documents.length}
                </button>
              </div>
            </div>
          </div>

          {/* Pending Attention / Notifications */}
          {approvals.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-800 mb-3">
                <Bell className="w-3.5 h-3.5" /> Requires Attention ({approvals.length})
              </div>
              <div className="space-y-2">
                {approvals.slice(0, 3).map((a) => (
                  <button
                    key={a.id}
                    onClick={() => onNavigate('intelligence/approvals')}
                    className="w-full text-left bg-white border border-amber-200 rounded-lg p-3 hover:border-amber-400 transition"
                  >
                    <div className="text-xs font-semibold text-ink line-clamp-1">{a.title}</div>
                    <div className="text-[11px] text-ink-muted mt-0.5">{a.requested_by_agent} · {relativeTime(a.created_at)}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Recent Missions */}
          <div className="ent-panel p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-display text-sm font-bold text-navy-900">Recent Missions</h2>
              <button onClick={() => onNavigate('operations/workflows')} className="text-xs font-medium text-brand-teal hover:underline">
                See all
              </button>
            </div>
            {workflows.length === 0 ? (
              <EmptyBlock
                icon={<Clock className="w-5 h-5" />}
                title="No missions yet"
                description="Run your first AI mission using the composer on the left."
              />
            ) : (
              <div className="divide-y divide-stone-line">
                {workflows.map((wf) => (
                  <button
                    key={wf.id}
                    onClick={() => onNavigate(`operations/workflows?id=${wf.id}`)}
                    className="w-full text-left py-3 hover:bg-stone-soft/60 -mx-2 px-2 rounded-lg transition"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-ink line-clamp-1">{wf.title}</span>
                      <StatusBadge status={wf.status} />
                    </div>
                    <div className="flex items-center gap-3 mt-1.5 text-[11px] font-mono text-ink-muted">
                      <span>{wf.provider || '—'}</span>
                      <span>{formatMs(wf.duration_ms)}</span>
                      <span className="ml-auto">{relativeTime(wf.created_at)}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
