import type { FastifyInstance } from 'fastify';
import { and, eq, inArray } from 'drizzle-orm';
import {
  canEditApp,
  canReadApp,
  extractDeviceType,
  extractSnowFieldDisplay,
  inferIconKey,
  resolveEffectiveCmdbSchema,
  rollupApplicationHealth,
  type AppScope,
  type ApplicationDetail,
  type DataInterfaceFlow,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import {
  cmdbItems,
  cmdbRelations,
  domainApplications,
  domains,
  teamApplications,
  teams,
} from '../../db/schema.js';
import { requireAuth } from '../../security/auth.js';
import { getServiceNowConfig } from '../../services/settings.service.js';
import { computeEnvironmentsHealthBatch } from '../../services/diagram.service.js';
import { syncApplicationGraph, syncCentreonCache } from '../../services/sync.service.js';
import { getSnowConnector } from '../../connectors/factory.js';
import { buildEnvironmentCards, normalizeCriticalityValue } from './helpers.js';

export async function applicationsDetailRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/applications/:id', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const db = getDb();
    const snowCfg = await getServiceNowConfig();
    const [row] = await db.select().from(cmdbItems).where(eq(cmdbItems.id, id)).limit(1);
    if (!row || row.kind !== 'business_app') {
      return reply.code(404).send({ error: 'Application not found' });
    }

    const [domAppRows, teamAppRows, domainRows, teamRows] = await Promise.all([
      db.select().from(domainApplications).where(eq(domainApplications.appItemId, row.id)),
      db.select().from(teamApplications).where(eq(teamApplications.appItemId, row.id)),
      db.select().from(domains),
      db.select().from(teams),
    ]);
    const teamById = new Map(teamRows.map((t) => [t.id, t]));
    const domainById = new Map(domainRows.map((d) => [d.id, d]));

    const assignedDomainIds = domAppRows.map((r) => r.domainId);
    const assignedTeamIds = teamAppRows.map((r) => r.teamId);
    const teamDomainIds = assignedTeamIds
      .map((tid) => teamById.get(tid)?.domainId)
      .filter((x): x is string => Boolean(x));

    const scope: AppScope = {
      domainIds: assignedDomainIds,
      teamIds: assignedTeamIds,
      teamDomainIds,
    };

    if (!canReadApp(user, scope)) {
      return reply.code(403).send({ error: 'Access denied to this business application' });
    }

    const schema = resolveEffectiveCmdbSchema(snowCfg);
    const appToEnvTypes = Array.from(
      new Set(
        schema.relations
          .filter((r) => r.enabled && r.role === 'app_to_environment')
          .map((r) => r.relationType)
          .filter(Boolean),
      ),
    );
    const envRels =
      appToEnvTypes.length > 0
        ? await db
            .select()
            .from(cmdbRelations)
            .where(
              and(
                eq(cmdbRelations.parentSysId, row.sysId),
                inArray(cmdbRelations.relationType, appToEnvTypes),
              ),
            )
        : [];
    const envSysIds = envRels.map((r) => r.childSysId);
    const envRows =
      envSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, envSysIds))
        : [];

    const isFallback = envRows.length === 0;
    const evalRows = isFallback ? [row] : envRows;
    const healthByEnvId = await computeEnvironmentsHealthBatch(evalRows);
    const environments = buildEnvironmentCards(evalRows, healthByEnvId, isFallback);

    const diTypes = Array.from(
      new Set(
        schema.relations
          .filter((r) => r.enabled && r.role === 'data_interface')
          .map((r) => r.relationType)
          .filter(Boolean),
      ),
    );
    const diRels =
      diTypes.length > 0
        ? await db.select().from(cmdbRelations).where(inArray(cmdbRelations.relationType, diTypes))
        : [];
    const appDiRels = diRels.filter(
      (r) => r.parentSysId === row.sysId || r.childSysId === row.sysId,
    );
    const diSysIds = Array.from(
      new Set(appDiRels.map((r) => (r.parentSysId === row.sysId ? r.childSysId : r.parentSysId))),
    );
    const diItems =
      diSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, diSysIds))
        : [];
    const diBySysId = new Map(diItems.map((i) => [i.sysId, i]));

    const allCounterpartSysIds = Array.from(
      new Set(
        diRels
          .filter((r) => diSysIds.includes(r.parentSysId) || diSysIds.includes(r.childSysId))
          .flatMap((r) => [r.parentSysId, r.childSysId])
          .filter((sid) => sid !== row.sysId && !diSysIds.includes(sid)),
      ),
    );
    const counterpartRows =
      allCounterpartSysIds.length > 0
        ? await db.select().from(cmdbItems).where(inArray(cmdbItems.sysId, allCounterpartSysIds))
        : [];
    const cpBySysId = new Map(counterpartRows.map((c) => [c.sysId, c]));

    const dataInterfaces: DataInterfaceFlow[] = [];
    for (const rel of appDiRels) {
      const isInbound = rel.parentSysId === row.sysId;
      const diSysId = isInbound ? rel.childSysId : rel.parentSysId;
      const diItem = diBySysId.get(diSysId);
      if (!diItem) continue;

      const cpRel = diRels.find(
        (r) =>
          r !== rel &&
          (r.parentSysId === diSysId || r.childSysId === diSysId) &&
          r.parentSysId !== row.sysId &&
          r.childSysId !== row.sysId,
      );
      const cpSysId = cpRel
        ? cpRel.parentSysId === diSysId
          ? cpRel.childSysId
          : cpRel.parentSysId
        : null;
      const cp = cpSysId ? cpBySysId.get(cpSysId) : undefined;

      dataInterfaces.push({
        sysId: diItem.sysId,
        name: diItem.name,
        direction: isInbound ? 'inbound' : 'outbound',
        counterpartAppSysId: cp?.sysId ?? null,
        counterpartAppName: cp?.name ?? null,
        description: diItem.description,
        snowDeepLink: diItem.snowDeepLink,
      });
    }

    const detailAttrs = (row.attributes as Record<string, unknown>) ?? {};
    const detail: ApplicationDetail = {
      id: row.id,
      sysId: row.sysId,
      name: row.name,
      description: row.description,
      itDomain: row.itDomain,
      businessCriticality: normalizeCriticalityValue(row.businessCriticality),
      operationalStatus: row.operationalStatus,
      ownedBy: row.ownedBy,
      ownedByEmail: row.ownedByEmail,
      itApplicationOwner:
        row.itApplicationOwner?.trim() ||
        extractSnowFieldDisplay(detailAttrs.it_application_owner) ||
        null,
      managedByGroup:
        row.managedByGroup?.trim() || extractSnowFieldDisplay(detailAttrs.managed_by_group) || null,
      supportGroup: row.supportGroup,
      snowDeepLink: row.snowDeepLink,
      healthStatus: rollupApplicationHealth(environments.map((e) => e.healthStatus)),
      inDowntime: environments.some((e) => e.inDowntime),
      acknowledged: environments.some((e) => e.acknowledged),
      degraded: environments.some((e) => e.degraded),
      environments,
      assignedDomains: assignedDomainIds
        .map((did) => domainById.get(did))
        .filter((d): d is (typeof domainRows)[number] => Boolean(d))
        .map((d) => ({ id: d.id, name: d.name })),
      assignedTeams: assignedTeamIds
        .map((tid) => teamById.get(tid))
        .filter((t): t is (typeof teamRows)[number] => Boolean(t))
        .map((t) => ({ id: t.id, name: t.name, domainId: t.domainId })),
      canEdit: canEditApp(user, scope),
      lastSyncedAt: row.lastSyncedAt.toISOString(),
      dataInterfaces,
      attributes: detailAttrs,
    };

    return detail;
  });

  app.post('/api/v1/applications/:id/sync', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { id } = req.params as { id: string };

    const db = getDb();
    const [row] = await db.select().from(cmdbItems).where(eq(cmdbItems.id, id)).limit(1);
    if (!row || row.kind !== 'business_app') {
      return reply.code(404).send({ error: 'Application not found' });
    }

    const [domAppRows, teamAppRows, teamRows] = await Promise.all([
      db.select().from(domainApplications).where(eq(domainApplications.appItemId, row.id)),
      db.select().from(teamApplications).where(eq(teamApplications.appItemId, row.id)),
      db.select().from(teams),
    ]);
    const teamById = new Map(teamRows.map((t) => [t.id, t]));
    const scope: AppScope = {
      domainIds: domAppRows.map((r) => r.domainId),
      teamIds: teamAppRows.map((r) => r.teamId),
      teamDomainIds: teamAppRows
        .map((r) => teamById.get(r.teamId)?.domainId)
        .filter((x): x is string => Boolean(x)),
    };
    if (!canReadApp(user, scope)) return reply.code(403).send({ error: 'Access denied' });

    const [snowRes, centreonCount] = await Promise.all([
      syncApplicationGraph(row.sysId),
      syncCentreonCache(),
    ]);
    return { ok: true, itemCount: snowRes.itemCount, centreonCount };
  });

  app.get('/api/v1/cmdb/search', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const q = ((req.query as { q?: string }).q ?? '').trim();
    const snow = await getSnowConnector();
    const items = await snow.searchCIs(q, 25);
    return items.map((i) => ({
      ...i,
      inferredIcon: inferIconKey({
        sysClassName: i.sysClassName,
        category: i.category,
        deviceType: extractDeviceType(i.attributes),
        manufacturer: i.manufacturer,
        name: i.name,
        os: i.os,
        isStack: Boolean(i.attributes.is_stack),
      }),
    }));
  });
}
