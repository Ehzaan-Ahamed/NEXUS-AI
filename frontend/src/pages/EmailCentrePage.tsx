import React, { useEffect, useState } from 'react';
import {
  Mail, Sparkles, Send, Save, Trash2, Paperclip, Unlink, RefreshCw, ShieldCheck, RotateCcw, Edit3,
} from 'lucide-react';
import { apiFetch, relativeTime } from '../lib/api';
import { DocumentItem, EmailConnectionStatus, EmailRecordItem, ReportItem } from '../types/nexus';
import { EmptyBlock, PageIntro, StatusBadge } from '../components/DesignSystem';

interface Props {
  onNavigate: (route: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
  onRefreshMeta: () => void;
}

export const EmailCentrePage: React.FC<Props> = ({ onNavigate, onNotify, onRefreshMeta }) => {
  const [status, setStatus] = useState<EmailConnectionStatus | null>(null);
  const [records, setRecords] = useState<EmailRecordItem[]>([]);
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'draft' | 'pending_approval' | 'sent' | 'failed'>('all');

  // Gemini draft generator
  const [genPrompt, setGenPrompt] = useState('');
  const [genDocId, setGenDocId] = useState('');
  const [genReportId, setGenReportId] = useState('');
  const [genBusy, setGenBusy] = useState(false);

  // Composer / editor
  const [editingId, setEditingId] = useState<string | null>(null);
  const [recipient, setRecipient] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [attachedReports, setAttachedReports] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [st, recRes, docRes, rptRes] = await Promise.all([
      apiFetch<EmailConnectionStatus>('/api/email/status'),
      apiFetch<{ records: EmailRecordItem[] }>(`/api/email/records?status=${filter}`),
      apiFetch<{ documents: DocumentItem[] }>('/api/documents'),
      apiFetch<{ reports: ReportItem[] }>('/api/reports'),
    ]);
    setStatus(st);
    setRecords(recRes.records);
    setDocs(docRes.documents);
    setReports(rptRes.reports);
    if (!recipient && st.connected_email) setRecipient(st.connected_email);
  };

  useEffect(() => { load().catch(() => {}); }, [filter]);

  const generateWithGemini = async () => {
    if (!genPrompt.trim()) return;
    setGenBusy(true);
    try {
      const res = await apiFetch<{ record: EmailRecordItem; model: string }>('/api/email/generate-draft', {
        method: 'POST',
        body: JSON.stringify({
          recipient_email: recipient,
          instruction: genPrompt.trim(),
          document_id: genDocId || undefined,
          report_id: genReportId || undefined,
        }),
      });
      const rec = res.record;
      setEditingId(rec.id);
      setRecipient(rec.recipient_email);
      setSubject(rec.subject);
      setBody(rec.body);
      setAttachedReports(rec.attachment_report_ids || []);
      setGenPrompt('');
      onNotify('success', `Draft generated using ${res.model}. Review before sending.`);
      await load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Failed to generate email.');
    } finally {
      setGenBusy(false);
    }
  };

