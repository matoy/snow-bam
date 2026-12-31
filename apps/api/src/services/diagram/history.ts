import { and, count, desc, eq, inArray } from 'drizzle-orm';
import {
  DIAGRAM_HISTORY_ACTIONS,
  type DiagramHistoryAction,
  type DiagramHistoryResponse,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { auditLogs } from '../../db/schema.js';

export async function getDiagramHistory(
  envId: string,
  limit: number,
  offset: number,
): Promise<DiagramHistoryResponse> {
  const db = getDb();
  const whereClause = and(
    eq(auditLogs.targetType, 'environment'),
    eq(auditLogs.targetId, envId),
    inArray(auditLogs.action, [...DIAGRAM_HISTORY_ACTIONS]),
  );

  const [[totalRow], rows] = await Promise.all([
    db.select({ total: count() }).from(auditLogs).where(whereClause),
    db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        actorEmail: auditLogs.actorEmail,
        createdAt: auditLogs.createdAt,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(limit)
      .offset(offset),
  ]);

  const total = Number(totalRow?.total ?? 0);
  const entries = rows.map((row) => ({
    id: row.id,
    action: row.action as DiagramHistoryAction,
    actorEmail: row.actorEmail,
    createdAt: row.createdAt.toISOString(),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
  }));

  return {
    entries,
    total,
    hasMore: offset + entries.length < total,
  };
}
