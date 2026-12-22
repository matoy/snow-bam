import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { DowntimePreviewResponse, UpcomingChangeItem } from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { ModalDialog } from '../components/ModalDialog';
import { HealthBadge } from '../components/HealthBadge';

interface EnvOption {
  id: string;
  sysId: string;
  name: string;
  targetKind?: 'business_service' | 'business_app';
  environmentType: string | null;
  businessAppName: string | null;
  ownedBy: string | null;
  supportGroup: string | null;
  monitoredCount?: number | null;
}

interface CentreonHostOption {
  hostId: number;
  hostName: string;
  hostAlias: string | null;
  hostAddress: string | null;
  hostStatus: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' | 'UNMONITORED';
  inDowntime: boolean;
  serviceCount: number;
}

interface UpcomingChangesResponse {
  changes: UpcomingChangeItem[];
  error: string | null;
  requireApprovedChg: boolean;
}

interface DowntimeHistoryItem {
  id: string;
  environmentName: string;
  actorEmail: string;
  mode: string;
  chgNumber: string | null;
  startTime: string;
  endTime: string;
  safeguardConfirmed: boolean;
  resolvedItOwnerEmail: string | null;
  notificationStatus: string;
  createdAt: string;
}

function toDatetimeLocal(iso: string | null | undefined, fallbackOffsetHours = 0): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + fallbackOffsetHours * 3600 * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatWindow(startIso: string | null, endIso: string | null): string {
  if (!startIso && !endIso) return '—';
  const fmt = (iso: string) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  };
  if (startIso && endIso) return `${fmt(startIso)} → ${fmt(endIso)}`;
  return startIso ? fmt(startIso) : fmt(endIso!);
}

function computeDefaultSelectedKeys(
  preview: DowntimePreviewResponse,
  mode: 'chg' | 'manual',
  chgInfo: UpcomingChangeItem | null,
): string[] {
  if (
    mode === 'chg' &&
    chgInfo &&
    chgInfo.resolution.matchType === 'component' &&
    chgInfo.resolution.matchedNodeKey &&
    chgInfo.resolution.matchedEnvironmentIds.includes(preview.environmentId)
  ) {
    const matched = preview.targets.find(
      (tgt) =>
        tgt.nodeKey === chgInfo.resolution.matchedNodeKey && tgt.centreonTargetType !== 'none',
    );
    if (matched) return [matched.nodeKey];
  }
  return preview.targets.filter((x) => x.defaultSelected).map((x) => x.nodeKey);
}

