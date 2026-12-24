import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { apiFetch } from '../../lib/api';
import type { EditingDomainState } from '../../features/governance/types';
import type { GovernanceState } from './useGovernanceState';

export function useDomainMutations(s: GovernanceState) {
  const { t } = useTranslation();
  const { invalidate, onError, setErrorMsg } = s;

  const createDomain = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/governance/domains', {
        method: 'POST',
        body: JSON.stringify({ name: s.newDomainName }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      s.setNewDomainName('');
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
      s.setInfoMsg(
        payload.autoAssignMatchingApps
          ? t('governance.autoAssignResult', { count: res.autoAssignedCount ?? 0 })
          : null,
      );
      s.setEditingDomain(null);
      invalidate();
    },
    onError,
  });

  const deleteDomain = useMutation({
    mutationFn: (domainId: string) =>
      apiFetch(`/api/v1/governance/domains/${domainId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrorMsg(null);
      s.setDeletingDomain(null);
      invalidate();
    },
    onError,
  });

  const addDomainMember = useMutation({
    mutationFn: (domainId: string) =>
      apiFetch(`/api/v1/governance/domains/${domainId}/members`, {
        method: 'POST',
        body: JSON.stringify({
          email: s.domainMemberEmail[domainId]?.trim(),
          role: s.domainMemberRole[domainId] ?? 'DOMAIN_VIEWER',
        }),
      }),
    onSuccess: (_d, domainId) => {
      setErrorMsg(null);
      s.setDomainMemberEmail((p) => ({ ...p, [domainId]: '' }));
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

  return {
    createDomain,
    updateDomain,
    deleteDomain,
    addDomainMember,
    removeDomainMember,
    assignAppToDomain,
    removeAppFromDomain,
  };
}
