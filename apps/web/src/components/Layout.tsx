import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  CalendarClock,
  Eye,
  FolderKanban,
  Globe,
  HelpCircle,
  LayoutGrid,
  LogOut,
  Moon,
  Settings,
  Shield,
  Sun,
  UserCheck,
  X,
} from 'lucide-react';
import {
  canAccessAdminSettings,
  canAccessGovernancePage,
  type AuthUser,
  type GlobalRole,
  type NotificationItem,
  type SupportedLocale,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { BreadcrumbProvider } from '../lib/BreadcrumbProvider';
import {
  buildBreadcrumbItems,
  extractScopeParams,
  useBreadcrumbRegistry,
  usePublishBreadcrumbEntities,
} from '../lib/breadcrumbs';
import { useTheme } from '../lib/theme-context';
import { useToast } from '../lib/toast-context';
import { changeAppLanguage } from '../i18n';
import { HELP_TOPICS } from '../data/helpContent';
import { HeaderBreadcrumb } from './HeaderBreadcrumb';
import { ModalDialog } from './ModalDialog';
import { formatDateTime } from '../i18n/format';

interface LayoutProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  children: ReactNode;
}

export function Layout(props: LayoutProps) {
  return (
    <BreadcrumbProvider>
      <LayoutShell {...props} />
    </BreadcrumbProvider>
  );
}

