import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  CentreonBindingModeSchema,
  CentreonCheckTargetSchema,
  DiagramMonitoringOverridesSchema,
  IconKeySchema,
  LB_SERVICE_CLASS,
  canEditApp,
  canReadApp,
  type DiagramMonitoringPreviewRow,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  cmdbItems,
  componentCentreonBindings,
  diagramNodes,
  environmentDiagrams,
} from '../db/schema.js';
import { requireAuth } from '../security/auth.js';
import {
  buildEnvironmentDiagram,
  getEnvironmentAppScope,
  invalidateHealthSummaryCache,
  renderCachedEnvironmentDiagramJson,
} from '../services/diagram.service.js';
import { SaveDiagramSchema, saveDiagram } from '../services/diagram-save.service.js';
import { getDiagramHistory } from '../services/diagram/history.js';
import { addThirdPartyCmdbCiToDiagram } from '../services/diagram/third-party.js';
import { refreshCentreonLiveForHosts } from '../services/sync.service.js';
import { getCentreonConnector } from '../connectors/factory.js';
import { recordAudit } from '../services/audit.service.js';

export const ThirdPartyCiSchema = z.object({ sysId: z.string().min(1) });

export const DiagramHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const ExternalComponentSchema = z.object({
  label: z.string().min(1).max(160),
  subtitle: z.string().max(160).optional(),
  description: z.string().max(500).optional(),
  customIconKey: IconKeySchema.default('external-system'),
});

export const CentreonBindingBodySchema = z
  .object({
    mode: CentreonBindingModeSchema,
    hostId: z.number().int().nullable().default(null),
    hostName: z.string().nullable().default(null),
    serviceIds: z.array(z.number().int()).default([]),
    serviceNames: z.array(z.string()).default([]),
    checkTargets: z.array(CentreonCheckTargetSchema).max(100).default([]),
  })
  .refine(
    ({ mode, hostId, serviceIds, checkTargets }) =>
      checkTargets.length === 0 ||
      (mode === 'services' &&
        hostId === null &&
        serviceIds.length === 0 &&
        new Set(checkTargets.map(({ hostId, serviceId }) => `${hostId}:${serviceId}`)).size ===
          checkTargets.length),
  );

/** Resolves the caller and environment, or sends the matching 401/403/404 and returns null. */
async function authorizeEnvironment(
  req: FastifyRequest,
  reply: FastifyReply,
  permission: 'read' | 'edit',
) {
  const user = requireAuth(req, reply);
  if (!user) return null;
  const { envId } = req.params as { envId: string };
  const resolved = await getEnvironmentAppScope(envId);
  if (!resolved) {
    await reply.code(404).send({ error: 'Environment not found' });
    return null;
  }
  const allowed = permission === 'edit' ? canEditApp : canReadApp;
  if (!allowed(user, resolved.scope)) {
    await reply.code(403).send({
      error:
        permission === 'edit'
          ? 'Edit permission required for this environment'
          : 'Access denied to this environment',
    });
    return null;
  }
  return { user, envId, scope: resolved.scope };
}

