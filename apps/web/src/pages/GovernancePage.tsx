import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Shield } from 'lucide-react';
import { canManageDomains, type AuthUser } from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { DomainSection } from '../features/governance/DomainSection';
import { GlobalUsersSection } from '../features/governance/GlobalUsersSection';
import { GovernanceModals } from '../features/governance/GovernanceModals';
import type { GovernanceOverview } from '../features/governance/types';
import { CreateDomainForm } from './governance/CreateDomainForm';
import { DismissibleBanner } from './governance/DismissibleBanner';
import { useDomainMutations } from './governance/useDomainMutations';
import { useGovernanceState } from './governance/useGovernanceState';
import { useTeamMutations } from './governance/useTeamMutations';
import { useUserMutations } from './governance/useUserMutations';

export function GovernancePage({ user }: { user: AuthUser }) {
  const { t } = useTranslation();
  const isAdmin = canManageDomains(user);

  const state = useGovernanceState();
  const {
    newDomainName,
    setNewDomainName,
    newTeamByDomain,
    setNewTeamByDomain,
    domainMemberEmail,
    setDomainMemberEmail,
    domainMemberRole,
    setDomainMemberRole,
    teamMemberEmail,
    setTeamMemberEmail,
    teamMemberRole,
    setTeamMemberRole,
    inviteEmail,
    setInviteEmail,
    inviteGlobalRole,
    setInviteGlobalRole,
    errorMsg,
    setErrorMsg,
    infoMsg,
    setInfoMsg,
    editingDomain,
    setEditingDomain,
    deletingDomain,
    setDeletingDomain,
    editingTeam,
    setEditingTeam,
    teamGroupFilterSearch,
    setTeamGroupFilterSearch,
    deletingTeam,
    setDeletingTeam,
    confirmToggleUser,
    setConfirmToggleUser,
    confirmDeleteUser,
    setConfirmDeleteUser,
  } = state;

  const overviewQuery = useQuery({
    queryKey: ['governance'],
    queryFn: () => apiFetch<GovernanceOverview>('/api/v1/governance/overview'),
  });

  const {
    createDomain,
    updateDomain,
    deleteDomain,
    addDomainMember,
    removeDomainMember,
    assignAppToDomain,
    removeAppFromDomain,
  } = useDomainMutations(state);
  const {
    createTeam,
    updateTeam,
    syncTeamApps,
    deleteTeam,
    addTeamMember,
    removeTeamMember,
    assignAppToTeam,
    removeAppFromTeam,
  } = useTeamMutations(state);
  const { impersonateUser, inviteGlobalUser, updateGlobalRole, updateUserStatus, deleteUser } =
    useUserMutations(state);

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
          <CreateDomainForm
            value={newDomainName}
            onChange={setNewDomainName}
            onSubmit={() => createDomain.mutate()}
            isPending={createDomain.isPending}
          />
        )}
      </div>

      {infoMsg && (
        <DismissibleBanner role="status" message={infoMsg} onDismiss={() => setInfoMsg(null)} />
      )}

      {errorMsg && (
        <DismissibleBanner role="alert" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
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
