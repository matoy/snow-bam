import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { ModalDialog } from '../../components/ModalDialog';
import type { EditingDomainState, EditingTeamState } from './types';

interface GovernanceModalsProps {
  availableSnowItDomains: Array<{ value: string; appCount: number }>;
  availableSnowManagedByGroups: Array<{ value: string; appCount: number }>;
  editingDomain: EditingDomainState | null;
  onEditingDomainChange: (state: EditingDomainState | null) => void;
  onSaveDomain: (state: EditingDomainState) => void;
  isSavingDomain: boolean;
  deletingDomain: { id: string; name: string } | null;
  onCloseDeletingDomain: () => void;
  onConfirmDeleteDomain: (id: string) => void;
  isDeletingDomain: boolean;
  editingTeam: EditingTeamState | null;
  onEditingTeamChange: (state: EditingTeamState | null) => void;
  teamGroupFilterSearch: string;
  onTeamGroupFilterSearchChange: (val: string) => void;
  onSaveTeam: (state: EditingTeamState) => void;
  isSavingTeam: boolean;
  deletingTeam: { id: string; name: string } | null;
  onCloseDeletingTeam: () => void;
  onConfirmDeleteTeam: (id: string) => void;
  isDeletingTeam: boolean;
  confirmToggleUser: { id: string; email: string; status: string } | null;
  onCloseConfirmToggleUser: () => void;
  onConfirmDisableUser: (userId: string) => void;
  isUpdatingUserStatus: boolean;
  confirmDeleteUser: { id: string; email: string } | null;
  onCloseConfirmDeleteUser: () => void;
  onConfirmDeleteUser: (userId: string) => void;
  isDeletingUser: boolean;
}

