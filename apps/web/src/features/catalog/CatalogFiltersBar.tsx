import { useTranslation } from 'react-i18next';
import { Clock, Search, ShieldCheck, X } from 'lucide-react';
import type { HealthStatus, TriStateFilterValue } from '@snow-bam/shared';
import { MultiSelectFilter } from '../../components/MultiSelectFilter';
import { TriStateFilter } from '../../components/TriStateFilter';

export interface CatalogFacets {
  itDomains: string[];
  businessCriticalities: string[];
  operationalStatuses: string[];
  supportGroups: string[];
  managedByGroups?: string[];
  owners: string[];
  itApplicationOwners?: string[];
  usedForOptions?: Array<{ value: string; count: number }>;
  itDomainFieldLabel: string;
  businessCriticalityFieldLabel: string;
}

interface CatalogFiltersBarProps {
  search: string;
  onSearchChange: (val: string) => void;
  facets: CatalogFacets | undefined;
  usedForOptions: Array<{ value: string; label: string }>;
  selectedUsedFor: string[];
  onSelectedUsedForChange: (val: string[]) => void;
  itDomains: string[];
  onItDomainsChange: (val: string[]) => void;
  businessCriticalities: string[];
  onBusinessCriticalitiesChange: (val: string[]) => void;
  operationalStatuses: string[];
  onOperationalStatusesChange: (val: string[]) => void;
  managedByGroups: string[];
  onManagedByGroupsChange: (val: string[]) => void;
  itApplicationOwners: string[];
  onItApplicationOwnersChange: (val: string[]) => void;
  selectedStatuses: HealthStatus[];
  onSelectedStatusesChange: (val: HealthStatus[]) => void;
  downtimeFilter: TriStateFilterValue;
  onDowntimeFilterChange: (val: TriStateFilterValue) => void;
  ackFilter: TriStateFilterValue;
  onAckFilterChange: (val: TriStateFilterValue) => void;
  supervisionCounts: { downtime: number; ack: number };
  effectiveShowUnmonitored: boolean;
  onShowUnmonitoredChange: (val: boolean) => void;
  unmonitoredCount: number;
  displayedCount: number;
  totalCount: number;
  scopeDomainIds: string[];
  scopeTeamIds: string[];
  onRemoveScopeParam: (key: 'domainId' | 'teamId', value: string) => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}

