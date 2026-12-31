import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import {
  canReadApp,
  extractSnowFieldDisplay,
  resolveEffectiveCmdbSchema,
  type AppScope,
  type AuthUser,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  cmdbItems,
  cmdbRelations,
  domainApplications,
  domains,
  teamApplications,
  teams,
} from '../db/schema.js';
import { getServiceNowConfig } from './settings.service.js';

// The catalogue/domains only read these attribute keys; projecting them avoids decoding full jsonb rows.
export const catalogItemColumns = {
  ...getTableColumns(cmdbItems),
  attributes: sql<
    (typeof cmdbItems.$inferSelect)['attributes']
  >`jsonb_strip_nulls(jsonb_build_object(
    'managed_by_group', ${cmdbItems.attributes}->'managed_by_group',
    'it_application_owner', ${cmdbItems.attributes}->'it_application_owner',
    'used_for', ${cmdbItems.attributes}->'used_for'
  ))`.as('attributes'),
};

/**
 * Resolves the ServiceNow `used_for` classification for an environment Business Service.
 * Returns `null` for fallback Business App entries without child Business Services.
 */
export function resolveEnvUsedFor(env: {
  kind: string;
  environmentName: string | null;
  attributes: unknown;
}): string | null {
  if (env.kind === 'business_app') return null;
  const fromAttr = extractSnowFieldDisplay(
    (env.attributes as Record<string, unknown> | null)?.used_for,
  );
  if (fromAttr) return fromAttr;
  const trimmed = env.environmentName?.trim();
  return trimmed || null;
}

export function hasGlobalApplicationRead(user: AuthUser): boolean {
  return (
    user.status === 'ACTIVE' &&
    (user.globalRole === 'GLOBAL_ADMIN' ||
      user.globalRole === 'GLOBAL_EDITOR' ||
      user.globalRole === 'GLOBAL_READER')
  );
}

export interface ScopedApplicationEntry {
  row: typeof cmdbItems.$inferSelect;
  assignedDomainIds: string[];
  assignedTeamIds: string[];
  teamDomainIds: string[];
  scope: AppScope;
  envItems: Array<typeof cmdbItems.$inferSelect>;
  isFallbackAppEnv: boolean;
}

export interface ScopedApplicationContext {
  snowCfg: Awaited<ReturnType<typeof getServiceNowConfig>>;
  domainRows: Array<typeof domains.$inferSelect>;
  teamRows: Array<typeof teams.$inferSelect>;
  domainById: Map<string, typeof domains.$inferSelect>;
  teamById: Map<string, typeof teams.$inferSelect>;
  readableApps: ScopedApplicationEntry[];
}

/**
 * Loads business applications, their governance assignments, and child environments
 * filtered directly in PostgreSQL according to the caller's RBAC scope.
 */
