import React, { useEffect, useState } from 'react';
import { Mail, Send, RefreshCw, Unlink, CheckCircle2, AlertCircle, Paperclip, ShieldCheck, RotateCcw } from 'lucide-react';
import { apiFetch, relativeTime } from '../lib/api';
import { EmailConnectionStatus, EmailRecordItem, ReportItem, SectionId } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';

interface Props {
  onNavigate: (s: SectionId) => void;
  onPendingChange?: () => void;
}

export const EmailCentre: React.FC<Props> = ({ onNavigate, onPendingChange }) => {
  const [status, setStatus] = useState<EmailConnectionStatus | null>(null);
  const [records, setRecords] = useState<EmailRecordItem[]>([]);
  const [counts, setCounts] = useState({ draft: 0, pending_approval: 0, sent: 0, failed: 0 });
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'draft' | 'pending_approval' | 'sent' | 'failed'>('all');

  const [recipient, setRecipient] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [selectedReports, setSelectedReports] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = async () => {
    const [st, recRes, rptRes] = await Promise.all([
      apiFetch<EmailConnectionStatus>('/api/email/status'),
      apiFetch<{ records: EmailRecordItem[]; counts: typeof counts }>(`/api/email/records?status=${filter}`),
      apiFetch<{ reports: ReportItem[] }>('/api/reports'),
    ]);
    setStatus(st);
    setRecords(recRes.records);
    setCounts(recRes.counts);
    setReports(rptRes.reports);
    if (!recipient && st.connected_email) setRecipient(st.connected_email);
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, [filter]);

  const startGmailOAuth = async () => {
    setMessage(null);
    try {
      const res = await apiFetch<{ auth_url: string }>('/api/email/oauth/start');
      window.open(res.auth_url, '_blank', 'noopener,noreferrer');
      setMessage({ type: 'ok', text: 'Google OAuth window opened. Complete authorization there, then click Refresh Status.' });
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Unable to start Gmail OAuth.' });
    }
  };

  const verifyGmail = async () => {
    const res = await apiFetch<{ ok: boolean; email?: string; error?: string }>('/api/email/verify', { method: 'POST' });
    setMessage(res.ok ? { type: 'ok', text: `Verified Gmail connection: ${res.email}` } : { type: 'err', text: res.error || 'Verification failed.' });
    await loadAll();
  };

  const disconnectGmail = async () => {
    await apiFetch('/api/email/disconnect', { method: 'POST' });
    setMessage({ type: 'ok', text: 'Gmail disconnected and encrypted tokens removed.' });
    await loadAll();
  };

  const saveDraft = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await apiFetch('/api/email/draft', {
        method: 'POST',
        body: JSON.stringify({
          recipient_email: recipient,
          subject,
          body,
          attachment_report_ids: selectedReports,
        }),
      });
      setMessage({ type: 'ok', text: 'Email draft saved to Email Centre.' });
      setSubject('');
      setBody('');
      setSelectedReports([]);
      await loadAll();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Draft save failed.' });
    } finally {
      setBusy(false);
    }
  };

  const requestSendApproval = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ duplicate_prevented: boolean; approval_id?: string }>('/api/email/request-send', {
        method: 'POST',
        body: JSON.stringify({
          recipient_email: recipient,
          subject,
          body,
          attachment_report_ids: selectedReports,
        }),
      });
      if (res.duplicate_prevented) {
        setMessage({ type: 'err', text: 'Duplicate send prevented — an identical email is already pending approval or delivered.' });
      } else {
        setMessage({ type: 'ok', text: 'Queued for mandatory human approval in Approval Centre before sending.' });
        setSubject('');
        setBody('');
        setSelectedReports([]);
        onPendingChange?.();
      }
      await loadAll();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Failed to queue email.' });
    } finally {
      setBusy(false);
    }
  };

  const retryFailed = async (id: string) => {
    try {
      const rec = await apiFetch<EmailRecordItem>(`/api/email/records/${id}/retry`, { method: 'POST' });
      setMessage(
        rec.status === 'sent'
          ? { type: 'ok', text: `Delivered via ${rec.provider_used}!` }
          : { type: 'err', text: rec.error_message || 'Delivery retry failed.' }
      );
      await loadAll();
    } catch (err) {
      setMessage({ type: 'err', text: err instanceof Error ? err.message : 'Retry failed.' });
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Gmail OAuth 2.0 & SMTP Report Automation"
        title="Email Centre"
        subtitle="Connect your real Gmail account via OAuth 2.0 (or SMTP App Password fallback), attach generated PDF/DOCX/XLSX/CSV reports, and send ONLY after human approval."
        actions={
          <button onClick={loadAll} className="glass-panel px-3.5 py-2 rounded-xl text-xs text-slate-200 flex items-center gap-1.5 hover:border-cyan-400/50">
            <RefreshCw className="w-3.5 h-3.5 text-cyan-300" /> Refresh Status
          </button>
        }
      />

      {message && (
        <div className={`mb-5 rounded-xl px-4 py-3 text-xs border flex items-center gap-2 ${
          message.type === 'ok'
            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
            : 'bg-rose-500/15 border-rose-400/35 text-rose-200'
        }`}>
          {message.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          {message.text}
        </div>
      )}

      {/* Connection Status Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 mb-6">
        <div className="lg:col-span-2 glass-panel-glow rounded-3xl p-5">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500/25 to-cyan-500/25 border border-white/10 flex items-center justify-center">
                <Mail className="w-5 h-5 text-cyan-300" />
              </div>
              <div>
                <h2 className="font-display text-base font-bold text-white">Connected Email Account</h2>
                <p className="text-xs font-mono text-slate-300 mt-0.5">
                  {status?.connected_email ? `${status.connected_email} (${status.active_provider})` : 'Not connected'}
                </p>
              </div>
            </div>
            <StatusPill status={status?.connected_email ? 'connected' : 'not_configured'} />
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {status?.gmail_connected ? (
              <>
                <button onClick={verifyGmail} className="px-3.5 py-2 rounded-xl bg-emerald-500/20 border border-emerald-400/35 text-xs text-emerald-200">
                  Verify Gmail
                </button>
                <button onClick={disconnectGmail} className="px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs text-rose-200 flex items-center gap-1.5">
                  <Unlink className="w-3.5 h-3.5" /> Disconnect Gmail
                </button>
              </>
            ) : (
              <button onClick={startGmailOAuth} className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white">
                Connect Gmail (OAuth 2.0)
              </button>
            )}
            <button
              onClick={() => onNavigate('connections')}
              className="px-3.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs text-slate-200 hover:bg-white/15"
            >
              Configure SMTP App Password
            </button>
          </div>

          {!status?.oauth_app_configured && !status?.gmail_connected && (
            <div className="mt-4 rounded-xl bg-navy-950/70 border border-white/10 p-3 text-[11px] text-slate-300 leading-relaxed">
              <strong className="text-cyan-300">Setup Required for Gmail OAuth 2.0:</strong> Set{' '}
              <code className="font-mono text-violet-200">GOOGLE_CLIENT_ID</code> and{' '}
              <code className="font-mono text-violet-200">GOOGLE_CLIENT_SECRET</code> in <code className="font-mono">backend/.env</code>{' '}
              with redirect URI <code className="font-mono text-cyan-200">{status?.redirect_uri}</code> — or use a{' '}
              <strong>Gmail App Password</strong> under <strong>Connection Centre → SMTP Email Gateway</strong>.
            </div>
          )}
        </div>

        <div className="glass-panel rounded-3xl p-5 grid grid-cols-2 gap-3">
          {[
            { label: 'Sent', value: counts.sent, tone: 'text-emerald-300' },
            { label: 'Pending', value: counts.pending_approval, tone: 'text-amber-300' },
            { label: 'Drafts', value: counts.draft, tone: 'text-sky-300' },
            { label: 'Failed', value: counts.failed, tone: counts.failed > 0 ? 'text-rose-300' : 'text-slate-300' },
          ].map((k) => (
            <div key={k.label} className="rounded-xl bg-navy-950/65 border border-white/5 p-3">
              <div className="text-[10px] font-mono uppercase text-slate-400">{k.label}</div>
              <div className={`font-display text-2xl font-bold mt-1 ${k.tone}`}>{k.value}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Composer + Delivery History */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-6">
        <form onSubmit={requestSendApproval} className="xl:col-span-2 glass-panel rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-base font-bold text-white">Send Report Email</h3>
            <span className="text-[10px] font-mono text-amber-300 inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> Approval Gated
            </span>
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Recipient Email</label>
            <input
              type="email"
              required
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="you@gmail.com"
              className="w-full rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Subject</label>
            <input
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Q4 Executive Sales Performance Report"
              className="w-full rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Message Body</label>
            <textarea
              required
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Please find the attached report generated by NEXUS AI..."
              className="w-full rounded-xl bg-navy-950/80 border border-white/10 p-3 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
          </div>

          {reports.length > 0 && (
            <div>
              <div className="text-[11px] text-slate-400 mb-1.5 flex items-center gap-1">
                <Paperclip className="w-3 h-3 text-cyan-300" /> Attach Generated Report(s)
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                {reports.map((r) => {
                  const checked = selectedReports.includes(r.id);
                  return (
                    <label key={r.id} className="flex items-center gap-2 text-xs text-slate-200 bg-navy-950/60 border border-white/5 rounded-lg px-2.5 py-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => setSelectedReports((p) => (checked ? p.filter((x) => x !== r.id) : [...p, r.id]))}
                        className="accent-cyan-400"
                      />
                      <span className="truncate flex-1">{r.title}</span>
                      <span className="font-mono text-[10px] uppercase text-cyan-300">{r.format}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex gap-2 pt-1">
            <button
              type="button"
              disabled={busy || !recipient || !subject || !body}
              onClick={saveDraft}
              className="px-4 py-2 rounded-xl bg-white/10 border border-white/15 text-xs text-white hover:bg-white/15 disabled:opacity-40"
            >
              Save Draft
            </button>
            <button
              type="submit"
              disabled={busy}
              className="btn-primary flex-1 py-2 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" /> Request Approval & Send
            </button>
          </div>
        </form>

        {/* Delivery Ledger */}
        <div className="xl:col-span-3 glass-panel rounded-3xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4 flex-wrap">
            <h3 className="font-display text-base font-bold text-white">Email Delivery History</h3>
            <div className="flex gap-1 bg-navy-950/70 rounded-lg p-1">
              {(['all', 'draft', 'pending_approval', 'sent', 'failed'] as const).map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`px-2.5 py-1 rounded text-[11px] capitalize ${filter === f ? 'bg-violet-500/35 text-white' : 'text-slate-400 hover:text-white'}`}
                >
                  {f.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          {records.length === 0 ? (
            <div className="text-xs text-slate-400 py-10 text-center">No email records yet.</div>
          ) : (
            <div className="space-y-2.5 overflow-y-auto max-h-[460px] pr-1">
              {records.map((r) => (
                <div key={r.id} className="rounded-xl bg-navy-950/65 border border-white/10 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{r.subject}</div>
                      <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                        To: <span className="text-cyan-200">{r.recipient_email}</span>
                        {r.is_external_recipient && <span className="ml-2 text-amber-300">[External]</span>}
                        {r.provider_used && <span className="ml-2 text-violet-300">via {r.provider_used}</span>}
                      </div>
                    </div>
                    <StatusPill status={r.status} />
                  </div>
                  {r.error_message && (
                    <div className="mt-2 text-[11px] text-rose-200 bg-rose-500/10 border border-rose-400/25 rounded-lg px-2.5 py-1.5">
                      {r.error_message}
                    </div>
                  )}
                  <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-slate-500">
                    <span>
                      {r.attachment_report_ids.length > 0 ? `${r.attachment_report_ids.length} report attachment(s)` : 'No attachments'}
                      {r.provider_message_id ? ` · msg:${r.provider_message_id.slice(0, 12)}` : ''}
                    </span>
                    <div className="flex items-center gap-2">
                      {r.status === 'failed' && (
                        <button onClick={() => retryFailed(r.id)} className="text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1">
                          <RotateCcw className="w-3 h-3" /> Retry
                        </button>
                      )}
                      <span>{relativeTime(r.sent_at || r.created_at)}</span>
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