function LayoutShell({ user, onLogout, children }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { theme, toggleTheme, branding } = useTheme();
  const { showToast } = useToast();
  const [notifOpen, setNotifOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [impModalOpen, setImpModalOpen] = useState(false);
  const [impSearch, setImpSearch] = useState('');

  const canImpersonate = user.globalRole === 'GLOBAL_ADMIN' || Boolean(user.impersonatedBy);

  const candidatesQuery = useQuery({
    queryKey: ['impersonate-candidates'],
    queryFn: () =>
      apiFetch<{
        users: Array<{
          id: string;
          email: string;
          displayName: string;
          status: string;
          globalRole: GlobalRole | null;
        }>;
      }>('/api/v1/auth/impersonate/candidates'),
    enabled: canImpersonate && impModalOpen,
  });

  const startImpersonate = useMutation({
    mutationFn: (userId: string) =>
      apiFetch<{ user: AuthUser }>('/api/v1/auth/impersonate', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      }),
    onSuccess: (res) => {
      setImpModalOpen(false);
      setImpSearch('');
      queryClient.setQueryData(['auth-me'], { user: res.user });
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
      void navigate('/');
    },
  });

  const stopImpersonate = useMutation({
    mutationFn: () =>
      apiFetch<{ user: AuthUser }>('/api/v1/auth/impersonate/stop', { method: 'POST' }),
    onSuccess: (res) => {
      queryClient.setQueryData(['auth-me'], { user: res.user });
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
      void navigate('/');
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('impersonation.exitFailed'));
    },
  });

  const notifQuery = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiFetch<{ unreadCount: number; items: NotificationItem[] }>('/api/v1/notifications', {
        passive: true,
      }),
    refetchInterval: 30_000,
  });

  const markAllRead = useMutation({
    mutationFn: () => apiFetch('/api/v1/notifications/read-all', { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const navItems = [
    { to: '/domains', icon: FolderKanban, label: t('nav.domains'), show: true },
    { to: '/', icon: LayoutGrid, label: t('nav.catalog'), show: true },
    { to: '/downtime', icon: CalendarClock, label: t('nav.downtime'), show: true },
    {
      to: '/governance',
      icon: Shield,
      label: t('nav.governance'),
      show: canAccessGovernancePage(user),
    },
    { to: '/help', icon: BookOpen, label: t('nav.help'), show: true },
    {
      to: '/admin',
      icon: Settings,
      label: t('nav.admin'),
      show: canAccessAdminSettings(user),
    },
  ].filter((n) => n.show);

  const currentLang = (
    ['en', 'fr', 'es', 'de'].includes(i18n.language) ? i18n.language : 'en'
  ) as SupportedLocale;

  const contextualTopics = HELP_TOPICS.filter((topic) =>
    topic.routeHint === '/'
      ? location.pathname === '/'
      : location.pathname.startsWith(topic.routeHint),
  );
  const activeHelp = contextualTopics.length > 0 ? contextualTopics : [HELP_TOPICS[0]!];

  const handleLanguageChange = (next: SupportedLocale) => {
    changeAppLanguage(next);
    void apiFetch('/api/v1/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify({ locale: next }),
    }).catch(() => {});
  };

  const effectiveRoleLabel =
    user.globalRole ??
    user.domainMemberships[0]?.role ??
    user.teamMemberships[0]?.role ??
    t('nav.userRole');

  const registry = useBreadcrumbRegistry();
  const publishBreadcrumb = usePublishBreadcrumbEntities();
  const scope = useMemo(() => extractScopeParams(location.search), [location.search]);
  const hasDomainScope = Boolean(scope.domainId || scope.teamId);
  const needsDomainLookup = Boolean(
    (scope.domainId && !registry.domains[scope.domainId]) ||
    (scope.teamId && !registry.teams[scope.teamId]),
  );

  const domainsLookupQuery = useQuery({
    queryKey: ['domains-view'],
    queryFn: () =>
      apiFetch<{
        domains: Array<{ id: string; name: string; teams: Array<{ id: string; name: string }> }>;
      }>('/api/v1/domains'),
    enabled: needsDomainLookup,
    staleTime: 30_000,
  });

  useEffect(() => {
    const domains = domainsLookupQuery.data?.domains;
    if (!domains || domains.length === 0) return;
    const domainsMap: Record<string, string> = {};
    const teamsMap: Record<string, { name: string; domainId: string }> = {};
    for (const d of domains) {
      domainsMap[d.id] = d.name;
      for (const tm of d.teams) {
        teamsMap[tm.id] = { name: tm.name, domainId: d.id };
      }
    }
    publishBreadcrumb({ domains: domainsMap, teams: teamsMap });
  }, [domainsLookupQuery.data, publishBreadcrumb]);

  const breadcrumbItems = useMemo(
    () =>
      buildBreadcrumbItems({
        pathname: location.pathname,
        search: location.search,
        registry,
        labels: {
          domains: t('nav.domains'),
          catalog: t('nav.catalog'),
          downtime: t('nav.downtime'),
          loading: t('common.loading'),
        },
      }),
    [location.pathname, location.search, registry, t],
  );
  const hasBreadcrumb = breadcrumbItems.length >= 2;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Persistent Impersonation Banner */}
      {user.impersonatedBy && (
        <div
          role="status"
          className="sticky top-0 z-40 px-4 py-2 bg-amber-500 text-slate-950 text-xs font-medium flex flex-wrap items-center justify-between gap-2 shadow-sm"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Eye size={15} aria-hidden="true" />
            <span>
              {t('impersonation.banner', {
                name: user.displayName,
                email: user.email,
                role: effectiveRoleLabel,
                admin: user.impersonatedBy.email,
              })}
            </span>
            {user.status === 'INVITED' && (
              <span className="px-1.5 py-0.5 rounded bg-slate-950/15 font-bold uppercase text-[10px]">
                {t('governance.invitedBadge')}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={stopImpersonate.isPending}
            onClick={() => stopImpersonate.mutate()}
            className="px-2.5 py-1 rounded-md bg-slate-950 text-amber-100 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
          >
            {t('impersonation.exit')}
          </button>
        </div>
      )}

      {/* Top Navigation Bar */}
      <header
        className={`sticky ${user.impersonatedBy ? 'top-9' : 'top-0'} z-30 h-14 border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-4 flex items-center justify-between gap-4`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <Link to="/" className="flex items-center gap-2 font-bold text-base shrink-0">
            {branding.logoDataUrl ? (
              <img
                src={branding.logoDataUrl}
                alt={branding.appTitle}
                className="w-8 h-8 rounded-lg object-contain bg-[var(--bg-surface)] border border-[var(--border-color)] p-0.5"
              />
            ) : (
              <span
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-white text-xs font-extrabold"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {(branding.appTitle || 'SB').slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className={hasBreadcrumb ? 'hidden xl:inline' : undefined}>
              {branding.appTitle || t('app.name')}
            </span>
          </Link>

          <nav
            className={`hidden md:flex items-center ${hasBreadcrumb ? 'gap-0.5 shrink-0' : 'gap-1'}`}
            aria-label={t('nav.mainNavigation')}
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const isDrilldownRoute =
                location.pathname === '/' ||
                location.pathname.startsWith('/applications') ||
                location.pathname.startsWith('/environments');
              const active =
                item.to === '/domains'
                  ? location.pathname.startsWith('/domains') || (hasDomainScope && isDrilldownRoute)
                  : item.to === '/'
                    ? !hasDomainScope && isDrilldownRoute
                    : location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  title={hasBreadcrumb ? item.label : undefined}
                  className={`inline-flex items-center ${hasBreadcrumb ? 'px-2 py-1.5' : 'gap-1.5 px-3 py-1.5'} rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon size={16} aria-hidden="true" />
                  <span className={hasBreadcrumb ? 'sr-only' : undefined}>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          {hasBreadcrumb && (
            <HeaderBreadcrumb
              items={breadcrumbItems}
              className="hidden md:flex items-center min-w-0 flex-1 border-l border-[var(--border-color)] pl-3"
            />
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Language switcher */}
          <div className="inline-flex items-center gap-1 border border-[var(--border-color)] rounded-lg px-2 py-1 bg-[var(--bg-surface)]">
            <Globe size={14} className="text-[var(--text-secondary)]" aria-hidden="true" />
            <select
              aria-label={t('nav.language')}
              value={currentLang}
              onChange={(e) => handleLanguageChange(e.target.value as SupportedLocale)}
              className="bg-transparent text-xs font-semibold outline-none cursor-pointer"
            >
              <option value="en">EN</option>
              <option value="fr">FR</option>
              <option value="es">ES</option>
              <option value="de">DE</option>
            </select>
          </div>

          {/* Dark Mode toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            aria-label={t('nav.darkMode')}
            title={t('nav.darkMode')}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          {/* Contextual Help button */}
          <button
            type="button"
            onClick={() => {
              setHelpOpen((v) => !v);
              setNotifOpen(false);
            }}
            className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            aria-label={t('nav.contextualHelp')}
            title={t('nav.contextualHelp')}
          >
            <HelpCircle size={18} />
          </button>

          {/* Notifications Bell */}
          <button
            type="button"
            onClick={() => {
              setNotifOpen((v) => !v);
              setHelpOpen(false);
            }}
            className="relative p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            title={t('nav.notifications')}
          >
            <Bell size={18} aria-hidden="true" />
            <span className="sr-only">{t('nav.notifications')}</span>{' '}
            {(notifQuery.data?.unreadCount ?? 0) > 0 && (
              <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                {notifQuery.data?.unreadCount}
              </span>
            )}
          </button>

          {/* Impersonate quick switcher (Global Admin only) */}
          {canImpersonate && (
            <button
              type="button"
              onClick={() => {
                setImpModalOpen(true);
                setNotifOpen(false);
                setHelpOpen(false);
              }}
              className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] cursor-pointer"
              aria-label={t('impersonation.button')}
              title={t('impersonation.button')}
            >
              <UserCheck size={18} />
            </button>
          )}

          {/* User info & Sign Out */}
          <div className="hidden sm:flex flex-col items-end leading-tight pl-2 border-l border-[var(--border-color)]">
            <span className="text-xs font-semibold">{user.displayName}</span>
            <span className="text-[10px] text-[var(--text-secondary)]">
              {user.globalRole ??
                user.domainMemberships[0]?.role ??
                user.teamMemberships[0]?.role ??
                t('nav.userRole')}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void onLogout().then(() => navigate('/login'))}
            className="p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            aria-label={t('nav.logout')}
            title={t('nav.logout')}
          >
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {/* Mobile navigation strip */}
      <nav
        className="md:hidden flex items-center gap-1 overflow-x-auto px-3 py-2 border-b border-[var(--border-color)] bg-[var(--bg-surface)]"
        aria-label={t('nav.mobileNavigation')}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <Icon size={14} aria-hidden="true" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {hasBreadcrumb && (
        <HeaderBreadcrumb
          items={breadcrumbItems}
          className="md:hidden px-3 py-1.5 border-b border-[var(--border-color)] bg-[var(--bg-subtle)]/50 overflow-x-auto"
        />
      )}

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-h-0">{children}</main>

      {/* Notifications Side Drawer */}
      {notifOpen && (
        <aside
          aria-label={t('nav.notifications')}
          className="fixed top-14 right-0 bottom-0 w-96 max-w-full z-40 border-l border-[var(--border-color)] bg-[var(--bg-surface)] shadow-xl flex flex-col"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)]">
            <h2 className="font-semibold text-sm">{t('nav.notifications')}</h2>
            <div className="flex items-center gap-2">
              {(notifQuery.data?.unreadCount ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => markAllRead.mutate()}
                  className="text-xs text-[var(--accent)] hover:underline"
                >
                  {t('nav.markAllRead')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotifOpen(false)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-color)]">
            {(notifQuery.data?.items ?? []).length === 0 ? (
              <p className="p-6 text-sm text-[var(--text-secondary)] text-center">
                {t('nav.noNotifications')}
              </p>
            ) : (
              notifQuery.data?.items.map((n) => (
                <div
                  key={n.id}
                  className={`p-4 text-sm ${n.readAt ? 'opacity-70' : 'bg-[var(--accent-soft)]/50'}`}
                >
                  <div className="font-semibold">{n.title}</div>
                  <pre className="mt-1 whitespace-pre-wrap font-sans text-xs text-[var(--text-secondary)]">
                    {n.body}
                  </pre>
                  <div className="mt-2 text-[10px] text-[var(--text-secondary)]">
                    {formatDateTime(n.createdAt)}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Contextual Help Drawer */}
      {helpOpen && (
        <aside
          aria-label={t('nav.contextualHelp')}
          className="fixed top-14 right-0 bottom-0 w-96 max-w-full z-40 border-l border-[var(--border-color)] bg-[var(--bg-surface)] shadow-xl flex flex-col"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-color)]">
            <h2 className="font-semibold text-sm flex items-center gap-1.5">
              <HelpCircle size={16} />
              {t('nav.contextualHelp')}
            </h2>
            <button
              type="button"
              onClick={() => setHelpOpen(false)}
              className="p-1 rounded hover:bg-[var(--bg-subtle)]"
              aria-label={t('common.close')}
            >
              <X size={16} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {activeHelp.map((topic) => (
              <section key={topic.id} className="space-y-2">
                <h3 className="font-semibold text-sm">{topic.title[currentLang]}</h3>
                <p className="text-xs text-[var(--text-secondary)]">{topic.summary[currentLang]}</p>
                <ol className="list-decimal list-inside space-y-1 text-xs">
                  {topic.steps[currentLang].map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              </section>
            ))}
            <Link
              to="/help"
              onClick={() => setHelpOpen(false)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
            >
              <BookOpen size={14} />
              {t('help.title')}
            </Link>
          </div>
        </aside>
      )}

      {/* Impersonation Candidate Picker Modal */}
      <ModalDialog
        open={impModalOpen}
        onClose={() => setImpModalOpen(false)}
        title={t('impersonation.modalTitle')}
      >
        <div className="space-y-3">
          <p className="text-xs text-[var(--text-secondary)]">{t('impersonation.modalSubtitle')}</p>
          <input
            aria-label={t('impersonation.searchPlaceholder')}
            type="search"
            value={impSearch}
            onChange={(e) => setImpSearch(e.target.value)}
            placeholder={t('impersonation.searchPlaceholder')}
            className="input-field w-full text-sm"
          />
          <div className="border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)] max-h-72 overflow-y-auto">
            {candidatesQuery.isLoading ? (
              <div className="p-4 text-center text-xs text-[var(--text-secondary)]">
                {t('common.loading')}
              </div>
            ) : (candidatesQuery.data?.users ?? []).filter((u) => {
                const q = impSearch.trim().toLowerCase();
                if (!q) return true;
                return `${u.displayName} ${u.email} ${u.globalRole ?? ''}`
                  .toLowerCase()
                  .includes(q);
              }).length === 0 ? (
              <div className="p-4 text-center text-xs text-[var(--text-secondary)]">
                {t('impersonation.noUsers')}
              </div>
            ) : (
              (candidatesQuery.data?.users ?? [])
                .filter((u) => {
                  const q = impSearch.trim().toLowerCase();
                  if (!q) return true;
                  return `${u.displayName} ${u.email} ${u.globalRole ?? ''}`
                    .toLowerCase()
                    .includes(q);
                })
                .map((candidate) => (
                  <div
                    key={candidate.id}
                    className="p-3 flex items-center justify-between gap-2 text-xs hover:bg-[var(--bg-subtle)]"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{candidate.displayName}</div>
                      <div className="text-[var(--text-secondary)] truncate">{candidate.email}</div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                            candidate.status === 'INVITED'
                              ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {candidate.status}
                        </span>
                        {candidate.globalRole && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                            {candidate.globalRole}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={startImpersonate.isPending}
                      onClick={() => startImpersonate.mutate(candidate.id)}
                      className="btn-primary text-xs shrink-0 cursor-pointer"
                    >
                      {t('impersonation.start')}
                    </button>
                  </div>
                ))
            )}
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
