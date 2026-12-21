import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Send,
  Paperclip,
  Sparkles,
  StopCircle,
  RotateCcw,
  ArrowUpRight,
  Cpu,
  AlertTriangle,
  FileText,
  X,
  Radio,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { apiFetch, formatMs, getToken, parseUtcDate, relativeTime } from '../lib/api';
import { DocumentItem, ProviderInfo, SectionId, TaskEvent, WorkflowItem } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

interface Props {
  providers: ProviderInfo[];
  devEchoEnabled: boolean;
  onNavigate: (s: SectionId) => void;
  onSelectWorkflow: (id: string) => void;
}

const STARTERS = [
  'Analyze the attached sales CSV, identify the top 5 products, generate a Markdown report, and draft an executive email.',
  'Research current enterprise AI agent governance frameworks and summarize verified sources with URLs.',
  'Summarize all uploaded documents, list key metrics with page citations, and flag missing information.',
  'Inspect our workflow logs, identify root-cause errors, and create prioritized remediation tasks.',
];

export const CommandCentre: React.FC<Props> = ({ providers, devEchoEnabled, onNavigate, onSelectWorkflow }) => {
  const [instruction, setInstruction] = useState('');
  const [selectedDocs, setSelectedDocs] = useState<string[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedProvider, setSelectedProvider] = useState<string>('');
  const [useDevEcho, setUseDevEcho] = useState(false);
  const [recentWorkflows, setRecentWorkflows] = useState<WorkflowItem[]>([]);
  const [activeWorkflow, setActiveWorkflow] = useState<WorkflowItem | null>(null);
  const [events, setEvents] = useState<TaskEvent[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const sseRef = useRef<EventSource | null>(null);

  const llmProviders = providers.filter((p) => p.category === 'llm');
  const connectedProvider = llmProviders.find((p) => p.connection_status === 'connected');
  const defaultProvider = llmProviders.find((p) => p.is_active_default) || llmProviders[0];

  const loadData = async () => {
    try {
      const [wfRes, docRes] = await Promise.all([
        apiFetch<{ workflows: WorkflowItem[] }>('/api/workflows?limit=8'),
        apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
      ]);
      setRecentWorkflows(wfRes.workflows);
      setDocuments(docRes.documents);
    } catch {
      // handled silently
    }
  };

  useEffect(() => {
    loadData();
    return () => {
      sseRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (!selectedProvider && defaultProvider) {
      setSelectedProvider(defaultProvider.provider);
    }
  }, [defaultProvider, selectedProvider]);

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
          setStreamingText((prev) => prev + evt.message);
          return;
        }
        setEvents((prev) => {
          if (evt.id && prev.some((x) => x.id === evt.id)) return prev;
          return [...prev, evt];
        });
        if (['workflow_completed', 'workflow_failed', 'workflow_cancelled', 'approval_required'].includes(evt.event_type)) {
          apiFetch<WorkflowItem>(`/api/workflows/${workflowId}`).then((wf) => {
            setActiveWorkflow(wf);
            if (wf.final_output) setStreamingText(wf.final_output);
          }).catch(() => {});
          loadData();
        }
      } catch {
        // ignore parse errors
      }
    };

    es.addEventListener('stream_end', () => {
      es.close();
      loadData();
    });

    es.onerror = () => {
      es.close();
    };
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const doc = await apiFetch<DocumentItem>('/api/documents/upload', { method: 'POST', body: fd });
      setDocuments((prev) => [doc, ...prev]);
      setSelectedDocs((prev) => [...prev, doc.id]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleLaunch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!instruction.trim()) return;
    setError('');
    setSubmitting(true);
    setEvents([]);
    setStreamingText('');
    try {
      const wf = await apiFetch<WorkflowItem>('/api/workflows', {
        method: 'POST',
        body: JSON.stringify({
          instruction: instruction.trim(),
          provider: useDevEcho ? undefined : selectedProvider || undefined,
          attached_document_ids: selectedDocs,
          use_dev_echo: useDevEcho,
        }),
      });
      setActiveWorkflow(wf);
      setInstruction('');
      attachStream(wf.id);
      loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start workflow.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    if (!activeWorkflow) return;
    await apiFetch(`/api/workflows/${activeWorkflow.id}/cancel`, { method: 'POST' });
    loadData();
  };

  const handleRetry = async () => {
    if (!activeWorkflow) return;
    setEvents([]);
    setStreamingText('');
    const wf = await apiFetch<WorkflowItem>(`/api/workflows/${activeWorkflow.id}/retry`, { method: 'POST' });
    setActiveWorkflow(wf);
    attachStream(wf.id);
  };

  const activeProviderObj = llmProviders.find((p) => p.provider === selectedProvider) || defaultProvider;

  return (
    <div>
      <PageHeader
        eyebrow="Live Autonomous Control"
        title="Command Centre"
        subtitle="Dispatch natural-language missions to coordinated real AI agents. Execution events, tool calls, and token streams appear live from the backend."
        actions={
          <button
            onClick={() => onNavigate('connections')}
            className="glass-panel px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 hover:border-cyan-400/50 transition"
          >
            <Cpu className="w-3.5 h-3.5 text-cyan-300" />
            <span>{connectedProvider ? `${connectedProvider.display_name}` : 'No LLM Connected'}</span>
            <StatusPill status={connectedProvider ? 'connected' : 'not_configured'} />
          </button>
        }
      />

      {!connectedProvider && !useDevEcho && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mb-5 rounded-2xl bg-amber-500/10 border border-amber-400/35 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <strong>No live LLM provider verified yet.</strong> NEXUS AI never fakes AI reasoning. Add your OpenAI, Gemini, or Anthropic API key and run a real connection test in Connection Centre before launching live workflows.
            </div>
          </div>
          <button
            onClick={() => onNavigate('connections')}
            className="px-3 py-1.5 rounded-lg bg-amber-400/20 border border-amber-300/40 text-amber-100 text-xs font-medium hover:bg-amber-400/30 shrink-0"
          >
            Open Connection Centre
          </button>
        </motion.div>
      )}

      {/* Hero Command Composer */}
      <motion.form
        onSubmit={handleLaunch}
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass-panel-glow rounded-3xl p-5 md:p-6 mb-6"
      >
        <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs text-violet-200 font-medium">
            <Sparkles className="w-4 h-4 text-cyan-300" />
            Orchestrator Mission Brief
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={selectedProvider}
              onChange={(e) => setSelectedProvider(e.target.value)}
              disabled={useDevEcho}
              className="bg-navy-950/80 border border-slate-600/50 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-cyan-400 disabled:opacity-40"
            >
              {llmProviders.map((p) => (
                <option key={p.provider} value={p.provider}>
                  {p.display_name} · {p.selected_model} ({p.connection_status})
                </option>
              ))}
            </select>
            {devEchoEnabled && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-400/35 text-[11px] text-rose-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useDevEcho}
                  onChange={(e) => setUseDevEcho(e.target.checked)}
                  className="accent-rose-400"
                />
                Dev Echo (No LLM)
              </label>
            )}
          </div>
        </div>

        <textarea
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          rows={3}
          placeholder="Example: Analyze my uploaded Q4 sales report, calculate the top 5 best-performing products, create a report, and draft an email..."
          className="w-full bg-navy-950/60 border border-white/10 rounded-2xl p-4 text-sm md:text-base text-white placeholder-slate-400/70 focus:outline-none focus:border-cyan-400/70 resize-none"
        />

        {/* Selected attachment chips */}
        {selectedDocs.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            {selectedDocs.map((id) => {
              const doc = documents.find((d) => d.id === id);
              return (
                <span key={id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/35 text-xs text-indigo-100">
                  <FileText className="w-3.5 h-3.5 text-cyan-300" />
                  {doc?.filename || id}
                  <button type="button" onClick={() => setSelectedDocs((p) => p.filter((x) => x !== id))}>
                    <X className="w-3 h-3 text-slate-300 hover:text-white" />
                  </button>
                </span>
              );
            })}
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-xl bg-rose-500/15 border border-rose-400/35 px-3 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-4">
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
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              className="px-3 py-2 rounded-xl bg-white/5 border border-white/10 hover:border-cyan-400/40 text-xs text-slate-200 flex items-center gap-1.5 transition"
            >
              <Paperclip className="w-3.5 h-3.5 text-cyan-300" />
              {uploading ? 'Indexing...' : 'Attach Document'}
            </button>
            {documents.length > 0 && (
              <select
                value=""
                onChange={(e) => {
                  const v = e.target.value;
                  if (v && !selectedDocs.includes(v)) setSelectedDocs((p) => [...p, v]);
                }}
                className="bg-white/5 border border-white/10 rounded-xl px-2.5 py-2 text-xs text-slate-300 focus:outline-none"
              >
                <option value="">+ Attach indexed file</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>{d.filename} ({d.file_type})</option>
                ))}
              </select>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || !instruction.trim()}
            className="btn-primary px-5 py-2.5 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2"
          >
            <Send className="w-4 h-4" />
            {submitting ? 'Dispatching...' : 'Launch Multi-Agent Run'}
          </button>
        </div>

        {/* Starter chips */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-4 pt-4 border-t border-white/10">
          {STARTERS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setInstruction(s)}
              className="text-left text-xs text-slate-300/85 hover:text-white bg-white/[0.03] hover:bg-violet-500/15 border border-white/5 hover:border-violet-400/30 rounded-xl px-3 py-2 transition flex items-start gap-2"
            >
              <ArrowUpRight className="w-3.5 h-3.5 text-cyan-300 shrink-0 mt-0.5" />
              <span className="line-clamp-2">{s}</span>
            </button>
          ))}
        </div>
      </motion.form>

      {/* Split Live Execution Console + Recent Runs */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-4">
          <div className="glass-panel rounded-2xl p-5">
            <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
              <div className="flex items-center gap-2">
                <Radio className={`w-4 h-4 ${activeWorkflow && ['queued', 'planning', 'running'].includes(activeWorkflow.status) ? 'text-cyan-300 animate-pulse' : 'text-slate-400'}`} />
                <h2 className="font-display text-base font-semibold text-white">Live Execution Stream</h2>
                {activeWorkflow && <StatusPill status={activeWorkflow.status} />}
                {activeWorkflow?.is_dev_mode && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 border border-rose-400/40">
                    DEV ECHO · NO LLM
                  </span>
                )}
              </div>
              {activeWorkflow && (
                <div className="flex items-center gap-2">
                  {['queued', 'planning', 'running', 'awaiting_approval'].includes(activeWorkflow.status) && (
                    <button onClick={handleCancel} className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-400/30 text-xs text-rose-200 flex items-center gap-1 hover:bg-rose-500/25">
                      <StopCircle className="w-3.5 h-3.5" /> Cancel
                    </button>
                  )}
                  {['failed', 'cancelled'].includes(activeWorkflow.status) && (
                    <button onClick={handleRetry} className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/30 text-xs text-cyan-200 flex items-center gap-1 hover:bg-cyan-500/25">
                      <RotateCcw className="w-3.5 h-3.5" /> Retry
                    </button>
                  )}
                  <button
                    onClick={() => onSelectWorkflow(activeWorkflow.id)}
                    className="px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-400/30 text-xs text-violet-200 hover:bg-violet-500/25"
                  >
                    Inspect DAG
                  </button>
                </div>
              )}
            </div>

            {events.length === 0 && !streamingText ? (
              <div className="rounded-xl bg-navy-950/50 border border-dashed border-slate-700/70 p-8 text-center text-xs text-slate-400">
                Submit a mission above to stream real backend events from Orchestrator, Planner, Document, Research, Execution, Verification, and Memory agents.
                {activeProviderObj && (
                  <div className="mt-2 font-mono text-[11px] text-slate-500">
                    Selected route: {activeProviderObj.provider} / {activeProviderObj.selected_model}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                <AnimatePresence>
                  {events.map((evt, i) => (
                    <motion.div
                      key={evt.id ?? `${evt.event_type}-${i}`}
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      className={`rounded-xl px-3 py-2 text-xs border flex items-start gap-2.5 ${
                        evt.level === 'error'
                          ? 'bg-rose-500/10 border-rose-400/30 text-rose-200'
                          : evt.level === 'warning'
                          ? 'bg-amber-500/10 border-amber-400/30 text-amber-100'
                          : 'bg-navy-950/60 border-white/10 text-slate-200'
                      }`}
                    >
                      <span className="font-mono text-[10px] text-cyan-300 uppercase shrink-0 mt-0.5 w-24 truncate">
                        {evt.agent_name || evt.event_type}
                      </span>
                      <span className="flex-1">{evt.message}</span>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {evt.timestamp ? parseUtcDate(evt.timestamp).toLocaleTimeString() : ''}
                      </span>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}

            {streamingText && (
              <div className="mt-4 rounded-2xl bg-navy-950/80 border border-cyan-400/25 p-5">
                <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-300 mb-2 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Orchestrator Output
                </div>
                <MarkdownView content={streamingText} />
              </div>
            )}

            {activeWorkflow?.error_message && (
              <div className="mt-4 rounded-xl bg-rose-500/15 border border-rose-400/35 p-3 text-xs text-rose-200">
                <strong>Execution Error:</strong> {activeWorkflow.error_message}
              </div>
            )}
          </div>
        </div>

        {/* Recent Missions */}
        <div className="glass-panel rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-semibold text-white">Recent Missions</h2>
            <button onClick={() => onNavigate('workflows')} className="text-xs text-cyan-300 hover:underline">
              Workflow Studio
            </button>
          </div>
          {recentWorkflows.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">No workflows executed yet.</div>
          ) : (
            <div className="space-y-2.5 overflow-y-auto max-h-96 pr-1">
              {recentWorkflows.map((wf) => (
                <button
                  key={wf.id}
                  onClick={() => onSelectWorkflow(wf.id)}
                  className="w-full text-left rounded-xl bg-navy-950/55 hover:bg-violet-500/10 border border-white/10 hover:border-violet-400/35 p-3 transition"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-medium text-white line-clamp-1">{wf.title}</span>
                    <StatusPill status={wf.status} />
                  </div>
                  <div className="flex items-center gap-3 mt-2 text-[11px] font-mono text-slate-400">
                    <span>{wf.provider || '—'}</span>
                    <span>{formatMs(wf.duration_ms)}</span>
                    <span className="inline-flex items-center gap-1 ml-auto">
                      <Clock className="w-3 h-3" /> {relativeTime(wf.created_at)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