export function DowntimePage() {
  const { t } = useTranslation();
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

  useEffect(() => {
    if (!preview) {
      setSelectedKeys([]);
      return;
    }
    setSelectedKeys(computeDefaultSelectedKeys(preview, mode, chgInfo));
    setNotifyStakeholders(Boolean(preview.ownerCoordination.stakeholdersEnabled));
    if (!preview.manualWindowAllowed && mode === 'manual') {
      setMode('chg');
    }
  }, [preview, mode, chgInfo]);

  const allEnvs = envsQuery.data ?? [];

  const applyChangeSelection = (info: UpcomingChangeItem, autoSelectEnv = true) => {
    setFeedback(null);
    setChgError(null);
    setSelectedKeys([]);
    // Preserve manually added Centreon hosts across CHG switches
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
    // Preserve manually added Centreon hosts when validating a new CHG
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
          comment: comment.trim() || chgInfo?.shortDescription || 'Scheduled maintenance',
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
      setFeedback({
        ok: true,
        text: `${t('downtime.success')} (${res.appliedCount} target(s), notifications: ${res.notificationStatus})`,
      });
      void queryClient.invalidateQueries({ queryKey: ['downtime-history'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setSafeguardOpen(false);
      setFeedback({ ok: false, text: err instanceof Error ? err.message : 'Execution failed' });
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

  const visibleEnvs = allEnvs;
  const matchedEnvIdSet = new Set(
    mode === 'chg' && chgInfo ? chgInfo.resolution.matchedEnvironmentIds : [],
  );
  const candidateEnvs = visibleEnvs.filter((e) => matchedEnvIdSet.has(e.id));
  const otherEnvs = visibleEnvs.filter((e) => !matchedEnvIdSet.has(e.id));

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
        cls: 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30',
        Icon: Layers,
      };
    }
    return {
      label: t('downtime.matchUnmatched'),
      cls: 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border-[var(--border-color)]',
      Icon: AlertTriangle,
    };
  };

  const formatEnvOption = (env: EnvOption) =>
    env.targetKind === 'business_app'
      ? `${env.name}${env.monitoredCount != null ? ` (${env.monitoredCount})` : ''}`
      : `${env.businessAppName ? `${env.businessAppName} — ` : ''}${env.name}`;

  const matchedComponentTarget =
    mode === 'chg' &&
    chgInfo?.resolution.matchType === 'component' &&
    chgInfo.resolution.matchedNodeKey &&
    preview?.targets.find(
      (tgt) =>
        tgt.nodeKey === chgInfo.resolution.matchedNodeKey && tgt.centreonTargetType !== 'none',
    );

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <CalendarClock size={22} />
          {t('downtime.title')}
        </h1>
        <p className="text-sm text-[var(--text-secondary)]">{t('downtime.subtitle')}</p>
      </div>

      {/* Mode Tabs */}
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
        {/* Scheduled Changes List (default tab) */}
        {mode === 'chg' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{t('downtime.upcomingTitle')}</h2>
              <button
                type="button"
                onClick={() => void upcomingQuery.refetch()}
                disabled={upcomingQuery.isFetching}
                className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} className={upcomingQuery.isFetching ? 'animate-spin' : ''} />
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
                  type="search"
                  value={chgSearch}
                  onChange={(e) => setChgSearch(e.target.value)}
                  placeholder={t('downtime.searchChangesPlaceholder')}
                  className="input-field w-full pl-8 text-xs"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={linkedFilterOnly}
                  onChange={(e) => setLinkedFilterOnly(e.target.checked)}
                />
                <span>
                  {urlEnvId ? t('downtime.filterLinkedToEnv') : t('downtime.filterLinkedOnly')}
                </span>
              </label>
            </div>

            {upcomingQuery.data?.error && (
              <div className="p-3 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle size={15} className="shrink-0" />
                <span>
                  {t('downtime.upcomingLoadError')}: {upcomingQuery.data.error}
                </span>
              </div>
            )}

            <div className="border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)] max-h-72 overflow-y-auto">
              {upcomingQuery.isLoading ? (
                <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                  {t('common.loading')}
                </div>
              ) : filteredChanges.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--text-secondary)]">
                  {t('downtime.noUpcomingChanges')}
                </div>
              ) : (
                filteredChanges.map((chg) => {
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
                        onClick={() => applyChangeSelection(chg, true)}
                        className="flex-1 min-w-[240px] text-left space-y-1 cursor-pointer"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-bold text-sm text-[var(--accent)]">
                            {chg.number}
                          </span>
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

            {/* Manual CHG lookup fallback */}
            <div className="p-3.5 rounded-lg bg-[var(--bg-subtle)] space-y-2.5">
              <div className="text-xs font-medium text-[var(--text-secondary)]">
                {t('downtime.manualChgFallback')}
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={chgNumber}
                  onChange={(e) => setChgNumber(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void lookupChg();
                    }
                  }}
                  placeholder="e.g. CHG0012345"
                  aria-label={t('downtime.chgNumber')}
                  className="input-field flex-1 min-w-[200px] text-xs"
                />
                <button
                  type="button"
                  onClick={() => void lookupChg()}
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
        )}

        {/* Target Environment (optional, auto-selected from CHG cmdb_ci or overridable) */}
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
            <option value="">-- Select modeled environment --</option>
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
              visibleEnvs.map((env) => (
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

        {/* Window & Comment (always available, even without a Target Environment) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">
              {t('downtime.startTime')}
              {mode === 'chg' && chgInfo?.startDate && (
                <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                  ({t('downtime.adjustableFromChg')})
                </span>
              )}
            </label>
            <input
              type="datetime-local"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="input-field w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              {t('downtime.endTime')}
              {mode === 'chg' && chgInfo?.endDate && (
                <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                  ({t('downtime.adjustableFromChg')})
                </span>
              )}
            </label>
            <input
              type="datetime-local"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="input-field w-full"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1">{t('downtime.comment')}</label>
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Maintenance justification"
            className="input-field w-full"
          />
        </div>

        {/* Environment Targets Checklist (shown when an environment is selected) */}
        {preview && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{t('downtime.targetsTitle')}</h2>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedKeys(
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
                    setSelectedKeys(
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
                    onClick={() => setSelectedKeys([matchedComponentTarget.nodeKey])}
                    className="text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    {t('downtime.selectMatchedOnly')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedKeys([])}
                  className="text-[var(--text-secondary)] hover:underline cursor-pointer"
                >
                  {t('common.none')}
                </button>
                <span className="text-[var(--text-secondary)] pl-2 border-l border-[var(--border-color)]">
                  {t('downtime.notifyPreview')}:{' '}
                  {preview.ownerCoordination.notificationsEnabled
                    ? `${Math.max(
                        0,
                        preview.ownerCoordination.willNotifyCount -
                          (preview.ownerCoordination.stakeholdersEnabled && !notifyStakeholders
                            ? preview.ownerCoordination.stakeholdersEmails.length
                            : 0),
                      )} recipient(s)`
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
                          setSelectedKeys((prev) =>
                            e.target.checked
                              ? [...prev, tgt.nodeKey]
                              : prev.filter((k) => k !== tgt.nodeKey),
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
                            ? `Centreon: ${tgt.hostName} (${tgt.centreonTargetType})`
                            : 'Unmonitored'}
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

        {/* Manual Centreon Hosts Picker (monitored hosts only, works with or without an environment) */}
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
              type="search"
              value={manualHostSearch}
              onChange={(e) => setManualHostSearch(e.target.value)}
              placeholder={t('downtime.manualHostsPlaceholder')}
              className="input-field w-full pl-8 text-xs"
            />
          </div>

          {debouncedHostSearch.length > 0 && (
            <div className="border border-[var(--border-color)] rounded-lg bg-[var(--bg-surface)] max-h-48 overflow-y-auto divide-y divide-[var(--border-color)]">
              {centreonHostsQuery.isFetching ? (
                <div className="p-3 text-xs text-[var(--text-secondary)]">
                  {t('common.loading')}
                </div>
              ) : hostCandidates.length === 0 ? (
                <div className="p-3 text-xs text-[var(--text-secondary)]">
                  No matching monitored Centreon hosts
                </div>
              ) : (
                hostCandidates.map((h) => (
                  <button
                    key={h.hostId}
                    type="button"
                    onClick={() => {
                      setExtraHosts((prev) => [...prev, h]);
                      setManualHostSearch('');
                    }}
                    className="w-full px-3 py-2 text-left text-xs hover:bg-[var(--bg-subtle)] flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{h.hostName}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {[h.hostAddress, h.hostAlias].filter(Boolean).join(' · ') || '—'} ·{' '}
                        {h.serviceCount} svc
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
                    onClick={() =>
                      setExtraHosts((prev) => prev.filter((item) => item.hostId !== h.hostId))
                    }
                    className="text-[var(--text-secondary)] hover:text-red-600 cursor-pointer"
                    aria-label={`Remove ${h.hostName}`}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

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
              Cross-team/read-only safeguard active: clicking Apply Downtime will require confirming
              coordination with the IT Owner (
              <strong>{preview.ownerCoordination.resolvedItOwnerName ?? 'N/A'}</strong>).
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

      {/* History table */}
      <section className="surface-card p-5 space-y-3">
        <h2 className="text-base font-semibold">{t('downtime.historyTitle')}</h2>
        <div
          tabIndex={0}
          role="region"
          aria-label={t('downtime.historyTitle')}
          className="overflow-x-auto border border-[var(--border-color)] rounded-lg"
        >
          <table className="w-full text-xs text-left">
            <thead className="bg-[var(--bg-subtle)] uppercase text-[var(--text-secondary)]">
              <tr>
                <th className="px-3 py-2">Environment</th>
                <th className="px-3 py-2">CHG / Mode</th>
                <th className="px-3 py-2">Actor</th>
                <th className="px-3 py-2">Safeguard</th>
                <th className="px-3 py-2">Notifications</th>
                <th className="px-3 py-2">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {(historyQuery.data ?? []).map((h) => (
                <tr key={h.id}>
                  <th className="px-3 py-2 font-medium">{h.environmentName}</th>
                  <td className="px-3 py-2">{h.chgNumber ?? h.mode}</td>
                  <td className="px-3 py-2">{h.actorEmail}</td>
                  <td className="px-3 py-2">{h.safeguardConfirmed ? 'Confirmed' : 'N/A'}</td>
                  <td className="px-3 py-2">{h.notificationStatus}</td>
                  <td className="px-3 py-2">{new Date(h.createdAt).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Mandatory App Owner Coordination Safeguard Modal */}
      <ModalDialog
        open={safeguardOpen}
        onClose={() => setSafeguardOpen(false)}
        title={t('downtime.safeguardTitle')}
      >
        <div className="space-y-4">
          <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/40 text-xs flex gap-2">
            <ShieldAlert size={18} className="text-amber-600 shrink-0" />
            <p>{t('downtime.safeguardBody')}</p>
          </div>

          <div className="bg-[var(--bg-subtle)] p-3 rounded-lg text-xs space-y-1.5">
            <div>
              <strong>{t('downtime.itOwner')}:</strong>{' '}
              {preview?.ownerCoordination.resolvedItOwnerName ?? '—'}{' '}
              {preview?.ownerCoordination.resolvedItOwnerEmail
                ? `<${preview.ownerCoordination.resolvedItOwnerEmail}>`
                : ''}
              {preview?.ownerCoordination.resolvedFromLevel &&
                preview.ownerCoordination.resolvedFromLevel !== 'none' && (
                  <span className="ml-1 text-[10px] text-[var(--text-secondary)]">
                    ({preview.ownerCoordination.resolvedFromLevel} ·{' '}
                    {preview.ownerCoordination.resolvedFromField})
                  </span>
                )}
            </div>
            {(preview?.ownerCoordination.teamManagers ?? []).length > 0 && (
              <div>
                <strong>{t('downtime.teamManagers')}:</strong>{' '}
                {preview?.ownerCoordination.teamManagers.map((m) => m.email).join(', ')}
              </div>
            )}
          </div>

          <label className="flex items-start gap-2.5 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={safeguardChecked}
              onChange={(e) => setSafeguardChecked(e.target.checked)}
              className="mt-0.5"
            />
            <span>{t('downtime.safeguardCheckbox')}</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              autoFocus
              onClick={() => setSafeguardOpen(false)}
              className="btn-secondary text-sm cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={!safeguardChecked || executeMutation.isPending}
              onClick={() => executeMutation.mutate(true)}
              className="btn-primary text-sm cursor-pointer"
            >
              {t('common.confirm')}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