export function CatalogFiltersBar(props: CatalogFiltersBarProps) {
  const { t } = useTranslation();
  const { facets } = props;
  const criticalityOptions = (facets?.businessCriticalities ?? []).map((v) => ({
    value: v,
    label: v,
  }));
  const triStateLabels = {
    all: t('status.supervisionFilterAll'),
    only: t('status.supervisionFilterOnly'),
    exclude: t('status.supervisionFilterExclude'),
  };

  return (
    <div className="surface-card p-4 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3">
        <div className="relative xl:col-span-2">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
            placeholder={t('catalog.searchPlaceholder')}
            aria-label={t('common.search')}
            className="input-field w-full pl-9"
          />
        </div>

        <MultiSelectFilter
          label={t('catalog.filterEnvironment')}
          options={props.usedForOptions}
          selected={props.selectedUsedFor}
          onChange={props.onSelectedUsedForChange}
          clearLabel={t('catalog.resetFilters')}
        />

        <MultiSelectFilter
          label={t('catalog.filterDomain')}
          options={(facets?.itDomains ?? []).map((v) => ({ value: v, label: v }))}
          selected={props.itDomains}
          onChange={props.onItDomainsChange}
          clearLabel={t('catalog.resetFilters')}
        />

        <MultiSelectFilter
          label={t('catalog.filterCriticality')}
          options={criticalityOptions}
          selected={props.businessCriticalities}
          onChange={props.onBusinessCriticalitiesChange}
          clearLabel={t('catalog.resetFilters')}
        />

        <MultiSelectFilter
          label={t('catalog.filterStatus')}
          options={(facets?.operationalStatuses ?? []).map((v) => ({ value: v, label: v }))}
          selected={props.operationalStatuses}
          onChange={props.onOperationalStatusesChange}
          clearLabel={t('catalog.resetFilters')}
        />

        <MultiSelectFilter
          label={t('catalog.filterManagedByGroup')}
          options={(facets?.managedByGroups ?? []).map((v) => ({ value: v, label: v }))}
          selected={props.managedByGroups}
          onChange={props.onManagedByGroupsChange}
          clearLabel={t('catalog.resetFilters')}
        />

        <div className="flex gap-2">
          <div className="flex-1 min-w-0">
            <MultiSelectFilter
              label={t('catalog.filterItAppOwner')}
              options={(facets?.itApplicationOwners ?? []).map((v) => ({ value: v, label: v }))}
              selected={props.itApplicationOwners}
              onChange={props.onItApplicationOwnersChange}
              clearLabel={t('catalog.resetFilters')}
            />
          </div>
          <button
            type="button"
            onClick={props.onResetFilters}
            disabled={!props.hasActiveFilters}
            className="btn-secondary text-xs px-2.5 shrink-0 cursor-pointer"
            title={t('catalog.resetFilters')}
            aria-label={t('catalog.resetFilters')}
          >
            ×
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-color)] text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none pr-1">
            <input
              type="checkbox"
              checked={props.effectiveShowUnmonitored}
              disabled={props.selectedStatuses.includes('UNMONITORED')}
              onChange={(e) => props.onShowUnmonitoredChange(e.target.checked)}
            />
            <span>{t('catalog.showUnmonitored', { count: props.unmonitoredCount })}</span>
          </label>
          <TriStateFilter
            label={t('status.downtime')}
            value={props.downtimeFilter}
            onChange={props.onDowntimeFilterChange}
            count={props.supervisionCounts.downtime}
            icon={<Clock size={12} aria-hidden="true" />}
            accent="blue"
            labels={triStateLabels}
          />
          <TriStateFilter
            label={t('status.ack')}
            value={props.ackFilter}
            onChange={props.onAckFilterChange}
            count={props.supervisionCounts.ack}
            icon={<ShieldCheck size={12} aria-hidden="true" />}
            accent="purple"
            labels={triStateLabels}
          />
        </div>
        <span className="text-[var(--text-secondary)]">
          {props.displayedCount} / {props.totalCount}
        </span>
      </div>

      {props.hasActiveFilters && (
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--border-color)] text-[11px]">
          {props.scopeDomainIds.map((v) => (
            <button
              key={`sdom-${v}`}
              type="button"
              onClick={() => props.onRemoveScopeParam('domainId', v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
            >
              <span>
                {t('catalog.filterDomain')}: {v.slice(0, 8)}
              </span>
              <X size={11} />
            </button>
          ))}
          {props.scopeTeamIds.map((v) => (
            <button
              key={`steam-${v}`}
              type="button"
              onClick={() => props.onRemoveScopeParam('teamId', v)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
            >
              <span>
                {t('governance.teams')}: {v.slice(0, 8)}
              </span>
              <X size={11} />
            </button>
          ))}
          {props.selectedUsedFor.map((v) => (
            <button
              key={`uf-${v}`}
              type="button"
              onClick={() =>
                props.onSelectedUsedForChange(props.selectedUsedFor.filter((x) => x !== v))
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
            >
              <span>
                {t('catalog.filterEnvironment')}: {v}
              </span>
              <X size={11} />
            </button>
          ))}
          {props.itDomains.map((v) => (
            <button
              key={`dom-${v}`}
              type="button"
              onClick={() => props.onItDomainsChange(props.itDomains.filter((x) => x !== v))}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
            >
              <span>
                {t('catalog.filterDomain')}: {v}
              </span>
              <X size={11} />
            </button>
          ))}
          {props.businessCriticalities.map((v) => (
            <button
              key={`crit-${v}`}
              type="button"
              onClick={() =>
                props.onBusinessCriticalitiesChange(
                  props.businessCriticalities.filter((x) => x !== v),
                )
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] cursor-pointer"
            >
              <span>{v}</span>
              <X size={11} />
            </button>
          ))}
          {props.operationalStatuses.map((v) => (
            <button
              key={`st-${v}`}
              type="button"
              onClick={() =>
                props.onOperationalStatusesChange(props.operationalStatuses.filter((x) => x !== v))
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
            >
              <span>
                {t('catalog.filterStatus')}: {v}
              </span>
              <X size={11} />
            </button>
          ))}
          {props.selectedStatuses.map((v) => (
            <button
              key={`h-${v}`}
              type="button"
              onClick={() =>
                props.onSelectedStatusesChange(props.selectedStatuses.filter((x) => x !== v))
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
            >
              <span>{t(`status.${v}`)}</span>
              <X size={11} />
            </button>
          ))}
          {props.downtimeFilter !== 'all' && (
            <button
              type="button"
              onClick={() => props.onDowntimeFilterChange('all')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 cursor-pointer"
            >
              <span>
                {t('status.downtime')}:{' '}
                {props.downtimeFilter === 'only'
                  ? t('status.supervisionFilterOnly')
                  : t('status.supervisionFilterExclude')}
              </span>
              <X size={11} />
            </button>
          )}
          {props.ackFilter !== 'all' && (
            <button
              type="button"
              onClick={() => props.onAckFilterChange('all')}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-700 dark:text-purple-300 cursor-pointer"
            >
              <span>
                {t('status.ack')}:{' '}
                {props.ackFilter === 'only'
                  ? t('status.supervisionFilterOnly')
                  : t('status.supervisionFilterExclude')}
              </span>
              <X size={11} />
            </button>
          )}
          {props.managedByGroups.map((v) => (
            <button
              key={`mbg-${v}`}
              type="button"
              onClick={() =>
                props.onManagedByGroupsChange(props.managedByGroups.filter((x) => x !== v))
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
            >
              <span>
                {t('catalog.managedByLabel')}: {v}
              </span>
              <X size={11} />
            </button>
          ))}
          {props.itApplicationOwners.map((v) => (
            <button
              key={`iao-${v}`}
              type="button"
              onClick={() =>
                props.onItApplicationOwnersChange(props.itApplicationOwners.filter((x) => x !== v))
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--border-color)] cursor-pointer"
            >
              <span>
                {t('catalog.itAppOwnerLabel')}: {v}
              </span>
              <X size={11} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
