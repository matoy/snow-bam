import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  canManageDomains,
  type AuthUser,
  type DomainRole,
  type GlobalRole,
  type TeamRole,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { ModalDialog } from '../components/ModalDialog';
import { UserEmailPicker, type DirectoryUser } from '../components/UserEmailPicker';

interface AppOption {
  id: string;
  sysId: string;
  name: string;
  itDomain: string | null;
}

interface GovernanceOverview {
  domains: Array<{
    id: string;
    name: string;
    description: string | null;
    snowItDomainFilter: string | null;
    canManage: boolean;
    canAssignApps: boolean;
    members: Array<{
      userId: string;
      email: string;
      displayName: string;
      status: string;
      role: DomainRole;
    }>;
    appIds: string[];
  }>;
  teams: Array<{
    id: string;
    domainId: string;
    name: string;
    description: string | null;
    snowManagedByGroupFilter: string | null;
    snowManagedByGroupFilters?: string[];
    canManageMembers: boolean;
    canAssignApps: boolean;
    members: Array<{
      userId: string;
      email: string;
      displayName: string;
      status: string;
      role: TeamRole;
    }>;
    appIds: string[];
  }>;
  users: Array<{
    id: string;
    email: string;
    displayName: string;
    status: string;
    globalRole: GlobalRole | null;
    isLocalAccount: boolean;
    oidcBound?: boolean;
    lastLoginAt?: string | null;
    domainIds?: string[];
    teamIds?: string[];
  }>;
  directoryUsers?: DirectoryUser[];
  applications: AppOption[];
  availableSnowItDomains?: Array<{ value: string; appCount: number }>;
  availableSnowManagedByGroups?: Array<{ value: string; appCount: number }>;
}

