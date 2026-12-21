import React, { useEffect, useState } from 'react';
import { Download, Search, Shield } from 'lucide-react';
import { apiFetch, formatMs, getToken, parseUtcDate } from '../lib/api';
import { AuditRecord } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';

export const AuditCentre: React.FC = () => {
  const [records, setRecords] = useState<AuditRecord[]>([]);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [risk, setRisk] = useState('all');
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = async () => {
    const res = await apiFetch<{ records: AuditRecord[] }>(
      `/api/audit?q=${encodeURIComponent(q)}&status=${status}&risk=${risk}`
    );
    setRecords(res.records);
  };

  useEffect(() => {
    load();
  }, [status, risk]);

  const exportCsv = async () => {
    const token = getToken();
    const res = await fetch('/api/audit/export/csv', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'nexus_audit_log.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Security & Compliance Ledger"
        title="Audit Centre"
        subtitle="Immutable record of authentication events, provider updates, RBAC denials, approval decisions, and redacted tool executions."
        actions={
          <button onClick={exportCsv} className="glass-panel px-4 py-2 rounded-xl text-xs text-cyan-200 flex items-center gap-1.5 hover:border-cyan-400/50">
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        }
      />

      <div className="flex flex-wrap gap-3 mb-5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Filter by tool, action, agent, or user email..."
            className="w-full pl-9 pr-3 py-2 rounded-xl glass-panel text-xs text-white focus:outline-none focus:border-cyan-400"
          />
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="glass-panel rounded-xl px-3 py-2 text-xs text-slate-200">
          <option value="all">All Statuses</option>
          <option value="success">Success</option>
          <option value="failed">Failed</option>
          <option value="denied">Denied</option>
          <option value="pending_approval">Pending Approval</option>
        </select>
        <select value={risk} onChange={(e) => setRisk(e.target.value)} className="glass-panel rounded-xl px-3 py-2 text-xs text-slate-200">
          <option value="all">All Risk Levels</option>
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
          <option value="critical">Critical</option>
        </select>
      </div>

      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400 font-mono bg-navy-950/60 border-b border-white/10">
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4">Actor</th>
                <th className="py-3 px-4">Component / Tool</th>
                <th className="py-3 px-4">Action</th>
                <th className="py-3 px-4">Risk</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    <Shield className="w-5 h-5 mx-auto mb-1 opacity-60" /> No audit records match your filters.
                  </td>
                </tr>
              ) : (
                records.map((r) => (
                  <React.Fragment key={r.id}>
                    <tr
                      onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                      className="hover:bg-violet-500/10 cursor-pointer transition"
                    >
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        {r.created_at ? parseUtcDate(r.created_at).toLocaleString() : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-slate-200">{r.actor_email || r.agent_name || 'system'}</td>
                      <td className="py-2.5 px-4 font-mono text-cyan-200">{r.tool_name}</td>
                      <td className="py-2.5 px-4 text-slate-300">{r.action}</td>
                      <td className="py-2.5 px-4 uppercase font-mono text-[10px]">
                        <span className={r.risk_level === 'high' || r.risk_level === 'critical' ? 'text-rose-300' : r.risk_level === 'medium' ? 'text-amber-300' : 'text-slate-400'}>
                          {r.risk_level}
                        </span>
                      </td>
                      <td className="py-2.5 px-4"><StatusPill status={r.status} /></td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400">{formatMs(r.duration_ms)}</td>
                    </tr>
                    {expanded === r.id && (
                      <tr className="bg-navy-950/75">
                        <td colSpan={7} className="p-4">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                              <div className="text-[10px] font-mono uppercase text-slate-400 mb-1">Sanitized Input</div>
                              <pre className="text-[11px] font-mono text-cyan-200 bg-black/30 rounded-lg p-3 overflow-auto max-h-40">
                                {JSON.stringify(r.input_summary || {}, null, 2)}
                              </pre>
                            </div>
                            <div>
                              <div className="text-[10px] font-mono uppercase text-slate-400 mb-1">Output / Error</div>
                              <pre className="text-[11px] font-mono text-emerald-200 bg-black/30 rounded-lg p-3 overflow-auto max-h-40">
                                {JSON.stringify(r.error_message ? { error: r.error_message } : r.output_summary || {}, null, 2)}
                              </pre>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
