import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle2, AlertCircle, Info } from 'lucide-react';

export const StatusBadge: React.FC<{ status: string; label?: string }> = ({ status, label }) => {
  const s = (status || 'not_configured').toLowerCase();
  const map: Record<string, { cls: string; dot: string }> = {
    connected: { cls: 'bg-teal-50 text-teal-800 border-teal-200', dot: 'bg-teal-600' },
    completed: { cls: 'bg-teal-50 text-teal-800 border-teal-200', dot: 'bg-teal-600' },
    approved: { cls: 'bg-teal-50 text-teal-800 border-teal-200', dot: 'bg-teal-600' },
    sent: { cls: 'bg-teal-50 text-teal-800 border-teal-200', dot: 'bg-teal-600' },
    success: { cls: 'bg-teal-50 text-teal-800 border-teal-200', dot: 'bg-teal-600' },
    active: { cls: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-600' },
    running: { cls: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-600' },
    planning: { cls: 'bg-indigo-50 text-indigo-800 border-indigo-200', dot: 'bg-indigo-600' },
    testing: { cls: 'bg-indigo-50 text-indigo-800 border-indigo-200', dot: 'bg-indigo-600' },
    queued: { cls: 'bg-stone-soft text-ink-secondary border-stone-line', dot: 'bg-ink-muted' },
    draft: { cls: 'bg-stone-soft text-ink-secondary border-stone-line', dot: 'bg-ink-muted' },
    awaiting_approval: { cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-600' },
    pending_approval: { cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-600' },
    pending: { cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-600' },
    rate_limited: { cls: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-600' },
    untested: { cls: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-500' },
    failed: { cls: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-600' },
    auth_failed: { cls: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-600' },
    denied: { cls: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-600' },
    rejected: { cls: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-600' },
    unavailable: { cls: 'bg-orange-50 text-orange-800 border-orange-200', dot: 'bg-orange-600' },
    cancelled: { cls: 'bg-stone-soft text-ink-muted border-stone-line', dot: 'bg-ink-muted' },
    not_configured: { cls: 'bg-stone-soft text-ink-muted border-stone-line', dot: 'bg-stone-strong' },
    idle: { cls: 'bg-stone-soft text-ink-secondary border-stone-line', dot: 'bg-stone-strong' },
  };
  const cfg = map[s] || map.not_configured;
  const text = label || s.replace(/_/g, ' ');
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border capitalize whitespace-nowrap ${cfg.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${cfg.dot}`} />
      {text}
    </span>
  );
};

export const PageIntro: React.FC<{
  title: string;
  description: string;
  actions?: React.ReactNode;
}> = ({ title, description, actions }) => (
  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-6 pb-5 border-b border-stone-line">
    <div>
      <h1 className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-navy-900">{title}</h1>
      <p className="text-sm text-ink-secondary mt-1 max-w-2xl">{description}</p>
    </div>
    {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
  </div>
);

export const SectionTabs: React.FC<{
  tabs: Array<{ id: string; label: string; count?: number }>;
  active: string;
  onChange: (id: string) => void;
  layoutKey: string;
}> = ({ tabs, active, onChange, layoutKey }) => (
  <div className="flex items-center gap-1 border-b border-stone-line mb-6 overflow-x-auto">
    {tabs.map((t) => {
      const isAct = active === t.id;
      return (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`relative px-3.5 py-2.5 text-sm font-medium whitespace-nowrap transition flex items-center gap-2 ${
            isAct ? 'text-navy-900' : 'text-ink-muted hover:text-ink'
          }`}
        >
          <span>{t.label}</span>
          {t.count !== undefined && t.count > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
              {t.count}
            </span>
          )}
          {isAct && (
            <motion.span
              layoutId={`tab-underline-${layoutKey}`}
              className="absolute inset-x-0 bottom-[-1px] h-[2px] bg-navy-900 rounded-full"
              transition={{ type: 'spring', stiffness: 450, damping: 34 }}
            />
          )}
        </button>
      );
    })}
  </div>
);

export const EmptyBlock: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon, title, description, action }) => (
  <div className="bg-white border border-dashed border-stone-strong rounded-xl py-12 px-6 text-center flex flex-col items-center">
    <div className="w-11 h-11 rounded-lg bg-stone-soft text-navy-900 flex items-center justify-center mb-3">{icon}</div>
    <h3 className="font-display text-sm font-semibold text-ink">{title}</h3>
    <p className="text-xs text-ink-muted mt-1 max-w-md">{description}</p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

export const LoadingSkeleton: React.FC<{ rows?: number }> = ({ rows = 3 }) => (
  <div className="space-y-3 animate-pulse">
    {Array.from({ length: rows }).map((_, i) => (
      <div key={i} className="h-12 bg-stone-soft rounded-lg" />
    ))}
  </div>
);

export interface ToastNotice {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export const ToastStack: React.FC<{ items: ToastNotice[]; onDismiss: (id: number) => void }> = ({ items, onDismiss }) => (
  <div className="fixed bottom-5 right-5 z-50 space-y-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
    <AnimatePresence>
      {items.map((t) => (
        <motion.div
          key={t.id}
          initial={{ opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, x: 24 }}
          className={`pointer-events-auto rounded-xl border px-4 py-3 shadow-elevated flex items-start gap-2.5 text-sm ${
            t.kind === 'success'
              ? 'bg-white border-teal-200 text-ink'
              : t.kind === 'error'
              ? 'bg-white border-rose-200 text-rose-900'
              : 'bg-white border-stone-line text-ink'
          }`}
        >
          {t.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-teal-600 shrink-0 mt-0.5" />
          ) : t.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          ) : (
            <Info className="w-4 h-4 text-navy-900 shrink-0 mt-0.5" />
          )}
          <span className="flex-1 leading-snug">{t.text}</span>
          <button onClick={() => onDismiss(t.id)} className="text-ink-muted hover:text-ink">
            <X className="w-4 h-4" />
          </button>
        </motion.div>
      ))}
    </AnimatePresence>
  </div>
);
