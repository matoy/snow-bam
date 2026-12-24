import type { FastifyInstance } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  CentreonBindingModeSchema,
  CentreonCheckTargetSchema,
  ComponentImpactSchema,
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
  diagramAnnotations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  environmentDiagrams,
} from '../db/schema.js';
import { requireAuth } from '../security/auth.js';
import {
  buildEnvironmentDiagram,
  getEnvironmentAppScope,
  invalidateHealthSummaryCache,
} from '../services/diagram.service.js';
import { refreshCentreonLiveForHosts } from '../services/sync.service.js';
import { getCentreonConnector, getSnowConnector } from '../connectors/factory.js';
import { recordAudit } from '../services/audit.service.js';

const SaveDiagramSchema = z.object({
  nodes: z.array(
    z.object({
      nodeKey: z.string(),
      label: z.string().min(1).max(200),
      subtitle: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      source: z.enum(['cmdb', 'cmdb_third_party', 'external']),
      cmdbItemId: z.string().uuid().nullable().optional(),
      customIconKey: IconKeySchema.nullable().optional(),
      impact: ComponentImpactSchema.default('critical'),
      redundancyGroupId: z.string().uuid().nullable().optional(),
      poolMembershipOverride: z.boolean().optional(),
      positionX: z.number(),
      positionY: z.number(),
      parentNodeKey: z.string().nullable().optional(),
      isSharedOrNetwork: z.boolean().default(false),
    }),
  ),
  edges: z.array(
    z.object({
      sourceNodeKey: z.string(),
      targetNodeKey: z.string(),
      label: z.string().nullable().optional(),
      relationType: z.string().nullable().optional(),
      source: z.enum(['cmdb', 'manual']).default('manual'),
      style: z.enum(['solid', 'dashed']).default('solid'),
    }),
  ),
  suppressedEdges: z
    .array(
      z.object({
        sourceNodeKey: z.string(),
        targetNodeKey: z.string(),
        relationType: z.string().nullable().optional(),
      }),
    )
    .default([]),
  annotations: z.array(
    z.object({
      id: z.string().uuid().optional(),
      kind: z.enum(['note', 'zone']),
      title: z.string().nullable().optional(),
      content: z.string().default(''),
      color: z.string().default('#fef08a'),
      positionX: z.number(),
      positionY: z.number(),
      width: z.number().default(240),
      height: z.number().default(140),
    }),
  ),
  redundancyGroups: z.array(
    z.object({
      id: z.string().uuid().optional(),
      name: z.string().min(1).max(120),
      minHealthy: z.number().int().min(1).max(100).default(1),
      color: z.string().default('#3b82f6'),
      positionX: z.number().nullable().optional(),
      positionY: z.number().nullable().optional(),
      width: z.number().nullable().optional(),
      height: z.number().nullable().optional(),
      cmdbPoolSysId: z.string().nullable().optional(),
    }),
  ),
  resetCentreonBindings: z.boolean().optional().default(false),
  monitoringOverrides: DiagramMonitoringOverridesSchema.optional(),
  wasReset: z.boolean().optional().default(false),
});

