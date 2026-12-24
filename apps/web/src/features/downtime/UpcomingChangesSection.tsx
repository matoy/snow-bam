import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Layers,
  RefreshCw,
  Search,
  Server,
} from 'lucide-react';
import type { UpcomingChangeItem } from '@snow-bam/shared';
import { formatWindow } from './types';

interface UpcomingChangesSectionProps {
  changes: UpcomingChangeItem[];
  isLoading: boolean;
  isFetching: boolean;
  loadError: string | null | undefined;
  onRefresh: () => void;
  chgSearch: string;
  onChgSearchChange: (val: string) => void;
  linkedFilterOnly: boolean;
  onLinkedFilterChange: (checked: boolean) => void;
  hasUrlEnvId: boolean;
  chgNumber: string;
  onChgNumberChange: (val: string) => void;
  chgInfo: UpcomingChangeItem | null;
  chgError: string | null;
  onSelectChange: (info: UpcomingChangeItem) => void;
  onLookupChg: () => void;
}

export function UpcomingChangesSection({
  changes,
  isLoading,
  isFetching,
  loadError,
  onRefresh,
  chgSearch,
  onChgSearchChange,
  linkedFilterOnly,
  onLinkedFilterChange,
  hasUrlEnvId,
  chgNumber,
  onChgNumberChange,
  chgInfo,
  chgError,
  onSelectChange,
  onLookupChg,
}: UpcomingChangesSectionProps) {
  const { t } = useTranslation();

  const matchBadge = (matchType: UpcomingChangeItem['resolution']['matchType']) => {
    if (matchType === 'environment') {
      return {
        label: t('downtime.matchEnvironment'),
        cls: 'bg-[var(--status-ok-bg)] text-[var(--status-ok)] border-[var(--status-ok)]/30',
        Icon: Layers,
      };
    }
    if (matchType === 'component') {
      return {
        label: t('downtime.matchComponent'),
        cls: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/30',
        Icon: Server,
      };
    }
    if (matchType === 'business_app') {
      return {
        label: t('downtime.matchBusinessApp'),
        cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
        Icon: Layers,
      };
    }
    return {
      label: t('downtime.matchUnmatched'),
      cls: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]',
      Icon: AlertTriangle,
    };
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('downtime.upcomingTitle')}</h2>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isFetching}
          className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} />
          {t('common.refresh')}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <input
            aria-label={t('downtime.searchChangesPlaceholder')}
            type="search"
            value={chgSearch}
            onChange={(e) => onChgSearchChange(e.target.value)}
            placeholder={t('downtime.searchChangesPlaceholder')}
            className="input-field w-full pl-8 text-xs"
          />
        </div>

        <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none">
          <input
            type="checkbox"
            checked={linkedFilterOnly}
            onChange={(e) => onLinkedFilterChange(e.target.checked)}
          />
          <span>
            {hasUrlEnvId ? t('downtime.filterLinkedToEnv') : t('downtime.filterLinkedOnly')}
          </span>
        </label>
      </div>

      {loadError && (
        <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
          <AlertTriangle size={15} className="shrink-0" />
          <span>
            {t('downtime.upcomingLoadError')}: {loadError}
          </span>
        </div>
      )}

      <div className="border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)] max-h-72 overflow-y-auto">
        {isLoading ? (
          <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
            {t('common.loading')}
          </div>
        ) : changes.length === 0 ? (
          <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
            {t('downtime.noUpcomingChanges')}
          </div>
        ) : (
          changes.map((chg) => {
            const selected = chgInfo?.number === chg.number;
            const badge = matchBadge(chg.resolution.matchType);
            const BadgeIcon = badge.Icon;
            return (
              <div
                key={chg.sysId || chg.number}
                className={`p-3.5 flex flex-wrap items-start justify-between gap-3 transition-colors ${
                  selected
                    ? 'bg-[var(--accent-soft)]/70 border-l-4 border-l-[var(--accent)]'
                    : 'hover:bg-[var(--bg-subtle)]/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectChange(chg)}
                  className="flex-1 min-w-[240px] text-left space-y-1 cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-[var(--accent)]">{chg.number}</span>
                    <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)] font-semibold">
                      {chg.state}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full border font-medium ${badge.cls}`}
                    >
                      <BadgeIcon size={10} aria-hidden="true" />
                      {badge.label}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {chg.shortDescription || '—'}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                    <span>{formatWindow(chg.startDate, chg.endDate)}</span>
                    {chg.cmdbCiName && (
                      <span className="truncate">
                        CI: <strong className="font-medium">{chg.cmdbCiName}</strong>
                      </span>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  {chg.snowDeepLink && (
                    <a
                      href={chg.snowDeepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)]"
                      title={t('common.openInSnow')}
                      aria-label={t('common.openInSnow')}
                    >
                      <ExternalLink size={14} />
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] space-y-2.5">
        <div className="text-xs font-medium text-[var(--text-secondary)]">
          {t('downtime.manualChgFallback')}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={chgNumber}
            onChange={(e) => onChgNumberChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onLookupChg();
              }
            }}
            placeholder={t('downtime.chgExample')}
            aria-label={t('downtime.chgNumber')}
            className="input-field flex-1 min-w-[200px] text-xs"
          />
          <button
            type="button"
            onClick={onLookupChg}
            className="btn-secondary inline-flex items-center gap-1.5 text-xs cursor-pointer"
          >
            <Search size={13} />
            {t('downtime.lookupChg')}
          </button>
        </div>

        {chgError && <div className="text-xs text-[var(--status-critical)]">{chgError}</div>}

        {chgInfo && (
          <div
            className={`p-3 rounded-lg border text-xs flex flex-wrap items-start justify-between gap-2 ${
              chgInfo.isApproved
                ? 'bg-[var(--status-ok-bg)] border-[var(--status-ok)]/30'
                : 'bg-[var(--status-critical-bg)] border-[var(--status-critical)]/30'
            }`}
          >
            <div className="space-y-1">
              <div className="font-bold flex items-center gap-1.5">
                {chgInfo.isApproved ? (
                  <CheckCircle2 size={14} className="text-[var(--status-ok)]" />
                ) : (
                  <AlertTriangle size={14} className="text-[var(--status-critical)]" />
                )}
                {chgInfo.number} —{' '}
                {chgInfo.isApproved ? t('downtime.chgApproved') : t('downtime.chgRejected')}
              </div>
              <div>{chgInfo.shortDescription}</div>
              {chgInfo.cmdbCiName && (
                <div className="text-[11px] text-[var(--text-secondary)]">
                  {t('downtime.associatedCi')}: <strong>{chgInfo.cmdbCiName}</strong>
                  {chgInfo.cmdbCiClass ? ` (${chgInfo.cmdbCiClass})` : ''}
                </div>
              )}
              {chgInfo.rejectionReason && (
                <div className="text-[var(--status-critical)]">{chgInfo.rejectionReason}</div>
              )}
            </div>
            {chgInfo.snowDeepLink && (
              <a
                href={chgInfo.snowDeepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
              >
                <ExternalLink size={12} /> ServiceNow
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
