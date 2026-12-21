import React, { useCallback, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Menu, X, Bell, PlugZap, LogOut, Settings } from 'lucide-react';
import { apiFetch, getToken, setToken } from './lib/api';
import { ProviderInfo, User } from './types/nexus';
import { ToastNotice, ToastStack } from './components/DesignSystem';
import { AuthScreen } from './pages/AuthScreen';
import { WorkspacePage } from './pages/WorkspacePage';
import { OperationsPage } from './pages/OperationsPage';
import { IntelligencePage } from './pages/IntelligencePage';
import { EmailCentrePage } from './pages/EmailCentrePage';
import { ConnectionsSettingsPage } from './pages/ConnectionsSettingsPage';

type MainPage = 'workspace' | 'operations' | 'intelligence' | 'email' | 'connections';

interface ParsedRoute {
  page: MainPage;
  sub?: string;
  queryId?: string | null;
}

function parseHash(): ParsedRoute {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [pathPart, qs] = raw.split('?');
  const segs = (pathPart || 'workspace').split('/').filter(Boolean);
  const first = (segs[0] || 'workspace') as MainPage;
  const valid: MainPage[] = ['workspace', 'operations', 'intelligence', 'email', 'connections'];
  const page: MainPage = valid.includes(first) ? first : 'workspace';
  const params = new URLSearchParams(qs || '');
  return { page, sub: segs[1], queryId: params.get('id') };
}

