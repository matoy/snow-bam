import { z } from 'zod';
import { IconKeySchema } from '../icons/catalog.js';
import {
  ComponentHealthSchema,
  ComponentImpactSchema,
  RedundancyGroupSchema,
  type ComponentHealth,
} from './health.js';
import { CmdbItemKindSchema } from './cmdb.js';
import { DiagramMonitoringOverridesSchema, DiagramMonitoringRulesSchema } from './settings.js';

export const DiagramNodeSourceSchema = z.enum(['cmdb', 'cmdb_third_party', 'external']);
export type DiagramNodeSource = z.infer<typeof DiagramNodeSourceSchema>;

export const CentreonBindingModeSchema = z.enum(['auto', 'host', 'services', 'none']);
export type CentreonBindingMode = z.infer<typeof CentreonBindingModeSchema>;

export const CentreonCheckTargetSchema = z.object({
  hostId: z.number().int().positive(),
  serviceId: z.number().int().positive(),
  hostName: z.string().min(1),
  name: z.string().min(1),
});
export type CentreonCheckTarget = z.infer<typeof CentreonCheckTargetSchema>;

export const CentreonBindingSchema = z.object({
  mode: CentreonBindingModeSchema,
  hostId: z.number().int().nullable(),
  hostName: z.string().nullable(),
  serviceIds: z.array(z.number().int()).default([]),
  serviceNames: z.array(z.string()).default([]),
  checkTargets: z.array(CentreonCheckTargetSchema).optional(),
});
export type CentreonBinding = z.infer<typeof CentreonBindingSchema>;

export interface DiagramMonitoringPreviewRow {
  nodeKey: string;
  label: string;
  lbMatch?: ComponentHealth['lbMatch'];
  mode: CentreonBindingMode;
  target: string | null;
  status: ComponentHealth['status'];
  poolName: string | null;
}

export const DiagramNodeSchema = z.object({
  id: z.uuid(),
  nodeKey: z.string(),
  source: DiagramNodeSourceSchema,
  cmdbItemId: z.uuid().nullable(),
  sysId: z.string().nullable(),
  sysClassName: z.string().nullable(),
  kind: CmdbItemKindSchema,
  label: z.string(),
  subtitle: z.string().nullable(),
  description: z.string().nullable(),
  fqdn: z.string().nullable(),
  ipAddress: z.string().nullable(),
  category: z.string().nullable(),
  manufacturer: z.string().nullable(),
  operationalStatus: z.string().nullable(),
  ownedBy: z.string().nullable(),
  supportGroup: z.string().nullable(),
  iconKey: IconKeySchema,
  customIconKey: IconKeySchema.nullable(),
  impact: ComponentImpactSchema,
  redundancyGroupId: z.uuid().nullable(),
  redundancyGroupIds: z.array(z.uuid()).default([]),
  autoRedundancyGroupId: z.uuid().nullable().optional(),
  autoRedundancyGroupIds: z.array(z.uuid()).optional(),
  poolMembershipOverride: z.boolean().optional(),
  positionX: z.number(),
  positionY: z.number(),
  parentNodeKey: z.string().nullable(),
  isSharedOrNetwork: z.boolean(),
  attributes: z.record(z.string(), z.unknown()),
  snowDeepLink: z.string().nullable(),
  binding: CentreonBindingSchema,
  health: ComponentHealthSchema,
});
export type DiagramNode = z.infer<typeof DiagramNodeSchema>;

/** Returns the deduplicated HA pool IDs a diagram node belongs to, falling back to legacy `redundancyGroupId`. */
export function getNodePoolIds(node: {
  redundancyGroupId?: string | null;
  redundancyGroupIds?: string[];
}): string[] {
  if (Array.isArray(node.redundancyGroupIds) && node.redundancyGroupIds.length > 0) {
    return Array.from(new Set(node.redundancyGroupIds.filter(Boolean)));
  }
  return node.redundancyGroupId ? [node.redundancyGroupId] : [];
}

export const DiagramEdgeSchema = z.object({
  id: z.uuid(),
  sourceNodeKey: z.string(),
  targetNodeKey: z.string(),
  label: z.string().nullable(),
  relationType: z.string().nullable(),
  source: z.enum(['cmdb', 'manual']),
  style: z.enum(['solid', 'dashed']).default('solid'),
});
export type DiagramEdge = z.infer<typeof DiagramEdgeSchema>;

