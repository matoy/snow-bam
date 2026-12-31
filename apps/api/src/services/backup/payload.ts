import crypto from 'node:crypto';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { getTableColumns } from 'drizzle-orm';
import { z } from 'zod';
import {
  appSettings,
  auditLogs,
  cmdbItems,
  cmdbRelations,
  componentCentreonBindings,
  diagramAnnotations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  domainApplications,
  domainMemberships,
  domains,
  downtimeExecutions,
  environmentDiagrams,
  notifications,
  teamApplications,
  teamMemberships,
  teams,
  users,
} from '../../db/schema.js';

export const gzipAsync = promisify(zlib.gzip);
export const gunzipAsync = promisify(zlib.gunzip);

export const MAX_BACKUP_DECOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MiB zip-bomb guard

export class BackupValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BackupValidationError';
  }
}

export class SafetySnapshotError extends Error {
  readonly statusCode = 503;
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SafetySnapshotError';
  }
}

export class BackupConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'BackupConflictError';
  }
}

const TableRowsSchema = z.array(z.record(z.string(), z.unknown()));

export const DatabaseBackupTablesSchema = z.object({
  users: TableRowsSchema,
  app_settings: TableRowsSchema,
  domains: TableRowsSchema,
  domain_memberships: TableRowsSchema,
  teams: TableRowsSchema,
  team_memberships: TableRowsSchema,
  cmdb_items: TableRowsSchema,
  cmdb_relations: TableRowsSchema,
  domain_applications: TableRowsSchema,
  team_applications: TableRowsSchema,
  environment_diagrams: TableRowsSchema,
  diagram_redundancy_groups: TableRowsSchema,
  diagram_nodes: TableRowsSchema,
  component_centreon_bindings: TableRowsSchema,
  diagram_edges: TableRowsSchema,
  diagram_annotations: TableRowsSchema,
  downtime_executions: TableRowsSchema,
  // Absent from backups made before these tables were included. Do not default them here:
  // the checksum covers the parsed tables exactly as they were exported.
  audit_logs: TableRowsSchema.optional(),
  notifications: TableRowsSchema.optional(),
});

export const DatabaseBackupPayloadSchema = z.object({
  format: z.literal('snow-bam-backup'),
  version: z.literal(1),
  exportedAt: z.string().min(1),
  includeSecrets: z.boolean(),
  checksumSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  rowCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
  tables: DatabaseBackupTablesSchema,
});

export type DatabaseBackupTables = z.infer<typeof DatabaseBackupTablesSchema>;

export interface DatabaseBackupPayload {
  format: 'snow-bam-backup';
  version: 1;
  exportedAt: string;
  includeSecrets: boolean;
  checksumSha256: string;
  rowCounts: Record<string, number>;
  tables: DatabaseBackupTables;
}

export type ValidatedBackupPayload = z.infer<typeof DatabaseBackupPayloadSchema>;

export interface DatabaseBackupTableDiff {
  table: keyof DatabaseBackupTables;
  currentRows: number;
  backupRows: number;
  delta: number;
}

export interface DatabaseBackupPreviewWarning {
  code: 'secrets_excluded' | 'admin_preserved' | 'cmdb_drop';
  message: string;
}

export interface DatabaseBackupPreview {
  schemaVersion: 1;
  exportedAt: string;
  includeSecrets: boolean;
  checksumVerified: boolean;
  tables: DatabaseBackupTableDiff[];
  warnings: DatabaseBackupPreviewWarning[];
}

export interface SnapshotSummary {
  id: string;
  label: string;
  trigger: string;
  includeSecrets: boolean;
  sizeBytes: number;
  rowCounts: Record<string, number>;
  createdByEmail: string | null;
  createdAt: string;
}

const BACKUP_DRIZZLE_TABLES = [
  users,
  appSettings,
  domains,
  domainMemberships,
  teams,
  teamMemberships,
  cmdbItems,
  cmdbRelations,
  domainApplications,
  teamApplications,
  environmentDiagrams,
  diagramRedundancyGroups,
  diagramNodes,
  componentCentreonBindings,
  diagramEdges,
  diagramAnnotations,
  downtimeExecutions,
  auditLogs,
  notifications,
] as const;

const TIMESTAMP_KEYS: ReadonlySet<string> = (() => {
  const keys = new Set<string>();
  for (const table of BACKUP_DRIZZLE_TABLES) {
    const cols = getTableColumns(table);
    for (const [propKey, col] of Object.entries(cols)) {
      if (col.dataType === 'date') {
        keys.add(propKey);
      }
    }
  }
  return keys;
})();

export function getBackupTimestampKeys(): ReadonlySet<string> {
  return TIMESTAMP_KEYS;
}

export function reviveDates<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const key of Object.keys(out)) {
    const val = out[key];
    if (TIMESTAMP_KEYS.has(key) && typeof val === 'string') {
      const parsed = new Date(val);
      if (!Number.isNaN(parsed.getTime())) out[key] = parsed;
    }
  }
  return out as T;
}

export function computeBackupChecksum(tables: DatabaseBackupTables): string {
  return crypto.createHash('sha256').update(JSON.stringify(tables), 'utf8').digest('hex');
}

export function validateBackupOrThrow(raw: unknown): ValidatedBackupPayload {
  const parsed = DatabaseBackupPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const where = firstIssue ? ` (${firstIssue.path.join('.')}: ${firstIssue.message})` : '';
    throw new BackupValidationError(`Invalid backup format (expected snow-bam-backup v1)${where}.`);
  }
  if (parsed.data.checksumSha256) {
    const actual = computeBackupChecksum(parsed.data.tables);
    if (actual !== parsed.data.checksumSha256) {
      throw new BackupValidationError('Backup integrity check failed (SHA-256 checksum mismatch).');
    }
  }
  return parsed.data;
}

export async function parseDatabaseBackupInput(raw: unknown): Promise<unknown> {
  if (Buffer.isBuffer(raw)) {
    const isGzip = raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b;
    let textBuf: Buffer;
    try {
      textBuf = isGzip
        ? await gunzipAsync(raw, { maxOutputLength: MAX_BACKUP_DECOMPRESSED_BYTES })
        : raw;
    } catch (err) {
      throw new BackupValidationError(
        err instanceof Error
          ? `Invalid compressed backup: ${err.message}`
          : 'Invalid compressed backup.',
        { cause: err },
      );
    }
    if (textBuf.length > MAX_BACKUP_DECOMPRESSED_BYTES) {
      throw new BackupValidationError('Backup payload exceeds maximum allowed size (100 MiB).');
    }
    try {
      return JSON.parse(textBuf.toString('utf8')) as unknown;
    } catch (err) {
      throw new BackupValidationError('Backup payload is not valid JSON.', { cause: err });
    }
  }
  return raw;
}
