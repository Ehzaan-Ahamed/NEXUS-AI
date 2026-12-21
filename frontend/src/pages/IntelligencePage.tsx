import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart, Bar, LineChart, Line, AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell,
} from 'recharts';
import {
  UploadCloud, FileText, Trash2, Search, GitCompare, FileDown, Sparkles, Database, Play,
  ShieldCheck, Check, X, Brain, Plus, CheckCircle2, Download, RefreshCw, AlertTriangle, TrendingUp,
} from 'lucide-react';
import { apiFetch, formatBytes, formatMs, getToken, parseUtcDate, relativeTime } from '../lib/api';
import {
  ApprovalItem, AuditRecord, DataProfile, DocumentItem, MemoryItem, MonitoringMetrics, ReportItem,
} from '../types/nexus';
import { EmptyBlock, PageIntro, SectionTabs, StatusBadge } from '../components/DesignSystem';
import { MarkdownView } from '../components/MarkdownView';

const CHART_PALETTE = ['#0F1F3D', '#0D7377', '#2A9D8F', '#4A6FA5', '#64748B', '#B45309'];

interface Props {
  initialTab?: string;
  onTabChange: (t: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
  onRefreshMeta: () => void;
  onOpenEmail: () => void;
}

export const IntelligencePage: React.FC<Props> = ({
  initialTab, onTabChange, onNotify, onRefreshMeta, onOpenEmail,
}) => {
  const [tab, setTab] = useState(initialTab || 'documents');
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    if (initialTab && ['documents', 'data-lab', 'approvals', 'memory', 'monitoring', 'audit'].includes(initialTab)) {
      setTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    apiFetch<{ pending_count: number }>('/api/approvals?status=pending')
      .then((r) => setPendingCount(r.pending_count))
      .catch(() => {});
  }, [tab]);

  const switchTab = (next: string) => {
    setTab(next);
    onTabChange(next);
  };

  return (
    <div>
      <PageIntro
        title="Intelligence & Governance"
        description="Analyze uploaded documents and tabular datasets, manage human approvals, curate workspace memory, and review honest system telemetry and audit trails."
      />

      <SectionTabs
        layoutKey="intel"
        active={tab}
        onChange={switchTab}
        tabs={[
          { id: 'documents', label: 'Documents' },
          { id: 'data-lab', label: 'Data Lab' },
          { id: 'approvals', label: 'Approvals', count: pendingCount },
          { id: 'memory', label: 'Memory' },
          { id: 'monitoring', label: 'Monitoring' },
          { id: 'audit', label: 'Audit Logs' },
        ]}
      />

      {tab === 'documents' && <DocumentsTab onNotify={onNotify} />}
      {tab === 'data-lab' && <DataLabTab onNotify={onNotify} onOpenEmail={onOpenEmail} />}
      {tab === 'approvals' && <ApprovalsTab onNotify={onNotify} onCountChange={(c) => { setPendingCount(c); onRefreshMeta(); }} />}
      {tab === 'memory' && <MemoryTab onNotify={onNotify} />}
      {tab === 'monitoring' && <MonitoringTab />}
      {tab === 'audit' && <AuditTab />}
    </div>
  );
};

