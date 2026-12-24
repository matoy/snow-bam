import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AuthUser, GlobalRole } from '@snow-bam/shared';
import { apiFetch } from '../../lib/api';
import type { GovernanceState } from './useGovernanceState';

export function useUserMutations(s: GovernanceState) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { invalidate, onError, setErrorMsg } = s;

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

  const inviteGlobalUser = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/governance/users/invite', {
        method: 'POST',
        body: JSON.stringify({
          email: s.inviteEmail.trim(),
          globalRole: s.inviteGlobalRole || null,
        }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      s.setInviteEmail('');
      s.setInviteGlobalRole('');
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
      s.setConfirmToggleUser(null);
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
      s.setConfirmDeleteUser(null);
      invalidate();
      void queryClient.invalidateQueries({ queryKey: ['impersonate-candidates'] });
    },
    onError,
  });

  return { impersonateUser, inviteGlobalUser, updateGlobalRole, updateUserStatus, deleteUser };
}
