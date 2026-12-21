import React, { useEffect, useState } from 'react';
import { Brain, Plus, Search, Trash2, CheckCircle2 } from 'lucide-react';
import { apiFetch, relativeTime } from '../lib/api';
import { MemoryItem } from '../types/nexus';
import { EmptyState, PageHeader } from '../components/ui';

export const MemoryCentre: React.FC = () => {
  const [entries, setEntries] = useState<MemoryItem[]>([]);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'preference' | 'task' | 'conversation'>('all');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [type, setType] = useState<'preference' | 'task' | 'conversation'>('preference');
  const [showAdd, setShowAdd] = useState(false);

  const load = async () => {
    const res = await apiFetch<{ entries: MemoryItem[] }>(`/api/memory?q=${encodeURIComponent(q)}&memory_type=${filter}`);
    setEntries(res.entries);
  };

  useEffect(() => {
    load();
  }, [filter]);

  const addEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/memory', {
      method: 'POST',
      body: JSON.stringify({ memory_type: type, title, content, user_approved: type === 'preference' }),
    });
    setTitle('');
    setContent('');
    setShowAdd(false);
    load();
  };

  const toggleApprove = async (id: string) => {
    await apiFetch(`/api/memory/${id}/approve`, { method: 'POST' });
    load();
  };

  const remove = async (id: string) => {
    await apiFetch(`/api/memory/${id}`, { method: 'DELETE' });
    load();
  };

  return (
    <div>
      <PageHeader
        eyebrow="Persistent Context Vault"
        title="Memory Centre"
        subtitle="Manage searchable task memories, conversation context, and user-approved long-term preferences supplied to the Planning and Orchestrator agents."
        actions={
          <button
            onClick={() => setShowAdd(!showAdd)}
            className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Store Memory
          </button>
        }
      />

      {showAdd && (
        <form onSubmit={addEntry} className="glass-panel-glow rounded-2xl p-5 mb-6 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Memory title (e.g. Executive report style)"
              className="md:col-span-2 rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
            />
            <select
              value={type}
              onChange={(e) => setType(e.target.value as 'preference' | 'task' | 'conversation')}
              className="rounded-xl bg-navy-950/80 border border-white/10 px-3 py-2 text-xs text-white"
            >
              <option value="preference">Approved Preference</option>
              <option value="task">Task Memory</option>
              <option value="conversation">Conversation Context</option>
            </select>
          </div>
          <textarea
            required
            rows={2}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Describe what agents should remember..."
            className="w-full rounded-xl bg-navy-950/80 border border-white/10 p-3 text-xs text-white focus:outline-none focus:border-cyan-400"
          />
          <button type="submit" className="btn-primary px-4 py-2 rounded-xl text-xs font-semibold text-white">Save to Vault</button>
        </form>
      )}

      <div className="flex flex-col sm:flex-row gap-3 mb-5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load()}
            placeholder="Search memories (press Enter)..."
            className="w-full pl-9 pr-3 py-2 rounded-xl glass-panel text-xs text-white focus:outline-none focus:border-cyan-400"
          />
        </div>
        <div className="flex gap-1 glass-panel rounded-xl p-1">
          {(['all', 'preference', 'task', 'conversation'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setFilter(t)}
              className={`px-3 py-1 rounded-lg text-xs capitalize transition ${filter === t ? 'bg-cyan-500/25 text-white' : 'text-slate-400 hover:text-white'}`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          icon={<Brain className="w-6 h-6" />}
          title="Memory Vault Empty"
          description="Completed workflows automatically save searchable task summaries here, or add approved long-term preferences manually."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {entries.map((m) => (
            <div key={m.id} className="glass-panel rounded-2xl p-4 flex flex-col border border-white/10">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/30">
                  {m.memory_type}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => toggleApprove(m.id)}
                    title={m.user_approved ? 'Approved for planning context' : 'Click to approve for planning'}
                    className={`p-1 rounded ${m.user_approved ? 'text-emerald-300' : 'text-slate-500 hover:text-emerald-300'}`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                  </button>
                  <button onClick={() => remove(m.id)} className="p-1 text-slate-500 hover:text-rose-300">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <h3 className="font-display text-sm font-bold text-white mt-2.5">{m.title}</h3>
              <p className="text-xs text-slate-300/85 mt-1.5 line-clamp-4 flex-1">{m.content}</p>
              <div className="text-[10px] font-mono text-slate-500 mt-3 flex justify-between">
                <span>{m.user_approved ? 'Approved' : 'Unapproved'}</span>
                <span>{relativeTime(m.created_at)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
