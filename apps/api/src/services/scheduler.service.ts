import {
  getCentreonConfig,
  getConnectorMode,
  getDbSnapshotConfig,
  getServiceNowConfig,
} from './settings.service.js';
import { hasActiveSyncRun, runAutoCentreonSync, runAutoServiceNowSync } from './sync.service.js';
import { createDatabaseSnapshot } from './backup.service.js';
import { pruneExpiredAuthState } from '../security/auth.js';

export interface SchedulerJobStatus {
  enabled: boolean;
  intervalValue: number;
  intervalUnit: 'minutes' | 'seconds' | 'hours';
  running: boolean;
  lastRunAt: string | null;
  lastStatus: 'never' | 'succeeded' | 'failed' | 'skipped';
  lastError: string | null;
  nextRunAt: string | null;
}

export interface SchedulerStatusSnapshot {
  serviceNow: SchedulerJobStatus;
  centreon: SchedulerJobStatus;
  dbSnapshots: SchedulerJobStatus;
}

interface LoggerLike {
  info: (obj: Record<string, unknown> | string, msg?: string) => void;
  warn: (obj: Record<string, unknown> | string, msg?: string) => void;
}

interface JobRuntime {
  timer: NodeJS.Timeout | null;
  running: boolean;
  enabled: boolean;
  intervalValue: number;
  lastRunAt: string | null;
  lastStatus: SchedulerJobStatus['lastStatus'];
  lastError: string | null;
  nextRunAt: string | null;
  generation: number;
}

const snowState: JobRuntime = {
  timer: null,
  running: false,
  enabled: true,
  intervalValue: 240,
  lastRunAt: null,
  lastStatus: 'never',
  lastError: null,
  nextRunAt: null,
  generation: 0,
};

const centreonState: JobRuntime = {
  timer: null,
  running: false,
  enabled: true,
  intervalValue: 300,
  lastRunAt: null,
  lastStatus: 'never',
  lastError: null,
  nextRunAt: null,
  generation: 0,
};

const snapshotState: JobRuntime = {
  timer: null,
  running: false,
  enabled: false,
  intervalValue: 24,
  lastRunAt: null,
  lastStatus: 'never',
  lastError: null,
  nextRunAt: null,
  generation: 0,
};

let activeLogger: LoggerLike | null = null;
let stopped = false;
let authPruneTimer: NodeJS.Timeout | null = null;

function clearAuthPruneTimer() {
  if (authPruneTimer) {
    clearInterval(authPruneTimer);
    authPruneTimer = null;
  }
}

async function runAuthPruneTick(): Promise<void> {
  if (stopped) return;
  try {
    const pruned = await pruneExpiredAuthState();
    if (pruned.deletedSessions > 0 || pruned.deletedOidcStates > 0) {
      activeLogger?.info(pruned, 'Pruned expired auth sessions and OIDC states');
    }
  } catch (err) {
    activeLogger?.warn({ err }, 'Failed to prune expired auth state');
  }
}

function clearTimer(state: JobRuntime) {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
}

async function scheduleServiceNow(expectedGen: number): Promise<void> {
  if (stopped || snowState.generation !== expectedGen) return;
  clearTimer(snowState);

  try {
    const cfg = await getServiceNowConfig();
    if (stopped || snowState.generation !== expectedGen) return;

    snowState.enabled = cfg.autoSyncEnabled;
    snowState.intervalValue = Math.max(5, cfg.catalogSyncIntervalMinutes);

    if (!cfg.autoSyncEnabled) {
      snowState.nextRunAt = null;
      return;
    }

    const intervalMs = snowState.intervalValue * 60 * 1000;
    snowState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();

    snowState.timer = setTimeout(async () => {
      if (stopped || snowState.generation !== expectedGen) return;
      await executeServiceNowTick();
      void scheduleServiceNow(expectedGen);
    }, intervalMs);
  } catch (err) {
    activeLogger?.warn({ err }, 'Failed to schedule ServiceNow auto-sync; retrying in 60s');
    snowState.nextRunAt = new Date(Date.now() + 60_000).toISOString();
    snowState.timer = setTimeout(() => void scheduleServiceNow(expectedGen), 60_000);
  }
}

