import React, { useState } from 'react';
import { KeyRound, PlugZap, Shield, User as UserIcon, LogOut } from 'lucide-react';
import { apiFetch, formatMs, relativeTime } from '../lib/api';
import { ProviderInfo, User } from '../types/nexus';
import { PageIntro, StatusBadge } from '../components/DesignSystem';

interface Props {
  user: User;
  providers: ProviderInfo[];
  devEchoEnabled: boolean;
  reduceMotion: boolean;
  onToggleMotion: () => void;
  onRefresh: () => Promise<void>;
  onLogout: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', text: string) => void;
}

export const ConnectionsSettingsPage: React.FC<Props> = ({
  user, providers, devEchoEnabled, reduceMotion, onToggleMotion, onRefresh, onLogout, onNotify,
}) => {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [models, setModels] = useState<Record<string, string>>({});
  const [smtp, setSmtp] = useState({ host: '', port: '587', username: '', from_email: '', password: '' });
  const [testing, setTesting] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const save = async (p: ProviderInfo, setDefault = false) => {
    setSaving(p.provider);
    try {
      const body: Record<string, unknown> = {};
      if (p.provider === 'smtp') {
        body.api_key = smtp.password || undefined;
        body.extra_config = {
          host: smtp.host || p.extra_config?.host || '',
          port: Number(smtp.port || p.extra_config?.port || 587),
          username: smtp.username || p.extra_config?.username || '',
          from_email: smtp.from_email || p.extra_config?.from_email || '',
          use_tls: true,
        };
      } else {
        if (keys[p.provider]?.trim()) body.api_key = keys[p.provider].trim();
        if (models[p.provider]) body.selected_model = models[p.provider];
        if (setDefault) body.set_as_default = true;
      }
      await apiFetch(`/api/providers/${p.provider}`, { method: 'PUT', body: JSON.stringify(body) });
      setKeys((k) => ({ ...k, [p.provider]: '' }));
      setSmtp((s) => ({ ...s, password: '' }));
      await onRefresh();
      onNotify('success', setDefault ? `${p.display_name} set as default provider.` : `${p.display_name} configuration saved securely.`);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Save failed.');
    } finally {
      setSaving(null);
    }
  };

  const testConn = async (p: ProviderInfo) => {
    setTesting(p.provider);
    try {
      const res = await apiFetch<{ ok: boolean; latency_ms?: number | null; error?: string | null; response_preview?: string | null }>(
        `/api/providers/${p.provider}/test`,
        { method: 'POST', body: JSON.stringify({ model: models[p.provider] || p.selected_model || undefined }) }
      );
      if (res.ok) {
        onNotify('success', `${p.display_name} verified live (${formatMs(res.latency_ms)}).`);
      } else {
        onNotify('error', res.error || `${p.display_name} connection failed.`);
      }
      await onRefresh();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Test request failed.');
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="space-y-8">
      <PageIntro
        title="Connections & Settings"
        description="Configure real LLM providers and external integrations. Keys are encrypted at rest on the backend and never exposed to the browser. A provider displays Connected only after a live authenticated request succeeds."
      />

      {/* Provider cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {providers.map((p) => (
          <div key={p.provider} className="ent-panel p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-base font-bold text-navy-900">{p.display_name}</h3>
                  {p.is_active_default && (
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-navy-900 text-white">Default</span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-ink-muted mt-0.5">ENV: {p.env_var_name}</div>
              </div>
              <StatusBadge status={testing === p.provider ? 'testing' : p.connection_status} />
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="bg-canvas border border-stone-line rounded-lg p-2.5">
                <div className="text-[10px] text-ink-muted">Source</div>
                <div className="font-mono font-medium text-ink capitalize">{p.configured ? p.key_source : 'missing'}</div>
              </div>
              <div className="bg-canvas border border-stone-line rounded-lg p-2.5">
                <div className="text-[10px] text-ink-muted">Latency</div>
                <div className="font-mono font-medium text-navy-900">{formatMs(p.last_latency_ms)}</div>
              </div>
              <div className="bg-canvas border border-stone-line rounded-lg p-2.5">
                <div className="text-[10px] text-ink-muted">Tested</div>
                <div className="font-mono font-medium text-ink">{relativeTime(p.last_tested_at)}</div>
              </div>
            </div>

            {p.provider === 'smtp' ? (
              <div className="grid grid-cols-2 gap-2">
                <input placeholder={p.extra_config?.host || 'smtp.gmail.com'} value={smtp.host} onChange={(e) => setSmtp((s) => ({ ...s, host: e.target.value }))} className="ent-input text-xs" />
                <input placeholder={String(p.extra_config?.port || 587)} value={smtp.port} onChange={(e) => setSmtp((s) => ({ ...s, port: e.target.value }))} className="ent-input text-xs" />
                <input placeholder={p.extra_config?.username || 'SMTP username'} value={smtp.username} onChange={(e) => setSmtp((s) => ({ ...s, username: e.target.value }))} className="ent-input text-xs" />
                <input placeholder={p.extra_config?.from_email || 'From email'} value={smtp.from_email} onChange={(e) => setSmtp((s) => ({ ...s, from_email: e.target.value }))} className="ent-input text-xs" />
                <input type="password" placeholder="SMTP password / Gmail App Password" value={smtp.password} onChange={(e) => setSmtp((s) => ({ ...s, password: e.target.value }))} className="ent-input text-xs col-span-2" />
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <KeyRound className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-2.5" />
                  <input
                    type="password"
                    value={keys[p.provider] || ''}
                    onChange={(e) => setKeys((k) => ({ ...k, [p.provider]: e.target.value }))}
                    placeholder={p.configured ? 'Enter new key to replace stored credential...' : `Paste ${p.env_var_name}...`}
                    className="ent-input pl-9 text-xs"
                  />
                </div>
                {p.category === 'llm' && (
                  <select value={models[p.provider] || p.selected_model} onChange={(e) => setModels((m) => ({ ...m, [p.provider]: e.target.value }))} className="ent-input text-xs">
                    {p.supported_models.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                )}
              </div>
            )}

            {p.last_error && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">{p.last_error}</div>
            )}

            <div className="flex flex-wrap gap-2">
              <button onClick={() => save(p)} disabled={saving === p.provider} className="ent-btn-secondary text-xs">
                {saving === p.provider ? 'Saving...' : 'Save securely'}
              </button>
              <button onClick={() => testConn(p)} disabled={testing === p.provider} className="ent-btn-primary text-xs">
                <PlugZap className="w-3.5 h-3.5" /> {testing === p.provider ? 'Testing...' : 'Test connection'}
              </button>
              {p.category === 'llm' && !p.is_active_default && (
                <button onClick={() => save(p, true)} className="ent-btn-secondary text-xs ml-auto">Set default</button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Account & Governance Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="ent-panel p-5 space-y-3">
          <h3 className="text-sm font-bold text-navy-900 flex items-center gap-2"><UserIcon className="w-4 h-4" /> Account & Access</h3>
          <div className="divide-y divide-stone-line text-sm">
            <div className="py-2 flex justify-between"><span className="text-ink-muted">Name</span><span className="font-medium text-ink">{user.full_name}</span></div>
            <div className="py-2 flex justify-between"><span className="text-ink-muted">Email</span><span className="font-mono text-xs">{user.email}</span></div>
            <div className="py-2 flex justify-between"><span className="text-ink-muted">Role</span><span className="uppercase font-mono text-xs font-semibold text-navy-900">{user.role}</span></div>
          </div>
          <button onClick={onLogout} className="ent-btn-danger text-xs mt-2"><LogOut className="w-3.5 h-3.5" /> Sign out</button>
        </div>

        <div className="ent-panel p-5 space-y-3">
          <h3 className="text-sm font-bold text-navy-900 flex items-center gap-2"><Shield className="w-4 h-4 text-brand-teal" /> Security Policy & Accessibility</h3>
          <div className="divide-y divide-stone-line text-xs">
            <div className="py-2 flex justify-between"><span>Human approval for email sending</span><span className="font-mono font-semibold text-teal-800">ENFORCED</span></div>
            <div className="py-2 flex justify-between"><span>Python execution sandbox</span><span className="font-mono font-semibold text-teal-800">AST ALLOWLIST</span></div>
            <div className="py-2 flex justify-between"><span>Development echo mode</span><span className={`font-mono font-semibold ${devEchoEnabled ? 'text-rose-700' : 'text-teal-800'}`}>{devEchoEnabled ? 'ENABLED (DEV)' : 'DISABLED'}</span></div>
            <label className="py-2.5 flex justify-between items-center cursor-pointer">
              <span>Reduce interface motion</span>
              <input type="checkbox" checked={reduceMotion} onChange={onToggleMotion} className="accent-navy-900 w-4 h-4" />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
};
