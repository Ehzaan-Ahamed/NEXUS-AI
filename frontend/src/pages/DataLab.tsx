import React, { useEffect, useState } from 'react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Cell } from 'recharts';
import { Database, Play, Sparkles, Table2, FileDown, AlertTriangle, MessageSquare, TrendingUp } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { DataProfile, DocumentItem, ReportItem } from '../types/nexus';
import { EmptyState, PageHeader } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

const BAR_COLORS = ['#7C3AED', '#06B6D4', '#4F46E5', '#14B8A6', '#E879F9', '#F59E0B'];

export const DataLab: React.FC = () => {
  const [datasets, setDatasets] = useState<DocumentItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [profile, setProfile] = useState<DataProfile | null>(null);
  const [sql, setSql] = useState('SELECT * FROM dataset LIMIT 15');
  const [sqlResult, setSqlResult] = useState<{ columns: string[]; rows: Array<Record<string, unknown>>; summary: string } | null>(null);
  const [cleanResult, setCleanResult] = useState<{ rows_before: number; rows_after: number; duplicates_removed: number; summary: string } | null>(null);
  const [nlQuestion, setNlQuestion] = useState('');
  const [nlAnswer, setNlAnswer] = useState<string | null>(null);
  const [nlLoading, setNlLoading] = useState(false);
  const [reportFormat, setReportFormat] = useState<'pdf' | 'docx' | 'xlsx' | 'csv' | 'markdown'>('pdf');
  const [generatedReport, setGeneratedReport] = useState<ReportItem | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const askDataset = async () => {
    if (!selectedId || !nlQuestion.trim()) return;
    setNlLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ answer: string }>('/api/data-lab/ask', {
        method: 'POST',
        body: JSON.stringify({ document_id: selectedId, question: nlQuestion.trim() }),
      });
      setNlAnswer(res.answer);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Dataset question failed.');
    } finally {
      setNlLoading(false);
    }
  };

  const generateReport = async () => {
    if (!selectedId || !profile) return;
    setError('');
    try {
      const rpt = await apiFetch<ReportItem>('/api/reports/generate', {
        method: 'POST',
        body: JSON.stringify({
          title: `Analytics Report — ${profile.filename}`,
          format: reportFormat,
          report_type: 'sales_performance',
          document_id: selectedId,
        }),
      });
      setGeneratedReport(rpt);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Report generation failed.');
    }
  };

  const loadDatasets = async () => {
    const res = await apiFetch<{ datasets: DocumentItem[] }>('/api/data-lab/datasets');
    setDatasets(res.datasets);
    if (res.datasets.length > 0 && !selectedId) {
      setSelectedId(res.datasets[0].id);
    }
  };

  useEffect(() => {
    loadDatasets();
  }, []);

  useEffect(() => {
    if (!selectedId) return;
    setLoading(true);
    setError('');
    setSqlResult(null);
    setCleanResult(null);
    apiFetch<DataProfile>(`/api/data-lab/profile/${selectedId}?top_n=6`)
      .then((p) => setProfile(p))
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to profile dataset.'))
      .finally(() => setLoading(false));
  }, [selectedId]);

  const runSql = async () => {
    if (!selectedId) return;
    setError('');
    try {
      const res = await apiFetch<{ columns: string[]; rows: Array<Record<string, unknown>>; summary: string }>('/api/data-lab/sql', {
        method: 'POST',
        body: JSON.stringify({ document_id: selectedId, query: sql }),
      });
      setSqlResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SQL query failed.');
    }
  };

  const runClean = async () => {
    if (!selectedId) return;
    setError('');
    try {
      const res = await apiFetch<{ rows_before: number; rows_after: number; duplicates_removed: number; summary: string }>('/api/data-lab/clean', {
        method: 'POST',
        body: JSON.stringify({ document_id: selectedId }),
      });
      setCleanResult(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cleaning failed.');
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Real Pandas Analytics Engine"
        title="Data Lab"
        subtitle="Profile real uploaded CSV and XLSX datasets, compute live statistical summaries, run safe read-only SQLite queries, and preview data cleaning operations."
        actions={
          datasets.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="glass-panel rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
              >
                {datasets.map((d) => (
                  <option key={d.id} value={d.id}>{d.filename} ({d.row_count ?? '?'} rows)</option>
                ))}
              </select>
              <button onClick={runClean} className="px-3.5 py-2 rounded-xl bg-teal-500/20 border border-teal-400/40 text-xs text-teal-200 flex items-center gap-1.5 hover:bg-teal-500/30">
                <Sparkles className="w-3.5 h-3.5" /> Clean Preview
              </button>
            </div>
          )
        }
      />

      {error && (
        <div className="mb-4 rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-2.5 text-xs text-rose-200">{error}</div>
      )}

      {datasets.length === 0 ? (
        <EmptyState
          icon={<Database className="w-6 h-6" />}
          title="No Tabular Datasets Uploaded"
          description="Upload a real CSV or XLSX file in Document Intelligence or Command Centre to unlock live Pandas profiling, charts, and SQL querying."
        />
      ) : loading || !profile ? (
        <div className="glass-panel rounded-2xl p-10 text-center text-sm text-slate-400">Profiling dataset with Pandas...</div>
      ) : (
        <div className="space-y-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {[
              { label: 'Rows', value: profile.row_count.toLocaleString(), tone: 'text-white' },
              { label: 'Columns', value: profile.column_count.toString(), tone: 'text-cyan-300' },
              { label: 'Duplicates', value: profile.duplicate_rows.toString(), tone: profile.duplicate_rows > 0 ? 'text-amber-300' : 'text-emerald-300' },
              {
                label: 'Total Missing',
                value: Object.values(profile.missing_values).reduce((a, b) => a + b, 0).toString(),
                tone: 'text-violet-300',
              },
            ].map((k) => (
              <div key={k.label} className="glass-panel rounded-2xl p-4">
                <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">{k.label}</div>
                <div className={`font-display text-2xl font-bold mt-1 ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          {cleanResult && (
            <div className="rounded-xl bg-teal-500/15 border border-teal-400/35 px-4 py-3 text-xs text-teal-100">
              {cleanResult.summary} (Rows: {cleanResult.rows_before} → {cleanResult.rows_after})
            </div>
          )}

          {/* Charts + Numeric Stats */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="glass-panel-glow rounded-3xl p-5">
              <div className="text-xs font-mono uppercase tracking-wider text-cyan-300 mb-3">
                {profile.top_rankings.length > 0
                  ? `Top Rankings: ${profile.top_rankings[0].dimension} by ${profile.top_rankings[0].metric}`
                  : 'Top Rankings'}
              </div>
              {profile.top_rankings.length === 0 ? (
                <div className="h-64 flex items-center justify-center text-xs text-slate-400">
                  Requires at least one categorical and one numeric column.
                </div>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={profile.top_rankings}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                      <XAxis dataKey="label" stroke="#94A3B8" fontSize={11} />
                      <YAxis stroke="#94A3B8" fontSize={11} />
                      <Tooltip
                        contentStyle={{ background: '#0B1028', border: '1px solid rgba(124,58,237,0.4)', borderRadius: 12, fontSize: 12 }}
                      />
                      <Bar dataKey="value" radius={[8, 8, 0, 0]}>
                        {profile.top_rankings.map((_, idx) => (
                          <Cell key={idx} fill={BAR_COLORS[idx % BAR_COLORS.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="glass-panel rounded-3xl p-5 overflow-x-auto">
              <div className="text-xs font-mono uppercase tracking-wider text-violet-300 mb-3">Numeric Statistics</div>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 font-mono border-b border-white/10">
                    <th className="py-2 pr-3">Column</th>
                    <th className="py-2 pr-3">Mean</th>
                    <th className="py-2 pr-3">Min</th>
                    <th className="py-2 pr-3">Max</th>
                    <th className="py-2">Sum</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 font-mono">
                  {Object.entries(profile.numeric_stats).map(([col, st]) => (
                    <tr key={col} className="text-slate-200">
                      <td className="py-2 pr-3 text-cyan-200 font-sans font-medium">{col}</td>
                      <td className="py-2 pr-3">{st.mean.toLocaleString()}</td>
                      <td className="py-2 pr-3">{st.min.toLocaleString()}</td>
                      <td className="py-2 pr-3">{st.max.toLocaleString()}</td>
                      <td className="py-2 text-emerald-300">{st.sum.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Export Business Report Bar */}
          <div className="glass-panel rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-200">
              <FileDown className="w-4 h-4 text-cyan-300" />
              <span>Export Business Report from <strong className="text-white">{profile.filename}</strong></span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={reportFormat}
                onChange={(e) => setReportFormat(e.target.value as 'pdf' | 'docx' | 'xlsx' | 'csv' | 'markdown')}
                className="bg-navy-950/80 border border-white/10 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="pdf">PDF Report</option>
                <option value="docx">Word (.docx)</option>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV Data</option>
                <option value="markdown">Markdown (.md)</option>
              </select>
              <button onClick={generateReport} className="btn-primary px-4 py-1.5 rounded-lg text-xs font-semibold text-white">
                Generate Report
              </button>
              {generatedReport && (
                <a
                  href={generatedReport.download_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400/35 text-xs text-emerald-200 hover:bg-emerald-500/30"
                >
                  Download {generatedReport.format.toUpperCase()}
                </a>
              )}
            </div>
          </div>

          {/* Trend Chart & Anomaly Detection */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <div className="glass-panel rounded-3xl p-5">
              <div className="text-xs font-mono uppercase tracking-wider text-teal-300 mb-3 flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4" /> Trend Analysis
              </div>
              {!profile.trend_series || profile.trend_series.length === 0 ? (
                <div className="h-52 flex items-center justify-center text-xs text-slate-400">
                  No date column detected for trend series.
                </div>
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={profile.trend_series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                      <XAxis dataKey="period" stroke="#94A3B8" fontSize={10} />
                      <YAxis stroke="#94A3B8" fontSize={10} />
                      <Tooltip contentStyle={{ background: '#0B1028', border: '1px solid rgba(20,184,166,0.4)', borderRadius: 12, fontSize: 12 }} />
                      <Line type="monotone" dataKey="value" stroke="#2DD4BF" strokeWidth={2.5} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="glass-panel rounded-3xl p-5">
              <div className="text-xs font-mono uppercase tracking-wider text-amber-300 mb-3 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4" /> Anomaly Detection (IQR)
              </div>
              {!profile.anomalies || profile.anomalies.length === 0 ? (
                <div className="h-52 flex items-center justify-center text-xs text-emerald-300/80">
                  No statistical outliers detected outside 1.5× IQR bounds.
                </div>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {profile.anomalies.map((an, i) => (
                    <div key={i} className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-3 py-2 text-xs flex items-center justify-between gap-2">
                      <span>
                        <strong className="text-amber-200">{an.column}</strong> · Row #{an.row_index}
                      </span>
                      <span className="font-mono text-white">
                        {an.value.toLocaleString()} <span className="text-[10px] text-amber-300">({an.direction})</span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Natural-Language Dataset Q&A */}
          <div className="glass-panel rounded-3xl p-5">
            <div className="text-xs font-mono uppercase tracking-wider text-violet-300 mb-3 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4" /> Ask Data Agent (Natural Language)
            </div>
            <div className="flex gap-2">
              <input
                value={nlQuestion}
                onChange={(e) => setNlQuestion(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && askDataset()}
                placeholder="Example: Which product generated the most revenue and are there data quality issues?"
                className="flex-1 rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
              />
              <button
                onClick={askDataset}
                disabled={nlLoading || !nlQuestion.trim()}
                className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white shrink-0"
              >
                {nlLoading ? 'Analyzing...' : 'Ask AI'}
              </button>
            </div>
            {nlAnswer && (
              <div className="mt-3 rounded-xl bg-navy-950/75 border border-cyan-400/25 p-4">
                <MarkdownView content={nlAnswer} />
              </div>
            )}
          </div>

          {/* Safe Read-Only SQL Console */}
          <div className="glass-panel rounded-3xl p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-cyan-300">
                <Table2 className="w-4 h-4" /> Read-Only SQL Console (table: `dataset`)
              </div>
              <span className="text-[10px] text-slate-400 font-mono">SELECT / WITH only · Mutating statements blocked</span>
            </div>
            <div className="flex gap-2">
              <textarea
                rows={2}
                value={sql}
                onChange={(e) => setSql(e.target.value)}
                className="flex-1 rounded-xl bg-navy-950/80 border border-white/10 p-3 font-mono text-xs text-cyan-100 focus:outline-none focus:border-cyan-400"
              />
              <button onClick={runSql} className="btn-primary px-5 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 shrink-0">
                <Play className="w-4 h-4" /> Run Query
              </button>
            </div>
            {sqlResult && (
              <div className="mt-4 overflow-x-auto rounded-xl border border-white/10 bg-navy-950/60">
                <div className="px-3 py-2 text-[11px] font-mono text-emerald-300 border-b border-white/10">{sqlResult.summary}</div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-400 font-mono border-b border-white/10">
                      {sqlResult.columns.map((c) => <th key={c} className="px-3 py-2">{c}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {sqlResult.rows.map((r, idx) => (
                      <tr key={idx} className="text-slate-200">
                        {sqlResult.columns.map((c) => <td key={c} className="px-3 py-1.5 font-mono text-[11px]">{String(r[c] ?? '')}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
