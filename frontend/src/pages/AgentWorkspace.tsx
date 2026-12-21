import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Activity, CheckCircle2, AlertCircle, Cpu, Zap } from 'lucide-react';
import { apiFetch, formatMs } from '../lib/api';
import { AgentInfo } from '../types/nexus';
import { PageHeader, StatusPill } from '../components/ui';

const NODE_POSITIONS: Record<string, { x: number; y: number }> = {
  orchestrator: { x: 400, y: 210 },
  planner: { x: 185, y: 90 },
  memory_agent: { x: 615, y: 90 },
  document_agent: { x: 120, y: 235 },
  researcher: { x: 205, y: 365 },
  data_agent: { x: 400, y: 380 },
  executor: { x: 595, y: 365 },
  verifier: { x: 680, y: 235 },
};

export const AgentWorkspace: React.FC = () => {
  const [agents, setAgents] = useState<AgentInfo[]>([]);
  const [selected, setSelected] = useState<AgentInfo | null>(null);

  useEffect(() => {
    apiFetch<{ agents: AgentInfo[] }>('/api/agents').then((res) => {
      setAgents(res.agents);
      if (res.agents.length > 0) setSelected(res.agents[0]);
    });
  }, []);

  const edges: Array<{ from: string; to: string; color: string }> = [];
  const seen = new Set<string>();
  agents.forEach((a) => {
    a.connections.forEach((target) => {
      const key = [a.name, target].sort().join('--');
      if (!seen.has(key) && NODE_POSITIONS[a.name] && NODE_POSITIONS[target]) {
        seen.add(key);
        edges.push({ from: a.name, to: target, color: a.color });
      }
    });
  });

  return (
    <div>
      <PageHeader
        eyebrow="Multi-Agent Topology"
        title="Agent Workspace"
        subtitle="Interactive neural network of the 7 real backend agents. Metrics and statuses come strictly from persisted WorkflowStep records."
      />

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Interactive SVG Network Graph */}
        <div className="xl:col-span-2 glass-panel-glow rounded-3xl p-4 md:p-6 overflow-hidden">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-mono uppercase tracking-wider text-cyan-300">Live Agent Mesh</span>
            <span className="text-[11px] text-slate-400">Click any node to inspect real metrics</span>
          </div>
          <svg viewBox="0 0 800 440" className="w-full h-auto max-h-[430px]">
            <defs>
              <radialGradient id="orchGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.45" />
                <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="400" cy="210" r="140" fill="url(#orchGlow)" />
            {/* Edges */}
            {edges.map((e) => {
              const p1 = NODE_POSITIONS[e.from];
              const p2 = NODE_POSITIONS[e.to];
              const isHighlighted = selected && (selected.name === e.from || selected.name === e.to);
              return (
                <line
                  key={`${e.from}-${e.to}`}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={isHighlighted ? '#22D3EE' : e.color}
                  strokeOpacity={isHighlighted ? 0.85 : 0.25}
                  strokeWidth={isHighlighted ? 2.5 : 1.5}
                  strokeDasharray={isHighlighted ? '6 4' : undefined}
                />
              );
            })}
            {/* Nodes */}
            {agents.map((a) => {
              const pos = NODE_POSITIONS[a.name] || { x: 400, y: 200 };
              const isSel = selected?.name === a.name;
              const isOrch = a.name === 'orchestrator';
              const r = isOrch ? 44 : 32;
              return (
                <g
                  key={a.name}
                  className="cursor-pointer"
                  onClick={() => setSelected(a)}
                >
                  {a.current_status === 'active' && (
                    <circle cx={pos.x} cy={pos.y} r={r + 12} fill="none" stroke="#22D3EE" strokeWidth="2" opacity="0.7">
                      <animate attributeName="r" values={`${r + 6};${r + 22};${r + 6}`} dur="2s" repeatCount="indefinite" />
                      <animate attributeName="opacity" values="0.8;0.1;0.8" dur="2s" repeatCount="indefinite" />
                    </circle>
                  )}
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={r}
                    fill="#0B1028"
                    stroke={isSel ? '#FFFFFF' : a.color}
                    strokeWidth={isSel ? 3 : 2}
                  />
                  <circle cx={pos.x} cy={pos.y} r={r - 7} fill={a.color} fillOpacity={isSel ? 0.35 : 0.16} />
                  <text
                    x={pos.x}
                    y={pos.y + 4}
                    textAnchor="middle"
                    fill="#F8FAFC"
                    fontSize={isOrch ? '11' : '9.5'}
                    fontWeight="600"
                    className="font-mono uppercase"
                  >
                    {a.name.replace('_agent', '').slice(0, 8)}
                  </text>
                  <text
                    x={pos.x}
                    y={pos.y + r + 18}
                    textAnchor="middle"
                    fill="#CBD5E1"
                    fontSize="11"
                    fontWeight="500"
                  >
                    {a.display_name.replace(' Agent', '')}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>

        {/* Agent Inspector */}
        <div className="glass-panel rounded-3xl p-5 flex flex-col">
          {selected ? (
            <motion.div
              key={selected.name}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex flex-col h-full"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-full mr-2"
                    style={{ backgroundColor: selected.color, boxShadow: `0 0 10px ${selected.color}` }}
                  />
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">{selected.role}</span>
                  <h2 className="font-display text-xl font-bold text-white mt-1">{selected.display_name}</h2>
                </div>
                <StatusPill status={selected.current_status} />
              </div>
              <p className="text-xs text-slate-300/90 mt-3 leading-relaxed">{selected.description}</p>

              <div className="grid grid-cols-2 gap-2.5 mt-4">
                <div className="rounded-xl bg-navy-950/70 border border-white/10 p-3">
                  <div className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1"><Zap className="w-3 h-3 text-cyan-300" /> Total Steps</div>
                  <div className="text-lg font-display font-bold text-white mt-0.5">{selected.metrics.total_steps}</div>
                </div>
                <div className="rounded-xl bg-navy-950/70 border border-white/10 p-3">
                  <div className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1"><CheckCircle2 className="w-3 h-3 text-emerald-400" /> Completed</div>
                  <div className="text-lg font-display font-bold text-emerald-300 mt-0.5">{selected.metrics.completed_steps}</div>
                </div>
                <div className="rounded-xl bg-navy-950/70 border border-white/10 p-3">
                  <div className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1"><AlertCircle className="w-3 h-3 text-rose-400" /> Failed</div>
                  <div className="text-lg font-display font-bold text-rose-300 mt-0.5">{selected.metrics.failed_steps}</div>
                </div>
                <div className="rounded-xl bg-navy-950/70 border border-white/10 p-3">
                  <div className="text-[10px] font-mono uppercase text-slate-400 flex items-center gap-1"><Activity className="w-3 h-3 text-violet-300" /> Avg Time</div>
                  <div className="text-sm font-mono font-semibold text-white mt-1">{formatMs(selected.metrics.avg_duration_ms)}</div>
                </div>
              </div>

              <div className="mt-4">
                <div className="text-[11px] font-mono uppercase text-slate-400 mb-2">Capabilities</div>
                <div className="flex flex-wrap gap-1.5">
                  {selected.capabilities.map((cap) => (
                    <span key={cap} className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[11px] text-slate-200 font-mono">
                      {cap}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4 flex-1">
                <div className="text-[11px] font-mono uppercase text-slate-400 mb-2">Recent Execution Records</div>
                {selected.recent_history.length === 0 ? (
                  <div className="text-xs text-slate-500 bg-navy-950/50 rounded-xl p-3">No recorded steps yet for this agent.</div>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                    {selected.recent_history.map((h, i) => (
                      <div key={i} className="rounded-lg bg-navy-950/60 border border-white/5 px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                        <span className="text-slate-200 truncate">{h.title}</span>
                        <StatusPill status={h.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </motion.div>
          ) : (
            <div className="flex items-center justify-center h-full text-slate-400 text-xs">
              <Cpu className="w-4 h-4 mr-2" /> Loading agent registry...
            </div>
          )}
        </div>
      </div>

      {/* Agent Roster Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
        {agents.map((a) => (
          <button
            key={a.name}
            onClick={() => setSelected(a)}
            className={`text-left glass-panel rounded-2xl p-4 transition border ${
              selected?.name === a.name ? 'border-cyan-400/60 shadow-cyan' : 'border-white/10 hover:border-violet-400/35'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="w-3 h-3 rounded-full" style={{ backgroundColor: a.color }} />
              <StatusPill status={a.current_status} />
            </div>
            <div className="font-display font-semibold text-sm text-white">{a.display_name}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{a.role}</div>
          </button>
        ))}
      </div>
    </div>
  );
};