function AppAssignPicker({
  apps,
  assignedIds,
  onSelect,
  placeholder,
  disabled = false,
}: {
  apps: AppOption[];
  assignedIds: string[];
  onSelect: (appItemId: string) => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const assignedSet = new Set(assignedIds);
  const q = query.trim().toLowerCase();
  const candidates = apps
    .filter((a) => !assignedSet.has(a.id))
    .filter(
      (a) => !q || a.name.toLowerCase().includes(q) || (a.itDomain ?? '').toLowerCase().includes(q),
    )
    .slice(0, 12);

  return (
    <div ref={ref} className="relative min-w-[200px]">
      <input
        type="text"
        value={query}
        disabled={disabled}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="input-field text-xs w-full"
      />
      {open && (
        <div
          role="listbox"
          className="absolute left-0 right-0 mt-1 z-30 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)] shadow-lg max-h-52 overflow-y-auto py-1"
        >
          {candidates.length === 0 ? (
            <div className="px-3 py-2 text-xs text-[var(--text-secondary)]">No available apps</div>
          ) : (
            candidates.map((app) => (
              <button
                key={app.id}
                type="button"
                role="option"
                aria-selected={false}
                onClick={() => {
                  onSelect(app.id);
                  setQuery('');
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="font-medium truncate">{app.name}</span>
                {app.itDomain && (
                  <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                    {app.itDomain}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function GovernancePage({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isAdmin = canManageDomains(user);

  const [newDomainName, setNewDomainName] = useState('');
  const [newTeamByDomain, setNewTeamByDomain] = useState<Record<string, string>>({});
  const [domainMemberEmail, setDomainMemberEmail] = useState<Record<string, string>>({});
  const [domainMemberRole, setDomainMemberRole] = useState<Record<string, DomainRole>>({});
  const [teamMemberEmail, setTeamMemberEmail] = useState<Record<string, string>>({});
  const [teamMemberRole, setTeamMemberRole] = useState<Record<string, TeamRole>>({});
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteGlobalRole, setInviteGlobalRole] = useState<GlobalRole | ''>('');
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'' | 'ACTIVE' | 'INVITED' | 'DISABLED'>(
    '',
  );
  const [userRoleFilter, setUserRoleFilter] = useState<
    '' | 'NONE' | 'GLOBAL_ADMIN' | 'GLOBAL_EDITOR' | 'GLOBAL_READER'
  >('');
  const [userDomainFilter, setUserDomainFilter] = useState('');
  const [userTeamFilter, setUserTeamFilter] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Edit / Delete modals
  const [editingDomain, setEditingDomain] = useState<{
    id: string;
    name: string;
    description: string;
    snowItDomainFilter: string;
    autoAssignMatchingApps: boolean;
  } | null>(null);
  const [deletingDomain, setDeletingDomain] = useState<{ id: string; name: string } | null>(null);
  const [editingTeam, setEditingTeam] = useState<{
    id: string;
    name: string;
    description: string;
    snowManagedByGroupFilters: string[];
    autoAssignMatchingApps: boolean;
  } | null>(null);
  const [teamGroupFilterSearch, setTeamGroupFilterSearch] = useState('');
  const [deletingTeam, setDeletingTeam] = useState<{ id: string; name: string } | null>(null);
  const [confirmToggleUser, setConfirmToggleUser] = useState<{
    id: string;
    email: string;
    status: string;
  } | null>(null);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<{ id: string; email: string } | null>(
    null,
  );

  const overviewQuery = useQuery({
    queryKey: ['governance'],
    queryFn: () => apiFetch<GovernanceOverview>('/api/v1/governance/overview'),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['governance'] });
    void queryClient.invalidateQueries({ queryKey: ['applications'] });
    void queryClient.invalidateQueries({ queryKey: ['domains-view'] });
  };

  const onError = (err: unknown) => {
    setErrorMsg(err instanceof Error ? err.message : 'Operation failed');
  };

  const createDomain = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/governance/domains', {
        method: 'POST',
        body: JSON.stringify({ name: newDomainName }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setNewDomainName('');
      invalidate();
    },
    onError,
  });

  const updateDomain = useMutation({
    mutationFn: (payload: {
      id: string;
      name: string;
      description: string;
      snowItDomainFilter: string;
      autoAssignMatchingApps: boolean;
    }) =>
      apiFetch<{ autoAssignedCount?: number }>(`/api/v1/governance/domains/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: payload.name,
          description: payload.description.trim() || null,
          snowItDomainFilter: payload.snowItDomainFilter.trim() || null,
          autoAssignMatchingApps: payload.autoAssignMatchingApps,
        }),
      }),
    onSuccess: (res, payload) => {
      setErrorMsg(null);
      if (payload.autoAssignMatchingApps) {
        setInfoMsg(t('governance.autoAssignResult', { count: res.autoAssignedCount ?? 0 }));
      } else {
        setInfoMsg(null);
      }
      setEditingDomain(null);
      invalidate();
    },
    onError,
  });

  const impersonateUser = useMutation({
    mutationFn: (userId: string) =>
      apiFetch<{ user: AuthUser }>('/api/v1/auth/impersonate', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(['auth-me'], { user: res.user });
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
      void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
      navigate('/');
    },
    onError,
  });

  const deleteDomain = useMutation({
    mutationFn: (domainId: string) =>
      apiFetch(`/api/v1/governance/domains/${domainId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      setDeletingDomain(null);
      invalidate();
    },
    onError,
  });

  const createTeam = useMutation({
    mutationFn: (domainId: string) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/teams`, {
        method: 'POST',
        body: JSON.stringify({ name: newTeamByDomain[domainId] }),
      }),
    onSuccess: (_d, domainId) => {
      setErrorMsg(null);
      setNewTeamByDomain((p) => ({ ...p, [domainId]: '' }));
      invalidate();
    },
    onError,
  });

  const updateTeam = useMutation({
    mutationFn: (payload: {
      id: string;
      name: string;
      description: string;
      snowManagedByGroupFilters: string[];
      autoAssignMatchingApps: boolean;
    }) =>
      apiFetch<{ autoAssignedCount?: number }>(`/api/v1/governance/teams/${payload.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: payload.name,
          description: payload.description.trim() || null,
          snowManagedByGroupFilters: payload.snowManagedByGroupFilters,
          autoAssignMatchingApps: payload.autoAssignMatchingApps,
        }),
      }),
    onSuccess: (res, payload) => {
      setErrorMsg(null);
      if (payload.autoAssignMatchingApps) {
        setInfoMsg(t('governance.autoAssignResult', { count: res.autoAssignedCount ?? 0 }));
      } else {
        setInfoMsg(null);
      }
      setEditingTeam(null);
      setTeamGroupFilterSearch('');
      invalidate();
    },
    onError,
  });

  const syncTeamApps = useMutation({
    mutationFn: (teamId: string) =>
      apiFetch<{ matchedCount: number; addedCount: number }>(
        `/api/v1/governance/teams/${teamId}/sync-apps-from-filter`,
        { method: 'POST' },
      ),
    onSuccess: (res) => {
      setErrorMsg(null);
      setInfoMsg(t('governance.autoAssignResult', { count: res.addedCount }));
      invalidate();
    },
    onError,
  });

  const deleteTeam = useMutation({
    mutationFn: (teamId: string) =>
      apiFetch(`/api/v1/governance/teams/${teamId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      setDeletingTeam(null);
      invalidate();
    },
    onError,
  });

  const addDomainMember = useMutation({
    mutationFn: (domainId: string) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          email: domainMemberEmail[domainId]?.trim(),
          role: domainMemberRole[domainId] ?? 'DOMAIN_VIEWER',
        }),
      }),
    onSuccess: (_d, domainId) => {
      setErrorMsg(null);
      setDomainMemberEmail((p) => ({ ...p, [domainId]: '' }));
      invalidate();
    },
    onError,
  });

  const removeDomainMember = useMutation({
    mutationFn: ({ domainId, userId }: { domainId: string; userId: string }) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const addTeamMember = useMutation({
    mutationFn: (teamId: string) =>
      apiFetch(`/api/v1/governance/teams/${teamId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          email: teamMemberEmail[teamId]?.trim(),
          role: teamMemberRole[teamId] ?? 'TEAM_VIEWER',
        }),
      }),
    onSuccess: (_d, teamId) => {
      setErrorMsg(null);
      setTeamMemberEmail((p) => ({ ...p, [teamId]: '' }));
      invalidate();
    },
    onError,
  });

  const removeTeamMember = useMutation({
    mutationFn: ({ teamId, userId }: { teamId: string; userId: string }) =>
      apiFetch(`/api/v1/governance/teams/${teamId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const assignAppToDomain = useMutation({
    mutationFn: ({ domainId, appItemId }: { domainId: string; appItemId: string }) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/apps`, {
        method: 'POST',
        body: JSON.stringify({ appItemId }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const removeAppFromDomain = useMutation({
    mutationFn: ({ domainId, appItemId }: { domainId: string; appItemId: string }) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/apps/${appItemId}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const assignAppToTeam = useMutation({
    mutationFn: ({ teamId, appItemId }: { teamId: string; appItemId: string }) =>
      apiFetch(`/api/v1/governance/teams/${teamId}/apps`, {
        method: 'POST',
        body: JSON.stringify({ appItemId }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const removeAppFromTeam = useMutation({
    mutationFn: ({ teamId, appItemId }: { teamId: string; appItemId: string }) =>
      apiFetch(`/api/v1/governance/teams/${teamId}/apps/${appItemId}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const inviteGlobalUser = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/governance/users/invite', {
        method: 'POST',
        body: JSON.stringify({
          email: inviteEmail.trim(),
          globalRole: inviteGlobalRole || null,
        }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setInviteEmail('');
      setInviteGlobalRole('');
      invalidate();
    },
    onError,
  });

  const updateGlobalRole = useMutation({
    mutationFn: ({ userId, globalRole }: { userId: string; globalRole: GlobalRole | null }) =>
      apiFetch(`/api/v1/governance/users/${userId}/global-role`, {
        method: 'PUT',
        body: JSON.stringify({ globalRole }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      invalidate();
    },
    onError,
  });

  const updateUserStatus = useMutation({
    mutationFn: ({ userId, status }: { userId: string; status: 'ACTIVE' | 'DISABLED' }) =>
      apiFetch<{ ok: boolean; status: string }>(`/api/v1/governance/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setConfirmToggleUser(null);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['impersonate-candidates'] });
    },
    onError,
  });

  const deleteUser = useMutation({
    mutationFn: (userId: string) =>
      apiFetch(`/api/v1/governance/users/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      setConfirmDeleteUser(null);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['impersonate-candidates'] });
    },
    onError,
  });

  const data = overviewQuery.data;
  const directoryUsers = data?.directoryUsers ?? data?.users ?? [];
  const allApps = data?.applications ?? [];
  const appById = new Map(allApps.map((a) => [a.id, a]));

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Shield size={22} />
            {t('governance.title')}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">{t('governance.subtitle')}</p>
        </div>

        {isAdmin && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (newDomainName.trim()) createDomain.mutate();
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={newDomainName}
              onChange={(e) => setNewDomainName(e.target.value)}
              placeholder={t('governance.createDomain')}
              className="input-field text-sm"
            />
            <button
              type="submit"
              disabled={!newDomainName.trim() || createDomain.isPending}
              className="btn-primary text-xs inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus size={14} /> {t('common.add')}
            </button>
          </form>
        )}
      </div>

      {infoMsg && (
        <div
          role="status"
          className="p-3 rounded-lg border border-[var(--status-ok)]/30 bg-[var(--status-ok-bg)] text-[var(--status-ok)] text-xs flex items-center justify-between gap-2"
        >
          <span>{infoMsg}</span>
          <button
            type="button"
            onClick={() => setInfoMsg(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer"
            aria-label={t('common.close')}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-[var(--status-critical)]/30 bg-[var(--status-critical-bg)] text-[var(--status-critical)] text-xs flex items-center justify-between gap-2"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer"
            aria-label={t('common.close')}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Domains & Teams */}
      <div className="space-y-6">
        {(data?.domains ?? []).map((domain) => {
          const domainTeams = (data?.teams ?? []).filter((tm) => tm.domainId === domain.id);
          return (
            <section key={domain.id} className="surface-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-color)] pb-3">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold">{domain.name}</h2>
                    {domain.snowItDomainFilter && (
                      <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                        {domain.snowItDomainFilter}
                      </span>
                    )}
                    {isAdmin && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setEditingDomain({
                              id: domain.id,
                              name: domain.name,
                              description: domain.description ?? '',
                              snowItDomainFilter: domain.snowItDomainFilter ?? '',
                              autoAssignMatchingApps: false,
                            })
                          }
                          className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)] cursor-pointer"
                          title={t('governance.renameDomain')}
                          aria-label={`${t('governance.renameDomain')} ${domain.name}`}
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingDomain({ id: domain.id, name: domain.name })}
                          className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                          title={t('governance.deleteDomain')}
                          aria-label={`${t('governance.deleteDomain')} ${domain.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </>
                    )}
                  </div>
                  {domain.description && (
                    <p className="text-xs text-[var(--text-secondary)]">{domain.description}</p>
                  )}
                </div>

                {domain.canAssignApps && allApps.length > 0 && (
                  <AppAssignPicker
                    apps={allApps}
                    assignedIds={domain.appIds}
                    placeholder={`+ ${t('governance.assignApp')}`}
                    onSelect={(appItemId) =>
                      assignAppToDomain.mutate({ domainId: domain.id, appItemId })
                    }
                  />
                )}
              </div>

              {/* Assigned Applications on Domain */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Layers size={13} /> {t('governance.assignedApps')} ({domain.appIds.length})
                </h3>
                {domain.appIds.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)]">
                    {t('governance.noAssignedApps')}
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {domain.appIds.map((appId) => {
                      const app = appById.get(appId);
                      const label = app?.name ?? `${appId.slice(0, 8)}...`;
                      return (
                        <span
                          key={appId}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border border-[var(--border-color)] bg-[var(--accent-soft)]/50"
                        >
                          <Link
                            to={`/applications/${appId}`}
                            className="font-medium hover:text-[var(--accent)] hover:underline"
                          >
                            {label}
                          </Link>
                          {domain.canAssignApps && (
                            <button
                              type="button"
                              onClick={() =>
                                removeAppFromDomain.mutate({
                                  domainId: domain.id,
                                  appItemId: appId,
                                })
                              }
                              className="text-[var(--text-secondary)] hover:text-red-600 cursor-pointer"
                              aria-label={`${t('governance.unassignApp')} ${label}`}
                              title={t('governance.unassignApp')}
                            >
                              <X size={12} />
                            </button>
                          )}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Domain Members */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)]">
                  Domain Members ({domain.members.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  {domain.members.map((m) => (
                    <span
                      key={m.userId}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-[var(--border-color)] bg-[var(--bg-subtle)]"
                    >
                      <span>{m.email}</span>
                      <span className="font-semibold text-[var(--accent)]">{m.role}</span>
                      {m.status === 'INVITED' && (
                        <span className="text-[10px] text-amber-600">INVITED</span>
                      )}
                      {domain.canManage && (
                        <button
                          type="button"
                          onClick={() =>
                            removeDomainMember.mutate({ domainId: domain.id, userId: m.userId })
                          }
                          className="text-[var(--text-secondary)] hover:text-red-600 cursor-pointer"
                          aria-label={`Remove ${m.email}`}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
                {domain.canManage && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <UserEmailPicker
                      name="invite_domain_member"
                      value={domainMemberEmail[domain.id] ?? ''}
                      onChange={(val) => setDomainMemberEmail((p) => ({ ...p, [domain.id]: val }))}
                      users={directoryUsers}
                      excludeEmails={domain.members.map((m) => m.email)}
                      placeholder={t('governance.selectOrInviteUser')}
                      className="min-w-[240px]"
                    />
                    <select
                      value={domainMemberRole[domain.id] ?? 'DOMAIN_VIEWER'}
                      onChange={(e) =>
                        setDomainMemberRole((p) => ({
                          ...p,
                          [domain.id]: e.target.value as DomainRole,
                        }))
                      }
                      className="input-field text-xs"
                    >
                      <option value="DOMAIN_VIEWER">DOMAIN_VIEWER</option>
                      {isAdmin && <option value="DOMAIN_MANAGER">DOMAIN_MANAGER</option>}
                    </select>
                    <button
                      type="button"
                      disabled={!domainMemberEmail[domain.id]?.trim() || addDomainMember.isPending}
                      onClick={() => addDomainMember.mutate(domain.id)}
                      className="btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus size={13} /> {t('governance.addMember')}
                    </button>
                  </div>
                )}
              </div>

              {/* Teams under Domain */}
              <div className="space-y-3 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1.5">
                    <Users size={13} /> {t('governance.teams')} ({domainTeams.length})
                  </h3>
                  {domain.canManage && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newTeamByDomain[domain.id] ?? ''}
                        onChange={(e) =>
                          setNewTeamByDomain((p) => ({ ...p, [domain.id]: e.target.value }))
                        }
                        placeholder={t('governance.createTeam')}
                        className="input-field text-xs"
                      />
                      <button
                        type="button"
                        disabled={!newTeamByDomain[domain.id]?.trim() || createTeam.isPending}
                        onClick={() => createTeam.mutate(domain.id)}
                        className="btn-secondary text-xs cursor-pointer"
                        aria-label={t('governance.createTeam')}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {domainTeams.map((team) => {
                    const teamGroupFilters =
                      team.snowManagedByGroupFilters && team.snowManagedByGroupFilters.length > 0
                        ? team.snowManagedByGroupFilters
                        : team.snowManagedByGroupFilter
                          ? [team.snowManagedByGroupFilter]
                          : [];
                    return (
                      <div
                        key={team.id}
                        className="p-4 rounded-lg border border-[var(--border-color)] space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-sm truncate">{team.name}</span>
                              {teamGroupFilters.map((grp) => (
                                <span
                                  key={grp}
                                  className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                                >
                                  {grp}
                                </span>
                              ))}
                              {teamGroupFilters.length > 0 && team.canManageMembers && (
                                <button
                                  type="button"
                                  disabled={syncTeamApps.isPending}
                                  onClick={() => syncTeamApps.mutate(team.id)}
                                  className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)] cursor-pointer"
                                  title={t('governance.syncTeamApps')}
                                  aria-label={`${t('governance.syncTeamApps')} ${team.name}`}
                                >
                                  <RefreshCw
                                    size={12}
                                    className={syncTeamApps.isPending ? 'animate-spin' : ''}
                                  />
                                </button>
                              )}
                              {domain.canManage && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTeamGroupFilterSearch('');
                                      setEditingTeam({
                                        id: team.id,
                                        name: team.name,
                                        description: team.description ?? '',
                                        snowManagedByGroupFilters: [...teamGroupFilters],
                                        autoAssignMatchingApps: false,
                                      });
                                    }}
                                    className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)] cursor-pointer"
                                    title={t('governance.renameTeam')}
                                    aria-label={`${t('governance.renameTeam')} ${team.name}`}
                                  >
                                    <Pencil size={12} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeletingTeam({ id: team.id, name: team.name })
                                    }
                                    className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                                    title={t('governance.deleteTeam')}
                                    aria-label={`${t('governance.deleteTeam')} ${team.name}`}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </>
                              )}
                            </div>
                            {team.description && (
                              <div className="text-[11px] text-[var(--text-secondary)]">
                                {team.description}
                              </div>
                            )}
                          </div>
                          {team.canAssignApps && allApps.length > 0 && (
                            <AppAssignPicker
                              apps={allApps}
                              assignedIds={team.appIds}
                              placeholder="+ App"
                              onSelect={(appItemId) =>
                                assignAppToTeam.mutate({ teamId: team.id, appItemId })
                              }
                            />
                          )}
                        </div>

                        {/* Assigned Apps on Team */}
                        {team.appIds.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {team.appIds.map((appId) => {
                              const app = appById.get(appId);
                              const label = app?.name ?? `${appId.slice(0, 8)}...`;
                              return (
                                <span
                                  key={appId}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border border-[var(--border-color)] bg-[var(--accent-soft)]/40"
                                >
                                  <Link
                                    to={`/applications/${appId}`}
                                    className="hover:text-[var(--accent)] hover:underline"
                                  >
                                    {label}
                                  </Link>
                                  {team.canAssignApps && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        removeAppFromTeam.mutate({
                                          teamId: team.id,
                                          appItemId: appId,
                                        })
                                      }
                                      className="text-[var(--text-secondary)] hover:text-red-600 cursor-pointer"
                                      aria-label={`${t('governance.unassignApp')} ${label}`}
                                    >
                                      <X size={11} />
                                    </button>
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}

                        <div className="space-y-1">
                          {team.members.map((m) => (
                            <div
                              key={m.userId}
                              className="flex items-center justify-between text-xs px-2 py-1 rounded bg-[var(--bg-subtle)]"
                            >
                              <span className="truncate">
                                {m.email}{' '}
                                {m.status === 'INVITED' && (
                                  <span className="text-[10px] text-amber-600 font-semibold">
                                    ({t('governance.invited')})
                                  </span>
                                )}
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-semibold text-[var(--accent)]">{m.role}</span>
                                {team.canManageMembers && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      removeTeamMember.mutate({ teamId: team.id, userId: m.userId })
                                    }
                                    className="hover:text-red-600 cursor-pointer"
                                    aria-label={`Remove ${m.email}`}
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>

                        {team.canManageMembers && (
                          <div className="flex flex-wrap gap-1.5">
                            <UserEmailPicker
                              name="invite_team_member"
                              value={teamMemberEmail[team.id] ?? ''}
                              onChange={(val) =>
                                setTeamMemberEmail((p) => ({ ...p, [team.id]: val }))
                              }
                              users={directoryUsers}
                              excludeEmails={team.members.map((m) => m.email)}
                              placeholder={t('governance.selectOrInviteUser')}
                              className="flex-1 min-w-[160px]"
                            />
                            <select
                              value={teamMemberRole[team.id] ?? 'TEAM_VIEWER'}
                              onChange={(e) =>
                                setTeamMemberRole((p) => ({
                                  ...p,
                                  [team.id]: e.target.value as TeamRole,
                                }))
                              }
                              className="input-field text-xs"
                            >
                              <option value="TEAM_VIEWER">TEAM_VIEWER</option>
                              <option value="TEAM_EDITOR">TEAM_EDITOR</option>
                              <option value="TEAM_MANAGER">TEAM_MANAGER</option>
                            </select>
                            <button
                              type="button"
                              disabled={
                                !teamMemberEmail[team.id]?.trim() || addTeamMember.isPending
                              }
                              onClick={() => addTeamMember.mutate(team.id)}
                              className="btn-primary text-xs cursor-pointer"
                            >
                              {t('common.add')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Global Roles (Global Admin only) */}
      {isAdmin && (
        <section className="surface-card p-5 space-y-4">
          <h2 className="text-lg font-bold">{t('governance.globalUsers')}</h2>
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              if (inviteEmail.trim()) inviteGlobalUser.mutate();
            }}
            className="flex flex-wrap gap-2"
          >
            <UserEmailPicker
              name="invite_global_member"
              required
              value={inviteEmail}
              onChange={setInviteEmail}
              users={directoryUsers}
              placeholder={t('governance.selectOrInviteUser')}
              className="min-w-[260px]"
            />
            <select
              value={inviteGlobalRole}
              onChange={(e) => setInviteGlobalRole(e.target.value as GlobalRole | '')}
              className="input-field text-xs"
            >
              <option value="">No global role</option>
              <option value="GLOBAL_READER">GLOBAL_READER</option>
              <option value="GLOBAL_EDITOR">GLOBAL_EDITOR</option>
              <option value="GLOBAL_ADMIN">GLOBAL_ADMIN</option>
            </select>
            <button
              type="submit"
              disabled={!inviteEmail.trim() || inviteGlobalUser.isPending}
              className="btn-primary text-xs cursor-pointer"
            >
              {t('governance.addMember')}
            </button>
          </form>

          {(() => {
            const allUsersList = data?.users ?? [];
            const allDomainsList = data?.domains ?? [];
            const allTeamsList = data?.teams ?? [];
            const teamOptions = userDomainFilter
              ? allTeamsList.filter((tm) => tm.domainId === userDomainFilter)
              : allTeamsList;
            const q = userSearch.trim().toLowerCase();
            const filteredUsers = allUsersList.filter((u) => {
              if (userStatusFilter && u.status !== userStatusFilter) return false;
              if (userRoleFilter === 'NONE' && u.globalRole !== null) return false;
              if (userRoleFilter && userRoleFilter !== 'NONE' && u.globalRole !== userRoleFilter) {
                return false;
              }
              if (userDomainFilter && !(u.domainIds ?? []).includes(userDomainFilter)) {
                return false;
              }
              if (userTeamFilter && !(u.teamIds ?? []).includes(userTeamFilter)) {
                return false;
              }
              if (q) {
                const hay = `${u.email} ${u.displayName}`.toLowerCase();
                if (!hay.includes(q)) return false;
              }
              return true;
            });
            const hasUserFilters = Boolean(
              userSearch.trim() ||
              userStatusFilter ||
              userRoleFilter ||
              userDomainFilter ||
              userTeamFilter,
            );

            return (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder={t('governance.filterUsersPlaceholder')}
                    aria-label={t('governance.filterUsersPlaceholder')}
                    className="input-field text-xs flex-1 min-w-[200px]"
                  />
                  <select
                    value={userStatusFilter}
                    onChange={(e) =>
                      setUserStatusFilter(e.target.value as '' | 'ACTIVE' | 'INVITED' | 'DISABLED')
                    }
                    className="input-field text-xs"
                  >
                    <option value="">{t('governance.allStatuses')}</option>
                    <option value="ACTIVE">{t('governance.active')}</option>
                    <option value="INVITED">{t('governance.invited')}</option>
                    <option value="DISABLED">{t('governance.disabled')}</option>
                  </select>
                  <select
                    value={userRoleFilter}
                    onChange={(e) =>
                      setUserRoleFilter(
                        e.target.value as
                          '' | 'NONE' | 'GLOBAL_ADMIN' | 'GLOBAL_EDITOR' | 'GLOBAL_READER',
                      )
                    }
                    className="input-field text-xs"
                  >
                    <option value="">{t('governance.allRoles')}</option>
                    <option value="NONE">{t('governance.noGlobalRole')}</option>
                    <option value="GLOBAL_READER">GLOBAL_READER</option>
                    <option value="GLOBAL_EDITOR">GLOBAL_EDITOR</option>
                    <option value="GLOBAL_ADMIN">GLOBAL_ADMIN</option>
                  </select>
                  <select
                    value={userDomainFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setUserDomainFilter(next);
                      if (
                        next &&
                        userTeamFilter &&
                        !allTeamsList.some((tm) => tm.id === userTeamFilter && tm.domainId === next)
                      ) {
                        setUserTeamFilter('');
                      }
                    }}
                    className="input-field text-xs"
                  >
                    <option value="">{t('governance.allDomains')}</option>
                    {allDomainsList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={userTeamFilter}
                    onChange={(e) => setUserTeamFilter(e.target.value)}
                    className="input-field text-xs"
                  >
                    <option value="">{t('governance.allTeams')}</option>
                    {teamOptions.map((tm) => (
                      <option key={tm.id} value={tm.id}>
                        {tm.name}
                      </option>
                    ))}
                  </select>
                  {hasUserFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setUserSearch('');
                        setUserStatusFilter('');
                        setUserRoleFilter('');
                        setUserDomainFilter('');
                        setUserTeamFilter('');
                      }}
                      className="btn-secondary text-xs cursor-pointer"
                    >
                      {t('catalog.resetFilters')}
                    </button>
                  )}
                  <span className="text-xs text-[var(--text-secondary)] ml-auto">
                    {filteredUsers.length} / {allUsersList.length}
                  </span>
                </div>

                <div
                  tabIndex={0}
                  role="region"
                  aria-label={t('governance.globalUsers')}
                  className="overflow-x-auto border border-[var(--border-color)] rounded-lg"
                >
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
                      <tr>
                        <th className="px-3 py-2">Email</th>
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Global Role</th>
                        <th className="px-3 py-2 text-right">{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-color)]">
                      {filteredUsers.map((u) => {
                        const isSelf = u.id === user.id;
                        const isDisabled = u.status === 'DISABLED';
                        const canImpersonateRow =
                          !isSelf && (u.status === 'ACTIVE' || u.status === 'INVITED');
                        const statusBadgeClass =
                          u.status === 'ACTIVE'
                            ? 'bg-[var(--status-ok-bg)] text-[var(--status-ok)]'
                            : u.status === 'INVITED'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-[var(--status-critical-bg)] text-[var(--status-critical)]';
                        return (
                          <tr key={u.id} className={isDisabled ? 'opacity-70' : undefined}>
                            <th className="px-3 py-2 font-medium">{u.email}</th>
                            <td className="px-3 py-2">{u.displayName}</td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${statusBadgeClass}`}
                              >
                                {u.status === 'DISABLED'
                                  ? t('governance.disabled')
                                  : u.status === 'INVITED'
                                    ? t('governance.invited')
                                    : t('governance.active')}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <select
                                disabled={isDisabled}
                                value={u.globalRole ?? ''}
                                onChange={(e) =>
                                  updateGlobalRole.mutate({
                                    userId: u.id,
                                    globalRole: (e.target.value || null) as GlobalRole | null,
                                  })
                                }
                                className="input-field text-xs py-1 disabled:opacity-50"
                              >
                                <option value="">None</option>
                                <option value="GLOBAL_READER">GLOBAL_READER</option>
                                <option value="GLOBAL_EDITOR">GLOBAL_EDITOR</option>
                                <option value="GLOBAL_ADMIN">GLOBAL_ADMIN</option>
                              </select>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-1.5 justify-end">
                                {canImpersonateRow && (
                                  <button
                                    type="button"
                                    disabled={impersonateUser.isPending}
                                    onClick={() => impersonateUser.mutate(u.id)}
                                    className="btn-secondary text-[11px] inline-flex items-center gap-1 py-1 px-2 cursor-pointer"
                                  >
                                    <UserCheck size={12} />
                                    {t('impersonation.start')}
                                  </button>
                                )}
                                {!isSelf && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={updateUserStatus.isPending}
                                      onClick={() => {
                                        if (isDisabled) {
                                          updateUserStatus.mutate({
                                            userId: u.id,
                                            status: 'ACTIVE',
                                          });
                                        } else {
                                          setConfirmToggleUser({
                                            id: u.id,
                                            email: u.email,
                                            status: u.status,
                                          });
                                        }
                                      }}
                                      className="btn-secondary text-[11px] inline-flex items-center gap-1 py-1 px-2 cursor-pointer"
                                      title={
                                        isDisabled
                                          ? t('governance.reactivateUser')
                                          : t('governance.disableUser')
                                      }
                                    >
                                      {isDisabled ? <RotateCcw size={12} /> : <Ban size={12} />}
                                      {isDisabled
                                        ? t('governance.reactivateUser')
                                        : t('governance.disableUser')}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={deleteUser.isPending}
                                      onClick={() =>
                                        setConfirmDeleteUser({ id: u.id, email: u.email })
                                      }
                                      className="p-1.5 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                                      title={t('governance.deleteUser')}
                                      aria-label={`${t('governance.deleteUser')} ${u.email}`}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            );
          })()}
        </section>
      )}

      {/* Rename / Edit Domain Modal */}
      <ModalDialog
        open={Boolean(editingDomain)}
        onClose={() => setEditingDomain(null)}
        title={t('governance.renameDomain')}
      >
        {editingDomain && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (editingDomain.name.trim().length >= 2) {
                updateDomain.mutate(editingDomain);
              }
            }}
          >
            <div>
              <label className="block text-xs font-medium mb-1">{t('governance.nameLabel')}</label>
              <input
                type="text"
                required
                minLength={2}
                value={editingDomain.name}
                onChange={(e) => setEditingDomain({ ...editingDomain, name: e.target.value })}
                className="input-field w-full text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {t('governance.descriptionLabel')}
              </label>
              <input
                type="text"
                value={editingDomain.description}
                onChange={(e) =>
                  setEditingDomain({ ...editingDomain, description: e.target.value })
                }
                className="input-field w-full text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {t('governance.snowFilterLabel')}
              </label>
              <select
                value={editingDomain.snowItDomainFilter}
                onChange={(e) =>
                  setEditingDomain({
                    ...editingDomain,
                    snowItDomainFilter: e.target.value,
                    autoAssignMatchingApps: e.target.value
                      ? editingDomain.autoAssignMatchingApps
                      : false,
                  })
                }
                className="input-field w-full text-sm"
              >
                <option value="">{t('common.none')}</option>
                {editingDomain.snowItDomainFilter &&
                  !(data?.availableSnowItDomains ?? []).some(
                    (opt) => opt.value === editingDomain.snowItDomainFilter,
                  ) && (
                    <option value={editingDomain.snowItDomainFilter}>
                      {editingDomain.snowItDomainFilter}
                    </option>
                  )}
                {(data?.availableSnowItDomains ?? []).map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({opt.appCount} apps)
                  </option>
                ))}
              </select>
            </div>
            {editingDomain.snowItDomainFilter && (
              <label className="flex items-start gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingDomain.autoAssignMatchingApps}
                  onChange={(e) =>
                    setEditingDomain({
                      ...editingDomain,
                      autoAssignMatchingApps: e.target.checked,
                    })
                  }
                  className="mt-0.5"
                />
                <span>
                  {t('governance.autoAssignLabel', {
                    count:
                      (data?.availableSnowItDomains ?? []).find(
                        (opt) => opt.value === editingDomain.snowItDomainFilter,
                      )?.appCount ?? 0,
                  })}
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingDomain(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={updateDomain.isPending || editingDomain.name.trim().length < 2}
                className="btn-primary text-xs cursor-pointer"
              >
                {t('common.save')}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Delete Domain Confirmation Modal */}
      <ModalDialog
        open={Boolean(deletingDomain)}
        onClose={() => setDeletingDomain(null)}
        title={t('governance.deleteDomain')}
      >
        {deletingDomain && (
          <div className="space-y-4">
            <p className="text-sm">
              {t('governance.deleteDomainConfirm', { name: deletingDomain.name })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingDomain(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleteDomain.isPending}
                onClick={() => deleteDomain.mutate(deletingDomain.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Rename / Edit Team Modal */}
      <ModalDialog
        open={Boolean(editingTeam)}
        onClose={() => {
          setEditingTeam(null);
          setTeamGroupFilterSearch('');
        }}
        title={t('governance.renameTeam')}
      >
        {editingTeam &&
          (() => {
            const availableGroups = overviewQuery.data?.availableSnowManagedByGroups ?? [];
            const availableByLower = new Map(
              availableGroups.map((opt) => [opt.value.toLowerCase(), opt]),
            );
            const selectedLower = new Set(
              editingTeam.snowManagedByGroupFilters.map((v) => v.toLowerCase()),
            );
            const mergedOptions: Array<{ value: string; appCount: number }> = [
              ...editingTeam.snowManagedByGroupFilters
                .filter((v) => !availableByLower.has(v.toLowerCase()))
                .map((value) => ({ value, appCount: 0 })),
              ...availableGroups,
            ];
            const searchNeedle = teamGroupFilterSearch.trim().toLowerCase();
            const filteredOptions = mergedOptions.filter(
              (opt) => !searchNeedle || opt.value.toLowerCase().includes(searchNeedle),
            );
            const matchedAppsTotal = editingTeam.snowManagedByGroupFilters.reduce(
              (sum, v) => sum + (availableByLower.get(v.toLowerCase())?.appCount ?? 0),
              0,
            );

            const toggleGroup = (value: string) => {
              const lower = value.toLowerCase();
              const next = selectedLower.has(lower)
                ? editingTeam.snowManagedByGroupFilters.filter((v) => v.toLowerCase() !== lower)
                : [...editingTeam.snowManagedByGroupFilters, value];
              setEditingTeam({
                ...editingTeam,
                snowManagedByGroupFilters: next,
                autoAssignMatchingApps:
                  next.length > 0 ? editingTeam.autoAssignMatchingApps : false,
              });
            };

            return (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editingTeam.name.trim().length >= 2) {
                    updateTeam.mutate(editingTeam);
                  }
                }}
              >
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('governance.nameLabel')}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={editingTeam.name}
                    onChange={(e) => setEditingTeam({ ...editingTeam, name: e.target.value })}
                    className="input-field w-full text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">
                    {t('governance.descriptionLabel')}
                  </label>
                  <input
                    type="text"
                    value={editingTeam.description}
                    onChange={(e) =>
                      setEditingTeam({ ...editingTeam, description: e.target.value })
                    }
                    className="input-field w-full text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium">
                      {t('governance.snowManagedByGroupFilter')}
                      {editingTeam.snowManagedByGroupFilters.length > 0 && (
                        <span className="ml-1.5 text-[11px] font-normal text-[var(--text-secondary)]">
                          (
                          {t('governance.selectedGroupsCount', {
                            count: editingTeam.snowManagedByGroupFilters.length,
                          })}
                          )
                        </span>
                      )}
                    </label>
                    {editingTeam.snowManagedByGroupFilters.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTeam({
                            ...editingTeam,
                            snowManagedByGroupFilters: [],
                            autoAssignMatchingApps: false,
                          })
                        }
                        className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent)] cursor-pointer"
                      >
                        {t('catalog.resetFilters')}
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {t('governance.snowManagedByGroupFiltersHint')}
                  </p>

                  {editingTeam.snowManagedByGroupFilters.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {editingTeam.snowManagedByGroupFilters.map((grp) => (
                        <span
                          key={grp}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-[var(--accent-soft)] text-[var(--accent)] font-medium"
                        >
                          <span className="truncate max-w-[220px]" title={grp}>
                            {grp}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleGroup(grp)}
                            className="hover:text-red-600 cursor-pointer"
                            aria-label={`Remove ${grp}`}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <input
                    type="search"
                    value={teamGroupFilterSearch}
                    onChange={(e) => setTeamGroupFilterSearch(e.target.value)}
                    placeholder={t('governance.searchManagedByGroups')}
                    aria-label={t('governance.searchManagedByGroups')}
                    className="input-field w-full text-xs"
                  />

                  <div className="max-h-44 overflow-y-auto border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)]">
                    {filteredOptions.length === 0 ? (
                      <div className="px-3 py-2 text-xs text-[var(--text-secondary)]">
                        {t('common.none')}
                      </div>
                    ) : (
                      filteredOptions.map((opt) => {
                        const checked = selectedLower.has(opt.value.toLowerCase());
                        return (
                          <label
                            key={opt.value}
                            className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs hover:bg-[var(--bg-subtle)] cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleGroup(opt.value)}
                              />
                              <span className="truncate">{opt.value}</span>
                            </span>
                            <span className="text-[11px] text-[var(--text-secondary)] shrink-0">
                              ({opt.appCount})
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
                {editingTeam.snowManagedByGroupFilters.length > 0 && (
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingTeam.autoAssignMatchingApps}
                      onChange={(e) =>
                        setEditingTeam({
                          ...editingTeam,
                          autoAssignMatchingApps: e.target.checked,
                        })
                      }
                    />
                    <span>
                      {t('governance.autoAssignTeamAppsCount', { count: matchedAppsTotal })}
                    </span>
                  </label>
                )}
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTeam(null);
                      setTeamGroupFilterSearch('');
                    }}
                    className="btn-secondary text-xs cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={updateTeam.isPending || editingTeam.name.trim().length < 2}
                    className="btn-primary text-xs cursor-pointer"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </form>
            );
          })()}
      </ModalDialog>

      {/* Delete Team Confirmation Modal */}
      <ModalDialog
        open={Boolean(deletingTeam)}
        onClose={() => setDeletingTeam(null)}
        title={t('governance.deleteTeam')}
      >
        {deletingTeam && (
          <div className="space-y-4">
            <p className="text-sm">
              {t('governance.deleteTeamConfirm', { name: deletingTeam.name })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingTeam(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleteTeam.isPending}
                onClick={() => deleteTeam.mutate(deletingTeam.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
      {/* Disable User Confirmation Modal */}
      <ModalDialog
        open={Boolean(confirmToggleUser)}
        onClose={() => setConfirmToggleUser(null)}
        title={t('governance.confirmDisableUserTitle')}
      >
        {confirmToggleUser && (
          <div className="space-y-4">
            <p className="text-sm">
              {t('governance.confirmDisableUserBody', { email: confirmToggleUser.email })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmToggleUser(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={updateUserStatus.isPending}
                onClick={() =>
                  updateUserStatus.mutate({ userId: confirmToggleUser.id, status: 'DISABLED' })
                }
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                {t('governance.disableUser')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* Delete User Confirmation Modal */}
      <ModalDialog
        open={Boolean(confirmDeleteUser)}
        onClose={() => setConfirmDeleteUser(null)}
        title={t('governance.confirmDeleteUserTitle')}
      >
        {confirmDeleteUser && (
          <div className="space-y-4">
            <p className="text-sm">
              {t('governance.confirmDeleteUserBody', { email: confirmDeleteUser.email })}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteUser(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleteUser.isPending}
                onClick={() => deleteUser.mutate(confirmDeleteUser.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