export const DiagramAnnotationSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['note', 'zone']),
  title: z.string().nullable(),
  content: z.string(),
  color: z.string().default('#fef08a'),
  positionX: z.number(),
  positionY: z.number(),
  width: z.number().default(240),
  height: z.number().default(140),
});
export type DiagramAnnotation = z.infer<typeof DiagramAnnotationSchema>;

export const EnvironmentDiagramResponseSchema = z.object({
  environment: z.object({
    id: z.uuid(),
    sysId: z.string(),
    name: z.string(),
    businessAppId: z.uuid().nullable(),
    businessAppSysId: z.string().nullable(),
    businessAppName: z.string().nullable(),
    snowDeepLink: z.string().nullable(),
    environmentType: z.string().nullable(),
    ownedBy: z.string().nullable(),
    ownedByEmail: z.string().nullable(),
    supportGroup: z.string().nullable(),
    lastCmdbSyncAt: z.string().nullable(),
    lastCentreonSyncAt: z.string().nullable(),
  }),
  canEdit: z.boolean(),
  requiresSafeguardForDowntime: z.boolean(),
  manualDowntimeAllowed: z.boolean(),
  hasLayoutSaved: z.boolean(),
  monitoring: z
    .object({
      defaults: DiagramMonitoringRulesSchema,
      overrides: DiagramMonitoringOverridesSchema,
    })
    .optional(),
  health: z.object({
    status: z.enum(['CRITICAL', 'WARNING', 'UNKNOWN', 'OK', 'UNMONITORED']),
    inDowntime: z.boolean(),
    acknowledged: z.boolean(),
    degraded: z.boolean(),
    counts: z.object({
      total: z.number(),
      ok: z.number(),
      warning: z.number(),
      critical: z.number(),
      unknown: z.number(),
      unmonitored: z.number(),
      inDowntime: z.number(),
      acknowledged: z.number(),
      informational: z.number(),
    }),
    groups: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        minHealthy: z.number(),
        status: z.enum(['CRITICAL', 'WARNING', 'UNKNOWN', 'OK', 'UNMONITORED']),
        totalCriticalMembers: z.number(),
        healthyCount: z.number(),
        degradedCount: z.number(),
        downCount: z.number(),
        inDowntime: z.boolean(),
        acknowledged: z.boolean(),
        degraded: z.boolean(),
      }),
    ),
  }),
  redundancyGroups: z.array(RedundancyGroupSchema),
  nodes: z.array(DiagramNodeSchema),
  edges: z.array(DiagramEdgeSchema),
  suppressedEdges: z
    .array(
      z.object({
        sourceNodeKey: z.string(),
        targetNodeKey: z.string(),
        relationType: z.string().nullable().optional(),
      }),
    )
    .default([]),
  suppressedCmdbPoolSysIds: z.array(z.string()).default([]),
  annotations: z.array(DiagramAnnotationSchema),
});
export type EnvironmentDiagramResponse = z.infer<typeof EnvironmentDiagramResponseSchema>;

export const DIAGRAM_HISTORY_ACTIONS = [
  'diagram.saved',
  'diagram.third_party_added',
  'diagram.external_added',
  'diagram.binding_updated',
  'diagram.node_removed',
] as const;

export const DiagramHistoryActionSchema = z.enum(DIAGRAM_HISTORY_ACTIONS);
export type DiagramHistoryAction = z.infer<typeof DiagramHistoryActionSchema>;

export const DiagramHistoryEntrySchema = z.object({
  id: z.uuid(),
  action: DiagramHistoryActionSchema,
  actorEmail: z.string().nullable(),
  createdAt: z.string(),
  metadata: z.record(z.string(), z.unknown()),
});
export type DiagramHistoryEntry = z.infer<typeof DiagramHistoryEntrySchema>;

export const DiagramHistoryResponseSchema = z.object({
  entries: z.array(DiagramHistoryEntrySchema),
  total: z.number().int().nonnegative(),
  hasMore: z.boolean(),
});
export type DiagramHistoryResponse = z.infer<typeof DiagramHistoryResponseSchema>;