const NAV_LINKS: Array<{ id: MainPage; label: string }> = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'operations', label: 'AI Operations' },
  { id: 'intelligence', label: 'Intelligence & Governance' },
  { id: 'email', label: 'Email Centre' },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [route, setRoute] = useState<ParsedRoute>(parseHash);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [devEchoEnabled, setDevEchoEnabled] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const notify = useCallback((kind: 'success' | 'error' | 'info', text: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((p) => [...p, { id, kind, text }]);
    setTimeout(() => setToasts((p) => p.filter((x) => x.id !== id)), 4500);
  }, []);

  const navigate = useCallback((target: string) => {
    window.location.hash = `#/${target.replace(/^#?\/?/, '')}`;
    setMobileMenu(false);
    setUserMenuOpen(false);
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    if (!window.location.hash) window.location.hash = '#/workspace';
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const loadMeta = useCallback(async () => {
    try {
      const [provRes, aprRes] = await Promise.all([
        apiFetch<{ providers: ProviderInfo[]; dev_echo_enabled: boolean }>('/api/providers'),
        apiFetch<{ pending_count: number }>('/api/approvals?status=pending'),
      ]);
      setProviders(provRes.providers);
      setDevEchoEnabled(provRes.dev_echo_enabled);
      setPendingApprovals(aprRes.pending_count);
    } catch {
      // handled cleanly
    }
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    apiFetch<User>('/api/auth/me')
      .then((u) => {
        setUser(u);
        return loadMeta();
      })
      .catch(() => setToken(null))
      .finally(() => setAuthChecked(true));
  }, [loadMeta]);

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setUserMenuOpen(false);
    window.location.hash = '#/workspace';
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center text-sm font-medium text-ink-secondary">
        Loading NEXUS Enterprise...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={(u) => { setUser(u); loadMeta(); }} />;
  }

  const connectedLlm = providers.find((p) => p.category === 'llm' && p.connection_status === 'connected');

  const renderPage = () => {
    switch (route.page) {
      case 'workspace':
        return (
          <WorkspacePage
            user={user}
            providers={providers}
            devEchoEnabled={devEchoEnabled}
            onNavigate={navigate}
            onNotify={notify}
            onRefreshMeta={loadMeta}
          />
        );
      case 'operations':
        return (
          <OperationsPage
            initialTab={route.sub}
            initialWorkflowId={route.queryId}
            onTabChange={(t) => navigate(`operations/${t}`)}
            onNotify={notify}
          />
        );
      case 'intelligence':
        return (
          <IntelligencePage
            initialTab={route.sub}
            onTabChange={(t) => navigate(`intelligence/${t}`)}
            onNotify={notify}
            onRefreshMeta={loadMeta}
            onOpenEmail={() => navigate('email')}
          />
        );
      case 'email':
        return <EmailCentrePage onNavigate={navigate} onNotify={notify} onRefreshMeta={loadMeta} />;
      case 'connections':
        return (
          <ConnectionsSettingsPage
            user={user}
            providers={providers}
            devEchoEnabled={devEchoEnabled}
            reduceMotion={reduceMotion}
            onToggleMotion={() => setReduceMotion((v) => !v)}
            onRefresh={loadMeta}
            onLogout={handleLogout}
            onNotify={notify}
          />
        );
    }
  };

  return (
    <div className={`min-h-screen bg-canvas text-ink flex flex-col ${reduceMotion ? 'reduce-motion' : ''}`}>
      {/* Sticky Top Horizontal Header — NO permanent sidebar */}
      <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-stone-line">
        <div className="max-w-[1320px] h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          {/* Brand */}
          <button onClick={() => navigate('workspace')} className="flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-md bg-navy-900 text-white font-display font-extrabold text-sm flex items-center justify-center">
              N
            </div>
            <div className="text-left leading-none">
              <div className="font-display font-bold text-base tracking-tight text-navy-900">NEXUS</div>
              <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-ink-muted hidden sm:block mt-0.5">
                Enterprise AI
              </div>
            </div>
          </button>

          {/* Primary Top-Level Navigation */}
          <nav className="hidden lg:flex items-center gap-1 h-full">
            {NAV_LINKS.map((item) => {
              const active = route.page === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => navigate(item.id)}
                  className={`relative h-full px-3.5 text-sm font-medium transition flex items-center gap-1.5 ${
                    active ? 'text-navy-900 font-semibold' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.id === 'intelligence' && pendingApprovals > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                      {pendingApprovals}
                    </span>
                  )}
                  {active && (
                    <motion.span
                      layoutId="top-nav-indicator"
                      className="absolute inset-x-2 bottom-0 h-[2.5px] bg-navy-900 rounded-t-full"
                      transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Utilities */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              onClick={() => navigate('connections')}
              className={`hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border transition ${
                connectedLlm
                  ? 'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
                  : 'bg-stone-soft border-stone-line text-ink-secondary hover:bg-stone-line/50'
              }`}
              title="Manage LLM providers & integrations"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${connectedLlm ? 'bg-teal-600' : 'bg-stone-strong'}`} />
              <span className="max-w-[140px] truncate">
                {connectedLlm ? connectedLlm.display_name : 'Not configured'}
              </span>
            </button>

            <button
              onClick={() => navigate('intelligence/approvals')}
              className="relative p-2 rounded-lg text-ink-secondary hover:bg-stone-soft hover:text-navy-900 transition"
              title="Pending approvals"
            >
              <Bell className="w-4 h-4" />
              {pendingApprovals > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-600 ring-2 ring-white" />
              )}
            </button>

            {/* User dropdown */}
            <div className="relative">
              <button
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full border border-stone-line hover:bg-stone-soft transition"
              >
                <div className="w-7 h-7 rounded-full bg-navy-900 text-white text-xs font-bold flex items-center justify-center">
                  {user.full_name.slice(0, 1).toUpperCase()}
                </div>
                <span className="hidden md:block text-xs font-semibold text-ink max-w-[100px] truncate">
                  {user.full_name}
                </span>
              </button>
              <AnimatePresence>
                {userMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 4 }}
                    className="absolute right-0 mt-2 w-56 bg-white border border-stone-line rounded-xl shadow-elevated p-2 z-50"
                  >
                    <div className="px-3 py-2 border-b border-stone-line mb-1">
                      <div className="text-xs font-semibold text-ink truncate">{user.full_name}</div>
                      <div className="text-[11px] font-mono text-ink-muted truncate">{user.email}</div>
                      <div className="text-[10px] font-mono uppercase text-brand-teal font-semibold mt-1">{user.role}</div>
                    </div>
                    <button
                      onClick={() => navigate('connections')}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-stone-soft flex items-center gap-2"
                    >
                      <PlugZap className="w-3.5 h-3.5 text-ink-muted" /> Connections & Settings
                    </button>
                    <button
                      onClick={() => { setReduceMotion((v) => !v); setUserMenuOpen(false); }}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-stone-soft flex items-center gap-2"
                    >
                      <Settings className="w-3.5 h-3.5 text-ink-muted" /> {reduceMotion ? 'Enable motion' : 'Reduce motion'}
                    </button>
                    <button
                      onClick={handleLogout}
                      className="w-full text-left px-3 py-2 rounded-lg text-xs text-rose-700 hover:bg-rose-50 flex items-center gap-2 mt-1 border-t border-stone-line pt-2"
                    >
                      <LogOut className="w-3.5 h-3.5" /> Sign out
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <button
              onClick={() => setMobileMenu((v) => !v)}
              className="lg:hidden p-2 rounded-lg text-ink-secondary hover:bg-stone-soft"
            >
              {mobileMenu ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu */}
        <AnimatePresence>
          {mobileMenu && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="lg:hidden bg-white border-b border-stone-line overflow-hidden"
            >
              <div className="px-4 py-3 space-y-1">
                {NAV_LINKS.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => navigate(item.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm font-medium ${
                      route.page === item.id ? 'bg-stone-soft text-navy-900 font-semibold' : 'text-ink-secondary'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  onClick={() => navigate('connections')}
                  className="w-full text-left px-3 py-2 rounded-lg text-sm font-medium text-ink-secondary"
                >
                  Connections & Settings
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        <AnimatePresence mode="wait">
          <motion.div
            key={route.page}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18 }}
          >
            {renderPage()}
          </motion.div>
        </AnimatePresence>
      </main>

      <footer className="border-t border-stone-line bg-white/60">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-muted">
          <span>NEXUS Enterprise AI Platform</span>
          <span>Live backend execution · No simulated statuses · Encrypted local credential store</span>
        </div>
      </footer>

      <ToastStack items={toasts} onDismiss={(id) => setToasts((p) => p.filter((x) => x.id !== id))} />
    </div>
  );
}
