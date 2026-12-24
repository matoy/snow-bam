import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DbSnapshotConfigSchema } from '@snow-bam/shared';
import { requireGlobalAdmin } from '../../security/auth.js';
import { updateDbSnapshotConfig } from '../../services/settings.service.js';
import {
  createDatabaseSnapshot,
  deleteDatabaseSnapshot,
  exportDatabaseBackupGzip,
  getDatabaseSnapshotGzipBuffer,
  getDatabaseSnapshotPayload,
  importDatabaseBackup,
  listDatabaseSnapshots,
  parseDatabaseBackupInput,
  previewDatabaseBackup,
} from '../../services/backup.service.js';
import {
  getSchedulerStatus,
  rescheduleBackgroundSchedulers,
} from '../../services/scheduler.service.js';
import { recordAudit } from '../../services/audit.service.js';

export const CreateSnapshotSchema = z.object({
  label: z.string().max(120).optional(),
  includeSecrets: z.boolean().optional(),
});

export async function adminDatabaseRoutes(app: FastifyInstance): Promise<void> {
  // Database Snapshot Settings
  app.put('/api/v1/admin/settings/db-snapshots', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = DbSnapshotConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid snapshot settings', issues: parsed.error.issues });
    }
    const updated = await updateDbSnapshotConfig(parsed.data, admin.id);
    await rescheduleBackgroundSchedulers();
    await recordAudit({
      actor: admin,
      action: 'settings.db_snapshots_updated',
      targetType: 'settings',
      targetId: 'db_snapshots',
      metadata: updated,
    });
    return { dbSnapshots: updated, scheduler: getSchedulerStatus() };
  });

  // Database Export / Import / Dry-Run Preview & Stored Snapshots
  app.get('/api/v1/admin/db/export', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const includeSecrets = (req.query as { includeSecrets?: string }).includeSecrets === 'true';
    const { buffer, rowCounts } = await exportDatabaseBackupGzip(includeSecrets);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    await recordAudit({
      actor: admin,
      action: 'db.exported',
      targetType: 'database',
      metadata: { includeSecrets, rowCounts, compressedBytes: buffer.length },
    });
    return reply
      .header('Content-Type', 'application/gzip')
      .header('Content-Disposition', `attachment; filename="snow-bam-backup-${stamp}.json.gz"`)
      .send(buffer);
  });

  app.post(
    '/api/v1/admin/db/import/preview',
    {
      bodyLimit: 50 * 1024 * 1024,
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      try {
        const parsedBody = await parseDatabaseBackupInput(req.body);
        return await previewDatabaseBackup(parsedBody, admin);
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Backup preview failed' });
      }
    },
  );

  app.post(
    '/api/v1/admin/db/import',
    {
      bodyLimit: 50 * 1024 * 1024,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      try {
        const parsedBody = await parseDatabaseBackupInput(req.body);
        const result = await importDatabaseBackup(parsedBody, admin);
        await recordAudit({
          actor: admin,
          action: 'db.imported',
          targetType: 'database',
          metadata: result,
        });
        return { ok: true, ...result };
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Database import failed' });
      }
    },
  );

  app.get('/api/v1/admin/db/snapshots', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    return listDatabaseSnapshots();
  });

  app.post('/api/v1/admin/db/snapshots', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const parsed = CreateSnapshotSchema.safeParse(req.body ?? {});
    const snap = await createDatabaseSnapshot({
      label: parsed.success ? parsed.data.label : undefined,
      trigger: 'manual',
      includeSecrets: parsed.success ? parsed.data.includeSecrets : undefined,
      actorEmail: admin.email,
    });
    await recordAudit({
      actor: admin,
      action: 'db.snapshot_created',
      targetType: 'db_snapshot',
      targetId: snap.id,
      metadata: {
        label: snap.label,
        includeSecrets: snap.includeSecrets,
        sizeBytes: snap.sizeBytes,
      },
    });
    return reply.code(201).send(snap);
  });

  app.get('/api/v1/admin/db/snapshots/:id/download', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { id } = req.params as { id: string };
    const parsedId = z.string().uuid().safeParse(id);
    if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
    const data = await getDatabaseSnapshotGzipBuffer(parsedId.data);
    if (!data) return reply.code(404).send({ error: 'Snapshot not found' });
    return reply
      .header('Content-Type', 'application/gzip')
      .header(
        'Content-Disposition',
        `attachment; filename="snow-bam-snapshot-${parsedId.data.slice(0, 8)}.json.gz"`,
      )
      .send(data.buffer);
  });

  app.get(
    '/api/v1/admin/db/snapshots/:id/preview',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      const { id } = req.params as { id: string };
      const parsedId = z.string().uuid().safeParse(id);
      if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
      try {
        const data = await getDatabaseSnapshotPayload(parsedId.data);
        if (!data) return reply.code(404).send({ error: 'Snapshot not found' });
        return await previewDatabaseBackup(data.backup, admin);
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Snapshot preview failed' });
      }
    },
  );

  app.post(
    '/api/v1/admin/db/snapshots/:id/restore',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const admin = requireGlobalAdmin(req, reply);
      if (!admin) return;
      const { id } = req.params as { id: string };
      const parsedId = z.string().uuid().safeParse(id);
      if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
      try {
        const data = await getDatabaseSnapshotPayload(parsedId.data);
        if (!data) return reply.code(404).send({ error: 'Snapshot not found' });
        const result = await importDatabaseBackup(data.backup, admin);
        await recordAudit({
          actor: admin,
          action: 'db.snapshot_restored',
          targetType: 'db_snapshot',
          targetId: parsedId.data,
          metadata: { label: data.label, ...result },
        });
        return { ok: true, ...result };
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Snapshot restore failed' });
      }
    },
  );

  app.delete('/api/v1/admin/db/snapshots/:id', async (req, reply) => {
    const admin = requireGlobalAdmin(req, reply);
    if (!admin) return;
    const { id } = req.params as { id: string };
    const parsedId = z.string().uuid().safeParse(id);
    if (!parsedId.success) return reply.code(400).send({ error: 'Invalid snapshot ID' });
    const ok = await deleteDatabaseSnapshot(parsedId.data);
    if (!ok) return reply.code(404).send({ error: 'Snapshot not found' });
    await recordAudit({
      actor: admin,
      action: 'db.snapshot_deleted',
      targetType: 'db_snapshot',
      targetId: parsedId.data,
    });
    return { ok: true };
  });
}
