import { eq } from 'drizzle-orm';
import { extractSnowFieldDisplay } from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { cmdbItems, teamApplications, users } from '../../db/schema.js';

export async function findOrPreprovisionUser(emailRaw: string, displayName?: string) {
  const email = emailRaw.trim().toLowerCase();
  const db = getDb();
  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing) {
    if (existing.status === 'DISABLED') {
      throw Object.assign(
        new Error('This user account is disabled. Reactivate it in Governance before adding them.'),
        { statusCode: 400 },
      );
    }
    return existing;
  }

  const [created] = await db
    .insert(users)
    .values({
      email,
      displayName: displayName?.trim() || email.split('@')[0] || email,
      status: 'INVITED',
      isLocalAccount: false,
    })
    .returning();
  if (!created) throw new Error('Failed to pre-provision user');
  return created;
}

export function normalizeManagedByGroupFilters(
  filters?: string[] | null,
  legacySingle?: string | null,
): string[] {
  const candidates: string[] = [];
  if (Array.isArray(filters)) candidates.push(...filters);
  if (legacySingle && legacySingle.trim()) candidates.push(legacySingle);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function getTeamManagedByGroupFilters(team: {
  snowManagedByGroupFilters?: string[] | null;
  snowManagedByGroupFilter?: string | null;
}): string[] {
  const arr = Array.isArray(team.snowManagedByGroupFilters) ? team.snowManagedByGroupFilters : [];
  if (arr.length > 0) return normalizeManagedByGroupFilters(arr);
  return normalizeManagedByGroupFilters([], team.snowManagedByGroupFilter);
}

export async function assignAppsMatchingManagedByGroups(
  teamId: string,
  filterValues: string[],
): Promise<{ matchedCount: number; addedCount: number }> {
  const normalized = normalizeManagedByGroupFilters(filterValues);
  if (normalized.length === 0) return { matchedCount: 0, addedCount: 0 };
  const needleSet = new Set(normalized.map((v) => v.toLowerCase()));
  const db = getDb();
  const apps = await db
    .select({
      id: cmdbItems.id,
      operationalStatus: cmdbItems.operationalStatus,
      managedByGroup: cmdbItems.managedByGroup,
      attributes: cmdbItems.attributes,
    })
    .from(cmdbItems)
    .where(eq(cmdbItems.kind, 'business_app'));

  const matching = apps.filter((a) => {
    if (a.operationalStatus?.trim().toLowerCase() === 'retired') return false;
    const raw =
      a.managedByGroup ??
      extractSnowFieldDisplay((a.attributes as Record<string, unknown> | null)?.managed_by_group) ??
      '';
    return needleSet.has(raw.trim().toLowerCase());
  });

  let addedCount = 0;
  for (const appRow of matching) {
    const inserted = await db
      .insert(teamApplications)
      .values({ teamId, appItemId: appRow.id })
      .onConflictDoNothing()
      .returning({ appItemId: teamApplications.appItemId });
    if (inserted.length > 0) addedCount += 1;
  }
  return { matchedCount: matching.length, addedCount };
}