  const saveOrUpdateDraft = async () => {
    setBusy(true);
    try {
      if (editingId) {
        await apiFetch(`/api/email/records/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ recipient_email: recipient, subject, body, attachment_report_ids: attachedReports }),
        });
        onNotify('success', 'Draft updated.');
      } else {
        const rec = await apiFetch<EmailRecordItem>('/api/email/draft', {
          method: 'POST',
          body: JSON.stringify({ recipient_email: recipient, subject, body, attachment_report_ids: attachedReports }),
        });
        setEditingId(rec.id);
        onNotify('success', 'Draft saved.');
      }
      await load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Could not save draft.');
    } finally {
      setBusy(false);
    }
  };

  const requestSendApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editingId) {
        await apiFetch(`/api/email/records/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify({ recipient_email: recipient, subject, body, attachment_report_ids: attachedReports }),
        });
        await apiFetch(`/api/email/records/${editingId}/send-approved`, { method: 'POST' });
        onNotify('info', 'Email queued for human approval in Intelligence & Governance → Approvals.');
      } else {
        const res = await apiFetch<{ duplicate_prevented: boolean }>('/api/email/request-send', {
          method: 'POST',
          body: JSON.stringify({ recipient_email: recipient, subject, body, attachment_report_ids: attachedReports }),
        });
        if (res.duplicate_prevented) {
          onNotify('error', 'Duplicate send prevented — identical email already pending or sent.');
        } else {
          onNotify('info', 'Email queued for human approval before sending.');
        }
      }
      setEditingId(null);
      setSubject('');
      setBody('');
      setAttachedReports([]);
      onRefreshMeta();
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to queue email.');
    } finally {
      setBusy(false);
    }
  };

  const loadIntoEditor = (r: EmailRecordItem) => {
    setEditingId(r.id);
    setRecipient(r.recipient_email);
    setSubject(r.subject);
    setBody(r.body);
    setAttachedReports(r.attachment_report_ids || []);
  };

  return (
    <div className="space-y-6">
      <PageIntro
        title="Email Centre"
        description="Draft executive emails with Google Gemini, attach real generated reports, enforce mandatory human approval before sending, and track real delivery results."
        actions={
          <button onClick={load} className="ent-btn-secondary text-xs">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        }
      />

      {/* Connected Account Strip */}
      <div className="ent-panel p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-lg bg-stone-soft text-navy-900 flex items-center justify-center">
            <Mail className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-navy-900">
                {status?.connected_email || 'No email account connected'}
              </span>
              <StatusBadge status={status?.connected_email ? 'connected' : 'not_configured'} />
            </div>
            <p className="text-xs text-ink-muted mt-0.5">
              {status?.active_provider === 'gmail_oauth'
                ? 'Connected via Google Gmail OAuth 2.0'
                : status?.active_provider === 'smtp'
                ? `Connected via SMTP (${status.smtp_host})`
                : 'Connect Gmail OAuth 2.0 or configure an SMTP App Password in Connections to enable real sending.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {status?.gmail_connected ? (
            <>
              <button
                onClick={async () => {
                  const r = await apiFetch<{ ok: boolean; email?: string; error?: string }>('/api/email/verify', { method: 'POST' });
                  onNotify(r.ok ? 'success' : 'error', r.ok ? `Verified ${r.email}` : r.error || 'Verify failed.');
                }}
                className="ent-btn-secondary text-xs"
              >
                Verify connection
              </button>
              <button
                onClick={async () => { await apiFetch('/api/email/disconnect', { method: 'POST' }); onNotify('info', 'Gmail disconnected.'); load(); }}
                className="ent-btn-danger text-xs"
              >
                <Unlink className="w-3.5 h-3.5" /> Disconnect
              </button>
            </>
          ) : (
            <button
              onClick={async () => {
                try {
                  const r = await apiFetch<{ auth_url: string }>('/api/email/oauth/start');
                  window.open(r.auth_url, '_blank', 'noopener,noreferrer');
                  onNotify('info', 'Google OAuth window opened. Complete authorization, then refresh.');
                } catch (e) {
                  onNotify('error', e instanceof Error ? e.message : 'OAuth unavailable.');
                }
              }}
              className="ent-btn-primary text-xs"
            >
              Connect Gmail (OAuth)
            </button>
          )}
          <button onClick={() => onNavigate('connections')} className="ent-btn-secondary text-xs">
            SMTP Settings
          </button>
        </div>
      </div>

      {/* Main Split: Generator + Editor | Delivery Ledger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-6 space-y-5">
          {/* Generate Draft with Gemini */}
          <div className="ent-panel p-5 space-y-3 bg-white">
            <div className="flex items-center gap-2 text-sm font-bold text-navy-900">
              <Sparkles className="w-4 h-4 text-brand-teal" />
              Draft with Connected LLM (Gemini)
            </div>
            <textarea
              rows={2}
              value={genPrompt}
              onChange={(e) => setGenPrompt(e.target.value)}
              placeholder="Example: Summarize the key Q4 revenue insights and risks from the selected report for our VP of Operations."
              className="ent-input resize-none text-xs"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select value={genDocId} onChange={(e) => setGenDocId(e.target.value)} className="ent-input text-xs">
                <option value="">Optional: ground in document/dataset...</option>
                {docs.map((d) => <option key={d.id} value={d.id}>{d.filename}</option>)}
              </select>
              <select value={genReportId} onChange={(e) => setGenReportId(e.target.value)} className="ent-input text-xs">
                <option value="">Optional: attach generated report...</option>
                {reports.map((r) => <option key={r.id} value={r.id}>{r.title} ({r.format.toUpperCase()})</option>)}
              </select>
            </div>
            <button onClick={generateWithGemini} disabled={genBusy || !genPrompt.trim()} className="ent-btn-teal text-xs">
              <Sparkles className="w-3.5 h-3.5" />
              {genBusy ? 'Generating draft...' : 'Generate professional draft'}
            </button>
          </div>

          {/* Inline Draft Editor & Approval Send */}
          <form onSubmit={requestSendApproval} className="ent-panel p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-navy-900">
                {editingId ? 'Edit Email Draft' : 'Compose Email'}
              </h3>
              <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> Approval required
              </span>
            </div>

            <div>
              <label className="ent-label">Recipient email</label>
              <input type="email" required value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder="recipient@company.com" className="ent-input" />
            </div>

            <div>
              <label className="ent-label">Subject</label>
              <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Q4 Sales Performance Executive Report" className="ent-input" />
            </div>

            <div>
              <label className="ent-label">Body</label>
              <textarea required rows={7} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write or generate your email body..." className="ent-input leading-relaxed" />
            </div>

            {reports.length > 0 && (
              <div>
                <div className="ent-label flex items-center gap-1.5">
                  <Paperclip className="w-3.5 h-3.5 text-ink-muted" /> Attach reports
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                  {reports.map((r) => {
                    const checked = attachedReports.includes(r.id);
                    return (
                      <label key={r.id} className="flex items-center gap-2 text-xs bg-canvas border border-stone-line rounded-lg px-3 py-1.5 cursor-pointer">
                        <input
                          type="checkbox" checked={checked} className="accent-brand-teal"
                          onChange={() => setAttachedReports((p) => (checked ? p.filter((x) => x !== r.id) : [...p, r.id]))}
                        />
                        <span className="truncate flex-1 text-ink">{r.title}</span>
                        <span className="font-mono text-[10px] uppercase text-ink-muted">{r.format}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex items-center gap-2 pt-2">
              <button type="button" disabled={busy || !subject || !body} onClick={saveOrUpdateDraft} className="ent-btn-secondary text-xs">
                <Save className="w-3.5 h-3.5" /> {editingId ? 'Save changes' : 'Save draft'}
              </button>
              {editingId && (
                <button type="button" onClick={() => { setEditingId(null); setSubject(''); setBody(''); setAttachedReports([]); }} className="ent-btn-secondary text-xs">
                  New
                </button>
              )}
              <button type="submit" disabled={busy} className="ent-btn-primary text-xs ml-auto">
                <Send className="w-3.5 h-3.5" /> Submit for approval & send
              </button>
            </div>
          </form>
        </div>

        {/* History */}
        <div className="xl:col-span-6 ent-panel p-5">
          <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
            <h3 className="text-sm font-bold text-navy-900">Email Activity & History</h3>
            <div className="flex gap-1 bg-stone-soft rounded-lg p-1 border border-stone-line">
              {(['all', 'draft', 'pending_approval', 'sent', 'failed'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-2 py-1 rounded text-[11px] font-medium capitalize transition ${
                    filter === f ? 'bg-white text-navy-900 shadow-card' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {f.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          {records.length === 0 ? (
            <EmptyBlock icon={<Mail className="w-5 h-5" />} title="No email records" description="Generated drafts, approval requests, and sent reports will appear here." />
          ) : (
            <div className="divide-y divide-stone-line max-h-[620px] overflow-y-auto">
              {records.map((r) => (
                <div key={r.id} className="py-3.5 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-ink truncate">{r.subject}</div>
                      <div className="text-xs font-mono text-ink-muted">
                        To: <span className="text-navy-900">{r.recipient_email}</span>
                        {r.is_external_recipient && <span className="ml-2 text-amber-700">External</span>}
                        {r.provider_used && <span className="ml-2 text-brand-teal">via {r.provider_used}</span>}
                      </div>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  {r.error_message && (
                    <div className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                      {r.error_message}
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-ink-muted font-mono pt-1">
                    <span>{r.attachment_report_ids.length} attachment(s) · {relativeTime(r.sent_at || r.created_at)}</span>
                    <div className="flex items-center gap-3">
                      {r.status === 'draft' && (
                        <>
                          <button onClick={() => loadIntoEditor(r)} className="text-brand-teal hover:underline inline-flex items-center gap-1">
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                          <button onClick={() => apiFetch(`/api/email/records/${r.id}`, { method: 'DELETE' }).then(load)} className="text-rose-700 hover:underline inline-flex items-center gap-1">
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        </>
                      )}
                      {r.status === 'failed' && (
                        <button
                          onClick={async () => {
                            try {
                              const out = await apiFetch<EmailRecordItem>(`/api/email/records/${r.id}/retry`, { method: 'POST' });
                              onNotify(out.status === 'sent' ? 'success' : 'error', out.status === 'sent' ? 'Delivered on retry!' : out.error_message || 'Retry failed.');
                              load();
                            } catch (e) {
                              onNotify('error', e instanceof Error ? e.message : 'Retry failed.');
                            }
                          }}
                          className="text-brand-teal hover:underline inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" /> Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