export async function diagramRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/environments/:envId/diagram/monitoring/preview', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId } = req.params as { envId: string };
    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required' });
    }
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
        poolName: node.redundancyGroupId ? (poolNames.get(node.redundancyGroupId) ?? null) : null,
      }));
  });

  app.get('/api/v1/environments/:envId/diagram', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId } = req.params as { envId: string };
    const query = req.query as { previewReset?: string; resetCentreonBindings?: string };
    const previewReset = query.previewReset === 'true' || query.previewReset === '1';
    const resetCentreonBindings =
      query.resetCentreonBindings === 'true' || query.resetCentreonBindings === '1';

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canReadApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Access denied to this environment' });
    }
    if (previewReset && !canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required for this environment' });
    }

    return buildEnvironmentDiagram(
      envId,
      user,
      previewReset ? { ignoreSavedCustomizations: true, resetCentreonBindings } : undefined,
    );
  });

  app.put('/api/v1/environments/:envId/diagram', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId } = req.params as { envId: string };

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required for this environment' });
    }

    const parsed = SaveDiagramSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply
        .code(400)
        .send({ error: 'Invalid diagram payload', issues: parsed.error.issues });
    }

    const db = getDb();
    await db.transaction(async (tx) => {
      // Upsert redundancy groups (preserve client-assigned UUIDs if provided)
      await tx
        .delete(diagramRedundancyGroups)
        .where(eq(diagramRedundancyGroups.environmentItemId, envId));

      const validGroupIds = new Set<string>();
      for (const g of parsed.data.redundancyGroups) {
        const [inserted] = await tx
          .insert(diagramRedundancyGroups)
          .values({
            ...(g.id ? { id: g.id } : {}),
            environmentItemId: envId,
            name: g.name,
            minHealthy: g.minHealthy,
            color: g.color,
            positionX: g.positionX ?? null,
            positionY: g.positionY ?? null,
            width: g.width ?? null,
            height: g.height ?? null,
            cmdbPoolSysId: g.cmdbPoolSysId ?? null,
          })
          .returning({ id: diagramRedundancyGroups.id });
        if (inserted) validGroupIds.add(inserted.id);
      }

      // Replace diagram nodes
      await tx.delete(diagramNodes).where(eq(diagramNodes.environmentItemId, envId));
      for (const n of parsed.data.nodes) {
        await tx.insert(diagramNodes).values({
          environmentItemId: envId,
          nodeKey: n.nodeKey,
          source: n.source,
          cmdbItemId: n.cmdbItemId ?? null,
          label: n.label,
          subtitle: n.subtitle ?? null,
          description: n.description ?? null,
          customIconKey: n.customIconKey ?? null,
          impact: n.impact,
          poolMembershipOverride: n.poolMembershipOverride,
          redundancyGroupId:
            n.redundancyGroupId && validGroupIds.has(n.redundancyGroupId)
              ? n.redundancyGroupId
              : null,
          positionX: n.positionX,
          positionY: n.positionY,
          parentNodeKey: n.parentNodeKey ?? null,
          isSharedOrNetwork: n.isSharedOrNetwork,
          updatedAt: new Date(),
        });
      }

      // Replace manual edges and suppressed CMDB edges (CMDB edges are derived live from cmdb_relations)
      await tx.delete(diagramEdges).where(eq(diagramEdges.environmentItemId, envId));
      for (const e of parsed.data.edges.filter((x) => x.source === 'manual')) {
        await tx.insert(diagramEdges).values({
          environmentItemId: envId,
          sourceNodeKey: e.sourceNodeKey,
          targetNodeKey: e.targetNodeKey,
          label: e.label ?? null,
          relationType: e.relationType ?? null,
          source: 'manual',
          style: e.style,
        });
      }
      const seenSuppressed = new Set<string>();
      for (const s of parsed.data.suppressedEdges) {
        const key = `${s.sourceNodeKey}->${s.targetNodeKey}:${s.relationType ?? ''}`;
        if (seenSuppressed.has(key)) continue;
        seenSuppressed.add(key);
        await tx.insert(diagramEdges).values({
          environmentItemId: envId,
          sourceNodeKey: s.sourceNodeKey,
          targetNodeKey: s.targetNodeKey,
          label: null,
          relationType: s.relationType ?? null,
          source: 'cmdb_hidden',
          style: 'solid',
        });
      }

      // Replace annotations (notes + zones)
      await tx.delete(diagramAnnotations).where(eq(diagramAnnotations.environmentItemId, envId));
      for (const a of parsed.data.annotations) {
        await tx.insert(diagramAnnotations).values({
          ...(a.id ? { id: a.id } : {}),
          environmentItemId: envId,
          kind: a.kind,
          title: a.title ?? null,
          content: a.content,
          color: a.color,
          positionX: a.positionX,
          positionY: a.positionY,
          width: a.width,
          height: a.height,
          updatedAt: new Date(),
        });
      }

      if (parsed.data.resetCentreonBindings) {
        await tx
          .delete(componentCentreonBindings)
          .where(eq(componentCentreonBindings.environmentItemId, envId));
      }

      await tx
        .insert(environmentDiagrams)
        .values({
          environmentItemId: envId,
          hasLayoutSaved: true,
          monitoringOverrides: parsed.data.monitoringOverrides,
          updatedBy: user.id,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: environmentDiagrams.environmentItemId,
          set: {
            hasLayoutSaved: true,
            monitoringOverrides: parsed.data.monitoringOverrides,
            updatedBy: user.id,
            updatedAt: new Date(),
          },
        });
    });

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
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId } = req.params as { envId: string };

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required' });
    }

    const parsed = z.object({ sysId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid sysId' });

    const snow = await getSnowConnector();
    const candidates = await snow.searchCIs('', 100);
    const found = candidates.find((c) => c.sysId === parsed.data.sysId);
    if (!found) return reply.code(404).send({ error: 'CI not found in ServiceNow' });

    const db = getDb();
    const [item] = await db
      .insert(cmdbItems)
      .values({
        sysId: found.sysId,
        sysClassName: found.sysClassName,
        kind: found.kind,
        name: found.name,
        fqdn: found.fqdn,
        ipAddress: found.ipAddress,
        category: found.category,
        manufacturer: found.manufacturer,
        os: found.os,
        itDomain: found.itDomain,
        businessCriticality: found.businessCriticality,
        operationalStatus: found.operationalStatus,
        ownedBy: found.ownedBy,
        ownedByEmail: found.ownedByEmail,
        supportGroup: found.supportGroup,
        description: found.description,
        environmentName: found.environmentName,
        snowDeepLink: found.snowDeepLink,
        attributes: found.attributes,
        lastSyncedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: cmdbItems.sysId,
        set: { lastSyncedAt: new Date() },
      })
      .returning();

    if (!item) return reply.code(500).send({ error: 'Failed to store CMDB CI' });

    await db
      .insert(diagramNodes)
      .values({
        environmentItemId: envId,
        nodeKey: item.sysId,
        source: 'cmdb_third_party',
        cmdbItemId: item.id,
        label: item.name,
        subtitle: item.category ?? item.sysClassName,
        impact: 'critical',
        positionX: 80,
        positionY: 80,
        isSharedOrNetwork: true,
      })
      .onConflictDoNothing();

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Add an external (non-CMDB) component onto the diagram
  app.post('/api/v1/environments/:envId/diagram/external', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId } = req.params as { envId: string };

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required' });
    }

    const parsed = z
      .object({
        label: z.string().min(1).max(160),
        subtitle: z.string().max(160).optional(),
        description: z.string().max(500).optional(),
        customIconKey: IconKeySchema.default('external-system'),
      })
      .safeParse(req.body);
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

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Update manual Centreon binding for a specific component node
  app.put('/api/v1/environments/:envId/diagram/nodes/:nodeKey/binding', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId, nodeKey } = req.params as { envId: string; nodeKey: string };

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required' });
    }

    const parsed = z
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
      )
      .safeParse(req.body);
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

    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });

  // Live Centreon refresh strictly for the objects displayed in this environment
  app.post('/api/v1/environments/:envId/diagram/refresh-centreon', async (req, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId } = req.params as { envId: string };

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canReadApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Access denied' });
    }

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
    const user = requireAuth(req, reply);
    if (!user) return;
    const { envId, nodeKey } = req.params as { envId: string; nodeKey: string };

    const resolved = await getEnvironmentAppScope(envId);
    if (!resolved) return reply.code(404).send({ error: 'Environment not found' });
    if (!canEditApp(user, resolved.scope)) {
      return reply.code(403).send({ error: 'Edit permission required' });
    }

    const db = getDb();
    await db
      .delete(diagramNodes)
      .where(and(eq(diagramNodes.environmentItemId, envId), eq(diagramNodes.nodeKey, nodeKey)));
    invalidateHealthSummaryCache();
    return buildEnvironmentDiagram(envId, user);
  });
}