async function executeServiceNowTick(): Promise<void> {
  if (snowState.running) {
    snowState.lastStatus = 'skipped';
    snowState.lastError = 'Previous ServiceNow sync is still running';
    return;
  }

  const mode = await getConnectorMode();
  const cfg = await getServiceNowConfig();
  if (mode === 'live' && !cfg.instanceUrl.trim()) {
    snowState.lastStatus = 'skipped';
    snowState.lastError = 'Live ServiceNow instance URL is not configured';
    snowState.lastRunAt = new Date().toISOString();
    return;
  }

  const overlap = await hasActiveSyncRun(['full', 'auto_servicenow']);
  if (overlap) {
    snowState.lastStatus = 'skipped';
    snowState.lastError = 'Another ServiceNow sync is currently active';
    snowState.lastRunAt = new Date().toISOString();
    return;
  }

  snowState.running = true;
  try {
    await runAutoServiceNowSync();
    snowState.lastRunAt = new Date().toISOString();
    snowState.lastStatus = 'succeeded';
    snowState.lastError = null;
  } catch (err) {
    snowState.lastRunAt = new Date().toISOString();
    snowState.lastStatus = 'failed';
    snowState.lastError = err instanceof Error ? err.message : 'ServiceNow auto-sync failed';
    activeLogger?.warn({ err }, 'Background ServiceNow auto-sync failed');
  } finally {
    snowState.running = false;
  }
}

async function scheduleCentreon(expectedGen: number): Promise<void> {
  if (stopped || centreonState.generation !== expectedGen) return;
  clearTimer(centreonState);

  try {
    const cfg = await getCentreonConfig();
    if (stopped || centreonState.generation !== expectedGen) return;

    centreonState.enabled = cfg.autoSyncEnabled;
    centreonState.intervalValue = Math.max(15, cfg.pollingIntervalSeconds);

    if (!cfg.autoSyncEnabled) {
      centreonState.nextRunAt = null;
      return;
    }

    const intervalMs = centreonState.intervalValue * 1000;
    centreonState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();

    centreonState.timer = setTimeout(async () => {
      if (stopped || centreonState.generation !== expectedGen) return;
      await executeCentreonTick();
      void scheduleCentreon(expectedGen);
    }, intervalMs);
  } catch (err) {
    activeLogger?.warn({ err }, 'Failed to schedule Centreon auto-polling; retrying in 60s');
    centreonState.nextRunAt = new Date(Date.now() + 60_000).toISOString();
    centreonState.timer = setTimeout(() => void scheduleCentreon(expectedGen), 60_000);
  }
}

async function executeCentreonTick(): Promise<void> {
  if (centreonState.running) {
    centreonState.lastStatus = 'skipped';
    centreonState.lastError = 'Previous Centreon polling is still running';
    return;
  }

  const mode = await getConnectorMode();
  const cfg = await getCentreonConfig();
  if (mode === 'live' && !cfg.baseUrl.trim()) {
    centreonState.lastStatus = 'skipped';
    centreonState.lastError = 'Live Centreon base URL is not configured';
    centreonState.lastRunAt = new Date().toISOString();
    return;
  }

  const overlap = await hasActiveSyncRun(['full', 'auto_centreon']);
  if (overlap) {
    centreonState.lastStatus = 'skipped';
    centreonState.lastError = 'Another Centreon sync is currently active';
    centreonState.lastRunAt = new Date().toISOString();
    return;
  }

  centreonState.running = true;
  try {
    await runAutoCentreonSync();
    centreonState.lastRunAt = new Date().toISOString();
    centreonState.lastStatus = 'succeeded';
    centreonState.lastError = null;
  } catch (err) {
    centreonState.lastRunAt = new Date().toISOString();
    centreonState.lastStatus = 'failed';
    centreonState.lastError = err instanceof Error ? err.message : 'Centreon auto-polling failed';
    activeLogger?.warn({ err }, 'Background Centreon polling failed');
  } finally {
    centreonState.running = false;
  }
}