export function GovernanceModals({
  availableSnowItDomains,
  availableSnowManagedByGroups,
  editingDomain,
  onEditingDomainChange,
  onSaveDomain,
  isSavingDomain,
  deletingDomain,
  onCloseDeletingDomain,
  onConfirmDeleteDomain,
  isDeletingDomain,
  editingTeam,
  onEditingTeamChange,
  teamGroupFilterSearch,
  onTeamGroupFilterSearchChange,
  onSaveTeam,
  isSavingTeam,
  deletingTeam,
  onCloseDeletingTeam,
  onConfirmDeleteTeam,
  isDeletingTeam,
  confirmToggleUser,
  onCloseConfirmToggleUser,
  onConfirmDisableUser,
  isUpdatingUserStatus,
  confirmDeleteUser,
  onCloseConfirmDeleteUser,
  onConfirmDeleteUser,
  isDeletingUser,
}: GovernanceModalsProps) {
  const { t } = useTranslation();

  return (
    <>
      <ModalDialog
        open={Boolean(editingDomain)}
        onClose={() => onEditingDomainChange(null)}
        title={t('governance.renameDomain')}
      >
        {editingDomain && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (editingDomain.name.trim().length >= 2) {
                onSaveDomain(editingDomain);
              }
            }}
          >
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="governance-modals-nameLabel"
              >
                {t('governance.nameLabel')}
              </label>
              <input
                id="governance-modals-nameLabel"
                type="text"
                required
                minLength={2}
                value={editingDomain.name}
                onChange={(e) => onEditingDomainChange({ ...editingDomain, name: e.target.value })}
                className="input-field w-full text-sm"
              />
            </div>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="governance-modals-descriptionLabel"
              >
                {t('governance.descriptionLabel')}
              </label>
              <input
                id="governance-modals-descriptionLabel"
                type="text"
                value={editingDomain.description}
                onChange={(e) =>
                  onEditingDomainChange({ ...editingDomain, description: e.target.value })
                }
                className="input-field w-full text-sm"
              />
            </div>
            <div>
              <label
                className="block text-xs font-medium mb-1"
                htmlFor="governance-modals-snowFilterLabel"
              >
                {t('governance.snowFilterLabel')}
              </label>
              <select
                id="governance-modals-snowFilterLabel"
                value={editingDomain.snowItDomainFilter}
                onChange={(e) =>
                  onEditingDomainChange({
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
                  !availableSnowItDomains.some(
                    (opt) => opt.value === editingDomain.snowItDomainFilter,
                  ) && (
                    <option value={editingDomain.snowItDomainFilter}>
                      {editingDomain.snowItDomainFilter}
                    </option>
                  )}
                {availableSnowItDomains.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.value} ({t('governance.appCount', { count: opt.appCount })})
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
                    onEditingDomainChange({
                      ...editingDomain,
                      autoAssignMatchingApps: e.target.checked,
                    })
                  }
                  className="mt-0.5"
                />
                <span>
                  {t('governance.autoAssignLabel', {
                    count:
                      availableSnowItDomains.find(
                        (opt) => opt.value === editingDomain.snowItDomainFilter,
                      )?.appCount ?? 0,
                  })}
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => onEditingDomainChange(null)}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={isSavingDomain || editingDomain.name.trim().length < 2}
                className="btn-primary text-xs cursor-pointer"
              >
                {t('common.save')}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(deletingDomain)}
        onClose={onCloseDeletingDomain}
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
                onClick={onCloseDeletingDomain}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={isDeletingDomain}
                onClick={() => onConfirmDeleteDomain(deletingDomain.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(editingTeam)}
        onClose={() => {
          onEditingTeamChange(null);
          onTeamGroupFilterSearchChange('');
        }}
        title={t('governance.renameTeam')}
      >
        {editingTeam &&
          (() => {
            const availableByLower = new Map(
              availableSnowManagedByGroups.map((opt) => [opt.value.toLowerCase(), opt]),
            );
            const selectedLower = new Set(
              editingTeam.snowManagedByGroupFilters.map((v) => v.toLowerCase()),
            );
            const mergedOptions: Array<{ value: string; appCount: number }> = [
              ...editingTeam.snowManagedByGroupFilters
                .filter((v) => !availableByLower.has(v.toLowerCase()))
                .map((value) => ({ value, appCount: 0 })),
              ...availableSnowManagedByGroups,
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
              onEditingTeamChange({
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
                    onSaveTeam(editingTeam);
                  }
                }}
              >
                <div>
                  <label
                    className="block text-xs font-medium mb-1"
                    htmlFor="governance-modals-nameLabel-2"
                  >
                    {t('governance.nameLabel')}
                  </label>
                  <input
                    id="governance-modals-nameLabel-2"
                    type="text"
                    required
                    minLength={2}
                    value={editingTeam.name}
                    onChange={(e) => onEditingTeamChange({ ...editingTeam, name: e.target.value })}
                    className="input-field w-full text-sm"
                  />
                </div>
                <div>
                  <label
                    className="block text-xs font-medium mb-1"
                    htmlFor="governance-modals-descriptionLabel-2"
                  >
                    {t('governance.descriptionLabel')}
                  </label>
                  <input
                    id="governance-modals-descriptionLabel-2"
                    type="text"
                    value={editingTeam.description}
                    onChange={(e) =>
                      onEditingTeamChange({ ...editingTeam, description: e.target.value })
                    }
                    className="input-field w-full text-sm"
                  />
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="block text-xs font-medium">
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
                    </span>
                    {editingTeam.snowManagedByGroupFilters.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onEditingTeamChange({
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
                            aria-label={t('common.removeItem', { name: grp })}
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
                    onChange={(e) => onTeamGroupFilterSearchChange(e.target.value)}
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
                        onEditingTeamChange({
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
                      onEditingTeamChange(null);
                      onTeamGroupFilterSearchChange('');
                    }}
                    className="btn-secondary text-xs cursor-pointer"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingTeam || editingTeam.name.trim().length < 2}
                    className="btn-primary text-xs cursor-pointer"
                  >
                    {t('common.save')}
                  </button>
                </div>
              </form>
            );
          })()}
      </ModalDialog>

      <ModalDialog
        open={Boolean(deletingTeam)}
        onClose={onCloseDeletingTeam}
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
                onClick={onCloseDeletingTeam}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={isDeletingTeam}
                onClick={() => onConfirmDeleteTeam(deletingTeam.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(confirmToggleUser)}
        onClose={onCloseConfirmToggleUser}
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
                onClick={onCloseConfirmToggleUser}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={isUpdatingUserStatus}
                onClick={() => onConfirmDisableUser(confirmToggleUser.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
              >
                {t('governance.disableUser')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(confirmDeleteUser)}
        onClose={onCloseConfirmDeleteUser}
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
                onClick={onCloseConfirmDeleteUser}
                className="btn-secondary text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={isDeletingUser}
                onClick={() => onConfirmDeleteUser(confirmDeleteUser.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 cursor-pointer"
              >
                {t('common.delete')}
              </button>
            </div>
          </div>
        )}
      </ModalDialog>
    </>
  );
}
