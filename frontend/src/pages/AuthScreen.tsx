import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { apiFetch, setToken } from '../lib/api';
import { User } from '../types/nexus';

interface Props {
  onAuthenticated: (user: User) => void;
}

export const AuthScreen: React.FC<Props> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [hasUsers, setHasUsers] = useState<boolean | null>(null);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ has_users: boolean }>('/api/auth/status')
      .then((r) => {
        setHasUsers(r.has_users);
        if (!r.has_users) setMode('register');
      })
      .catch(() => setHasUsers(false));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = mode === 'register' ? { email, full_name: fullName, password } : { email, password };
      const res = await apiFetch<{ access_token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setToken(res.access_token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col lg:flex-row">
      {/* Left architectural navy column */}
      <div className="lg:w-[46%] bg-navy-900 text-white p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-white text-navy-900 font-display font-extrabold text-sm flex items-center justify-center">
              N
            </div>
            <span className="font-display font-bold tracking-tight text-lg">NEXUS</span>
            <span className="text-[11px] font-mono uppercase tracking-widest text-teal-300 border-l border-white/20 pl-2.5">
              Enterprise
            </span>
          </div>

          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.15] mt-14 max-w-md">
            Autonomous AI operations built for real enterprise teams.
          </h1>
          <p className="text-sm sm:text-base text-slate-300 mt-4 leading-relaxed max-w-md">
            Coordinate specialised AI agents, process real documents and datasets, generate executive reports, and send approved email communications with full auditability.
          </p>

          <ul className="mt-10 space-y-3 text-sm text-slate-200">
            {[
              'Verified Google Gemini, OpenAI, and Anthropic integrations',
              'Live Server-Sent Events workflow execution & DAG inspection',
              'Human-in-the-loop approval gates for external email delivery',
              'Full RBAC, encrypted secret storage, and immutable audit logs',
            ].map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-12 pt-6 border-t border-white/10 text-xs text-slate-400 flex items-center justify-between">
          <span>NEXUS AI Platform v2.0</span>
          <span className="inline-flex items-center gap-1.5 text-slate-300">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-400" /> Local-first encrypted vault
          </span>
        </div>
      </div>

      {/* Right clean form column */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-md"
        >
          <div className="mb-8">
            <h2 className="font-display text-2xl font-bold text-navy-900">
              {mode === 'register' ? 'Create workspace account' : 'Sign in to NEXUS'}
            </h2>
            <p className="text-sm text-ink-secondary mt-1">
              {hasUsers === false
                ? 'First account created is granted Administrator access.'
                : 'Enter your credentials to access your organization workspace.'}
            </p>
          </div>

          <form onSubmit={submit} className="bg-white border border-stone-line rounded-xl p-6 sm:p-7 shadow-card space-y-4">
            {mode === 'register' && (
              <div>
                <label className="ent-label">Full name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="ent-input"
                />
              </div>
            )}
            <div>
              <label className="ent-label">Work email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                className="ent-input"
              />
            </div>
            <div>
              <label className="ent-label">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="ent-input"
              />
            </div>

            {error && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">
                {error}
              </div>
            )}

            <button type="submit" disabled={loading} className="ent-btn-primary w-full py-2.5">
              {loading ? 'Authenticating...' : mode === 'register' ? 'Create account' : 'Sign in'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <p className="text-sm text-ink-secondary mt-5 text-center">
            {mode === 'login' ? "Don't have an account? " : 'Already have an account? '}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'register' : 'login');
                setError('');
              }}
              className="font-semibold text-brand-teal hover:underline"
            >
              {mode === 'login' ? 'Register' : 'Sign in'}
            </button>
          </p>
        </motion.div>
      </div>
    </div>
  );
};
