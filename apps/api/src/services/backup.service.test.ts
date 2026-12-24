import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import { eq, inArray } from 'drizzle-orm';
import { resetEnvCache } from '../config.js';
import { closeDb, getDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';
import { auditLogs, notifications, users } from '../db/schema.js';
import {
  MAX_BACKUP_DECOMPRESSED_BYTES,
  computeBackupChecksum,
  createDatabaseSnapshot,
  deleteDatabaseSnapshot,
  exportDatabaseBackup,
  exportDatabaseBackupGzip,
  getDatabaseSnapshotGzipBuffer,
  getDatabaseSnapshotPayload,
  importDatabaseBackup,
  listDatabaseSnapshots,
  parseDatabaseBackupInput,
  previewDatabaseBackup,
  type DatabaseBackupTables,
} from './backup.service.js';

const gzipAsync = promisify(zlib.gzip);

function emptyTables(): DatabaseBackupTables {
  return {
    users: [],
    app_settings: [],
    domains: [],
    domain_memberships: [],
    teams: [],
    team_memberships: [],
    cmdb_items: [],
    cmdb_relations: [],
    domain_applications: [],
    team_applications: [],
    environment_diagrams: [],
    diagram_redundancy_groups: [],
    diagram_nodes: [],
    component_centreon_bindings: [],
    diagram_edges: [],
    diagram_annotations: [],
    downtime_executions: [],
  };
}

describe('backup.service unit checks', () => {
  it('computes deterministic SHA-256 checksums', () => {
    const t = emptyTables();
    const a = computeBackupChecksum(t);
    const b = computeBackupChecksum(t);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    t.domains.push({ id: 'd1', name: 'Digital' });
    expect(computeBackupChecksum(t)).not.toBe(a);
  });

  it('parses raw JSON buffer and gzip buffer asynchronously', async () => {
    const sample = { hello: 'world', count: 42 };
    const rawBuf = Buffer.from(JSON.stringify(sample), 'utf8');
    expect(await parseDatabaseBackupInput(rawBuf)).toEqual(sample);

    const gzBuf = await gzipAsync(rawBuf);
    expect(await parseDatabaseBackupInput(gzBuf)).toEqual(sample);

    expect(await parseDatabaseBackupInput(sample)).toEqual(sample);
  });

  it('rejects oversized gzip payloads (zip-bomb guard)', async () => {
    // 101 MiB of zeros compresses down to ~100 KiB — fast test for maxOutputLength guard
    const huge = Buffer.alloc(MAX_BACKUP_DECOMPRESSED_BYTES + 1024 * 1024, 0x20);
    const gz = await gzipAsync(huge);
    await expect(parseDatabaseBackupInput(gz)).rejects.toThrow();
  });
});

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)('backup.service PostgreSQL roundtrip & integrity', () => {
  let actor: AuthUser;
  let createdSyntheticAdmin = false;

  beforeAll(async () => {
    process.env.APP_ENCRYPTION_KEY =
      process.env.APP_ENCRYPTION_KEY ??
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    process.env.SESSION_SECRET =
      process.env.SESSION_SECRET ?? 'backup-db-test-session-secret-min-32-chars!!';
    process.env.APP_BASE_URL = 'http://localhost:8080';
    resetEnvCache();
    await runMigrations();

    const db = getDb();
    let [admin] = await db.select().from(users).limit(1);
    if (!admin) {
      [admin] = await db
        .insert(users)
        .values({
          email: 'backup-admin@example.com',
          displayName: 'Backup Admin',
          status: 'ACTIVE',
          globalRole: 'GLOBAL_ADMIN',
          isLocalAccount: true,
        })
        .returning();
      createdSyntheticAdmin = true;
    }
    actor = {
      id: admin!.id,
      email: admin!.email,
      displayName: admin!.displayName,
      status: 'ACTIVE',
      globalRole: 'GLOBAL_ADMIN',
      isLocalAccount: admin!.isLocalAccount,
      oidcBound: false,
      locale: 'en',
      theme: 'light',
      domainMemberships: [],
      teamMemberships: [],
    };
  });

  afterAll(async () => {
    if (createdSyntheticAdmin) {
      await getDb().delete(users).where(eq(users.id, actor.id));
    }
    await closeDb();
  });

  it('rejects invalid schema and SHA-256 checksum mismatches before touching DB', async () => {
    await expect(importDatabaseBackup({ format: 'wrong' }, actor)).rejects.toThrow(
      /Invalid backup format/i,
    );

    const backup = await exportDatabaseBackup(false);
    const tampered = {
      ...backup,
      tables: {
        ...backup.tables,
        domains: [...backup.tables.domains, { id: 'evil', name: 'Tampered' }],
      },
    };
    await expect(importDatabaseBackup(tampered, actor)).rejects.toThrow(/SHA-256 checksum/i);
  });

  it('creates, lists, downloads, parses, and deletes compressed snapshots', async () => {
    const snap = await createDatabaseSnapshot({
      label: 'Unit test snapshot',
      trigger: 'manual',
      includeSecrets: true,
      actorEmail: actor.email,
    });
    expect(snap.id).toBeTruthy();
    expect(snap.sizeBytes).toBeGreaterThan(0);

    const list = await listDatabaseSnapshots();
    expect(list.some((s) => s.id === snap.id)).toBe(true);

    const gz = await getDatabaseSnapshotGzipBuffer(snap.id);
    expect(gz?.label).toBe('Unit test snapshot');
    expect(gz?.buffer[0]).toBe(0x1f);
    expect(gz?.buffer[1]).toBe(0x8b);

    const payload = await getDatabaseSnapshotPayload(snap.id);
    expect(payload?.backup.format).toBe('snow-bam-backup');
    expect(payload?.backup.checksumSha256).toMatch(/^[0-9a-f]{64}$/);

    expect(await deleteDatabaseSnapshot(snap.id)).toBe(true);
    expect(await deleteDatabaseSnapshot(snap.id)).toBe(false);
  });

  it('exports gzip with checksum, restores v1 legacy backup (no checksum), and rolls back on duplicate PK', async () => {
    const fullExport = await exportDatabaseBackupGzip(true);
    expect(fullExport.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
    const decoded = (await parseDatabaseBackupInput(fullExport.buffer)) as Record<string, unknown>;

    // Legacy v1 without checksumSha256 must still succeed
    const legacy = { ...decoded };
    delete legacy.checksumSha256;
    const restored = await importDatabaseBackup(legacy, actor);
    expect(restored.safetySnapshotId).toBeTruthy();

    // Duplicate user PK inside backup must fail & roll back atomically (leaving existing DB intact)
    const beforeUsers = await getDb().select().from(users).where(eq(users.id, actor.id));
    expect(beforeUsers).toHaveLength(1);

    const badTables = {
      ...(decoded.tables as DatabaseBackupTables),
      users: [beforeUsers[0]!, beforeUsers[0]!],
    };
    const badBackup = {
      ...decoded,
      checksumSha256: computeBackupChecksum(badTables),
      tables: badTables,
    };
    await expect(importDatabaseBackup(badBackup, actor)).rejects.toThrow();

    const afterUsers = await getDb().select().from(users).where(eq(users.id, actor.id));
    expect(afterUsers).toHaveLength(1);

    if (restored.safetySnapshotId) {
      await deleteDatabaseSnapshot(restored.safetySnapshotId);
    }
  });

  it('merges audit entries and restores notifications without losing existing history', async () => {
    const db = getDb();
    const entry = (action: string) => ({
      actorUserId: actor.id,
      actorEmail: actor.email,
      action,
      targetType: 'test',
    });
    const [exported, deletedLater] = await db
      .insert(auditLogs)
      .values([entry('backup.test.exported'), entry('backup.test.deleted_later')])
      .returning();
    const [notification] = await db
      .insert(notifications)
      .values({ recipientUserId: actor.id, title: 'Backup test', body: 'Body' })
      .returning();
    const backup = JSON.parse(JSON.stringify(await exportDatabaseBackup(true))) as Awaited<
      ReturnType<typeof exportDatabaseBackup>
    >;

    await db.delete(auditLogs).where(eq(auditLogs.id, deletedLater!.id));
    await db.delete(notifications).where(eq(notifications.id, notification!.id));
    const [newer] = await db.insert(auditLogs).values(entry('backup.test.newer')).returning();

    const preview = await previewDatabaseBackup(backup, actor);
    expect(preview.tables.find((t) => t.table === 'audit_logs')?.delta).toBe(1);

    const restored = await importDatabaseBackup(backup, actor);
    expect(restored.rowCounts.audit_logs).toBe(1);

    const ids = [exported!.id, deletedLater!.id, newer!.id];
    const audits = await db.select().from(auditLogs).where(inArray(auditLogs.id, ids));
    expect(audits).toHaveLength(3);
    expect(audits.every((a) => a.actorUserId === actor.id)).toBe(true);
    expect(
      await db.select().from(notifications).where(eq(notifications.id, notification!.id)),
    ).toHaveLength(1);

    // Backups made before these tables existed keep a valid checksum and leave history untouched
    const olderTables = { ...backup.tables };
    delete olderTables.audit_logs;
    delete olderTables.notifications;
    const olderRestore = await importDatabaseBackup(
      { ...backup, tables: olderTables, checksumSha256: computeBackupChecksum(olderTables) },
      actor,
    );
    expect(await db.select().from(auditLogs).where(inArray(auditLogs.id, ids))).toHaveLength(3);

    await db.delete(auditLogs).where(inArray(auditLogs.id, ids));
    for (const id of [restored.safetySnapshotId, olderRestore.safetySnapshotId]) {
      if (id) await deleteDatabaseSnapshot(id);
    }
  });

  it('computes dry-run restore preview with deltas and warnings', async () => {
    const backup = await exportDatabaseBackup(false);
    const preview = await previewDatabaseBackup(backup, actor);
    expect(preview.checksumVerified).toBe(true);
    expect(preview.includeSecrets).toBe(false);
    expect(preview.warnings.some((w) => w.code === 'secrets_excluded')).toBe(true);
    expect(preview.tables.length).toBeGreaterThanOrEqual(15);

    const userRow = preview.tables.find((t) => t.table === 'users');
    expect(userRow).toBeDefined();
    expect(userRow!.delta).toBe(0);

    // Backup missing acting admin triggers admin_preserved warning
    const noUsersTables: DatabaseBackupTables = { ...backup.tables, users: [] };
    const noUsersBackup = {
      ...backup,
      tables: noUsersTables,
      checksumSha256: computeBackupChecksum(noUsersTables),
    };
    const previewNoAdmin = await previewDatabaseBackup(noUsersBackup, actor);
    expect(previewNoAdmin.warnings.some((w) => w.code === 'admin_preserved')).toBe(true);
  });
});
