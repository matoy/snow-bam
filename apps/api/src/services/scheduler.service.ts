import {
  getCentreonConfig,
  getConnectorMode,
  getDbSnapshotConfig,
  getServiceNowConfig,
} from './settings.service.js';
import {
  getLastSyncRunStart,
  hasActiveSyncRun,
  runAutoCentreonSync,
  runAutoServiceNowSync,
} from './sync.service.js';
import { createDatabaseSnapshot, getLastScheduledSnapshotDate } from './backup.service.js';
import { pruneExpiredAuthState } from '../security/auth.js';
import { pruneExpiredRateLimits } from '../security/rate-limit-store.js';
import { ADVISORY_LOCKS, withAdvisoryLock } from '../db/advisory-lock.js';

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

interface JobDefinition {
  name: string;
  lockKey: number;
  unitMs: number;
  loadSchedule: () => Promise<{ enabled: boolean; intervalValue: number }>;
  /** Returns why this run must be skipped, or null when it can proceed. */
  getSkipReason: () => Promise<string | null>;
  /** Start of the latest scheduled run, whichever instance performed it. */
  getLastRunStart: () => Promise<Date | null>;
  run: () => Promise<unknown>;
}

interface Job {
  definition: JobDefinition;
  status: SchedulerJobStatus;
  timer: NodeJS.Timeout | null;
  generation: number;
}

const RETRY_DELAY_MS = 60_000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
/** Tolerates timer jitter between instances without letting a run be repeated early. */
const DUE_RATIO = 0.9;

function createJob(
  definition: JobDefinition,
  defaults: Pick<SchedulerJobStatus, 'enabled' | 'intervalValue' | 'intervalUnit'>,
): Job {
  return {
    definition,
    status: {
      ...defaults,
      running: false,
      lastRunAt: null,
      lastStatus: 'never',
      lastError: null,
      nextRunAt: null,
    },
    timer: null,
    generation: 0,
  };
}

const jobs = {
  serviceNow: createJob(
    {
      name: 'ServiceNow auto-sync',
      lockKey: ADVISORY_LOCKS.serviceNowSync,
      unitMs: 60_000,
      loadSchedule: async () => {
        const cfg = await getServiceNowConfig();
        return {
          enabled: cfg.autoSyncEnabled,
          intervalValue: Math.max(5, cfg.catalogSyncIntervalMinutes),
        };
      },
      getSkipReason: async () => {
        const [mode, cfg] = await Promise.all([getConnectorMode(), getServiceNowConfig()]);
        if (mode === 'live' && !cfg.instanceUrl.trim()) {
          return 'Live ServiceNow instance URL is not configured';
        }
        return (await hasActiveSyncRun(['full', 'auto_servicenow']))
          ? 'Another ServiceNow sync is currently active'
          : null;
      },
      getLastRunStart: () => getLastSyncRunStart('auto_servicenow'),
      run: runAutoServiceNowSync,
    },
    { enabled: true, intervalValue: 240, intervalUnit: 'minutes' },
  ),
  centreon: createJob(
    {
      name: 'Centreon auto-polling',
      lockKey: ADVISORY_LOCKS.centreonSync,
      unitMs: 1_000,
      loadSchedule: async () => {
        const cfg = await getCentreonConfig();
        return {
          enabled: cfg.autoSyncEnabled,
          intervalValue: Math.max(15, cfg.pollingIntervalSeconds),
        };
      },
      getSkipReason: async () => {
        const [mode, cfg] = await Promise.all([getConnectorMode(), getCentreonConfig()]);
        if (mode === 'live' && !cfg.baseUrl.trim()) {
          return 'Live Centreon base URL is not configured';
        }
        return (await hasActiveSyncRun(['full', 'auto_centreon']))
          ? 'Another Centreon sync is currently active'
          : null;
      },
      getLastRunStart: () => getLastSyncRunStart('auto_centreon'),
      run: runAutoCentreonSync,
    },
    { enabled: true, intervalValue: 300, intervalUnit: 'seconds' },
  ),
  dbSnapshots: createJob(
    {
      name: 'Scheduled database snapshot',
      lockKey: ADVISORY_LOCKS.dbSnapshot,
      unitMs: 3_600_000,
      loadSchedule: async () => {
        const cfg = await getDbSnapshotConfig();
        return { enabled: cfg.enabled, intervalValue: Math.max(1, cfg.intervalHours) };
      },
      getSkipReason: async () => null,
      getLastRunStart: getLastScheduledSnapshotDate,
      run: () => createDatabaseSnapshot({ trigger: 'scheduled' }),
    },
    { enabled: false, intervalValue: 24, intervalUnit: 'hours' },
  ),
} satisfies Record<keyof SchedulerStatusSnapshot, Job>;