/* ---------------- Documents ---------------- */
const DocumentsTab: React.FC<{ onNotify: (k: 'success' | 'error' | 'info', t: string) => void }> = ({ onNotify }) => {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [question, setQuestion] = useState('');
  const [querying, setQuerying] = useState(false);
  const [result, setResult] = useState<{
    answer: string | null; llm_error?: string; retrieval_method: string; llm_used: boolean;
    provider?: string; model?: string; latency_ms?: number;
    citations: Array<{ chunk_id: number; filename: string; page_number: number | null; score: number; content: string }>;
  } | null>(null);
  const [comparison, setComparison] = useState<string | null>(null);
  const [keywords, setKeywords] = useState<{ filename: string; classification: string; keywords: Array<{ term: string; count: number }> } | null>(null);
  const [report, setReport] = useState<ReportItem | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => apiFetch<{ documents: DocumentItem[] }>('/api/documents').then((r) => setDocs(r.documents));
  useEffect(() => { load(); }, []);

  const uploadFiles = async (files: File[]) => {
    setUploading(true);
    try {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        const doc = await apiFetch<DocumentItem>('/api/documents/upload', { method: 'POST', body: fd });
        setDocs((p) => [doc, ...p]);
        setSelectedIds((p) => [...p, doc.id]);
      }
      onNotify('success', `Uploaded ${files.length} file(s).`);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setQuerying(true);
    try {
      const res = await apiFetch<typeof result>('/api/documents/query', {
        method: 'POST',
        body: JSON.stringify({ question: question.trim(), document_ids: selectedIds, top_k: 5 }),
      });
      setResult(res);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Query failed.');
    } finally {
      setQuerying(false);
    }
  };

  const compare = async () => {
    if (selectedIds.length < 2) return onNotify('info', 'Select at least 2 documents to compare.');
    try {
      const res = await apiFetch<{ comparison: string }>('/api/documents/compare', {
        method: 'POST', body: JSON.stringify({ document_ids: selectedIds }),
      });
      setComparison(res.comparison);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Comparison failed.');
    }
  };

  const exportPdf = async (doc: DocumentItem) => {
    const rpt = await apiFetch<ReportItem>('/api/reports/generate', {
      method: 'POST',
      body: JSON.stringify({ title: `Summary — ${doc.filename}`, format: 'pdf', document_id: doc.id }),
    });
    setReport(rpt);
    onNotify('success', `Generated PDF report: ${rpt.title}`);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-5 space-y-4">
        <div
          onClick={() => fileRef.current?.click()}
          className="cursor-pointer bg-white border-2 border-dashed border-stone-strong hover:border-brand-teal rounded-xl p-7 text-center transition"
        >
          <input
            ref={fileRef} type="file" multiple accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls" className="hidden"
            onChange={(e) => { const fs = Array.from(e.target.files || []); if (fs.length) uploadFiles(fs); e.target.value = ''; }}
          />
          <UploadCloud className="w-6 h-6 text-brand-teal mx-auto mb-2" />
          <div className="text-sm font-semibold text-navy-900">{uploading ? 'Extracting & indexing...' : 'Upload documents'}</div>
          <div className="text-xs text-ink-muted mt-0.5">PDF, DOCX, TXT, CSV, or XLSX (multiple supported)</div>
        </div>

        <div className="ent-panel overflow-hidden">
          <div className="px-4 py-3 border-b border-stone-line bg-stone-soft/50 flex items-center justify-between">
            <span className="text-xs font-semibold text-navy-900">Indexed Library ({docs.length})</span>
            {selectedIds.length >= 2 && (
              <button onClick={compare} className="text-xs font-semibold text-brand-teal inline-flex items-center gap-1 hover:underline">
                <GitCompare className="w-3.5 h-3.5" /> Compare ({selectedIds.length})
              </button>
            )}
          </div>
          {docs.length === 0 ? (
            <p className="p-6 text-xs text-ink-muted text-center">No documents uploaded yet.</p>
          ) : (
            <div className="divide-y divide-stone-line max-h-[420px] overflow-y-auto">
              {docs.map((d) => {
                const checked = selectedIds.includes(d.id);
                return (
                  <div key={d.id} className={`p-3.5 flex items-start gap-2.5 ${checked ? 'bg-brand-teal-soft/40' : 'bg-white'}`}>
                    <input
                      type="checkbox" checked={checked} className="mt-1 accent-brand-teal"
                      onChange={() => setSelectedIds((p) => (checked ? p.filter((x) => x !== d.id) : [...p, d.id]))}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-navy-900 shrink-0" />
                        <span className="text-xs font-semibold text-ink truncate">{d.filename}</span>
                      </div>
                      <div className="text-[10px] font-mono text-ink-muted mt-1 flex flex-wrap gap-2">
                        <span className="uppercase">{d.file_type}</span>
                        <span>{formatBytes(d.file_size_bytes)}</span>
                        <span>{d.chunk_count} chunks</span>
                        <span className="text-brand-teal">{d.index_method}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        title="Extract keywords & classification"
                        className="px-2 py-1 rounded border border-stone-line bg-canvas hover:border-navy-900 text-[10px] font-medium text-ink inline-flex items-center gap-1 transition"
                        onClick={() => apiFetch<typeof keywords>(`/api/documents/${d.id}/keywords`).then(setKeywords)}
                      >
                        <Sparkles className="w-3 h-3 text-brand-teal" /> Keywords
                      </button>
                      <button
                        title="Generate & download PDF summary"
                        className="px-2 py-1 rounded border border-stone-line bg-canvas hover:border-brand-teal text-[10px] font-medium text-ink inline-flex items-center gap-1 transition"
                        onClick={() => exportPdf(d)}
                      >
                        <FileDown className="w-3 h-3 text-navy-900" /> PDF
                      </button>
                      <button
                        title="Delete document"
                        className="p-1 text-ink-muted hover:text-rose-700"
                        onClick={async () => { await apiFetch(`/api/documents/${d.id}`, { method: 'DELETE' }); load(); }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="lg:col-span-7 ent-panel p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-navy-900">Document Q&A (Grounded RAG)</h2>
          <span className="text-[11px] font-mono text-ink-muted">{selectedIds.length ? `${selectedIds.length} selected` : 'All documents'}</span>
        </div>

        <form onSubmit={ask} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-ink-muted absolute left-3 top-2.5" />
            <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask a question grounded in your documents..." className="ent-input pl-9" />
          </div>
          <button type="submit" disabled={querying || !question.trim()} className="ent-btn-primary shrink-0">
            {querying ? 'Searching...' : 'Ask'}
          </button>
        </form>

        {report && (
          <div className="rounded-lg bg-teal-50 border border-teal-200 px-3.5 py-2.5 text-xs text-teal-900 flex items-center justify-between">
            <span>Generated report: <strong>{report.title}</strong></span>
            <a href={report.download_url} target="_blank" rel="noopener noreferrer" className="font-semibold underline">Download PDF</a>
          </div>
        )}

        {keywords && (
          <div className="rounded-lg bg-canvas border border-stone-line p-3.5">
            <div className="flex items-center justify-between text-xs mb-2">
              <strong className="text-navy-900">{keywords.filename}</strong>
              <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-white border border-stone-line text-ink-secondary">{keywords.classification.replace(/_/g, ' ')}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {keywords.keywords.map((k) => (
                <span key={k.term} className="text-[11px] font-mono px-2 py-0.5 rounded bg-white border border-stone-line text-ink">{k.term} ({k.count})</span>
              ))}
            </div>
          </div>
        )}

        {comparison && (
          <div className="rounded-lg bg-canvas border border-stone-line p-4">
            <div className="text-xs font-mono uppercase text-brand-teal font-semibold mb-2">Document Comparison</div>
            <MarkdownView content={comparison} />
          </div>
        )}

        {result && (
          <div className="space-y-4">
            {result.llm_used && result.answer ? (
              <div className="rounded-lg bg-canvas border border-teal-200 p-4">
                <div className="text-[11px] font-mono text-brand-teal mb-2 flex justify-between">
                  <span>{result.provider} / {result.model}</span>
                  <span>{result.latency_ms} ms · {result.retrieval_method}</span>
                </div>
                <MarkdownView content={result.answer} />
              </div>
            ) : (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                {result.llm_error || 'LLM unavailable — showing retrieved source citations below.'}
              </div>
            )}
            <div className="space-y-2">
              <div className="text-[11px] font-mono uppercase text-ink-muted">Source Citations ({result.citations.length})</div>
              {result.citations.map((c, i) => (
                <div key={c.chunk_id} className="rounded-lg bg-white border border-stone-line p-3 text-xs">
                  <div className="flex justify-between font-mono text-[11px] text-navy-900 font-semibold mb-1">
                    <span>[{i + 1}] {c.filename}{c.page_number ? ` · p.${c.page_number}` : ''}</span>
                    <span className="text-brand-teal">score {c.score}</span>
                  </div>
                  <p className="text-ink-secondary whitespace-pre-wrap line-clamp-4">{c.content}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* ---------------- Data Lab ---------------- */
const DataLabTab: React.FC<{ onNotify: (k: 'success' | 'error' | 'info', t: string) => void; onOpenEmail: () => void }> = ({ onNotify, onOpenEmail }) => {
  const [datasets, setDatasets] = useState<DocumentItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [profile, setProfile] = useState<DataProfile | null>(null);
  const [sql, setSql] = useState('SELECT * FROM dataset LIMIT 15');
  const [sqlRes, setSqlRes] = useState<{ columns: string[]; rows: Array<Record<string, unknown>>; summary: string } | null>(null);
  const [nlQ, setNlQ] = useState('');
  const [nlA, setNlA] = useState<string | null>(null);
  const [nlBusy, setNlBusy] = useState(false);
  const [fmt, setFmt] = useState<'pdf' | 'docx' | 'xlsx' | 'csv' | 'markdown'>('pdf');
  const [rpt, setRpt] = useState<ReportItem | null>(null);

  useEffect(() => {
    apiFetch<{ datasets: DocumentItem[] }>('/api/data-lab/datasets').then((r) => {
      setDatasets(r.datasets);
      if (r.datasets[0]) setSelectedId(r.datasets[0].id);
    });
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    apiFetch<DataProfile>(`/api/data-lab/profile/${selectedId}?top_n=6`).then(setProfile).catch((e) => onNotify('error', e.message));
  }, [selectedId]);

  const runReport = async () => {
    if (!profile) return;
    try {
      const out = await apiFetch<ReportItem>('/api/reports/generate', {
        method: 'POST',
        body: JSON.stringify({ title: `Data Report — ${profile.filename}`, format: fmt, report_type: 'sales_performance', document_id: selectedId }),
      });
      setRpt(out);
      onNotify('success', `Generated ${fmt.toUpperCase()} report.`);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Report generation failed.');
    }
  };

  if (datasets.length === 0) {
    return <EmptyBlock icon={<Database className="w-5 h-5" />} title="No datasets uploaded" description="Upload a CSV or Excel file in Documents to profile statistics, trends, anomalies, and SQL queries." />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <select value={selectedId} onChange={(e) => setSelectedId(e.target.value)} className="ent-input sm:w-auto font-medium">
          {datasets.map((d) => <option key={d.id} value={d.id}>{d.filename} ({d.row_count ?? '?'} rows)</option>)}
        </select>
        <div className="flex items-center gap-2 flex-wrap">
          <select value={fmt} onChange={(e) => setFmt(e.target.value as typeof fmt)} className="ent-input w-auto text-xs">
            <option value="pdf">PDF</option>
            <option value="docx">DOCX</option>
            <option value="xlsx">XLSX</option>
            <option value="csv">CSV</option>
            <option value="markdown">Markdown</option>
          </select>
          <button onClick={runReport} className="ent-btn-primary text-xs"><FileDown className="w-3.5 h-3.5" /> Export Report</button>
          {rpt && (
            <>
              <a href={rpt.download_url} target="_blank" rel="noopener noreferrer" className="ent-btn-teal text-xs">Download {rpt.format.toUpperCase()}</a>
              <button onClick={onOpenEmail} className="ent-btn-secondary text-xs">Email report</button>
            </>
          )}
        </div>
      </div>

      {profile && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Rows', val: profile.row_count.toLocaleString() },
              { label: 'Columns', val: profile.column_count },
              { label: 'Duplicates', val: profile.duplicate_rows },
              { label: 'Missing cells', val: Object.values(profile.missing_values).reduce((a, b) => a + b, 0) },
            ].map((k) => (
              <div key={k.label} className="ent-panel p-4">
                <div className="text-xs text-ink-muted">{k.label}</div>
                <div className="font-display text-2xl font-bold text-navy-900 mt-1">{k.val}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="ent-panel p-5">
              <h3 className="text-sm font-bold text-navy-900 mb-3">
                {profile.top_rankings[0] ? `Top ${profile.top_rankings[0].dimension} by ${profile.top_rankings[0].metric}` : 'Top Rankings'}
              </h3>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={profile.top_rankings}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E4E2DA" />
                    <XAxis dataKey="label" stroke="#71717A" fontSize={11} />
                    <YAxis stroke="#71717A" fontSize={11} />
                    <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #E4E2DA', borderRadius: 8, fontSize: 12 }} />
                    <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                      {profile.top_rankings.map((_, idx) => <Cell key={idx} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="ent-panel p-5">
              <h3 className="text-sm font-bold text-navy-900 mb-3 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-brand-teal" /> Trend Series
              </h3>
              {profile.trend_series && profile.trend_series.length > 0 ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={profile.trend_series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E4E2DA" />
                      <XAxis dataKey="period" stroke="#71717A" fontSize={10} />
                      <YAxis stroke="#71717A" fontSize={10} />
                      <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #E4E2DA', borderRadius: 8, fontSize: 12 }} />
                      <Line type="monotone" dataKey="value" stroke="#0D7377" strokeWidth={2.5} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="text-xs text-ink-muted py-16 text-center">No date column detected for trend analysis.</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="ent-panel p-5 overflow-x-auto">
              <h3 className="text-sm font-bold text-navy-900 mb-3">Statistical Summary</h3>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left font-mono text-ink-muted border-b border-stone-line">
                    <th className="py-2 pr-3">Column</th><th className="py-2 pr-3">Mean</th><th className="py-2 pr-3">Min</th><th className="py-2 pr-3">Max</th><th className="py-2">Sum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-line font-mono">
                  {Object.entries(profile.numeric_stats).map(([col, s]) => (
                    <tr key={col}>
                      <td className="py-2 pr-3 font-sans font-medium text-ink">{col}</td>
                      <td className="py-2 pr-3">{s.mean.toLocaleString()}</td>
                      <td className="py-2 pr-3">{s.min.toLocaleString()}</td>
                      <td className="py-2 pr-3">{s.max.toLocaleString()}</td>
                      <td className="py-2 font-semibold text-navy-900">{s.sum.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ent-panel p-5">
              <h3 className="text-sm font-bold text-navy-900 mb-3 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600" /> Anomaly Detection (IQR)
              </h3>
              {profile.anomalies && profile.anomalies.length > 0 ? (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {profile.anomalies.map((a, i) => (
                    <div key={i} className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs flex justify-between">
                      <span><strong>{a.column}</strong> · Row #{a.row_index}</span>
                      <span className="font-mono font-semibold text-amber-900">{a.value.toLocaleString()} ({a.direction})</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-teal-800 bg-teal-50 border border-teal-200 rounded-lg p-3">No statistical outliers detected outside 1.5× IQR bounds.</p>
              )}
            </div>
          </div>

          <div className="ent-panel p-5 space-y-3">
            <h3 className="text-sm font-bold text-navy-900">Ask Dataset (Natural Language)</h3>
            <div className="flex gap-2">
              <input value={nlQ} onChange={(e) => setNlQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && nlQ.trim() && (async () => {
                setNlBusy(true);
                try { const r = await apiFetch<{ answer: string }>('/api/data-lab/ask', { method: 'POST', body: JSON.stringify({ document_id: selectedId, question: nlQ }) }); setNlA(r.answer); }
                catch (e) { onNotify('error', e instanceof Error ? e.message : 'Query failed.'); } finally { setNlBusy(false); }
              })()} placeholder="Ask about top performers, anomalies, or quality issues..." className="ent-input" />
              <button disabled={nlBusy || !nlQ.trim()} onClick={async () => {
                setNlBusy(true);
                try { const r = await apiFetch<{ answer: string }>('/api/data-lab/ask', { method: 'POST', body: JSON.stringify({ document_id: selectedId, question: nlQ }) }); setNlA(r.answer); }
                catch (e) { onNotify('error', e instanceof Error ? e.message : 'Query failed.'); } finally { setNlBusy(false); }
              }} className="ent-btn-primary shrink-0">{nlBusy ? 'Analyzing...' : 'Ask'}</button>
            </div>
            {nlA && <div className="rounded-lg bg-canvas border border-stone-line p-4"><MarkdownView content={nlA} /></div>}
          </div>

          <div className="ent-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-navy-900">Read-Only SQL Console</h3>
              <span className="text-[11px] font-mono text-ink-muted">Table: dataset · SELECT / WITH only</span>
            </div>
            <div className="flex gap-2">
              <textarea rows={2} value={sql} onChange={(e) => setSql(e.target.value)} className="ent-input font-mono text-xs" />
              <button onClick={async () => {
                try { setSqlRes(await apiFetch<typeof sqlRes>('/api/data-lab/sql', { method: 'POST', body: JSON.stringify({ document_id: selectedId, query: sql }) })); }
                catch (e) { onNotify('error', e instanceof Error ? e.message : 'SQL failed.'); }
              }} className="ent-btn-secondary shrink-0"><Play className="w-3.5 h-3.5" /> Run</button>
            </div>
            {sqlRes && (
              <div className="overflow-x-auto border border-stone-line rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-stone-soft border-b border-stone-line font-mono text-ink-muted">
                    <tr>{sqlRes.columns.map((c) => <th key={c} className="text-left px-3 py-2">{c}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-stone-line font-mono">
                    {sqlRes.rows.map((r, i) => <tr key={i}>{sqlRes.columns.map((c) => <td key={c} className="px-3 py-1.5">{String(r[c] ?? '')}</td>)}</tr>)}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

/* ---------------- Approvals ---------------- */
const ApprovalsTab: React.FC<{ onNotify: (k: 'success' | 'error' | 'info', t: string) => void; onCountChange: (c: number) => void }> = ({ onNotify, onCountChange }) => {
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = async () => {
    const r = await apiFetch<{ approvals: ApprovalItem[]; pending_count: number }>('/api/approvals?status=all');
    setItems(r.approvals);
    onCountChange(r.pending_count);
  };
  useEffect(() => { load(); }, []);

  const decide = async (id: string, decision: 'approved' | 'rejected') => {
    try {
      const res = await apiFetch<{ email_delivery?: { status: string; error?: string } }>(`/api/approvals/${id}/decide`, {
        method: 'POST', body: JSON.stringify({ decision, note: notes[id] || '' }),
      });
      if (res.email_delivery) {
        onNotify(res.email_delivery.status === 'sent' ? 'success' : 'error', res.email_delivery.status === 'sent' ? 'Email approved and delivered!' : `Email approval recorded; delivery status: ${res.email_delivery.status}. ${res.email_delivery.error || ''}`);
      } else {
        onNotify('success', `Request ${decision}.`);
      }
      load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Decision failed.');
    }
  };

  if (items.length === 0) return <EmptyBlock icon={<ShieldCheck className="w-5 h-5" />} title="No approval requests" description="High-impact actions like sending external emails pause here for review." />;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {items.map((a) => (
        <div key={a.id} className={`ent-panel p-5 space-y-3 ${a.status === 'pending' ? 'border-amber-300' : ''}`}>
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-mono uppercase text-ink-muted">{a.action_type} · {a.risk_level} risk</div>
              <h3 className="text-sm font-bold text-navy-900 mt-0.5">{a.title}</h3>
            </div>
            <StatusBadge status={a.status} />
          </div>
          <p className="text-xs text-ink-secondary">{a.description}</p>
          {a.payload && <pre className="rounded-lg bg-canvas border border-stone-line p-3 text-[11px] font-mono overflow-auto max-h-40">{JSON.stringify(a.payload, null, 2)}</pre>}
          {a.status === 'pending' ? (
            <div className="space-y-2 pt-1">
              <input value={notes[a.id] || ''} onChange={(e) => setNotes((p) => ({ ...p, [a.id]: e.target.value }))} placeholder="Optional review note..." className="ent-input text-xs" />
              <div className="flex gap-2">
                <button onClick={() => decide(a.id, 'approved')} className="ent-btn-teal flex-1 text-xs"><Check className="w-3.5 h-3.5" /> Approve</button>
                <button onClick={() => decide(a.id, 'rejected')} className="ent-btn-danger flex-1 text-xs"><X className="w-3.5 h-3.5" /> Reject</button>
              </div>
            </div>
          ) : a.review_note ? <div className="text-xs text-ink-muted">Note: {a.review_note}</div> : null}
        </div>
      ))}
    </div>
  );
};

/* ---------------- Memory ---------------- */
const MemoryTab: React.FC<{ onNotify: (k: 'success' | 'error' | 'info', t: string) => void }> = ({ onNotify }) => {
  const [entries, setEntries] = useState<MemoryItem[]>([]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [show, setShow] = useState(false);

  const load = () => apiFetch<{ entries: MemoryItem[] }>('/api/memory').then((r) => setEntries(r.entries));
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button onClick={() => setShow(!show)} className="ent-btn-primary text-xs"><Plus className="w-3.5 h-3.5" /> Add preference</button>
      </div>
      {show && (
        <form onSubmit={async (e) => {
          e.preventDefault();
          await apiFetch('/api/memory', { method: 'POST', body: JSON.stringify({ memory_type: 'preference', title, content, user_approved: true }) });
          setTitle(''); setContent(''); setShow(false); onNotify('success', 'Saved workspace preference.'); load();
        }} className="ent-panel p-5 space-y-3">
          <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Preference title" className="ent-input" />
          <textarea required rows={2} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Rule or context for agents..." className="ent-input" />
          <button type="submit" className="ent-btn-primary text-xs">Save</button>
        </form>
      )}
      {entries.length === 0 ? (
        <EmptyBlock icon={<Brain className="w-5 h-5" />} title="Memory vault is empty" description="Approved preferences and completed workflow summaries appear here." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {entries.map((m) => (
            <div key={m.id} className="ent-panel p-4 flex flex-col">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-stone-soft border border-stone-line text-ink-secondary">{m.memory_type}</span>
                <div className="flex gap-1">
                  <button onClick={() => apiFetch(`/api/memory/${m.id}/approve`, { method: 'POST' }).then(load)} className={m.user_approved ? 'text-teal-700' : 'text-ink-muted'}><CheckCircle2 className="w-4 h-4" /></button>
                  <button onClick={() => apiFetch(`/api/memory/${m.id}`, { method: 'DELETE' }).then(load)} className="text-ink-muted hover:text-rose-700"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </div>
              <h4 className="text-sm font-semibold text-navy-900 mt-2.5">{m.title}</h4>
              <p className="text-xs text-ink-secondary mt-1 flex-1 line-clamp-4">{m.content}</p>
              <div className="text-[10px] font-mono text-ink-muted mt-3 flex justify-between">
                <span>{m.user_approved ? 'Approved' : 'Unapproved'}</span>
                <span>{relativeTime(m.created_at)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/* ---------------- Monitoring ---------------- */
const MonitoringTab: React.FC = () => {
  const [data, setData] = useState<MonitoringMetrics | null>(null);
  const load = () => apiFetch<MonitoringMetrics>('/api/monitoring').then(setData);
  useEffect(() => { load(); }, []);
  if (!data) return <div className="ent-panel p-8 text-center text-sm text-ink-muted">Loading metrics...</div>;

  return (
    <div className="space-y-6">
      <div className="flex justify-end"><button onClick={load} className="ent-btn-secondary text-xs"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button></div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: 'Total missions', val: data.total_executions },
          { label: 'Completed', val: data.successful_executions },
          { label: 'Failed', val: data.failed_executions },
          { label: 'Avg duration', val: data.avg_execution_duration_ms !== null ? formatMs(data.avg_execution_duration_ms) : '—' },
          { label: 'Provider latency', val: data.avg_provider_latency_ms !== null ? formatMs(data.avg_provider_latency_ms) : '—' },
          { label: 'Reported tokens', val: data.total_tokens_reported !== null ? data.total_tokens_reported.toLocaleString() : 'Unavailable' },
          { label: 'Tool success rate', val: data.tool_success_rate_pct !== null ? `${data.tool_success_rate_pct}%` : '—' },
          { label: 'Emails sent', val: data.email_stats?.sent ?? 0 },
        ].map((k) => (
          <div key={k.label} className="ent-panel p-4">
            <div className="text-xs text-ink-muted">{k.label}</div>
            <div className="font-display text-xl font-bold text-navy-900 mt-1">{k.val}</div>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="ent-panel p-5">
          <h3 className="text-sm font-bold text-navy-900 mb-3">Workflow Duration Trend (ms)</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.recent_history.filter((h) => h.duration_ms !== null)}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E2DA" />
                <XAxis dataKey="id" stroke="#71717A" fontSize={10} tickFormatter={(v: string) => v.slice(-5)} />
                <YAxis stroke="#71717A" fontSize={10} />
                <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #E4E2DA', borderRadius: 8, fontSize: 12 }} />
                <Area type="monotone" dataKey="duration_ms" stroke="#0D7377" fill="#E6F4F3" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="ent-panel p-5">
          <h3 className="text-sm font-bold text-navy-900 mb-3">Agent Execution Breakdown</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.agent_breakdown}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E4E2DA" />
                <XAxis dataKey="agent_name" stroke="#71717A" fontSize={10} />
                <YAxis stroke="#71717A" fontSize={10} />
                <Tooltip contentStyle={{ background: '#FFFFFF', border: '1px solid #E4E2DA', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="completed_steps" fill="#0D7377" radius={[4, 4, 0, 0]} name="Completed" />
                <Bar dataKey="failed_steps" fill="#BE123C" radius={[4, 4, 0, 0]} name="Failed" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ---------------- Audit ---------------- */
const AuditTab: React.FC = () => {
  const [rows, setRows] = useState<AuditRecord[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');

  const load = () => apiFetch<{ records: AuditRecord[] }>(`/api/audit?q=${encodeURIComponent(q)}&status=${status}`).then((r) => setRows(r.records));
  useEffect(() => { load(); }, [status]);

  const exportCsv = async () => {
    const token = getToken();
    const res = await fetch('/api/audit/export/csv', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'nexus_audit_log.csv'; a.click(); URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Filter actor, tool, action..." className="ent-input flex-1 min-w-[220px]" />
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="ent-input w-auto">
          <option value="all">All statuses</option><option value="success">Success</option><option value="failed">Failed</option><option value="denied">Denied</option><option value="pending_approval">Pending approval</option>
        </select>
        <button onClick={exportCsv} className="ent-btn-secondary text-xs"><Download className="w-3.5 h-3.5" /> Export CSV</button>
      </div>
      <div className="ent-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-stone-soft border-b border-stone-line font-mono text-ink-muted">
              <tr>
                <th className="text-left py-3 px-4">Timestamp</th><th className="text-left py-3 px-4">Actor</th>
                <th className="text-left py-3 px-4">Component</th><th className="text-left py-3 px-4">Action</th>
                <th className="text-left py-3 px-4">Risk</th><th className="text-left py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-line">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-canvas">
                  <td className="py-2.5 px-4 font-mono text-ink-muted whitespace-nowrap">{r.created_at ? parseUtcDate(r.created_at).toLocaleString() : '—'}</td>
                  <td className="py-2.5 px-4">{r.actor_email || r.agent_name || 'system'}</td>
                  <td className="py-2.5 px-4 font-mono text-navy-900 font-medium">{r.tool_name}</td>
                  <td className="py-2.5 px-4">{r.action}</td>
                  <td className="py-2.5 px-4 uppercase font-mono text-[10px]">{r.risk_level}</td>
                  <td className="py-2.5 px-4"><StatusBadge status={r.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
