import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Shield, X } from 'lucide-react';
import {
  canManageDomains,
  type AuthUser,
  type DomainRole,
  type GlobalRole,
  type TeamRole,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { useToast } from '../lib/toast-context';
import { DomainSection } from '../features/governance/DomainSection';
import { GlobalUsersSection } from '../features/governance/GlobalUsersSection';
import { GovernanceModals } from '../features/governance/GovernanceModals';
import type {
  EditingDomainState,
  EditingTeamState,
  GovernanceOverview,
} from '../features/governance/types';

export function GovernancePage({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const { showToast } = useToast();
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
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [editingDomain, setEditingDomain] = useState<EditingDomainState | null>(null);
  const [deletingDomain, setDeletingDomain] = useState<{ id: string; name: string } | null>(null);
  const [editingTeam, setEditingTeam] = useState<EditingTeamState | null>(null);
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
    const msg = err instanceof Error ? err.message : t('common.error');
    setErrorMsg(msg);
    showToast('error', msg);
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
    mutationFn: (payload: EditingDomainState) =>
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
      setInfoMsg(
        payload.autoAssignMatchingApps
          ? t('governance.autoAssignResult', { count: res.autoAssignedCount ?? 0 })
          : null,
      );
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
      void navigate('/');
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
    mutationFn: (payload: EditingTeamState) =>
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
      setInfoMsg(
        payload.autoAssignMatchingApps
          ? t('governance.autoAssignResult', { count: res.autoAssignedCount ?? 0 })
          : null,
      );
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
      apiFetch(`/api/v1/governance/domains/${domainId}/apps/${appItemId}`, { method: 'DELETE' }),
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
      apiFetch(`/api/v1/governance/teams/${teamId}/apps/${appItemId}`, { method: 'DELETE' }),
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
              aria-label={t('governance.createDomain')}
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

      <div className="space-y-6">
        {(data?.domains ?? []).map((domain) => (
          <DomainSection
            key={domain.id}
            domain={domain}
            teams={(data?.teams ?? []).filter((tm) => tm.domainId === domain.id)}
            isAdmin={isAdmin}
            allApps={allApps}
            appById={appById}
            directoryUsers={directoryUsers}
            memberEmail={domainMemberEmail[domain.id] ?? ''}
            onMemberEmailChange={(val) => setDomainMemberEmail((p) => ({ ...p, [domain.id]: val }))}
            memberRole={domainMemberRole[domain.id] ?? 'DOMAIN_VIEWER'}
            onMemberRoleChange={(role) => setDomainMemberRole((p) => ({ ...p, [domain.id]: role }))}
            newTeamName={newTeamByDomain[domain.id] ?? ''}
            onNewTeamNameChange={(val) => setNewTeamByDomain((p) => ({ ...p, [domain.id]: val }))}
            teamMemberEmail={teamMemberEmail}
            onTeamMemberEmailChange={(teamId, val) =>
              setTeamMemberEmail((p) => ({ ...p, [teamId]: val }))
            }
            teamMemberRole={teamMemberRole}
            onTeamMemberRoleChange={(teamId, role) =>
              setTeamMemberRole((p) => ({ ...p, [teamId]: role }))
            }
            isAddingDomainMember={addDomainMember.isPending}
            isCreatingTeam={createTeam.isPending}
            isSyncingTeam={syncTeamApps.isPending}
            isAddingTeamMember={addTeamMember.isPending}
            onEditDomain={setEditingDomain}
            onDeleteDomain={() => setDeletingDomain({ id: domain.id, name: domain.name })}
            onAssignAppToDomain={(appItemId) =>
              assignAppToDomain.mutate({ domainId: domain.id, appItemId })
            }
            onRemoveAppFromDomain={(appItemId) =>
              removeAppFromDomain.mutate({ domainId: domain.id, appItemId })
            }
            onAddDomainMember={() => addDomainMember.mutate(domain.id)}
            onRemoveDomainMember={(userId) =>
              removeDomainMember.mutate({ domainId: domain.id, userId })
            }
            onCreateTeam={() => createTeam.mutate(domain.id)}
            onSyncTeamApps={(teamId) => syncTeamApps.mutate(teamId)}
            onEditTeam={(state) => {
              setTeamGroupFilterSearch('');
              setEditingTeam(state);
            }}
            onDeleteTeam={setDeletingTeam}
            onAssignAppToTeam={(teamId, appItemId) => assignAppToTeam.mutate({ teamId, appItemId })}
            onRemoveAppFromTeam={(teamId, appItemId) =>
              removeAppFromTeam.mutate({ teamId, appItemId })
            }
            onAddTeamMember={(teamId) => addTeamMember.mutate(teamId)}
            onRemoveTeamMember={(teamId, userId) => removeTeamMember.mutate({ teamId, userId })}
          />
        ))}
      </div>

      {isAdmin && (
        <GlobalUsersSection
          currentUserId={user.id}
          users={data?.users ?? []}
          domains={data?.domains ?? []}
          teams={data?.teams ?? []}
          directoryUsers={directoryUsers}
          inviteEmail={inviteEmail}
          onInviteEmailChange={setInviteEmail}
          inviteGlobalRole={inviteGlobalRole}
          onInviteGlobalRoleChange={setInviteGlobalRole}
          isInviting={inviteGlobalUser.isPending}
          isImpersonating={impersonateUser.isPending}
          isUpdatingStatus={updateUserStatus.isPending}
          isDeletingUser={deleteUser.isPending}
          onInviteSubmit={() => inviteGlobalUser.mutate()}
          onUpdateGlobalRole={(userId, globalRole) =>
            updateGlobalRole.mutate({ userId, globalRole })
          }
          onImpersonate={(userId) => impersonateUser.mutate(userId)}
          onReactivate={(userId) => updateUserStatus.mutate({ userId, status: 'ACTIVE' })}
          onConfirmDisable={setConfirmToggleUser}
          onConfirmDelete={setConfirmDeleteUser}
        />
      )}

      <GovernanceModals
        availableSnowItDomains={data?.availableSnowItDomains ?? []}
        availableSnowManagedByGroups={data?.availableSnowManagedByGroups ?? []}
        editingDomain={editingDomain}
        onEditingDomainChange={setEditingDomain}
        onSaveDomain={(state) => updateDomain.mutate(state)}
        isSavingDomain={updateDomain.isPending}
        deletingDomain={deletingDomain}
        onCloseDeletingDomain={() => setDeletingDomain(null)}
        onConfirmDeleteDomain={(id) => deleteDomain.mutate(id)}
        isDeletingDomain={deleteDomain.isPending}
        editingTeam={editingTeam}
        onEditingTeamChange={setEditingTeam}
        teamGroupFilterSearch={teamGroupFilterSearch}
        onTeamGroupFilterSearchChange={setTeamGroupFilterSearch}
        onSaveTeam={(state) => updateTeam.mutate(state)}
        isSavingTeam={updateTeam.isPending}
        deletingTeam={deletingTeam}
        onCloseDeletingTeam={() => setDeletingTeam(null)}
        onConfirmDeleteTeam={(id) => deleteTeam.mutate(id)}
        isDeletingTeam={deleteTeam.isPending}
        confirmToggleUser={confirmToggleUser}
        onCloseConfirmToggleUser={() => setConfirmToggleUser(null)}
        onConfirmDisableUser={(userId) => updateUserStatus.mutate({ userId, status: 'DISABLED' })}
        isUpdatingUserStatus={updateUserStatus.isPending}
        confirmDeleteUser={confirmDeleteUser}
        onCloseConfirmDeleteUser={() => setConfirmDeleteUser(null)}
        onConfirmDeleteUser={(userId) => deleteUser.mutate(userId)}
        isDeletingUser={deleteUser.isPending}
      />
    </div>
  );
}