const allJobs: Job[] = Object.values(jobs);

let activeLogger: LoggerLike | null = null;
let stopped = false;
let pruneTimer: NodeJS.Timeout | null = null;

function clearPruneTimer(): void {
  if (pruneTimer) clearInterval(pruneTimer);
  pruneTimer = null;
}

function cancelTimer(job: Job): void {
  if (job.timer) clearTimeout(job.timer);
  job.timer = null;
}

async function runPruneTick(): Promise<void> {
  if (stopped) return;
  try {
    const [pruned] = await Promise.all([pruneExpiredAuthState(), pruneExpiredRateLimits()]);
    if (pruned.deletedSessions > 0 || pruned.deletedOidcStates > 0) {
      activeLogger?.info(pruned, 'Pruned expired auth sessions and OIDC states');
    }
  } catch (err) {
    activeLogger?.warn({ err }, 'Failed to prune expired auth state');
  }
}

function finish(
  job: Job,
  lastStatus: SchedulerJobStatus['lastStatus'],
  lastError: string | null,
): void {
  job.status.lastRunAt = new Date().toISOString();
  job.status.lastStatus = lastStatus;
  job.status.lastError = lastError;
}

/** Returns why another instance makes this run unnecessary, or null once the job has run. */
async function runUnlessDoneElsewhere(job: Job, intervalMs: number): Promise<string | null> {
  const { definition } = job;
  const outcome = await withAdvisoryLock(definition.lockKey, async () => {
    const lastStart = await definition.getLastRunStart();
    if (lastStart && Date.now() - lastStart.getTime() < intervalMs * DUE_RATIO) {
      return `Already run by another instance at ${lastStart.toISOString()}`;
    }
    await definition.run();
    return null;
  });
  return outcome.acquired ? outcome.result : 'Currently running on another instance';
}

async function executeJob(job: Job, intervalMs: number): Promise<void> {
  if (job.status.running) {
    job.status.lastStatus = 'skipped';
    job.status.lastError = `Previous ${job.definition.name} is still running`;
    return;
  }

  job.status.running = true;
  try {
    const skipReason =
      (await job.definition.getSkipReason()) ?? (await runUnlessDoneElsewhere(job, intervalMs));
    finish(job, skipReason ? 'skipped' : 'succeeded', skipReason);
  } catch (err) {
    finish(job, 'failed', err instanceof Error ? err.message : `${job.definition.name} failed`);
    activeLogger?.warn({ err }, `${job.definition.name} failed`);
  } finally {
    job.status.running = false;
  }
}

async function scheduleJob(job: Job, expectedGeneration: number): Promise<void> {
  const isStale = () => stopped || job.generation !== expectedGeneration;
  if (isStale()) return;
  cancelTimer(job);

  try {
    const { enabled, intervalValue } = await job.definition.loadSchedule();
    if (isStale()) return;
    job.status.enabled = enabled;
    job.status.intervalValue = intervalValue;
    if (!enabled) {
      job.status.nextRunAt = null;
      return;
    }

    const intervalMs = intervalValue * job.definition.unitMs;
    job.status.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    job.timer = setTimeout(() => {
      if (isStale()) return;
      void executeJob(job, intervalMs).then(() => scheduleJob(job, expectedGeneration));
    }, intervalMs);
  } catch (err) {
    if (isStale()) return;
    activeLogger?.warn({ err }, `Failed to schedule ${job.definition.name}; retrying in 60s`);
    job.status.nextRunAt = new Date(Date.now() + RETRY_DELAY_MS).toISOString();
    job.timer = setTimeout(() => void scheduleJob(job, expectedGeneration), RETRY_DELAY_MS);
  }
}

export async function startBackgroundSchedulers(logger?: LoggerLike): Promise<void> {
  activeLogger = logger ?? null;
  stopped = false;
  clearPruneTimer();
  pruneTimer = setInterval(() => void runPruneTick(), PRUNE_INTERVAL_MS);
  pruneTimer.unref();
  await rescheduleBackgroundSchedulers();
}

export async function rescheduleBackgroundSchedulers(): Promise<void> {
  if (stopped) return;
  await Promise.all(
    allJobs.map((job) => {
      job.generation += 1;
      cancelTimer(job);
      return scheduleJob(job, job.generation);
    }),
  );
}

export function stopBackgroundSchedulers(): void {
  stopped = true;
  for (const job of allJobs) {
    job.generation += 1;
    cancelTimer(job);
  }
  clearPruneTimer();
}

export function getSchedulerStatus(): SchedulerStatusSnapshot {
  return {
    serviceNow: { ...jobs.serviceNow.status },
    centreon: { ...jobs.centreon.status },
    dbSnapshots: { ...jobs.dbSnapshots.status },
  };
}
