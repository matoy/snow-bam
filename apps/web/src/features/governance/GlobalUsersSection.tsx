import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, RotateCcw, Trash2, UserCheck } from 'lucide-react';
import type { GlobalRole } from '@snow-bam/shared';
import { UserEmailPicker, type DirectoryUser } from '../../components/UserEmailPicker';
import type { GovernanceDomain, GovernanceTeam, GovernanceUser } from './types';

interface GlobalUsersSectionProps {
  currentUserId: string;
  users: GovernanceUser[];
  domains: GovernanceDomain[];
  teams: GovernanceTeam[];
  directoryUsers: DirectoryUser[];
  inviteEmail: string;
  onInviteEmailChange: (val: string) => void;
  inviteGlobalRole: GlobalRole | '';
  onInviteGlobalRoleChange: (role: GlobalRole | '') => void;
  isInviting: boolean;
  isImpersonating: boolean;
  isUpdatingStatus: boolean;
  isDeletingUser: boolean;
  onInviteSubmit: () => void;
  onUpdateGlobalRole: (userId: string, globalRole: GlobalRole | null) => void;
  onImpersonate: (userId: string) => void;
  onReactivate: (userId: string) => void;
  onConfirmDisable: (user: { id: string; email: string; status: string }) => void;
  onConfirmDelete: (user: { id: string; email: string }) => void;
}

export function GlobalUsersSection({
  currentUserId,
  users,
  domains,
  teams,
  directoryUsers,
  inviteEmail,
  onInviteEmailChange,
  inviteGlobalRole,
  onInviteGlobalRoleChange,
  isInviting,
  isImpersonating,
  isUpdatingStatus,
  isDeletingUser,
  onInviteSubmit,
  onUpdateGlobalRole,
  onImpersonate,
  onReactivate,
  onConfirmDisable,
  onConfirmDelete,
}: GlobalUsersSectionProps) {
  const { t } = useTranslation();
  const [userSearch, setUserSearch] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'' | 'ACTIVE' | 'INVITED' | 'DISABLED'>(
    '',
  );
  const [userRoleFilter, setUserRoleFilter] = useState<
    '' | 'NONE' | 'GLOBAL_ADMIN' | 'GLOBAL_EDITOR' | 'GLOBAL_READER'
  >('');
  const [userDomainFilter, setUserDomainFilter] = useState('');
  const [userTeamFilter, setUserTeamFilter] = useState('');

  const teamOptions = userDomainFilter
    ? teams.filter((tm) => tm.domainId === userDomainFilter)
    : teams;
  const q = userSearch.trim().toLowerCase();
  const filteredUsers = users.filter((u) => {
    if (userStatusFilter && u.status !== userStatusFilter) return false;
    if (userRoleFilter === 'NONE' && u.globalRole !== null) return false;
    if (userRoleFilter && userRoleFilter !== 'NONE' && u.globalRole !== userRoleFilter) {
      return false;
    }
    if (userDomainFilter && !(u.domainIds ?? []).includes(userDomainFilter)) return false;
    if (userTeamFilter && !(u.teamIds ?? []).includes(userTeamFilter)) return false;
    if (q) {
      const hay = `${u.email} ${u.displayName}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const hasUserFilters = Boolean(
    userSearch.trim() || userStatusFilter || userRoleFilter || userDomainFilter || userTeamFilter,
  );

  return (
    <section className="surface-card p-5 space-y-4">
      <h2 className="text-lg font-bold">{t('governance.globalUsers')}</h2>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          if (inviteEmail.trim()) onInviteSubmit();
        }}
        className="flex flex-wrap gap-2"
      >
        <UserEmailPicker
          name="invite_global_member"
          required
          value={inviteEmail}
          onChange={onInviteEmailChange}
          users={directoryUsers}
          placeholder={t('governance.selectOrInviteUser')}
          className="min-w-[260px]"
        />
        <select
          aria-label={t('governance.globalRole')}
          value={inviteGlobalRole}
          onChange={(e) => onInviteGlobalRoleChange(e.target.value as GlobalRole | '')}
          className="input-field text-xs"
        >
          <option value="">{t('governance.noGlobalRole')}</option>
          <option value="GLOBAL_READER">GLOBAL_READER</option>
          <option value="GLOBAL_EDITOR">GLOBAL_EDITOR</option>
          <option value="GLOBAL_ADMIN">GLOBAL_ADMIN</option>
        </select>
        <button
          type="submit"
          disabled={!inviteEmail.trim() || isInviting}
          className="btn-primary text-xs cursor-pointer"
        >
          {t('governance.addMember')}
        </button>
      </form>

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
          aria-label={t('common.status')}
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
          aria-label={t('governance.globalRole')}
          value={userRoleFilter}
          onChange={(e) =>
            setUserRoleFilter(
              e.target.value as '' | 'NONE' | 'GLOBAL_ADMIN' | 'GLOBAL_EDITOR' | 'GLOBAL_READER',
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
          aria-label={t('governance.domains')}
          value={userDomainFilter}
          onChange={(e) => {
            const next = e.target.value;
            setUserDomainFilter(next);
            if (
              next &&
              userTeamFilter &&
              !teams.some((tm) => tm.id === userTeamFilter && tm.domainId === next)
            ) {
              setUserTeamFilter('');
            }
          }}
          className="input-field text-xs"
        >
          <option value="">{t('governance.allDomains')}</option>
          {domains.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t('governance.teams')}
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
          {filteredUsers.length} / {users.length}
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
              <th className="px-3 py-2">{t('governance.email')}</th>
              <th className="px-3 py-2">{t('common.name')}</th>
              <th className="px-3 py-2">{t('common.status')}</th>
              <th className="px-3 py-2">{t('governance.globalRole')}</th>
              <th className="px-3 py-2 text-right">{t('common.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-color)]">
            {filteredUsers.map((u) => {
              const isSelf = u.id === currentUserId;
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
                  <th scope="row" className="px-3 py-2 font-medium">
                    {u.email}
                  </th>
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
                      aria-label={`${t('governance.globalRole')} ${u.email}`}
                      disabled={isDisabled}
                      value={u.globalRole ?? ''}
                      onChange={(e) =>
                        onUpdateGlobalRole(u.id, (e.target.value || null) as GlobalRole | null)
                      }
                      className="input-field text-xs py-1 disabled:opacity-50"
                    >
                      <option value="">{t('common.none')}</option>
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
                          disabled={isImpersonating}
                          onClick={() => onImpersonate(u.id)}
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
                            disabled={isUpdatingStatus}
                            onClick={() => {
                              if (isDisabled) {
                                onReactivate(u.id);
                              } else {
                                onConfirmDisable({ id: u.id, email: u.email, status: u.status });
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
                            disabled={isDeletingUser}
                            onClick={() => onConfirmDelete({ id: u.id, email: u.email })}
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
    </section>
  );
}
