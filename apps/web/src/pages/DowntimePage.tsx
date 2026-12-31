import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, ShieldAlert } from 'lucide-react';
import type { DowntimePreviewResponse, UpcomingChangeItem } from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { usePublishBreadcrumbEntities } from '../lib/breadcrumbs';
import { useToast } from '../lib/toast-context';
import { UpcomingChangesSection } from '../features/downtime/UpcomingChangesSection';
import { TargetsAndHostsSection } from '../features/downtime/TargetsAndHostsSection';
import { DowntimeHistoryTable } from '../features/downtime/DowntimeHistoryTable';
import { OwnerSafeguardModal } from '../features/downtime/OwnerSafeguardModal';
import {
  computeDefaultSelectedKeys,
  formatEnvOption,
  toDatetimeLocal,
  type CentreonHostOption,
  type DowntimeHistoryItem,
  type EnvOption,
  type UpcomingChangesResponse,
} from '../features/downtime/types';

export function DowntimePage() {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const urlEnvId = searchParams.get('envId') ?? '';

  const [selectedEnvId, setSelectedEnvId] = useState(urlEnvId);
  const [mode, setMode] = useState<'chg' | 'manual'>('chg');
  const [chgSearch, setChgSearch] = useState('');
  const [linkedFilterOnly, setLinkedFilterOnly] = useState(false);
  const [chgNumber, setChgNumber] = useState('');
  const [chgInfo, setChgInfo] = useState<UpcomingChangeItem | null>(null);
  const [chgError, setChgError] = useState<string | null>(null);
  const [startTime, setStartTime] = useState(toDatetimeLocal(null, 0));
  const [endTime, setEndTime] = useState(toDatetimeLocal(null, 2));
  const [comment, setComment] = useState('');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [extraHosts, setExtraHosts] = useState<CentreonHostOption[]>([]);
  const [manualHostSearch, setManualHostSearch] = useState('');
  const [debouncedHostSearch, setDebouncedHostSearch] = useState('');
  const [safeguardOpen, setSafeguardOpen] = useState(false);
  const [safeguardChecked, setSafeguardChecked] = useState(false);
  const [notifyStakeholders, setNotifyStakeholders] = useState(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedHostSearch(manualHostSearch.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [manualHostSearch]);

  const envsQuery = useQuery({
    queryKey: ['downtime-envs'],
    queryFn: () => apiFetch<EnvOption[]>('/api/v1/downtimes/environments'),
  });

  const upcomingQuery = useQuery({
    queryKey: ['downtime-upcoming-changes'],
    queryFn: () => apiFetch<UpcomingChangesResponse>('/api/v1/downtimes/changes/upcoming'),
  });

  const previewQuery = useQuery({
    queryKey: ['downtime-preview', selectedEnvId],
    queryFn: () =>
      apiFetch<DowntimePreviewResponse>(`/api/v1/downtimes/environments/${selectedEnvId}/preview`),
    enabled: Boolean(selectedEnvId),
  });

  const centreonHostsQuery = useQuery({
    queryKey: ['downtime-centreon-hosts', debouncedHostSearch],
    queryFn: () =>
      apiFetch<CentreonHostOption[]>(
        `/api/v1/downtimes/centreon-hosts?q=${encodeURIComponent(debouncedHostSearch)}&limit=30`,
      ),
    enabled: debouncedHostSearch.length > 0,
    staleTime: 15_000,
  });

  const historyQuery = useQuery({
    queryKey: ['downtime-history'],
    queryFn: () => apiFetch<DowntimeHistoryItem[]>('/api/v1/downtimes/history'),
  });

  const preview = selectedEnvId ? previewQuery.data : undefined;
  const syncKey = `${selectedEnvId}|${preview ? '1' : '0'}|${mode}|${chgInfo?.number ?? ''}`;
  const [prevSyncKey, setPrevSyncKey] = useState<string>('');
  const [prevPreviewRef, setPrevPreviewRef] = useState<DowntimePreviewResponse | undefined>(
    undefined,
  );

  if (syncKey !== prevSyncKey || preview !== prevPreviewRef) {
    setPrevSyncKey(syncKey);
    setPrevPreviewRef(preview);
    if (!preview) {
      setSelectedKeys([]);
    } else {
      setSelectedKeys(computeDefaultSelectedKeys(preview, mode, chgInfo));
      setNotifyStakeholders(Boolean(preview.ownerCoordination.stakeholdersEnabled));
      if (!preview.manualWindowAllowed && mode === 'manual') {
        setMode('chg');
      }
    }
  }

  const allEnvs = envsQuery.data ?? [];
  const publishBreadcrumb = usePublishBreadcrumbEntities();
  useEffect(() => {
    if (!urlEnvId) return;
    const matched = envsQuery.data?.find((e) => e.id === urlEnvId);
    if (!matched) return;
    publishBreadcrumb({
      envs: {
        [matched.id]: {
          name: matched.name,
          businessAppId: matched.businessAppId,
          businessAppName: matched.businessAppName,
        },
      },
      ...(matched.businessAppId && matched.businessAppName
        ? { apps: { [matched.businessAppId]: matched.businessAppName } }
        : {}),
    });
  }, [urlEnvId, envsQuery.data, publishBreadcrumb]);

  const applyChangeSelection = (info: UpcomingChangeItem, autoSelectEnv = true) => {
    setFeedback(null);
    setChgError(null);
    setSelectedKeys([]);
    setChgInfo(info);
    setChgNumber(info.number);
    if (info.startDate) setStartTime(toDatetimeLocal(info.startDate));
    if (info.endDate) setEndTime(toDatetimeLocal(info.endDate));
    if (info.shortDescription) setComment(info.shortDescription);
    if (autoSelectEnv) {
      const defId = info.resolution.defaultEnvironmentId;
      if (defId && allEnvs.some((e) => e.id === defId)) {
        setSelectedEnvId(defId);
      } else {
        setSelectedEnvId('');
      }
    }
  };

  const lookupChg = async () => {
    const trimmed = chgNumber.trim();
    if (!trimmed) return;
    setFeedback(null);
    setChgError(null);
    setChgInfo(null);
    setSelectedEnvId('');
    setSelectedKeys([]);
    try {
      const info = await apiFetch<UpcomingChangeItem>(
        `/api/v1/downtimes/chg/${encodeURIComponent(trimmed)}`,
      );
      applyChangeSelection(info, true);
    } catch (err) {
      setChgError(err instanceof Error ? err.message : 'CHG lookup failed');
    }
  };

  const executeMutation = useMutation({
    mutationFn: (confirmed: boolean) =>
      apiFetch<{ appliedCount: number; notificationStatus: string }>('/api/v1/downtimes/execute', {
        method: 'POST',
        body: JSON.stringify({
          environmentId: selectedEnvId || null,
          mode,
          chgNumber: mode === 'chg' ? chgNumber.trim().toUpperCase() : undefined,
          startTime: new Date(startTime).toISOString(),
          endTime: new Date(endTime).toISOString(),
          comment:
            comment.trim() ||
            chgInfo?.shortDescription ||
            t('downtime.maintenanceJustificationFallback'),
          selectedNodeKeys: selectedEnvId ? selectedKeys : [],
          extraHostIds: extraHosts.map((h) => h.hostId),
          ownerCoordinationConfirmed: confirmed,
          notifyStakeholders: preview?.ownerCoordination.stakeholdersEnabled
            ? notifyStakeholders
            : undefined,
        }),
      }),
    onSuccess: (res) => {
      setSafeguardOpen(false);
      setSafeguardChecked(false);
      const summary = t('downtime.applySummary', {
        success: t('downtime.success'),
        count: res.appliedCount,
        status: t(`runStatus.${res.notificationStatus}`, res.notificationStatus),
      });
      setFeedback({ ok: true, text: summary });
      showToast('success', summary);
      void queryClient.invalidateQueries({ queryKey: ['downtime-history'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setSafeguardOpen(false);
      const text = err instanceof Error ? err.message : t('common.error');
      setFeedback({ ok: false, text });
      showToast('error', text);
    },
  });

  const handleApplyClick = () => {
    setFeedback(null);
    if (preview?.ownerCoordination.requiresSafeguard) {
      setSafeguardChecked(false);
      setSafeguardOpen(true);
    } else {
      executeMutation.mutate(true);
    }
  };

  const canShowManualTab =
    !upcomingQuery.data?.requireApprovedChg && (preview ? preview.manualWindowAllowed : true);

  const matchedEnvIdSet = new Set(
    mode === 'chg' && chgInfo ? chgInfo.resolution.matchedEnvironmentIds : [],
  );
  const candidateEnvs = allEnvs.filter((e) => matchedEnvIdSet.has(e.id));
  const otherEnvs = allEnvs.filter((e) => !matchedEnvIdSet.has(e.id));

  const extraHostIdSet = new Set(extraHosts.map((h) => h.hostId));
  const envSelectedHostIdSet = new Set(
    (preview?.targets ?? [])
      .filter((tgt) => selectedKeys.includes(tgt.nodeKey) && tgt.hostId !== null)
      .map((tgt) => tgt.hostId!),
  );
  const hostCandidates = (centreonHostsQuery.data ?? []).filter(
    (h) => !extraHostIdSet.has(h.hostId) && !envSelectedHostIdSet.has(h.hostId),
  );
  const totalTargetCount = (selectedEnvId ? selectedKeys.length : 0) + extraHosts.length;

  const q = chgSearch.trim().toLowerCase();
  const filteredChanges = (upcomingQuery.data?.changes ?? []).filter((chg) => {
    if (linkedFilterOnly) {
      if (urlEnvId) {
        if (!chg.resolution.matchedEnvironmentIds.includes(urlEnvId)) return false;
      } else if (chg.resolution.matchType === 'unmatched') {
        return false;
      }
    }
    if (!q) return true;
    return `${chg.number} ${chg.shortDescription} ${chg.cmdbCiName ?? ''} ${chg.state}`
      .toLowerCase()
      .includes(q);
  });

  const matchedComponentTarget =
    mode === 'chg' &&
    chgInfo?.resolution.matchType === 'component' &&
    chgInfo.resolution.matchedNodeKey
      ? preview?.targets.find(
          (tgt) =>
            tgt.nodeKey === chgInfo.resolution.matchedNodeKey && tgt.centreonTargetType !== 'none',
        )
      : undefined;

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <CalendarClock size={22} />
          {t('downtime.title')}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t('downtime.subtitle')}</p>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[var(--border-color)]">
        <button
          type="button"
          onClick={() => setMode('chg')}
          className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
            mode === 'chg'
              ? 'border-[var(--accent)] text-[var(--accent)]'
              : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {t('downtime.modeChg')}
        </button>
        {canShowManualTab && (
          <button
            type="button"
            onClick={() => setMode('manual')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              mode === 'manual'
                ? 'border-[var(--accent)] text-[var(--accent)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t('downtime.modeManual')}
          </button>
        )}
      </div>

      <div className="surface-card p-6 space-y-5">
        {mode === 'chg' && (
          <UpcomingChangesSection
            changes={filteredChanges}
            isLoading={upcomingQuery.isLoading}
            isFetching={upcomingQuery.isFetching}
            loadError={upcomingQuery.data?.error}
            onRefresh={() => void upcomingQuery.refetch()}
            chgSearch={chgSearch}
            onChgSearchChange={setChgSearch}
            linkedFilterOnly={linkedFilterOnly}
            onLinkedFilterChange={setLinkedFilterOnly}
            hasUrlEnvId={Boolean(urlEnvId)}
            chgNumber={chgNumber}
            onChgNumberChange={setChgNumber}
            chgInfo={chgInfo}
            chgError={chgError}
            onSelectChange={(info) => applyChangeSelection(info, true)}
            onLookupChg={() => void lookupChg()}
          />
        )}

        <div className="space-y-2">
          <label htmlFor="dt-env" className="block text-sm font-semibold">
            {t('downtime.selectEnv')}
          </label>
          <select
            id="dt-env"
            value={selectedEnvId}
            onChange={(e) => {
              setSelectedEnvId(e.target.value);
              setSelectedKeys([]);
            }}
            className="input-field w-full"
          >
            <option value="">{t('downtime.selectEnvPlaceholder')}</option>
            {candidateEnvs.length > 0 ? (
              <>
                <optgroup label={t('downtime.suggestedEnvs')}>
                  {candidateEnvs.map((env) => (
                    <option key={env.id} value={env.id}>
                      {formatEnvOption(env)}
                    </option>
                  ))}
                </optgroup>
                {otherEnvs.length > 0 && (
                  <optgroup label={t('downtime.otherEnvs')}>
                    {otherEnvs.map((env) => (
                      <option key={env.id} value={env.id}>
                        {formatEnvOption(env)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            ) : (
              allEnvs.map((env) => (
                <option key={env.id} value={env.id}>
                  {formatEnvOption(env)}
                </option>
              ))
            )}
          </select>

          {mode === 'chg' && chgInfo && (
            <p className="text-xs text-[var(--text-secondary)]">
              {chgInfo.resolution.matchType === 'environment'
                ? t('downtime.hintEnvironment')
                : chgInfo.resolution.matchType === 'component'
                  ? t('downtime.hintComponent', { ci: chgInfo.cmdbCiName ?? '' })
                  : chgInfo.resolution.matchType === 'business_app'
                    ? t('downtime.hintBusinessApp', {
                        count: chgInfo.resolution.matchedEnvironmentIds.length,
                      })
                    : t('downtime.hintUnmatched')}
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="dt-start-time" className="block text-xs font-medium mb-1">
              {t('downtime.startTime')}
              {mode === 'chg' && chgInfo?.startDate && (
                <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                  ({t('downtime.adjustableFromChg')})
                </span>
              )}
            </label>
            <input
              id="dt-start-time"
              type="datetime-local"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="input-field w-full"
            />
          </div>
          <div>
            <label htmlFor="dt-end-time" className="block text-xs font-medium mb-1">
              {t('downtime.endTime')}
              {mode === 'chg' && chgInfo?.endDate && (
                <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                  ({t('downtime.adjustableFromChg')})
                </span>
              )}
            </label>
            <input
              id="dt-end-time"
              type="datetime-local"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="input-field w-full"
            />
          </div>
        </div>

        <div>
          <label htmlFor="dt-comment" className="block text-xs font-medium mb-1">
            {t('downtime.comment')}
          </label>
          <input
            id="dt-comment"
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t('downtime.commentPlaceholder')}
            className="input-field w-full"
          />
        </div>

        <TargetsAndHostsSection
          preview={preview}
          selectedEnvId={selectedEnvId}
          mode={mode}
          chgInfo={chgInfo}
          selectedKeys={selectedKeys}
          onSelectedKeysChange={setSelectedKeys}
          notifyStakeholders={notifyStakeholders}
          matchedComponentTarget={matchedComponentTarget}
          manualHostSearch={manualHostSearch}
          onManualHostSearchChange={setManualHostSearch}
          debouncedHostSearch={debouncedHostSearch}
          isFetchingHosts={centreonHostsQuery.isFetching}
          hostCandidates={hostCandidates}
          extraHosts={extraHosts}
          onAddHost={(h) => {
            setExtraHosts((prev) => [...prev, h]);
            setManualHostSearch('');
          }}
          onRemoveHost={(hostId) =>
            setExtraHosts((prev) => prev.filter((item) => item.hostId !== hostId))
          }
        />

        {preview?.ownerCoordination.stakeholdersEnabled && (
          <div className="p-3 rounded-lg border border-[var(--border-color)] bg-[var(--bg-subtle)]/40 text-xs flex flex-wrap items-center justify-between gap-2">
            {preview.ownerCoordination.stakeholdersEmails.length > 0 ? (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifyStakeholders}
                  onChange={(e) => setNotifyStakeholders(e.target.checked)}
                />
                <span>
                  {t('downtime.notifyStakeholdersLabel')}:{' '}
                  <strong className="font-mono text-[11px]">
                    {preview.ownerCoordination.stakeholdersEmails.join(', ')}
                  </strong>
                </span>
              </label>
            ) : (
              <span className="text-[var(--text-secondary)]">
                {t('downtime.noStakeholdersConfigured')}
              </span>
            )}
          </div>
        )}

        {preview?.ownerCoordination.requiresSafeguard && (
          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs flex items-center gap-2 text-amber-700 dark:text-amber-300">
            <ShieldAlert size={16} className="shrink-0" />
            <span>
              {t('downtime.safeguardBanner', {
                owner: preview.ownerCoordination.resolvedItOwnerName ?? t('common.na'),
              })}
            </span>
          </div>
        )}

        {feedback && (
          <div
            role="alert"
            className={`p-3 rounded-lg text-xs border ${
              feedback.ok
                ? 'bg-[var(--status-ok-bg)] border-[var(--status-ok)]/30 text-[var(--status-ok)]'
                : 'bg-[var(--status-critical-bg)] border-[var(--status-critical)]/30 text-[var(--status-critical)]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={
              executeMutation.isPending ||
              totalTargetCount === 0 ||
              (mode === 'chg' && !chgInfo?.isApproved)
            }
            onClick={handleApplyClick}
            className="btn-primary text-sm cursor-pointer"
          >
            {t('downtime.scheduleButton')} ({totalTargetCount})
          </button>
        </div>
      </div>

      <DowntimeHistoryTable items={historyQuery.data ?? []} />

      <OwnerSafeguardModal
        open={safeguardOpen}
        onClose={() => setSafeguardOpen(false)}
        preview={preview}
        checked={safeguardChecked}
        onCheckedChange={setSafeguardChecked}
        isPending={executeMutation.isPending}
        onConfirm={() => executeMutation.mutate(true)}
      />
    </div>
  );
}
