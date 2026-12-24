import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Pencil, RefreshCw, Trash2, X } from 'lucide-react';
import type { TeamRole } from '@snow-bam/shared';
import { UserEmailPicker, type DirectoryUser } from '../../components/UserEmailPicker';
import { AppAssignPicker } from './AppAssignPicker';
import type { AppOption, EditingTeamState, GovernanceTeam } from './types';

interface TeamCardProps {
  team: GovernanceTeam;
  canManageDomain: boolean;
  allApps: AppOption[];
  appById: Map<string, AppOption>;
  directoryUsers: DirectoryUser[];
  memberEmail: string;
  onMemberEmailChange: (val: string) => void;
  memberRole: TeamRole;
  onMemberRoleChange: (role: TeamRole) => void;
  isSyncing: boolean;
  isAddingMember: boolean;
  onSyncApps: () => void;
  onEdit: (state: EditingTeamState) => void;
  onDelete: () => void;
  onAssignApp: (appItemId: string) => void;
  onRemoveApp: (appItemId: string) => void;
  onAddMember: () => void;
  onRemoveMember: (userId: string) => void;
}

export function TeamCard({
  team,
  canManageDomain,
  allApps,
  appById,
  directoryUsers,
  memberEmail,
  onMemberEmailChange,
  memberRole,
  onMemberRoleChange,
  isSyncing,
  isAddingMember,
  onSyncApps,
  onEdit,
  onDelete,
  onAssignApp,
  onRemoveApp,
  onAddMember,
  onRemoveMember,
}: TeamCardProps) {
  const { t } = useTranslation();
  const teamGroupFilters =
    team.snowManagedByGroupFilters && team.snowManagedByGroupFilters.length > 0
      ? team.snowManagedByGroupFilters
      : team.snowManagedByGroupFilter
        ? [team.snowManagedByGroupFilter]
        : [];

  return (
    <div className="p-4 rounded-lg border border-[var(--border-color)] space-y-3">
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
                disabled={isSyncing}
                onClick={onSyncApps}
                className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)] cursor-pointer"
                title={t('governance.syncTeamApps')}
                aria-label={`${t('governance.syncTeamApps')} ${team.name}`}
              >
                <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
              </button>
            )}
            {canManageDomain && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onEdit({
                      id: team.id,
                      name: team.name,
                      description: team.description ?? '',
                      snowManagedByGroupFilters: [...teamGroupFilters],
                      autoAssignMatchingApps: false,
                    })
                  }
                  className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)] cursor-pointer"
                  title={t('governance.renameTeam')}
                  aria-label={`${t('governance.renameTeam')} ${team.name}`}
                >
                  <Pencil size={12} />
                </button>
                <button
                  type="button"
                  onClick={onDelete}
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
            <div className="text-[11px] text-[var(--text-secondary)]">{team.description}</div>
          )}
        </div>
        {team.canAssignApps && allApps.length > 0 && (
          <AppAssignPicker
            apps={allApps}
            assignedIds={team.appIds}
            placeholder={t('governance.addAppShort')}
            onSelect={onAssignApp}
          />
        )}
      </div>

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
                    onClick={() => onRemoveApp(appId)}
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
                  onClick={() => onRemoveMember(m.userId)}
                  className="hover:text-red-600 cursor-pointer"
                  aria-label={t('common.removeItem', { name: m.email })}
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
            value={memberEmail}
            onChange={onMemberEmailChange}
            users={directoryUsers}
            excludeEmails={team.members.map((m) => m.email)}
            placeholder={t('governance.selectOrInviteUser')}
            className="flex-1 min-w-[160px]"
          />
          <select
            aria-label={t('governance.memberRole')}
            value={memberRole}
            onChange={(e) => onMemberRoleChange(e.target.value as TeamRole)}
            className="input-field text-xs"
          >
            <option value="TEAM_VIEWER">TEAM_VIEWER</option>
            <option value="TEAM_EDITOR">TEAM_EDITOR</option>
            <option value="TEAM_MANAGER">TEAM_MANAGER</option>
          </select>
          <button
            type="button"
            disabled={!memberEmail.trim() || isAddingMember}
            onClick={onAddMember}
            className="btn-primary text-xs cursor-pointer"
          >
            {t('common.add')}
          </button>
        </div>
      )}
    </div>
  );
}
