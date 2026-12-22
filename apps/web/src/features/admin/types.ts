import type {
  CentreonConfig,
  ChangePolicyConfig,
  ConnectorMode,
  DbSnapshotConfig,
  MaskedSecret,
  NotificationConfig,
  OidcConfig,
  ServiceNowConfig,
  UiBrandingConfig,
} from '@snow-bam/shared';

export interface AdminSettingsResponse {
  connectorMode: ConnectorMode;
  serviceNow: {
    config: ServiceNowConfig;
    secrets: { password: MaskedSecret; clientSecret: MaskedSecret };
  };
  centreon: {
    config: CentreonConfig;
    secrets: { password: MaskedSecret; apiToken: MaskedSecret };
  };
  oidc: {
    config: OidcConfig;
    redirectUri: string;
    secrets: { clientSecret: MaskedSecret };
  };
  notifications: {
    config: NotificationConfig;
    secrets: {
      smtpPassword: MaskedSecret;
      graphClientSecret: MaskedSecret;
      webhookToken: MaskedSecret;
    };
  };
  changePolicy: ChangePolicyConfig;
  uiBranding: UiBrandingConfig;
  dbSnapshots: DbSnapshotConfig;
}

export interface AuditLogRow {
  id: string;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  createdAt: string;
}

export interface AdminSystemResponse {
  buildInfo: {
    version: string;
    gitSha: string;
    buildDate: string;
    nodeVersion: string;
    startedAt: string;
    uptimeSeconds: number;
  };
  connectorMode: ConnectorMode;
  scheduler: {
    serviceNow: {
      enabled: boolean;
      intervalValue: number;
      intervalUnit: 'minutes';
      running: boolean;
      lastRunAt: string | null;
      lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
      lastError: string | null;
      nextRunAt: string | null;
    };
    centreon: {
      enabled: boolean;
      intervalValue: number;
      intervalUnit: 'seconds';
      running: boolean;
      lastRunAt: string | null;
      lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
      lastError: string | null;
      nextRunAt: string | null;
    };
    dbSnapshots: {
      enabled: boolean;
      intervalValue: number;
      intervalUnit: 'hours';
      running: boolean;
      lastRunAt: string | null;
      lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
      lastError: string | null;
      nextRunAt: string | null;
    };
  };
}

export type TabKey =
  'mode' | 'snow' | 'centreon' | 'oidc' | 'notifications' | 'appearance' | 'database' | 'audit';

export function formatUptime(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}
