import { useTranslation } from 'react-i18next';
import {
  ICON_CATALOG,
  type CmdbItemSummary,
  type IconKey,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { VendorIcon } from '../../components/icons/VendorIcons';
import { ModalDialog } from '../../components/ModalDialog';

interface CanvasModalsProps {
  thirdPartyOpen: boolean;
  onCloseThirdParty: () => void;
  thirdPartyQuery: string;
  onThirdPartyQueryChange: (val: string) => void;
  ciResults: CmdbItemSummary[];
  onAddThirdParty: (sysId: string) => void;
  externalOpen: boolean;
  onCloseExternal: () => void;
  extLabel: string;
  onExtLabelChange: (val: string) => void;
  extSubtitle: string;
  onExtSubtitleChange: (val: string) => void;
  extIcon: IconKey;
  onExtIconChange: (icon: IconKey) => void;
  onSubmitExternal: () => void;
  haModalOpen: boolean;
  onCloseHaModal: () => void;
  groups: RedundancyGroup[];
  newPoolName: string;
  onNewPoolNameChange: (val: string) => void;
  newPoolMinHealthy: number;
  onNewPoolMinHealthyChange: (val: number) => void;
  onCreatePool: () => void;
  onDeletePool: (groupId: string) => void;
  resetModalOpen: boolean;
  onCloseResetModal: () => void;
  resetIncludeBindings: boolean;
  onResetIncludeBindingsChange: (val: boolean) => void;
  isResetting: boolean;
  onConfirmReset: () => void;
}

export function CanvasModals({
  thirdPartyOpen,
  onCloseThirdParty,
  thirdPartyQuery,
  onThirdPartyQueryChange,
  ciResults,
  onAddThirdParty,
  externalOpen,
  onCloseExternal,
  extLabel,
  onExtLabelChange,
  extSubtitle,
  onExtSubtitleChange,
  extIcon,
  onExtIconChange,
  onSubmitExternal,
  haModalOpen,
  onCloseHaModal,
  groups,
  newPoolName,
  onNewPoolNameChange,
  newPoolMinHealthy,
  onNewPoolMinHealthyChange,
  onCreatePool,
  onDeletePool,
  resetModalOpen,
  onCloseResetModal,
  resetIncludeBindings,
  onResetIncludeBindingsChange,
  isResetting,
  onConfirmReset,
}: CanvasModalsProps) {
  const { t } = useTranslation();

  return (
    <>
      <ModalDialog
        open={thirdPartyOpen}
        onClose={onCloseThirdParty}
        title={t('canvas.thirdPartyModalTitle')}
      >
        <div className="space-y-3">
          <input
            aria-label={t('canvas.searchCi')}
            type="search"
            autoFocus
            value={thirdPartyQuery}
            onChange={(e) => onThirdPartyQueryChange(e.target.value)}
            placeholder={t('canvas.searchCi')}
            className="input-field w-full"
          />
          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-color)] border border-[var(--border-color)] rounded-lg">
            {ciResults.map((ci) => (
              <div key={ci.sysId} className="p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <VendorIcon iconKey={ci.inferredIcon} size={16} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{ci.name}</div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {ci.sysClassName} {ci.category ? `• ${ci.category}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onAddThirdParty(ci.sysId)}
                  className="btn-primary text-xs shrink-0 cursor-pointer"
                >
                  {t('common.add')}
                </button>
              </div>
            ))}
          </div>
        </div>
      </ModalDialog>

      <ModalDialog
        open={externalOpen}
        onClose={onCloseExternal}
        title={t('canvas.externalModalTitle')}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmitExternal();
          }}
          className="space-y-3"
        >
          <div>
            <label className="block text-xs font-medium mb-1" htmlFor="canvas-modals-name">
              {t('common.name')}
            </label>
            <input
              id="canvas-modals-name"
              type="text"
              required
              autoFocus
              value={extLabel}
              onChange={(e) => onExtLabelChange(e.target.value)}
              placeholder={t('canvas.externalNameExample')}
              className="input-field w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1" htmlFor="canvas-modals-subtitleRole">
              {t('canvas.subtitleRole')}
            </label>
            <input
              id="canvas-modals-subtitleRole"
              type="text"
              value={extSubtitle}
              onChange={(e) => onExtSubtitleChange(e.target.value)}
              placeholder={t('canvas.externalRoleExample')}
              className="input-field w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1" htmlFor="canvas-modals-icon">
              {t('canvas.icon')}
            </label>
            <select
              id="canvas-modals-icon"
              value={extIcon}
              onChange={(e) => onExtIconChange(e.target.value as IconKey)}
              className="input-field w-full"
            >
              {ICON_CATALOG.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCloseExternal}
              className="btn-secondary text-sm cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="btn-primary text-sm cursor-pointer">
              {t('common.add')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog open={haModalOpen} onClose={onCloseHaModal} title={t('canvas.haModalTitle')}>
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">{t('canvas.haExplain')}</p>
          <div className="flex gap-2">
            <input
              aria-label={t('canvas.poolName')}
              type="text"
              value={newPoolName}
              onChange={(e) => onNewPoolNameChange(e.target.value)}
              placeholder={t('canvas.poolName')}
              className="input-field flex-1 text-sm"
            />
            <input
              type="number"
              min={1}
              max={20}
              value={newPoolMinHealthy}
              onChange={(e) => onNewPoolMinHealthyChange(Number(e.target.value) || 1)}
              className="input-field w-20 text-sm"
              aria-label={t('canvas.minHealthy')}
              title={t('canvas.minHealthy')}
            />
            <button
              type="button"
              onClick={onCreatePool}
              className="btn-primary text-xs cursor-pointer"
            >
              {t('common.add')}
            </button>
          </div>
          <ul className="space-y-2">
            {groups.map((g) => (
              <li
                key={g.id}
                className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--border-color)] text-sm"
              >
                <div>
                  <span className="font-semibold">{g.name}</span>
                  <span className="ml-2 text-xs text-[var(--text-secondary)]">
                    {t('canvas.minHealthy')}: {g.minHealthy}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onDeletePool(g.id)}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  {t('common.delete')}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-[var(--text-secondary)]">{t('canvas.haPoolAssignHint')}</p>
        </div>
      </ModalDialog>

      <ModalDialog
        open={resetModalOpen}
        onClose={onCloseResetModal}
        title={t('canvas.resetModalTitle')}
      >
        <div className="space-y-4 text-sm">
          <p className="text-[var(--text-secondary)]">{t('canvas.resetModalIntro')}</p>
          <ul className="list-disc pl-5 space-y-1 text-xs text-[var(--text-secondary)]">
            <li>{t('canvas.resetItemLayout')}</li>
            <li>{t('canvas.resetItemNodes')}</li>
            <li>{t('canvas.resetItemEdges')}</li>
            <li>{t('canvas.resetItemAnnotations')}</li>
          </ul>
          <div className="rounded-lg border border-[var(--border-color)] bg-[var(--bg-subtle)] p-3">
            <label
              htmlFor="reset-centreon-bindings"
              className="flex items-start gap-2.5 cursor-pointer"
            >
              <input
                id="reset-centreon-bindings"
                type="checkbox"
                checked={resetIncludeBindings}
                onChange={(e) => onResetIncludeBindingsChange(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
              />
              <span className="space-y-0.5">
                <span className="block text-xs font-medium text-[var(--text-primary)]">
                  {t('canvas.resetCentreonLabel')}
                </span>
                <span className="block text-[11px] text-[var(--text-secondary)]">
                  {t('canvas.resetCentreonHint')}
                </span>
              </span>
            </label>
          </div>
          <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
            {t('canvas.resetLocalNote')}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onCloseResetModal}
              disabled={isResetting}
              className="btn-secondary text-sm cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              onClick={onConfirmReset}
              disabled={isResetting}
              className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-medium cursor-pointer"
            >
              {t('canvas.resetConfirmButton')}
            </button>
          </div>
        </div>
      </ModalDialog>
    </>
  );
}
