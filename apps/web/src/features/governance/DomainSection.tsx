import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Layers, Pencil, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
import type { DomainRole, TeamRole } from '@snow-bam/shared';
import { UserEmailPicker, type DirectoryUser } from '../../components/UserEmailPicker';
import { AppAssignPicker } from './AppAssignPicker';
import { TeamCard } from './TeamCard';
import type {
  AppOption,
  EditingDomainState,
  EditingTeamState,
  GovernanceDomain,
  GovernanceTeam,
} from './types';

interface DomainSectionProps {
  domain: GovernanceDomain;
  teams: GovernanceTeam[];
  isAdmin: boolean;
  allApps: AppOption[];
  appById: Map<string, AppOption>;
  directoryUsers: DirectoryUser[];
  memberEmail: string;
  onMemberEmailChange: (val: string) => void;
  memberRole: DomainRole;
  onMemberRoleChange: (role: DomainRole) => void;
  newTeamName: string;
  onNewTeamNameChange: (val: string) => void;
  teamMemberEmail: Record<string, string>;
  onTeamMemberEmailChange: (teamId: string, val: string) => void;
  teamMemberRole: Record<string, TeamRole>;
  onTeamMemberRoleChange: (teamId: string, role: TeamRole) => void;
  isAddingDomainMember: boolean;
  isCreatingTeam: boolean;
  isSyncingTeam: boolean;
  isAddingTeamMember: boolean;
  onEditDomain: (state: EditingDomainState) => void;
  onDeleteDomain: () => void;
  onAssignAppToDomain: (appItemId: string) => void;
  onRemoveAppFromDomain: (appItemId: string) => void;
  onAddDomainMember: () => void;
  onRemoveDomainMember: (userId: string) => void;
  onCreateTeam: () => void;
  onSyncTeamApps: (teamId: string) => void;
  onEditTeam: (state: EditingTeamState) => void;
  onDeleteTeam: (team: { id: string; name: string }) => void;
  onAssignAppToTeam: (teamId: string, appItemId: string) => void;
  onRemoveAppFromTeam: (teamId: string, appItemId: string) => void;
  onAddTeamMember: (teamId: string) => void;
  onRemoveTeamMember: (teamId: string, userId: string) => void;
}

export function DomainSection({
  domain,
  teams,
  isAdmin,
  allApps,
  appById,
  directoryUsers,
  memberEmail,
  onMemberEmailChange,
  memberRole,
  onMemberRoleChange,
  newTeamName,
  onNewTeamNameChange,
  teamMemberEmail,
  onTeamMemberEmailChange,
  teamMemberRole,
  onTeamMemberRoleChange,
  isAddingDomainMember,
  isCreatingTeam,
  isSyncingTeam,
  isAddingTeamMember,
  onEditDomain,
  onDeleteDomain,
  onAssignAppToDomain,
  onRemoveAppFromDomain,
  onAddDomainMember,
  onRemoveDomainMember,
  onCreateTeam,
  onSyncTeamApps,
  onEditTeam,
  onDeleteTeam,
  onAssignAppToTeam,
  onRemoveAppFromTeam,
  onAddTeamMember,
  onRemoveTeamMember,
}: DomainSectionProps) {
  const { t } = useTranslation();

  return (
    <section className="surface-card p-5 space-y-4">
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
                    onEditDomain({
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
                  onClick={onDeleteDomain}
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
            onSelect={onAssignAppToDomain}
          />
        )}
      </div>

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1.5">
          <Layers size={13} /> {t('governance.assignedApps')} ({domain.appIds.length})
        </h3>
        {domain.appIds.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">{t('governance.noAssignedApps')}</p>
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
                      onClick={() => onRemoveAppFromDomain(appId)}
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

      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)]">
          {t('governance.domainMembers')} ({domain.members.length})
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
                <span className="text-[10px] text-amber-600">{t('governance.invitedBadge')}</span>
              )}
              {domain.canManage && (
                <button
                  type="button"
                  onClick={() => onRemoveDomainMember(m.userId)}
                  className="text-[var(--text-secondary)] hover:text-red-600 cursor-pointer"
                  aria-label={t('common.removeItem', { name: m.email })}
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
              value={memberEmail}
              onChange={onMemberEmailChange}
              users={directoryUsers}
              excludeEmails={domain.members.map((m) => m.email)}
              placeholder={t('governance.selectOrInviteUser')}
              className="min-w-[240px]"
            />
            <select
              aria-label={t('governance.memberRole')}
              value={memberRole}
              onChange={(e) => onMemberRoleChange(e.target.value as DomainRole)}
              className="input-field text-xs"
            >
              <option value="DOMAIN_VIEWER">DOMAIN_VIEWER</option>
              {isAdmin && <option value="DOMAIN_MANAGER">DOMAIN_MANAGER</option>}
            </select>
            <button
              type="button"
              disabled={!memberEmail.trim() || isAddingDomainMember}
              onClick={onAddDomainMember}
              className="btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer"
            >
              <UserPlus size={13} /> {t('governance.addMember')}
            </button>
          </div>
        )}
      </div>

      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase text-[var(--text-secondary)] flex items-center gap-1.5">
            <Users size={13} /> {t('governance.teams')} ({teams.length})
          </h3>
          {domain.canManage && (
            <div className="flex gap-2">
              <input
                aria-label={t('governance.createTeam')}
                type="text"
                value={newTeamName}
                onChange={(e) => onNewTeamNameChange(e.target.value)}
                placeholder={t('governance.createTeam')}
                className="input-field text-xs"
              />
              <button
                type="button"
                disabled={!newTeamName.trim() || isCreatingTeam}
                onClick={onCreateTeam}
                className="btn-secondary text-xs cursor-pointer"
                aria-label={t('governance.createTeam')}
              >
                <Plus size={13} />
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {teams.map((team) => (
            <TeamCard
              key={team.id}
              team={team}
              canManageDomain={domain.canManage}
              allApps={allApps}
              appById={appById}
              directoryUsers={directoryUsers}
              memberEmail={teamMemberEmail[team.id] ?? ''}
              onMemberEmailChange={(val) => onTeamMemberEmailChange(team.id, val)}
              memberRole={teamMemberRole[team.id] ?? 'TEAM_VIEWER'}
              onMemberRoleChange={(role) => onTeamMemberRoleChange(team.id, role)}
              isSyncing={isSyncingTeam}
              isAddingMember={isAddingTeamMember}
              onSyncApps={() => onSyncTeamApps(team.id)}
              onEdit={onEditTeam}
              onDelete={() => onDeleteTeam({ id: team.id, name: team.name })}
              onAssignApp={(appItemId) => onAssignAppToTeam(team.id, appItemId)}
              onRemoveApp={(appItemId) => onRemoveAppFromTeam(team.id, appItemId)}
              onAddMember={() => onAddTeamMember(team.id)}
              onRemoveMember={(userId) => onRemoveTeamMember(team.id, userId)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
