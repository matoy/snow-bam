export interface SnapshotRow {
  id: string;
  label: string;
  trigger: string;
  includeSecrets: boolean;
  sizeBytes: number;
  rowCounts: Record<string, number>;
  createdByEmail: string | null;
  createdAt: string;
}

export interface BackupPreviewData {
  schemaVersion: number;
  exportedAt: string;
  includeSecrets: boolean;
  checksumVerified: boolean;
  tables: Array<{ table: string; currentRows: number; backupRows: number; delta: number }>;
  warnings: Array<{ code: string; message: string }>;
}

export type PendingImport =
  | { name: string; kind: 'gzip'; bytes: Uint8Array<ArrayBuffer> }
  | { name: string; kind: 'json'; payload: unknown };
