import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import type { EditingTeamState } from '../../features/governance/types';
import type { GovernanceState } from './useGovernanceState';

export function useTeamMutations(s: GovernanceState) {
  const { t } = useTranslation();
  const { invalidate, onError, setErrorMsg } = s;

  const createTeam = useMutation({
    mutationFn: (domainId: string) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/teams`, {
        method: 'POST',
        body: JSON.stringify({ name: s.newTeamByDomain[domainId] }),
      }),
    onSuccess: (_d, domainId) => {
      setErrorMsg(null);
      s.setNewTeamByDomain((p) => ({ ...p, [domainId]: '' }));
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
      s.setInfoMsg(
        payload.autoAssignMatchingApps
          ? t('governance.autoAssignResult', { count: res.autoAssignedCount ?? 0 })
          : null,
      );
      s.setEditingTeam(null);
      s.setTeamGroupFilterSearch('');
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
      s.setInfoMsg(t('governance.autoAssignResult', { count: res.addedCount }));
      invalidate();
    },
    onError,
  });

  const deleteTeam = useMutation({
    mutationFn: (teamId: string) =>
      apiFetch(`/api/v1/governance/teams/${teamId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      s.setDeletingTeam(null);
      invalidate();
    },
    onError,
  });

  const addTeamMember = useMutation({
    mutationFn: (teamId: string) =>
      apiFetch(`/api/v1/governance/teams/${teamId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          email: s.teamMemberEmail[teamId]?.trim(),
          role: s.teamMemberRole[teamId] ?? 'TEAM_VIEWER',
        }),
      }),
    onSuccess: (_d, teamId) => {
      setErrorMsg(null);
      s.setTeamMemberEmail((p) => ({ ...p, [teamId]: '' }));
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

  return {
    createTeam,
    updateTeam,
    syncTeamApps,
    deleteTeam,
    addTeamMember,
    removeTeamMember,
    assignAppToTeam,
    removeAppFromTeam,
  };
}