export async function loadScopedApplicationContext(
  user: AuthUser,
): Promise<ScopedApplicationContext> {
  const db = getDb();
  const snowCfg = await getServiceNowConfig();
  const schema = resolveEffectiveCmdbSchema(snowCfg);
  const appToEnvTypes = Array.from(
    new Set(
      schema.relations
        .filter((r) => r.enabled && r.role === 'app_to_environment')
        .map((r) => r.relationType)
        .filter(Boolean),
    ),
  );

  const isGlobal = hasGlobalApplicationRead(user);
  const [domainRows, teamRows] = await Promise.all([
    db.select().from(domains).orderBy(asc(domains.name)),
    db.select().from(teams).orderBy(asc(teams.name)),
  ]);
  const domainById = new Map(domainRows.map((d) => [d.id, d]));
  const teamById = new Map(teamRows.map((t) => [t.id, t]));

  let allowedAppIds: string[] | null = null;
  if (!isGlobal) {
    if (user.status !== 'ACTIVE') {
      return { snowCfg, domainRows, teamRows, domainById, teamById, readableApps: [] };
    }
    const userDomainIds = Array.from(new Set(user.domainMemberships.map((m) => m.domainId)));
    const domainTeamIds = teamRows
      .filter((t) => userDomainIds.includes(t.domainId))
      .map((t) => t.id);
    const userTeamIds = Array.from(
      new Set([...user.teamMemberships.map((m) => m.teamId), ...domainTeamIds]),
    );

    const [scopedDomApps, scopedTeamApps] = await Promise.all([
      userDomainIds.length > 0
        ? db
            .select({ appItemId: domainApplications.appItemId })
            .from(domainApplications)
            .where(inArray(domainApplications.domainId, userDomainIds))
        : Promise.resolve([]),
      userTeamIds.length > 0
        ? db
            .select({ appItemId: teamApplications.appItemId })
            .from(teamApplications)
            .where(inArray(teamApplications.teamId, userTeamIds))
        : Promise.resolve([]),
    ]);
    allowedAppIds = Array.from(
      new Set([
        ...scopedDomApps.map((r) => r.appItemId),
        ...scopedTeamApps.map((r) => r.appItemId),
      ]),
    );
    if (allowedAppIds.length === 0) {
      return { snowCfg, domainRows, teamRows, domainById, teamById, readableApps: [] };
    }
  }

  const appRows = await db
    .select(catalogItemColumns)
    .from(cmdbItems)
    .where(
      allowedAppIds !== null
        ? and(eq(cmdbItems.kind, 'business_app'), inArray(cmdbItems.id, allowedAppIds))
        : eq(cmdbItems.kind, 'business_app'),
    );

  const activeAppRows = appRows.filter(
    (r) => r.operationalStatus?.trim().toLowerCase() !== 'retired',
  );
  if (activeAppRows.length === 0) {
    return { snowCfg, domainRows, teamRows, domainById, teamById, readableApps: [] };
  }

  const activeAppIds = activeAppRows.map((r) => r.id);
  const activeAppSysIds = activeAppRows.map((r) => r.sysId);

  const [domAppRows, teamAppRows, envRels] = await Promise.all([
    db.select().from(domainApplications).where(inArray(domainApplications.appItemId, activeAppIds)),
    db.select().from(teamApplications).where(inArray(teamApplications.appItemId, activeAppIds)),
    appToEnvTypes.length > 0
      ? db
          .select()
          .from(cmdbRelations)
          .where(
            and(
              inArray(cmdbRelations.relationType, appToEnvTypes),
              inArray(cmdbRelations.parentSysId, activeAppSysIds),
            ),
          )
      : Promise.resolve([]),
  ]);

  const domIdsByApp = new Map<string, string[]>();
  for (const r of domAppRows) {
    const list = domIdsByApp.get(r.appItemId);
    if (list) list.push(r.domainId);
    else domIdsByApp.set(r.appItemId, [r.domainId]);
  }
  const teamIdsByApp = new Map<string, string[]>();
  for (const r of teamAppRows) {
    const list = teamIdsByApp.get(r.appItemId);
    if (list) list.push(r.teamId);
    else teamIdsByApp.set(r.appItemId, [r.teamId]);
  }
  const envSysIdsByApp = new Map<string, string[]>();
  for (const r of envRels) {
    const list = envSysIdsByApp.get(r.parentSysId);
    if (list) list.push(r.childSysId);
    else envSysIdsByApp.set(r.parentSysId, [r.childSysId]);
  }

  const envSysIds = Array.from(new Set(envRels.map((r) => r.childSysId)));
  const envItemRows =
    envSysIds.length > 0
      ? await db
          .select(catalogItemColumns)
          .from(cmdbItems)
          .where(inArray(cmdbItems.sysId, envSysIds))
      : [];
  const envBySysId = new Map(envItemRows.map((e) => [e.sysId, e]));

  const readableApps: ScopedApplicationEntry[] = [];
  for (const row of activeAppRows) {
    const assignedDomainIds = domIdsByApp.get(row.id) ?? [];
    const assignedTeamIds = teamIdsByApp.get(row.id) ?? [];
    const teamDomainIds = assignedTeamIds
      .map((tid) => teamById.get(tid)?.domainId)
      .filter((x): x is string => Boolean(x));

    const scope: AppScope = {
      domainIds: assignedDomainIds,
      teamIds: assignedTeamIds,
      teamDomainIds,
    };
    if (!canReadApp(user, scope)) continue;

    const childEnvSysIds = envSysIdsByApp.get(row.sysId) ?? [];
    const envItems = childEnvSysIds
      .map((sid) => envBySysId.get(sid))
      .filter(
        (e): e is typeof cmdbItems.$inferSelect =>
          Boolean(e) && e!.operationalStatus?.trim().toLowerCase() !== 'retired',
      );
    readableApps.push({
      row,
      assignedDomainIds,
      assignedTeamIds,
      teamDomainIds,
      scope,
      envItems,
      isFallbackAppEnv: envItems.length === 0,
    });
  }

  return { snowCfg, domainRows, teamRows, domainById, teamById, readableApps };
}

export function paginateList<T>(
  items: T[],
  page?: number,
  pageSize?: number,
): {
  items: T[];
  pagination?: { page: number; pageSize: number; total: number; totalPages: number };
} {
  if (page === undefined && pageSize === undefined) {
    return { items };
  }
  const effectivePageSize = Math.max(1, Math.min(200, pageSize ?? 50));
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / effectivePageSize));
  const effectivePage = Math.max(1, Math.min(page ?? 1, totalPages));
  const start = (effectivePage - 1) * effectivePageSize;
  return {
    items: items.slice(start, start + effectivePageSize),
    pagination: {
      page: effectivePage,
      pageSize: effectivePageSize,
      total,
      totalPages,
    },
  };
}