export async function diagramRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/environments/:envId/diagram/monitoring/preview', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId, user } = access;
    const parsed = DiagramMonitoringOverridesSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid monitoring overrides', issues: parsed.error.issues });
    }
    const preview = await buildEnvironmentDiagram(envId, user, {
      monitoringOverrides: parsed.data,
    });
    if (!preview) return reply.code(404).send({ error: 'Environment not found' });
    const poolNames = new Map(preview.redundancyGroups.map((group) => [group.id, group.name]));
    return preview.nodes
      .filter((node) => node.sysClassName === LB_SERVICE_CLASS)
      .map((node): DiagramMonitoringPreviewRow => ({
        nodeKey: node.nodeKey,
        label: node.label,
        lbMatch: node.health.lbMatch,
        mode: node.binding.mode,
        target:
          node.health.lbMatch?.target ??
          node.health.hostName ??
          (node.health.services.length
            ? node.health.services
                .map((service) => `${service.hostName}: ${service.name}`)
                .join(', ')
            : null),
        status: node.health.status,
        poolName: (() => {
          const names = node.redundancyGroupIds
            .map((id) => poolNames.get(id))
            .filter((name): name is string => Boolean(name));
          return names.length > 0 ? names.join(', ') : null;
        })(),
      }));
  });

  app.get('/api/v1/environments/:envId/diagram/history', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId } = access;

    const parsed = DiagramHistoryQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid history query parameters', issues: parsed.error.issues });
    }

    return getDiagramHistory(envId, parsed.data.limit, parsed.data.offset);
  });

  app.get('/api/v1/environments/:envId/diagram', async (req, reply) => {
    const query = req.query as { previewReset?: string; resetCentreonBindings?: string };
    const previewReset = query.previewReset === 'true' || query.previewReset === '1';
    const resetCentreonBindings =
      query.resetCentreonBindings === 'true' || query.resetCentreonBindings === '1';
    const access = await authorizeEnvironment(req, reply, 'read');
    if (!access) return;
    const { envId, user, scope } = access;
    if (previewReset && !canEditApp(user, scope)) {
      return reply.code(403).send({ error: 'Edit permission required for this environment' });
    }

    if (!previewReset) {
      const json = await renderCachedEnvironmentDiagramJson(envId, user, scope);
      if (json === null) return reply.code(404).send({ error: 'Environment not found' });
      return reply.type('application/json; charset=utf-8').send(json);
    }
    return buildEnvironmentDiagram(envId, user, {
      ignoreSavedCustomizations: true,
      resetCentreonBindings,
    });
  });

  app.put('/api/v1/environments/:envId/diagram', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId, user } = access;

    const parsed = SaveDiagramSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid diagram payload', issues: parsed.error.issues });
    }

    await saveDiagram(envId, user.id, parsed.data);

    await recordAudit({
      actor: user,
      action: 'diagram.saved',
      targetType: 'environment',
      targetId: envId,
      metadata: {
        nodeCount: parsed.data.nodes.length,
        annotationCount: parsed.data.annotations.length,
        groupCount: parsed.data.redundancyGroups.length,
        wasReset: parsed.data.wasReset,
        resetCentreonBindings: parsed.data.resetCentreonBindings,
        monitoringOverridesUpdated: parsed.data.monitoringOverrides !== undefined,
      },
    });

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Add a third-party CMDB CI (not linked via CMDB relations) onto the diagram
  app.post('/api/v1/environments/:envId/diagram/third-party-ci', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId, user } = access;

    const parsed = ThirdPartyCiSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid sysId' });

    const added = await addThirdPartyCmdbCiToDiagram(envId, parsed.data.sysId);
    if (!added) return reply.code(404).send({ error: 'CI not found in ServiceNow' });

    await recordAudit({
      actor: user,
      action: 'diagram.third_party_added',
      targetType: 'environment',
      targetId: envId,
      metadata: {
        sysId: added.sysId,
        label: added.label,
        sysClassName: added.sysClassName,
        kind: added.kind,
        importedChildrenCount: added.importedChildrenCount,
      },
    });

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Add an external (non-CMDB) component onto the diagram
  app.post('/api/v1/environments/:envId/diagram/external', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId, user } = access;

    const parsed = ExternalComponentSchema.safeParse(req.body);
    if (!parsed.success)
      return reply.code(400).send({ error: 'Invalid external component payload' });

    const nodeKey = `ext-${crypto.randomUUID().slice(0, 8)}`;
    const db = getDb();
    await db.insert(diagramNodes).values({
      environmentItemId: envId,
      nodeKey,
      source: 'external',
      cmdbItemId: null,
      label: parsed.data.label.trim(),
      subtitle: parsed.data.subtitle?.trim() ?? 'External',
      description: parsed.data.description?.trim() ?? null,
      customIconKey: parsed.data.customIconKey,
      impact: 'critical',
      positionX: 160,
      positionY: 120,
      isSharedOrNetwork: true,
    });

    await recordAudit({
      actor: user,
      action: 'diagram.external_added',
      targetType: 'environment',
      targetId: envId,
      metadata: {
        nodeKey,
        label: parsed.data.label.trim(),
        subtitle: parsed.data.subtitle?.trim() ?? 'External',
        customIconKey: parsed.data.customIconKey,
      },
    });

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Update manual Centreon binding for a specific component node
  app.put('/api/v1/environments/:envId/diagram/nodes/:nodeKey/binding', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId, user } = access;
    const { nodeKey } = req.params as { nodeKey: string };

    const parsed = CentreonBindingBodySchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid Centreon binding' });

    const db = getDb();
    await db
      .insert(componentCentreonBindings)
      .values({
        environmentItemId: envId,
        nodeKey,
        mode: parsed.data.mode,
        hostId: parsed.data.hostId,
        hostName: parsed.data.hostName,
        serviceIds: parsed.data.serviceIds,
        serviceNames: parsed.data.serviceNames,
        checkTargets: parsed.data.checkTargets,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [componentCentreonBindings.environmentItemId, componentCentreonBindings.nodeKey],
        set: {
          mode: parsed.data.mode,
          hostId: parsed.data.hostId,
          hostName: parsed.data.hostName,
          serviceIds: parsed.data.serviceIds,
          serviceNames: parsed.data.serviceNames,
          checkTargets: parsed.data.checkTargets,
          updatedAt: new Date(),
        },
      });

    const hostIds = parsed.data.hostId
      ? [parsed.data.hostId]
      : [...new Set(parsed.data.checkTargets.map(({ hostId }) => hostId))];
    if (hostIds.length > 0) await refreshCentreonLiveForHosts(hostIds);

    const [nodeRow] = await db
      .select({ label: diagramNodes.label })
      .from(diagramNodes)
      .where(and(eq(diagramNodes.environmentItemId, envId), eq(diagramNodes.nodeKey, nodeKey)))
      .limit(1);
    let resolvedLabel = nodeRow?.label ?? null;
    if (!resolvedLabel) {
      const [cmdbRow] = await db
        .select({ name: cmdbItems.name })
        .from(cmdbItems)
        .where(eq(cmdbItems.sysId, nodeKey))
        .limit(1);
      resolvedLabel = cmdbRow?.name ?? nodeKey;
    }

    await recordAudit({
      actor: user,
      action: 'diagram.binding_updated',
      targetType: 'environment',
      targetId: envId,
      metadata: {
        nodeKey,
        label: resolvedLabel,
        mode: parsed.data.mode,
        hostName: parsed.data.hostName,
        serviceCount:
          parsed.data.checkTargets.length > 0
            ? parsed.data.checkTargets.length
            : parsed.data.serviceIds.length,
      },
    });

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Live Centreon refresh strictly for the objects displayed in this environment
  app.post('/api/v1/environments/:envId/diagram/refresh-centreon', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'read');
    if (!access) return;
    const { envId, user } = access;

    const current = await buildEnvironmentDiagram(envId, user);
    const displayedHostIds = [
      ...new Set(
        (current?.nodes ?? []).flatMap(({ health, binding }) => [
          ...(health.hostId === null ? [] : [health.hostId]),
          ...health.services.map(({ hostId }) => hostId),
          ...(binding.checkTargets ?? []).map(({ hostId }) => hostId),
        ]),
      ),
    ];

    await refreshCentreonLiveForHosts(displayedHostIds);

    const db = getDb();
    await db
      .insert(environmentDiagrams)
      .values({ environmentItemId: envId, lastCentreonSyncAt: new Date() })
      .onConflictDoUpdate({
        target: environmentDiagrams.environmentItemId,
        set: { lastCentreonSyncAt: new Date() },
      });

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Search Centreon hosts/services for manual binding
  app.get('/api/v1/centreon/search', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const q = ((req.query as { q?: string }).q ?? '').trim();
    const centreon = await getCentreonConnector();
    return centreon.searchHosts(q, 25);
  });

  // Delete single manual node binding
  app.delete('/api/v1/environments/:envId/diagram/nodes/:nodeKey', async (req, reply) => {
    const access = await authorizeEnvironment(req, reply, 'edit');
    if (!access) return;
    const { envId, user } = access;
    const { nodeKey } = req.params as { nodeKey: string };

    const db = getDb();
    const deleted = await db
      .delete(diagramNodes)
      .where(and(eq(diagramNodes.environmentItemId, envId), eq(diagramNodes.nodeKey, nodeKey)))
      .returning({
        nodeKey: diagramNodes.nodeKey,
        label: diagramNodes.label,
        source: diagramNodes.source,
      });

    if (deleted.length > 0) {
      await recordAudit({
        actor: user,
        action: 'diagram.node_removed',
        targetType: 'environment',
        targetId: envId,
        metadata: {
          nodeKey: deleted[0]!.nodeKey,
          label: deleted[0]!.label,
          source: deleted[0]!.source,
        },
      });
    }

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });
}
