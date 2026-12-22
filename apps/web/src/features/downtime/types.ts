import type { DowntimePreviewResponse, UpcomingChangeItem } from '@snow-bam/shared';

export interface EnvOption {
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

export interface CentreonHostOption {
  hostId: number;
  hostName: string;
  hostAlias: string | null;
  hostAddress: string | null;
  hostStatus: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' | 'UNMONITORED';
  inDowntime: boolean;
  serviceCount: number;
}

export interface UpcomingChangesResponse {
  changes: UpcomingChangeItem[];
  error: string | null;
  requireApprovedChg: boolean;
}

export interface DowntimeHistoryItem {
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

export function toDatetimeLocal(iso: string | null | undefined, fallbackOffsetHours = 0): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + fallbackOffsetHours * 3600 * 1000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatWindow(startIso: string | null, endIso: string | null): string {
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

export function computeDefaultSelectedKeys(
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

export function formatEnvOption(env: EnvOption): string {
  return env.targetKind === 'business_app'
    ? `${env.name}${env.monitoredCount != null ? ` (${env.monitoredCount})` : ''}`
    : `${env.businessAppName ? `${env.businessAppName} — ` : ''}${env.name}`;
}
