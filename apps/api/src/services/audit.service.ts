import { getDb } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import type { AuthUser } from '@snow-bam/shared';

export interface AuditInput {
  actor?: AuthUser | null;
  actorEmail?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  const db = getDb();
  const impersonator = input.actor?.impersonatedBy ?? null;
  const actorUserId = impersonator ? impersonator.id : (input.actor?.id ?? null);
  const actorEmail = impersonator
    ? `${impersonator.email} (as ${input.actor?.email ?? 'unknown'})`
    : (input.actorEmail ?? input.actor?.email ?? 'system');
  const metadata: Record<string, unknown> = impersonator
    ? {
        ...(input.metadata ?? {}),
        impersonatedBy: impersonator.email,
        impersonatedAs: input.actor?.email ?? null,
      }
    : (input.metadata ?? {});

  await db.insert(auditLogs).values({
    actorUserId,
    actorEmail,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId ?? null,
    metadata,
  });
}
