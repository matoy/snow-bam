import { useTranslation } from 'react-i18next';
import { Plus, Search, Server, X } from 'lucide-react';
import type { DowntimePreviewResponse, UpcomingChangeItem } from '@snow-bam/shared';
import { HealthBadge } from '../../components/HealthBadge';
import type { CentreonHostOption } from './types';

interface TargetsAndHostsSectionProps {
  preview: DowntimePreviewResponse | undefined;
  selectedEnvId: string;
  mode: 'chg' | 'manual';
  chgInfo: UpcomingChangeItem | null;
  selectedKeys: string[];
  onSelectedKeysChange: (keys: string[]) => void;
  notifyStakeholders: boolean;
  matchedComponentTarget: DowntimePreviewResponse['targets'][number] | null | undefined;
  manualHostSearch: string;
  onManualHostSearchChange: (val: string) => void;
  debouncedHostSearch: string;
  isFetchingHosts: boolean;
  hostCandidates: CentreonHostOption[];
  extraHosts: CentreonHostOption[];
  onAddHost: (host: CentreonHostOption) => void;
  onRemoveHost: (hostId: number) => void;
}

export function TargetsAndHostsSection({
  preview,
  selectedEnvId,
  mode,
  chgInfo,
  selectedKeys,
  onSelectedKeysChange,
  notifyStakeholders,
  matchedComponentTarget,
  manualHostSearch,
  onManualHostSearchChange,
  debouncedHostSearch,
  isFetchingHosts,
  hostCandidates,
  extraHosts,
  onAddHost,
  onRemoveHost,
}: TargetsAndHostsSectionProps) {
  const { t } = useTranslation();

  return (
    <>
      {preview && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">{t('downtime.targetsTitle')}</h2>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() =>
                  onSelectedKeysChange(
                    preview.targets
                      .filter((tgt) => tgt.centreonTargetType !== 'none')
                      .map((tgt) => tgt.nodeKey),
                  )
                }
                className="text-[var(--accent)] hover:underline cursor-pointer"
              >
                {t('downtime.selectAll')}
              </button>
              <button
                type="button"
                onClick={() =>
                  onSelectedKeysChange(
                    preview.targets.filter((x) => x.defaultSelected).map((x) => x.nodeKey),
                  )
                }
                className="text-[var(--accent)] hover:underline cursor-pointer"
              >
                {t('downtime.selectDefault')}
              </button>
              {matchedComponentTarget && (
                <button
                  type="button"
                  onClick={() => onSelectedKeysChange([matchedComponentTarget.nodeKey])}
                  className="text-[var(--accent)] hover:underline cursor-pointer"
                >
                  {t('downtime.selectMatchedOnly')}
                </button>
              )}
              <button
                type="button"
                onClick={() => onSelectedKeysChange([])}
                className="text-[var(--text-secondary)] hover:underline cursor-pointer"
              >
                {t('common.none')}
              </button>
              <span className="text-[var(--text-secondary)] pl-2 border-l border-[var(--border-color)]">
                {t('downtime.notifyPreview')}:{' '}
                {preview.ownerCoordination.notificationsEnabled
                  ? t('downtime.recipientCount', {
                      count: Math.max(
                        0,
                        preview.ownerCoordination.willNotifyCount -
                          (preview.ownerCoordination.stakeholdersEnabled && !notifyStakeholders
                            ? preview.ownerCoordination.stakeholdersEmails.length
                            : 0),
                      ),
                    })
                  : t('common.disabled')}
              </span>
            </div>
          </div>
          <div className="border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)]">
            {preview.targets.map((tgt) => {
              const disabled = tgt.centreonTargetType === 'none';
              const checked = selectedKeys.includes(tgt.nodeKey);
              const isChgMatch =
                mode === 'chg' &&
                chgInfo?.resolution.matchType === 'component' &&
                chgInfo.resolution.matchedNodeKey === tgt.nodeKey;
              return (
                <label
                  key={tgt.nodeKey}
                  className={`p-3 flex items-center justify-between gap-3 text-sm ${disabled ? 'opacity-50' : 'cursor-pointer hover:bg-[var(--bg-subtle)]/50'} ${isChgMatch ? 'bg-[var(--accent-soft)]/40' : ''}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <input
                      type="checkbox"
                      disabled={disabled}
                      checked={checked}
                      onChange={(e) =>
                        onSelectedKeysChange(
                          e.target.checked
                            ? [...selectedKeys, tgt.nodeKey]
                            : selectedKeys.filter((k) => k !== tgt.nodeKey),
                        )
                      }
                    />
                    <div className="min-w-0">
                      <div className="font-medium truncate flex items-center gap-2">
                        <span>{tgt.label}</span>
                        {isChgMatch && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                            {t('downtime.chgCiBadge')}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)]">
                        {tgt.hostName
                          ? `Centreon: ${tgt.hostName} (${t(`downtime.targetType.${tgt.centreonTargetType}`)})`
                          : t('downtime.unmonitored')}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {tgt.isSharedOrNetwork && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 font-semibold">
                        {t('downtime.sharedBadge')}
                      </span>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-2.5 p-4 rounded-lg border border-[var(--border-color)] bg-[var(--bg-subtle)]/30">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <Server size={14} />
            {t('downtime.manualHostsTitle')}
          </h2>
          {!selectedEnvId && (
            <span className="text-[11px] text-[var(--text-secondary)]">
              {t('downtime.standaloneHostsLabel')}
            </span>
          )}
        </div>

        <div className="relative">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <input
            aria-label={t('downtime.manualHostsPlaceholder')}
            type="search"
            value={manualHostSearch}
            onChange={(e) => onManualHostSearchChange(e.target.value)}
            placeholder={t('downtime.manualHostsPlaceholder')}
            className="input-field w-full pl-8 text-xs"
          />
        </div>

        {debouncedHostSearch.length > 0 && (
          <div className="border border-[var(--border-color)] rounded-lg bg-[var(--bg-surface)] max-h-48 overflow-y-auto divide-y divide-[var(--border-color)]">
            {isFetchingHosts ? (
              <div className="p-3 text-xs text-[var(--text-secondary)]">{t('common.loading')}</div>
            ) : hostCandidates.length === 0 ? (
              <div className="p-3 text-xs text-[var(--text-secondary)]">
                {t('downtime.noMatchingHosts')}
              </div>
            ) : (
              hostCandidates.map((h) => (
                <button
                  key={h.hostId}
                  type="button"
                  onClick={() => onAddHost(h)}
                  className="w-full px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{h.hostName}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] truncate">
                      {[h.hostAddress, h.hostAlias].filter(Boolean).join(' · ') || '—'} ·{' '}
                      {t('canvas.serviceCount', { count: h.serviceCount })}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <HealthBadge status={h.hostStatus} inDowntime={h.inDowntime} />
                    <Plus size={14} className="text-[var(--accent)]" />
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {extraHosts.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {extraHosts.map((h) => (
              <span
                key={h.hostId}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-[var(--border-color)] bg-[var(--bg-surface)]"
              >
                <span className="font-medium">{h.hostName}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] font-semibold">
                  {t('downtime.manualHostBadge')}
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveHost(h.hostId)}
                  className="text-[var(--text-secondary)] hover:text-red-600 cursor-pointer"
                  aria-label={t('common.removeItem', { name: h.hostName })}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
