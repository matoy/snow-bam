import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  ComponentImpactSchema,
  DiagramMonitoringOverridesSchema,
  IconKeySchema,
  PoolServiceCheckSchema,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  componentCentreonBindings,
  diagramAnnotations,
  diagramEdges,
  diagramNodes,
  diagramRedundancyGroups,
  environmentDiagrams,
} from '../db/schema.js';

// Keeps multi-row inserts below PostgreSQL's limit of 65535 parameters per statement.
const INSERT_BATCH_SIZE = 500;

function* batches<T>(rows: T[]): Generator<T[]> {
  for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
    yield rows.slice(i, i + INSERT_BATCH_SIZE);
  }
}

export const SaveDiagramSchema = z
  .object({
    nodes: z.array(
      z.object({
        nodeKey: z.string().min(1).max(200),
        label: z.string().min(1).max(200),
        subtitle: z.string().nullable().optional(),
        description: z.string().nullable().optional(),
        source: z.enum(['cmdb', 'cmdb_third_party', 'external']),
        cmdbItemId: z.uuid().nullable().optional(),
        customIconKey: IconKeySchema.nullable().optional(),
        impact: ComponentImpactSchema.default('critical'),
        redundancyGroupId: z.uuid().nullable().optional(),
        redundancyGroupIds: z.array(z.uuid()).optional(),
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
    suppressedCmdbPoolSysIds: z.array(z.string().min(1).max(200)).default([]),
    annotations: z.array(
      z.object({
        id: z.uuid().optional(),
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
        id: z.uuid().optional(),
        name: z.string().min(1).max(120),
        minHealthy: z.number().int().min(1).max(100).default(1),
        color: z.string().default('#3b82f6'),
        positionX: z.number().nullable().optional(),
        positionY: z.number().nullable().optional(),
        width: z.number().nullable().optional(),
        height: z.number().nullable().optional(),
        cmdbPoolSysId: z.string().nullable().optional(),
        serviceChecks: z.array(PoolServiceCheckSchema).max(200).optional(),
      }),
    ),
    resetCentreonBindings: z.boolean().optional().default(false),
    monitoringOverrides: DiagramMonitoringOverridesSchema.optional(),
    wasReset: z.boolean().optional().default(false),
  })
  .superRefine((diagram, ctx) => {
    const reportDuplicates = (values: Array<string | undefined>, path: string, label: string) => {
      const seen = new Set<string>();
      values.forEach((value, index) => {
        if (value === undefined) return;
        if (seen.has(value)) {
          ctx.addIssue({
            code: 'custom',
            path: [path, index],
            message: `Duplicate ${label}: ${value}`,
          });
        }
        seen.add(value);
      });
    };
    reportDuplicates(
      diagram.nodes.map((n) => n.nodeKey),
      'nodes',
      'nodeKey',
    );
    reportDuplicates(
      diagram.redundancyGroups.map((g) => g.id),
      'redundancyGroups',
      'redundancy group id',
    );
    reportDuplicates(
      diagram.annotations.map((a) => a.id),
      'annotations',
      'annotation id',
    );
  });

export type SaveDiagramInput = z.infer<typeof SaveDiagramSchema>;

export async function saveDiagram(
  envId: string,
  userId: string,
  diagram: SaveDiagramInput,
): Promise<void> {
  await getDb().transaction(async (tx) => {
    // Upsert redundancy groups (preserve client-assigned UUIDs if provided)
    await tx
      .delete(diagramRedundancyGroups)
      .where(eq(diagramRedundancyGroups.environmentItemId, envId));

    const memberKeysByGroupId = new Map<string, Set<string>>();
    for (const n of diagram.nodes) {
      const rawPoolIds =
        n.redundancyGroupIds !== undefined
          ? n.redundancyGroupIds
          : n.redundancyGroupId
            ? [n.redundancyGroupId]
            : [];
      for (const gid of rawPoolIds) {
        let bucket = memberKeysByGroupId.get(gid);
        if (!bucket) {
          bucket = new Set<string>();
          memberKeysByGroupId.set(gid, bucket);
        }
        bucket.add(n.nodeKey);
      }
    }

    const validGroupIds = new Set<string>();
    for (const rows of batches(diagram.redundancyGroups)) {
      const inserted = await tx
        .insert(diagramRedundancyGroups)
        .values(
          rows.map((g) => {
            let sanitizedChecks: typeof g.serviceChecks = [];
            if (!diagram.wasReset && Array.isArray(g.serviceChecks) && g.serviceChecks.length > 0) {
              const memberKeys = g.id ? memberKeysByGroupId.get(g.id) : undefined;
              const seen = new Set<string>();
              sanitizedChecks = g.serviceChecks.filter((c) => {
                if (memberKeys && !memberKeys.has(c.nodeKey)) return false;
                if (!g.id) return false;
                const key = `${c.nodeKey}:${c.hostId}:${c.serviceId}`;
                if (seen.has(key)) return false;
                seen.add(key);
                return true;
              });
            }
            return {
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
              serviceChecks: sanitizedChecks,
            };
          }),
        )
        .returning({ id: diagramRedundancyGroups.id });
      for (const { id } of inserted) validGroupIds.add(id);
    }

    // Replace diagram nodes
    await tx.delete(diagramNodes).where(eq(diagramNodes.environmentItemId, envId));
    for (const rows of batches(diagram.nodes)) {
      await tx.insert(diagramNodes).values(
        rows.map((n) => {
          const rawPoolIds =
            n.redundancyGroupIds !== undefined
              ? n.redundancyGroupIds
              : n.redundancyGroupId
                ? [n.redundancyGroupId]
                : [];
          const validPoolIds = Array.from(
            new Set(rawPoolIds.filter((id) => validGroupIds.has(id))),
          );
          return {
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
            redundancyGroupId: validPoolIds[0] ?? null,
            redundancyGroupIds: validPoolIds,
            positionX: n.positionX,
            positionY: n.positionY,
            parentNodeKey: n.parentNodeKey ?? null,
            isSharedOrNetwork: n.isSharedOrNetwork,
            updatedAt: new Date(),
          };
        }),
      );
    }

    // Replace manual edges and suppressed CMDB edges (CMDB edges are derived live from cmdb_relations)
    await tx.delete(diagramEdges).where(eq(diagramEdges.environmentItemId, envId));
    const manualEdges = diagram.edges
      .filter((edge) => edge.source === 'manual')
      .map((edge) => ({
        environmentItemId: envId,
        sourceNodeKey: edge.sourceNodeKey,
        targetNodeKey: edge.targetNodeKey,
        label: edge.label ?? null,
        relationType: edge.relationType ?? null,
        source: 'manual' as const,
        style: edge.style,
      }));
    const suppressedEdges = [
      ...new Map(
        diagram.suppressedEdges.map((edge) => [
          `${edge.sourceNodeKey}->${edge.targetNodeKey}:${edge.relationType ?? ''}`,
          edge,
        ]),
      ).values(),
    ].map((edge) => ({
      environmentItemId: envId,
      sourceNodeKey: edge.sourceNodeKey,
      targetNodeKey: edge.targetNodeKey,
      label: null,
      relationType: edge.relationType ?? null,
      source: 'cmdb_hidden' as const,
      style: 'solid' as const,
    }));
    for (const rows of batches([...manualEdges, ...suppressedEdges])) {
      await tx.insert(diagramEdges).values(rows);
    }

    // Replace annotations (notes + zones)
    await tx.delete(diagramAnnotations).where(eq(diagramAnnotations.environmentItemId, envId));
    for (const rows of batches(diagram.annotations)) {
      await tx.insert(diagramAnnotations).values(
        rows.map((a) => ({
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
        })),
      );
    }

    if (diagram.resetCentreonBindings) {
      await tx
        .delete(componentCentreonBindings)
        .where(eq(componentCentreonBindings.environmentItemId, envId));
    }

    const suppressedCmdbPoolSysIds = diagram.wasReset
      ? []
      : Array.from(new Set(diagram.suppressedCmdbPoolSysIds));

    await tx
      .insert(environmentDiagrams)
      .values({
        environmentItemId: envId,
        hasLayoutSaved: true,
        monitoringOverrides: diagram.monitoringOverrides,
        suppressedCmdbPoolSysIds,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: environmentDiagrams.environmentItemId,
        set: {
          hasLayoutSaved: true,
          monitoringOverrides: diagram.monitoringOverrides,
          suppressedCmdbPoolSysIds,
          updatedBy: userId,
          updatedAt: new Date(),
        },
      });
  });
}
