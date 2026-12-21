import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ShieldCheck, Check, X, AlertTriangle } from 'lucide-react';
import { apiFetch, relativeTime } from '../lib/api';
import { ApprovalItem } from '../types/nexus';
import { EmptyState, PageHeader, StatusPill } from '../components/ui';

interface Props {
  onPendingChange?: (count: number) => void;
}

export const ApprovalCentre: React.FC<Props> = ({ onPendingChange }) => {
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    const res = await apiFetch<{ approvals: ApprovalItem[]; pending_count: number }>(`/api/approvals?status=${filter}`);
    setApprovals(res.approvals);
    onPendingChange?.(res.pending_count);
  };

  useEffect(() => {
    load();
  }, [filter]);

  const decide = async (id: string, decision: 'approved' | 'rejected') => {
    setBusyId(id);
    setError('');
    try {
      await apiFetch(`/api/approvals/${id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: notes[id] || '' }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Human-in-the-Loop Governance"
        title="Approval Centre"
        subtitle="LLMs can never bypass permissions. High-impact actions such as sending emails pause here until an authorized operator approves or rejects."
        actions={
          <div className="flex items-center gap-1.5 glass-panel rounded-xl p-1">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`px-3 py-1 rounded-lg text-xs capitalize transition ${
                  filter === f ? 'bg-violet-500/30 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        }
      />

      {error && (
        <div className="mb-4 rounded-xl bg-rose-500/15 border border-rose-400/35 px-4 py-2.5 text-xs text-rose-200">{error}</div>
      )}

      {approvals.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="w-6 h-6" />}
          title="No Approval Requests"
          description="Sensitive actions requested by autonomous agents will pause execution and appear here for explicit human review."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {approvals.map((a) => (
            <motion.div
              key={a.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className={`glass-panel rounded-2xl p-5 border ${
                a.status === 'pending' ? 'border-amber-400/45 shadow-[0_0_24px_-12px_rgba(245,158,11,0.5)]' : 'border-white/10'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`inline-flex items-center gap-1 text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                      a.risk_level === 'high' || a.risk_level === 'critical'
                        ? 'bg-rose-500/20 text-rose-200 border-rose-400/35'
                        : 'bg-amber-500/15 text-amber-200 border-amber-400/30'
                    }`}>
                      <AlertTriangle className="w-3 h-3" /> {a.risk_level} risk
                    </span>
                    <span className="text-[10px] font-mono text-cyan-300">{a.action_type}</span>
                  </div>
                  <h3 className="font-display text-base font-bold text-white">{a.title}</h3>
                </div>
                <StatusPill status={a.status} />
              </div>

              <p className="text-xs text-slate-300 mt-2">{a.description}</p>
              <div className="text-[11px] font-mono text-slate-400 mt-2">
                Requested by: <span className="text-slate-200">{a.requested_by_agent}</span> · {relativeTime(a.created_at)}
              </div>

              {a.payload && (
                <pre className="mt-3 rounded-xl bg-navy-950/80 border border-white/10 p-3 text-[11px] font-mono text-cyan-200 overflow-auto max-h-40">
                  {JSON.stringify(a.payload, null, 2)}
                </pre>
              )}

              {a.status === 'pending' ? (
                <div className="mt-4 space-y-2.5">
                  <input
                    type="text"
                    value={notes[a.id] || ''}
                    onChange={(e) => setNotes((p) => ({ ...p, [a.id]: e.target.value }))}
                    placeholder="Optional reviewer note..."
                    className="w-full rounded-xl bg-navy-950/75 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                  />
                  <div className="flex gap-2">
                    <button
                      disabled={busyId === a.id}
                      onClick={() => decide(a.id, 'approved')}
                      className="flex-1 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-xs font-semibold text-emerald-200 flex items-center justify-center gap-1.5"
                    >
                      <Check className="w-4 h-4" /> Approve & Resume
                    </button>
                    <button
                      disabled={busyId === a.id}
                      onClick={() => decide(a.id, 'rejected')}
                      className="flex-1 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-200 flex items-center justify-center gap-1.5"
                    >
                      <X className="w-4 h-4" /> Reject & Stop
                    </button>
                  </div>
                </div>
              ) : (
                a.review_note && (
                  <div className="mt-3 text-xs text-slate-300 bg-white/5 rounded-lg px-3 py-2">
                    Review note: {a.review_note}
                  </div>
                )
              )}
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
};
