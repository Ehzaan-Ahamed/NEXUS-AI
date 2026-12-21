import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { KeyRound, PlugZap, CheckCircle2, AlertCircle, Globe, Mail, Cpu, Shield } from 'lucide-react';
import { apiFetch, formatMs, relativeTime } from '../lib/api';
import { ProviderInfo } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';

interface Props {
  providers: ProviderInfo[];
  onRefresh: () => Promise<void>;
}

interface TestFeedback {
  ok: boolean;
  state: string;
  latency_ms?: number | null;
  error?: string | null;
  response_preview?: string | null;
  usage?: { prompt_tokens: number | null; completion_tokens: number | null; total_tokens: number | null } | null;
}

export const ConnectionCentre: React.FC<Props> = ({ providers, onRefresh }) => {
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [modelDrafts, setModelDrafts] = useState<Record<string, string>>({});
  const [smtpDraft, setSmtpDraft] = useState({ host: '', port: '587', username: '', from_email: '', password: '' });
  const [testingId, setTestingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Record<string, TestFeedback>>({});

  const saveKey = async (p: ProviderInfo, setDefault = false) => {
    setSavingId(p.provider);
    try {
      const body: Record<string, unknown> = {};
      if (p.provider === 'smtp') {
        body.api_key = smtpDraft.password || undefined;
        body.extra_config = {
          host: smtpDraft.host || p.extra_config?.host || '',
          port: Number(smtpDraft.port || p.extra_config?.port || 587),
          username: smtpDraft.username || p.extra_config?.username || '',
          from_email: smtpDraft.from_email || p.extra_config?.from_email || '',
          use_tls: true,
        };
      } else {
        if (keyDrafts[p.provider] !== undefined && keyDrafts[p.provider].trim() !== '') {
          body.api_key = keyDrafts[p.provider].trim();
        }
        if (modelDrafts[p.provider]) body.selected_model = modelDrafts[p.provider];
        if (setDefault) body.set_as_default = true;
      }
      await apiFetch(`/api/providers/${p.provider}`, { method: 'PUT', body: JSON.stringify(body) });
      setKeyDrafts((d) => ({ ...d, [p.provider]: '' }));
      setSmtpDraft((s) => ({ ...s, password: '' }));
      await onRefresh();
    } finally {
      setSavingId(null);
    }
  };

  const runTest = async (p: ProviderInfo) => {
    setTestingId(p.provider);
    try {
      const res = await apiFetch<TestFeedback>(`/api/providers/${p.provider}/test`, {
        method: 'POST',
        body: JSON.stringify({ model: modelDrafts[p.provider] || p.selected_model || undefined }),
      });
      setFeedback((f) => ({ ...f, [p.provider]: res }));
      await onRefresh();
    } catch (err) {
      setFeedback((f) => ({
        ...f,
        [p.provider]: { ok: false, state: 'unavailable', error: err instanceof Error ? err.message : 'Test failed.' },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const iconFor = (pid: string) => {
    if (pid === 'tavily') return <Globe className="w-5 h-5 text-teal-300" />;
    if (pid === 'smtp') return <Mail className="w-5 h-5 text-fuchsia-300" />;
    return <Cpu className="w-5 h-5 text-cyan-300" />;
  };

  return (
    <div>
      <PageHeader
        eyebrow="Encrypted Credential Vault · Live Probe"
        title="Connection Centre"
        subtitle="Configure real API keys stored with Fernet encryption on the backend. Secrets are never returned to the browser. A provider shows Connected ONLY after a real authenticated API call succeeds."
      />

      <div className="mb-6 glass-panel rounded-2xl p-4 flex items-start gap-3 text-xs text-slate-300 border border-cyan-400/20">
        <Shield className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
        <div>
          <strong className="text-white">Honest Connection Verification:</strong> You may supply credentials via{' '}
          <code className="font-mono text-cyan-200 bg-white/5 px-1.5 py-0.5 rounded">backend/.env</code> (e.g.{' '}
          <code className="font-mono text-violet-200">OPENAI_API_KEY</code>,{' '}
          <code className="font-mono text-violet-200">GEMINI_API_KEY</code>,{' '}
          <code className="font-mono text-violet-200">ANTHROPIC_API_KEY</code>,{' '}
          <code className="font-mono text-violet-200">TAVILY_API_KEY</code>) or save them encrypted below. Click{' '}
          <strong className="text-white">Test Connection</strong> to execute a live backend request and measure real latency.
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {providers.map((p) => {
          const fb = feedback[p.provider];
          const isTesting = testingId === p.provider;
          const displayStatus = isTesting ? 'testing' : p.connection_status;
          return (
            <motion.div
              key={p.provider}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className={`rounded-3xl p-5 border transition ${
                p.connection_status === 'connected'
                  ? 'glass-panel-glow border-emerald-400/40'
                  : 'glass-panel border-white/10'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-violet-500/25 to-cyan-500/20 border border-white/10 flex items-center justify-center">
                    {iconFor(p.provider)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-bold text-white">{p.display_name}</h3>
                      {p.is_active_default && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-violet-500/25 text-violet-200 border border-violet-400/40">
                          DEFAULT
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">ENV: {p.env_var_name}</div>
                  </div>
                </div>
                <StatusPill status={displayStatus} />
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 text-[11px] font-mono">
                <div className="rounded-xl bg-navy-950/60 border border-white/5 p-2.5">
                  <div className="text-slate-500 text-[10px]">Key Source</div>
                  <div className="text-slate-200 mt-0.5 capitalize">{p.configured ? p.key_source : 'missing'}</div>
                </div>
                <div className="rounded-xl bg-navy-950/60 border border-white/5 p-2.5">
                  <div className="text-slate-500 text-[10px]">Latency</div>
                  <div className="text-cyan-300 mt-0.5">{formatMs(p.last_latency_ms)}</div>
                </div>
                <div className="rounded-xl bg-navy-950/60 border border-white/5 p-2.5">
                  <div className="text-slate-500 text-[10px]">Last Tested</div>
                  <div className="text-slate-200 mt-0.5">{relativeTime(p.last_tested_at)}</div>
                </div>
              </div>

              {p.configured && p.key_hint && (
                <div className="mt-2 text-[11px] font-mono text-slate-400">
                  Stored credential hint: <span className="text-slate-200">{p.key_hint}</span>
                </div>
              )}

              {/* Credential inputs */}
              <div className="mt-4 space-y-2.5">
                {p.provider === 'smtp' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      placeholder={p.extra_config?.host || 'SMTP Host (e.g. smtp.gmail.com)'}
                      value={smtpDraft.host}
                      onChange={(e) => setSmtpDraft((s) => ({ ...s, host: e.target.value }))}
                      className="rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      placeholder={String(p.extra_config?.port || '587')}
                      value={smtpDraft.port}
                      onChange={(e) => setSmtpDraft((s) => ({ ...s, port: e.target.value }))}
                      className="rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      placeholder={p.extra_config?.username || 'SMTP Username'}
                      value={smtpDraft.username}
                      onChange={(e) => setSmtpDraft((s) => ({ ...s, username: e.target.value }))}
                      className="rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      placeholder={p.extra_config?.from_email || 'From Email'}
                      value={smtpDraft.from_email}
                      onChange={(e) => setSmtpDraft((s) => ({ ...s, from_email: e.target.value }))}
                      className="rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                    <input
                      type="password"
                      placeholder="SMTP Password / App Password"
                      value={smtpDraft.password}
                      onChange={(e) => setSmtpDraft((s) => ({ ...s, password: e.target.value }))}
                      className="col-span-2 rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                ) : (
                  <>
                    <div className="relative">
                      <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="password"
                        value={keyDrafts[p.provider] || ''}
                        onChange={(e) => setKeyDrafts((d) => ({ ...d, [p.provider]: e.target.value }))}
                        placeholder={p.configured ? 'Enter new key to replace existing...' : `Paste ${p.env_var_name}...`}
                        className="w-full pl-9 pr-3 py-2 rounded-xl bg-navy-950/80 border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    {p.category === 'llm' && (
                      <select
                        value={modelDrafts[p.provider] || p.selected_model}
                        onChange={(e) => setModelDrafts((m) => ({ ...m, [p.provider]: e.target.value }))}
                        className="w-full rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-cyan-400"
                      >
                        {p.supported_models.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    )}
                  </>
                )}
              </div>

              {/* Actions */}
              <div className="flex flex-wrap gap-2 mt-4">
                <button
                  onClick={() => saveKey(p)}
                  disabled={savingId === p.provider}
                  className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-medium text-white transition"
                >
                  {savingId === p.provider ? 'Saving...' : 'Save Securely'}
                </button>
                <button
                  onClick={() => runTest(p)}
                  disabled={isTesting}
                  className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5"
                >
                  <PlugZap className="w-3.5 h-3.5" />
                  {isTesting ? 'Testing Live...' : 'Test Connection'}
                </button>
                {p.category === 'llm' && !p.is_active_default && (
                  <button
                    onClick={() => saveKey(p, true)}
                    className="px-3 py-2 rounded-xl bg-violet-500/15 border border-violet-400/35 text-xs text-violet-200 hover:bg-violet-500/25 ml-auto"
                  >
                    Set Default
                  </button>
                )}
              </div>

              {/* Real test feedback or last error */}
              {(fb || p.last_error) && (
                <div
                  className={`mt-3 rounded-xl px-3 py-2.5 text-xs border flex items-start gap-2 ${
                    fb?.ok
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                      : 'bg-rose-500/10 border-rose-400/30 text-rose-200'
                  }`}
                >
                  {fb?.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
                  <div>
                    {fb?.ok ? (
                      <>
                        <strong>Verified live!</strong> Responded in {formatMs(fb.latency_ms)}
                        {fb.usage?.total_tokens != null ? ` · ${fb.usage.total_tokens} tokens` : ''}
                        {fb.response_preview ? ` · "${fb.response_preview}"` : ''}
                      </>
                    ) : (
                      <span>{fb?.error || p.last_error}</span>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
};
