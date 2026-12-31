import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { DomainRole, GlobalRole, TeamRole } from '@snow-bam/shared';
import { useToast } from '../../lib/toast-context';
import type { EditingDomainState, EditingTeamState } from '../../features/governance/types';

export function useGovernanceState() {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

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

  return {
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
    invalidate,
    onError,
  };
}

export type GovernanceState = ReturnType<typeof useGovernanceState>;
