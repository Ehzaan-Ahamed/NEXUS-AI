import React from 'react';
import { motion } from 'framer-motion';

export const StatusPill: React.FC<{ status: string; label?: string }> = ({ status, label }) => {
  const s = (status || 'not_configured').toLowerCase();
  const styles: Record<string, string> = {
    connected: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
    completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
    approved: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
    success: 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35',
    active: 'bg-cyan-500/15 text-cyan-200 border-cyan-400/40',
    running: 'bg-cyan-500/15 text-cyan-200 border-cyan-400/40',
    planning: 'bg-violet-500/20 text-violet-200 border-violet-400/40',
    testing: 'bg-violet-500/20 text-violet-200 border-violet-400/40',
    queued: 'bg-indigo-500/15 text-indigo-200 border-indigo-400/35',
    awaiting_approval: 'bg-amber-500/15 text-amber-200 border-amber-400/40',
    pending_approval: 'bg-amber-500/15 text-amber-200 border-amber-400/40',
    pending: 'bg-amber-500/15 text-amber-200 border-amber-400/40',
    untested: 'bg-sky-500/15 text-sky-200 border-sky-400/35',
    rate_limited: 'bg-amber-500/20 text-amber-200 border-amber-400/45',
    auth_failed: 'bg-rose-500/20 text-rose-200 border-rose-400/45',
    failed: 'bg-rose-500/20 text-rose-200 border-rose-400/45',
    denied: 'bg-rose-500/20 text-rose-200 border-rose-400/45',
    rejected: 'bg-rose-500/20 text-rose-200 border-rose-400/45',
    unavailable: 'bg-orange-500/20 text-orange-200 border-orange-400/40',
    cancelled: 'bg-slate-500/20 text-slate-300 border-slate-400/30',
    not_configured: 'bg-slate-600/20 text-slate-300 border-slate-500/30',
    idle: 'bg-slate-600/15 text-slate-300 border-slate-500/25',
  };
  const dotColors: Record<string, string> = {
    connected: 'bg-emerald-400',
    completed: 'bg-emerald-400',
    approved: 'bg-emerald-400',
    success: 'bg-emerald-400',
    active: 'bg-cyan-400 animate-pulse',
    running: 'bg-cyan-400 animate-pulse',
    planning: 'bg-violet-400 animate-pulse',
    testing: 'bg-violet-400 animate-pulse',
    awaiting_approval: 'bg-amber-400 animate-pulse',
    pending: 'bg-amber-400',
    pending_approval: 'bg-amber-400',
    untested: 'bg-sky-400',
    rate_limited: 'bg-amber-400',
    auth_failed: 'bg-rose-400',
    failed: 'bg-rose-400',
    denied: 'bg-rose-400',
    rejected: 'bg-rose-400',
    unavailable: 'bg-orange-400',
    not_configured: 'bg-slate-400',
    idle: 'bg-slate-400',
  };
  const text = label || s.replace(/_/g, ' ');
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border capitalize whitespace-nowrap ${styles[s] || styles.not_configured}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dotColors[s] || 'bg-slate-400'}`} />
      {text}
    </span>
  );
};

export const PageHeader: React.FC<{
  eyebrow: string;
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
}> = ({ eyebrow, title, subtitle, actions }) => (
  <motion.div
    initial={{ opacity: 0, y: 12 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.35 }}
    className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6"
  >
    <div>
      <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.2em] text-cyan-300/90 mb-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
        {eyebrow}
      </div>
      <h1 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-white">{title}</h1>
      <p className="text-sm text-slate-300/80 mt-1 max-w-2xl">{subtitle}</p>
    </div>
    {actions && <div className="flex items-center gap-2.5 flex-wrap">{actions}</div>}
  </motion.div>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="glass-panel rounded-2xl p-10 text-center flex flex-col items-center justify-center border-dashed border-slate-600/40">
    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-500/20 to-cyan-500/20 border border-violet-400/25 flex items-center justify-center text-cyan-300 mb-3">
      {icon}
    </div>
    <h3 className="font-display text-base font-semibold text-white">{title}</h3>
    <p className="text-sm text-slate-400 mt-1 max-w-md">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);
