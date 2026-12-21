import React from 'react';
import { Shield, Sliders, User as UserIcon, Sparkles } from 'lucide-react';
import { ProviderInfo, User } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';

interface Props {
  user: User;
  providers: ProviderInfo[];
  devEchoEnabled: boolean;
  reduceMotion: boolean;
  onToggleMotion: () => void;
  onLogout: () => void;
}

export const SettingsPage: React.FC<Props> = ({
  user,
  providers,
  devEchoEnabled,
  reduceMotion,
  onToggleMotion,
  onLogout,
}) => {
  const defaultLlm = providers.find((p) => p.category === 'llm' && p.is_active_default);

  return (
    <div>
      <PageHeader
        eyebrow="Workspace Configuration"
        title="Settings"
        subtitle="Account identity, security policy status, default LLM routing, and interface accessibility controls."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel rounded-3xl p-6">
          <div className="flex items-center gap-2 text-cyan-300 text-xs font-mono uppercase mb-4">
            <UserIcon className="w-4 h-4" /> Account & RBAC Role
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between py-2 border-b border-white/5">
              <span className="text-slate-400">Name</span>
              <span className="text-white font-medium">{user.full_name}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-white/5">
              <span className="text-slate-400">Email</span>
              <span className="text-white font-mono text-xs">{user.email}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-white/5">
              <span className="text-slate-400">Role</span>
              <span className="uppercase font-mono text-xs px-2 py-0.5 rounded bg-violet-500/25 text-violet-200 border border-violet-400/35">
                {user.role}
              </span>
            </div>
          </div>
          <button
            onClick={onLogout}
            className="mt-5 px-4 py-2 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
          >
            Sign Out of Workspace
          </button>
        </div>

        <div className="glass-panel rounded-3xl p-6">
          <div className="flex items-center gap-2 text-violet-300 text-xs font-mono uppercase mb-4">
            <Shield className="w-4 h-4" /> Security & Execution Policy
          </div>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Active Default LLM</span>
              <span className="font-mono text-cyan-200">
                {defaultLlm ? `${defaultLlm.display_name} (${defaultLlm.selected_model})` : 'None'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Default Provider State</span>
              <StatusPill status={defaultLlm?.connection_status || 'not_configured'} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Human Approval for Email Send</span>
              <span className="text-emerald-300 font-mono">ENFORCED</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Restricted Python Sandbox</span>
              <span className="text-emerald-300 font-mono">AST ALLOWLIST</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Prompt Injection Guard</span>
              <span className="text-emerald-300 font-mono">ACTIVE</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Dev Echo Mode (No LLM)</span>
              <span className={`font-mono ${devEchoEnabled ? 'text-rose-300' : 'text-emerald-300'}`}>
                {devEchoEnabled ? 'ENABLED (DEV ONLY)' : 'DISABLED (SECURE)'}
              </span>
            </div>
          </div>
        </div>

        <div className="glass-panel rounded-3xl p-6 lg:col-span-2">
          <div className="flex items-center gap-2 text-teal-300 text-xs font-mono uppercase mb-4">
            <Sliders className="w-4 h-4" /> Experience Preferences
          </div>
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="text-sm font-medium text-white flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-cyan-300" /> Reduce Background Motion
              </div>
              <div className="text-xs text-slate-400">Pause the ambient aurora gradient animation for low-power displays.</div>
            </div>
            <input type="checkbox" checked={reduceMotion} onChange={onToggleMotion} className="w-4 h-4 accent-cyan-400" />
          </label>
        </div>
      </div>
    </div>
  );
};
