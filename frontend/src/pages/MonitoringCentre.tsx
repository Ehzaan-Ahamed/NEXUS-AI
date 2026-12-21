import React, { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, AreaChart, Area } from 'recharts';
import { Activity, RefreshCw } from 'lucide-react';
import { apiFetch, formatMs } from '../lib/api';
import { MonitoringMetrics } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';

export const MonitoringCentre: React.FC = () => {
  const [data, setData] = useState<MonitoringMetrics | null>(null);

  const load = () => {
    apiFetch<MonitoringMetrics>('/api/monitoring').then(setData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return <div className="glass-panel rounded-2xl p-10 text-center text-sm text-slate-400">Loading telemetry...</div>;
  }

  const kpis = [
    { label: 'Total Executions', value: data.total_executions.toString(), tone: 'text-white' },
    { label: 'Succeeded', value: data.successful_executions.toString(), tone: 'text-emerald-300' },
    { label: 'Failed', value: data.failed_executions.toString(), tone: data.failed_executions > 0 ? 'text-rose-300' : 'text-slate-300' },
    { label: 'Avg Duration', value: data.avg_execution_duration_ms !== null ? formatMs(data.avg_execution_duration_ms) : 'Not measured', tone: 'text-cyan-300' },
    { label: 'Provider Latency', value: data.avg_provider_latency_ms !== null ? formatMs(data.avg_provider_latency_ms) : 'Not measured', tone: 'text-violet-300' },
    { label: 'Reported Tokens', value: data.total_tokens_reported !== null ? data.total_tokens_reported.toLocaleString() : 'Unavailable', tone: 'text-fuchsia-300' },
    { label: 'Tool Success Rate', value: data.tool_success_rate_pct !== null ? `${data.tool_success_rate_pct}%` : 'No invocations', tone: 'text-teal-300' },
    { label: 'Real LLM Calls', value: data.total_real_llm_requests.toString(), tone: 'text-indigo-200' },
  ];

  const durChart = data.recent_history.filter((h) => h.duration_ms !== null);

  return (
    <div>
      <PageHeader
        eyebrow="Honest Telemetry · Zero Fabricated Metrics"
        title="Monitoring Centre"
        subtitle="Measured exclusively from persisted database logs. Unavailable metrics (such as token counts when no provider reports usage) are explicitly labelled."
        actions={
          <button onClick={load} className="glass-panel px-3.5 py-2 rounded-xl text-xs text-slate-200 flex items-center gap-1.5 hover:border-cyan-400/50">
            <RefreshCw className="w-3.5 h-3.5 text-cyan-300" /> Refresh
          </button>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {kpis.map((k) => (
          <div key={k.label} className="glass-panel rounded-2xl p-4">
            <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{k.label}</div>
            <div className={`font-display text-xl font-bold mt-1.5 ${k.tone}`}>{k.value}</div>
          </div>
        ))}
      </div>

      {data.email_stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          {[
            { label: 'Emails Sent', value: data.email_stats.sent, tone: 'text-emerald-300' },
            { label: 'Email Pending Approval', value: data.email_stats.pending_approval, tone: 'text-amber-300' },
            { label: 'Email Drafts', value: data.email_stats.draft, tone: 'text-sky-300' },
            { label: 'Email Delivery Failed', value: data.email_stats.failed, tone: data.email_stats.failed > 0 ? 'text-rose-300' : 'text-slate-300' },
          ].map((k) => (
            <div key={k.label} className="glass-panel rounded-2xl p-3.5 border border-white/10">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{k.label}</div>
              <div className={`font-display text-lg font-bold mt-1 ${k.tone}`}>{k.value}</div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 mb-6">
        <div className="glass-panel-glow rounded-3xl p-5">
          <div className="text-xs font-mono uppercase tracking-wider text-cyan-300 mb-3">Workflow Duration Trend (ms)</div>
          {durChart.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              <Activity className="w-4 h-4 mr-2" /> No completed duration measurements yet.
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={durChart}>
                  <defs>
                    <linearGradient id="durGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.5} />
                      <stop offset="95%" stopColor="#7C3AED" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                  <XAxis dataKey="id" stroke="#94A3B8" fontSize={10} tickFormatter={(v: string) => v.slice(-5)} />
                  <YAxis stroke="#94A3B8" fontSize={10} />
                  <Tooltip contentStyle={{ background: '#0B1028', border: '1px solid rgba(6,182,212,0.4)', borderRadius: 12, fontSize: 12 }} />
                  <Area type="monotone" dataKey="duration_ms" stroke="#22D3EE" fill="url(#durGrad)" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="glass-panel rounded-3xl p-5">
          <div className="text-xs font-mono uppercase tracking-wider text-violet-300 mb-3">Real Agent Step Activity</div>
          {data.agent_breakdown.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-slate-400">
              No agent step records yet.
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.agent_breakdown}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                  <XAxis dataKey="agent_name" stroke="#94A3B8" fontSize={10} />
                  <YAxis stroke="#94A3B8" fontSize={10} />
                  <Tooltip contentStyle={{ background: '#0B1028', border: '1px solid rgba(124,58,237,0.4)', borderRadius: 12, fontSize: 12 }} />
                  <Bar dataKey="completed_steps" fill="#10B981" radius={[6, 6, 0, 0]} name="Completed" />
                  <Bar dataKey="failed_steps" fill="#F43F5E" radius={[6, 6, 0, 0]} name="Failed" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Provider Breakdown */}
      <div className="glass-panel rounded-2xl p-5 mb-6 overflow-x-auto">
        <h3 className="font-display text-sm font-semibold text-white mb-3">Real LLM Provider Telemetry (Excluding Dev Echo)</h3>
        {data.provider_breakdown.length === 0 ? (
          <div className="text-xs text-slate-400">No live provider requests logged yet. Test a connection in Connection Centre.</div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400 font-mono border-b border-white/10">
                <th className="py-2 pr-4">Provider</th>
                <th className="py-2 pr-4">Requests</th>
                <th className="py-2 pr-4">Succeeded</th>
                <th className="py-2 pr-4">Avg Latency</th>
                <th className="py-2">Total Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 font-mono">
              {data.provider_breakdown.map((p) => (
                <tr key={p.provider}>
                  <td className="py-2 pr-4 uppercase text-cyan-300">{p.provider}</td>
                  <td className="py-2 pr-4">{p.requests}</td>
                  <td className="py-2 pr-4 text-emerald-300">{p.success_count}</td>
                  <td className="py-2 pr-4">{p.avg_latency_ms !== null ? formatMs(p.avg_latency_ms) : '—'}</td>
                  <td className="py-2">{p.total_tokens !== null ? p.total_tokens.toLocaleString() : 'Not reported'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Workflow History */}
      <div className="glass-panel rounded-2xl p-5 overflow-x-auto">
        <h3 className="font-display text-sm font-semibold text-white mb-3">Recent Workflow Ledger</h3>
        {data.recent_history.length === 0 ? (
          <div className="text-xs text-slate-400">No executions recorded yet.</div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-400 font-mono border-b border-white/10">
                <th className="py-2 pr-3">ID</th>
                <th className="py-2 pr-3">Title</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Provider</th>
                <th className="py-2 pr-3">Duration</th>
                <th className="py-2">Tokens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {data.recent_history.slice().reverse().map((h) => (
                <tr key={h.id}>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-400">{h.id}</td>
                  <td className="py-2 pr-3 text-white max-w-xs truncate">{h.title}</td>
                  <td className="py-2 pr-3"><StatusPill status={h.status} /></td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-cyan-200">{h.is_dev_mode ? 'dev_echo' : h.provider || '—'}</td>
                  <td className="py-2 pr-3 font-mono text-[11px]">{formatMs(h.duration_ms)}</td>
                  <td className="py-2 font-mono text-[11px]">{h.total_tokens !== null ? h.total_tokens : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