async function scheduleSnapshots(expectedGen: number): Promise<void> {
  if (stopped || snapshotState.generation !== expectedGen) return;
  clearTimer(snapshotState);

  try {
    const cfg = await getDbSnapshotConfig();
    if (stopped || snapshotState.generation !== expectedGen) return;

    snapshotState.enabled = cfg.enabled;
    snapshotState.intervalValue = Math.max(1, cfg.intervalHours);

    if (!cfg.enabled) {
      snapshotState.nextRunAt = null;
      return;
    }

    const intervalMs = snapshotState.intervalValue * 3600 * 1000;
    snapshotState.nextRunAt = new Date(Date.now() + intervalMs).toISOString();

    snapshotState.timer = setTimeout(async () => {
      if (stopped || snapshotState.generation !== expectedGen) return;
      if (!snapshotState.running) {
        snapshotState.running = true;
        try {
          await createDatabaseSnapshot({ trigger: 'scheduled' });
          snapshotState.lastRunAt = new Date().toISOString();
          snapshotState.lastStatus = 'succeeded';
          snapshotState.lastError = null;
        } catch (err) {
          snapshotState.lastRunAt = new Date().toISOString();
          snapshotState.lastStatus = 'failed';
          snapshotState.lastError = err instanceof Error ? err.message : 'Snapshot failed';
          activeLogger?.warn({ err }, 'Scheduled database snapshot failed');
        } finally {
          snapshotState.running = false;
        }
      }
      void scheduleSnapshots(expectedGen);
    }, intervalMs);
  } catch (err) {
    activeLogger?.warn({ err }, 'Failed to schedule DB snapshots; retrying in 60s');
    snapshotState.nextRunAt = new Date(Date.now() + 60_000).toISOString();
    snapshotState.timer = setTimeout(() => void scheduleSnapshots(expectedGen), 60_000);
  }
}

export async function startBackgroundSchedulers(logger?: LoggerLike): Promise<void> {
  activeLogger = logger ?? null;
  stopped = false;
  clearAuthPruneTimer();
  authPruneTimer = setInterval(() => void runAuthPruneTick(), 60 * 60 * 1000);
  authPruneTimer.unref?.();
  await rescheduleBackgroundSchedulers();
}

export async function rescheduleBackgroundSchedulers(): Promise<void> {
  if (stopped) return;
  snowState.generation += 1;
  centreonState.generation += 1;
  snapshotState.generation += 1;
  clearTimer(snowState);
  clearTimer(centreonState);
  clearTimer(snapshotState);
  await Promise.all([
    scheduleServiceNow(snowState.generation),
    scheduleCentreon(centreonState.generation),
    scheduleSnapshots(snapshotState.generation),
  ]);
}

export function stopBackgroundSchedulers(): void {
  stopped = true;
  snowState.generation += 1;
  centreonState.generation += 1;
  snapshotState.generation += 1;
  clearTimer(snowState);
  clearTimer(centreonState);
  clearTimer(snapshotState);
  clearAuthPruneTimer();
}

export function getSchedulerStatus(): SchedulerStatusSnapshot {
  return {
    serviceNow: {
      enabled: snowState.enabled,
      intervalValue: snowState.intervalValue,
      intervalUnit: 'minutes',
      running: snowState.running,
      lastRunAt: snowState.lastRunAt,
      lastStatus: snowState.lastStatus,
      lastError: snowState.lastError,
      nextRunAt: snowState.nextRunAt,
    },
    centreon: {
      enabled: centreonState.enabled,
      intervalValue: centreonState.intervalValue,
      intervalUnit: 'seconds',
      running: centreonState.running,
      lastRunAt: centreonState.lastRunAt,
      lastStatus: centreonState.lastStatus,
      lastError: centreonState.lastError,
      nextRunAt: centreonState.nextRunAt,
    },
    dbSnapshots: {
      enabled: snapshotState.enabled,
      intervalValue: snapshotState.intervalValue,
      intervalUnit: 'hours',
      running: snapshotState.running,
      lastRunAt: snapshotState.lastRunAt,
      lastStatus: snapshotState.lastStatus,
      lastError: snapshotState.lastError,
      nextRunAt: snapshotState.nextRunAt,
    },
  };
}
