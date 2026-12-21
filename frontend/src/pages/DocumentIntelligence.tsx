import React, { useEffect, useRef, useState } from 'react';
import { UploadCloud, FileText, Trash2, Search, BookOpen, AlertTriangle, Sparkles, GitCompare, FileDown } from 'lucide-react';
import { apiFetch, formatBytes } from '../lib/api';
import { DocumentItem, ReportItem } from '../types/nexus';
import { PageHeader } from '../components/ui';
import { MarkdownView } from '../components/MarkdownView';

interface Citation {
  chunk_id: number;
  filename: string;
  page_number: number | null;
  score: number;
  content: string;
}

interface QueryResult {
  answer: string | null;
  llm_error?: string;
  citations: Citation[];
  retrieval_method: string;
  llm_used: boolean;
  provider?: string;
  model?: string;
  latency_ms?: number;
}

export const DocumentIntelligence: React.FC = () => {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [question, setQuestion] = useState('');
  const [querying, setQuerying] = useState(false);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [comparison, setComparison] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [keywords, setKeywords] = useState<{ filename: string; classification: string; keywords: Array<{ term: string; count: number }> } | null>(null);
  const [docReport, setDocReport] = useState<ReportItem | null>(null);
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const compareSelected = async () => {
    if (selectedIds.length < 2) {
      setError('Check at least 2 documents in the library to compare.');
      return;
    }
    setComparing(true);
    setError('');
    try {
      const res = await apiFetch<{ comparison: string }>('/api/documents/compare', {
        method: 'POST',
        body: JSON.stringify({ document_ids: selectedIds }),
      });
      setComparison(res.comparison);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed.');
    } finally {
      setComparing(false);
    }
  };

  const inspectKeywords = async (docId: string) => {
    const res = await apiFetch<{ filename: string; classification: string; keywords: Array<{ term: string; count: number }> }>(
      `/api/documents/${docId}/keywords`
    );
    setKeywords(res);
  };

  const exportDocReport = async (doc: DocumentItem) => {
    const rpt = await apiFetch<ReportItem>('/api/reports/generate', {
      method: 'POST',
      body: JSON.stringify({
        title: `Document Summary — ${doc.filename}`,
        format: 'pdf',
        report_type: 'executive_summary',
        document_id: doc.id,
      }),
    });
    setDocReport(rpt);
  };

  const load = async () => {
    const res = await apiFetch<{ documents: DocumentItem[] }>('/api/documents');
    setDocs(res.documents);
  };

  useEffect(() => {
    load();
  }, []);

  const uploadFile = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const doc = await apiFetch<DocumentItem>('/api/documents/upload', { method: 'POST', body: fd });
      setDocs((prev) => [doc, ...prev]);
      setSelectedIds((prev) => [...prev, doc.id]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const removeDoc = async (id: string) => {
    await apiFetch(`/api/documents/${id}`, { method: 'DELETE' });
    setDocs((p) => p.filter((d) => d.id !== id));
    setSelectedIds((p) => p.filter((x) => x !== id));
  };

  const askRag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setQuerying(true);
    setError('');
    try {
      const res = await apiFetch<QueryResult>('/api/documents/query', {
        method: 'POST',
        body: JSON.stringify({ question: question.trim(), document_ids: selectedIds, top_k: 5 }),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Query failed.');
    } finally {
      setQuerying(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Multi-Document RAG Pipeline"
        title="Document Intelligence"
        subtitle="Upload PDF, DOCX, TXT, CSV, or XLSX files. Real text extraction, page-aware chunking, embedding vectors when configured (or explicitly labelled lexical TF-IDF), and grounded citation Q&A."
      />

      {error && (
        <div className="mb-4 rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-2.5 text-xs text-rose-200">{error}</div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        {/* Upload & Library */}
        <div className="xl:col-span-2 space-y-4">
          <div
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) uploadFile(f);
            }}
            onClick={() => fileRef.current?.click()}
            className={`cursor-pointer rounded-3xl p-8 text-center border-2 border-dashed transition ${
              dragOver
                ? 'border-cyan-400 bg-cyan-500/15'
                : 'border-violet-400/35 bg-gradient-to-br from-violet-950/35 to-navy-950/60 hover:border-cyan-400/60'
            }`}
          >
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls"
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                files.forEach((f) => uploadFile(f));
                e.target.value = '';
              }}
            />
            <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-violet-500/30 to-cyan-500/30 flex items-center justify-center text-cyan-200 mb-3">
              <UploadCloud className="w-6 h-6" />
            </div>
            <div className="font-display font-semibold text-white text-sm">
              {uploading ? 'Extracting & Indexing...' : 'Drop document or click to upload'}
            </div>
            <div className="text-xs text-slate-400 mt-1">PDF · DOCX · TXT · CSV · XLSX (max 25 MB)</div>
          </div>

          <div className="glass-panel rounded-2xl p-4 space-y-2.5 max-h-[460px] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                Indexed Library ({docs.length})
              </div>
              {selectedIds.length >= 2 && (
                <button
                  onClick={compareSelected}
                  disabled={comparing}
                  className="px-2.5 py-1 rounded-lg bg-violet-500/25 border border-violet-400/40 text-[10px] font-semibold text-violet-100 inline-flex items-center gap-1"
                >
                  <GitCompare className="w-3 h-3" /> {comparing ? 'Comparing...' : `Compare (${selectedIds.length})`}
                </button>
              )}
            </div>
            {docs.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No documents indexed yet.</div>
            ) : (
              docs.map((d) => {
                const checked = selectedIds.includes(d.id);
                return (
                  <div
                    key={d.id}
                    className={`rounded-xl p-3 border transition ${
                      checked ? 'bg-indigo-500/20 border-cyan-400/50' : 'bg-navy-950/60 border-white/10'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedIds((p) => (checked ? p.filter((x) => x !== d.id) : [...p, d.id]))
                        }
                        className="mt-1 accent-cyan-400"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                          <span className="text-xs font-semibold text-white truncate">{d.filename}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-1.5 flex-wrap text-[10px] font-mono text-slate-400">
                          <span className="uppercase px-1.5 py-0.5 rounded bg-white/5 text-slate-200">{d.file_type}</span>
                          <span>{formatBytes(d.file_size_bytes)}</span>
                          <span>{d.chunk_count} chunks</span>
                          {d.row_count !== null && <span>{d.row_count} rows</span>}
                          <span className={`px-1.5 py-0.5 rounded ${
                            d.index_method.includes('embedding')
                              ? 'bg-emerald-500/20 text-emerald-200'
                              : 'bg-sky-500/15 text-sky-200'
                          }`}>
                            {d.index_method}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button onClick={() => inspectKeywords(d.id)} className="text-slate-400 hover:text-cyan-300 p-1" title="Extract keywords">
                          <Sparkles className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => exportDocReport(d)} className="text-slate-400 hover:text-emerald-300 p-1" title="Export PDF report">
                          <FileDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => removeDoc(d.id)}
                          className="text-slate-500 hover:text-rose-300 p-1"
                          title="Delete document"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RAG Q&A Studio */}
        <div className="xl:col-span-3 glass-panel-glow rounded-3xl p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <BookOpen className="w-5 h-5 text-cyan-300" />
              <h2 className="font-display text-lg font-bold text-white">Grounded RAG Query</h2>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              Scope: {selectedIds.length > 0 ? `${selectedIds.length} selected` : 'All indexed files'}
            </span>
          </div>

          <form onSubmit={askRag} className="flex gap-2 mb-5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a question about your uploaded documents..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-navy-950/75 border border-white/10 text-sm text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
            <button
              type="submit"
              disabled={querying || !question.trim()}
              className="btn-primary px-5 py-2.5 rounded-xl text-sm font-semibold text-white shrink-0"
            >
              {querying ? 'Retrieving...' : 'Query'}
            </button>
          </form>

          {docReport && (
            <div className="mb-3 rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-3 py-2 text-xs text-emerald-100 flex items-center justify-between">
              <span>Generated PDF report: <strong>{docReport.title}</strong></span>
              <a href={docReport.download_url} target="_blank" rel="noopener noreferrer" className="underline font-semibold text-emerald-200">
                Download PDF
              </a>
            </div>
          )}

          {keywords && (
            <div className="mb-3 rounded-xl bg-navy-950/70 border border-white/10 p-3">
              <div className="flex items-center justify-between text-[11px] font-mono text-cyan-300 mb-2">
                <span>{keywords.filename}</span>
                <span className="uppercase px-2 py-0.5 rounded bg-violet-500/20 text-violet-200">{keywords.classification.replace(/_/g, ' ')}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {keywords.keywords.map((kw) => (
                  <span key={kw.term} className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-200">
                    {kw.term} ({kw.count})
                  </span>
                ))}
              </div>
            </div>
          )}

          {comparison && (
            <div className="mb-4 rounded-2xl bg-navy-950/80 border border-violet-400/35 p-4">
              <div className="text-[11px] font-mono uppercase text-violet-300 mb-2 flex items-center gap-1.5">
                <GitCompare className="w-3.5 h-3.5" /> Multi-Document Comparison
              </div>
              <MarkdownView content={comparison} />
            </div>
          )}

          {!result ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-10 rounded-2xl bg-navy-950/45 border border-dashed border-slate-700/70">
              <Sparkles className="w-7 h-7 text-violet-300 mb-2" />
              <p className="text-sm text-slate-300">Ask anything across your uploaded documents.</p>
              <p className="text-xs text-slate-500 mt-1">Even before connecting an LLM key, real matching chunks and page citations are returned honestly.</p>
            </div>
          ) : (
            <div className="space-y-4 overflow-y-auto pr-1">
              {result.llm_used && result.answer ? (
                <div className="rounded-2xl bg-navy-950/80 border border-emerald-400/30 p-4">
                  <div className="flex items-center justify-between text-[11px] font-mono text-emerald-300 mb-2">
                    <span>{result.provider} / {result.model}</span>
                    <span>{result.latency_ms} ms · {result.retrieval_method}</span>
                  </div>
                  <p className="text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">{result.answer}</p>
                </div>
              ) : (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-400/35 p-4 text-xs text-amber-100 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>Retrieval succeeded ({result.retrieval_method}), LLM synthesis skipped:</strong>{' '}
                    {result.llm_error || 'No connected LLM provider configured. Showing real matched document passages below.'}
                  </div>
                </div>
              )}

              <div>
                <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-300 mb-2">
                  Retrieved Source Passages ({result.citations.length})
                </div>
                <div className="space-y-2.5">
                  {result.citations.map((c, i) => (
                    <div key={c.chunk_id} className="rounded-xl bg-navy-950/70 border border-white/10 p-3.5">
                      <div className="flex items-center justify-between text-[11px] font-mono mb-1.5">
                        <span className="text-violet-200">
                          [{i + 1}] {c.filename} {c.page_number ? `· p.${c.page_number}` : ''}
                        </span>
                        <span className="text-cyan-300">score: {c.score}</span>
                      </div>
                      <p className="text-xs text-slate-300 whitespace-pre-wrap line-clamp-5">{c.content}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
