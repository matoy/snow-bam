import { z } from 'zod';

export const HealthStatusSchema = z.enum(['CRITICAL', 'WARNING', 'UNKNOWN', 'OK', 'UNMONITORED']);
export type HealthStatus = z.infer<typeof HealthStatusSchema>;

export const ComponentImpactSchema = z.enum(['critical', 'informational']);
export type ComponentImpact = z.infer<typeof ComponentImpactSchema>;

export const CentreonServiceCheckSchema = z.object({
  serviceId: z.number(),
  hostId: z.number(),
  hostName: z.string(),
  name: z.string(),
  status: HealthStatusSchema,
  output: z.string(),
  inDowntime: z.boolean(),
  acknowledged: z.boolean(),
  lastCheck: z.string().nullable(),
  deepLink: z.string().nullable(),
});
export type CentreonServiceCheck = z.infer<typeof CentreonServiceCheckSchema>;

export const ComponentHealthSchema = z.object({
  status: HealthStatusSchema,
  hostId: z.number().nullable(),
  hostName: z.string().nullable(),
  hostStatus: HealthStatusSchema.nullable(),
  output: z.string().nullable(),
  inDowntime: z.boolean(),
  acknowledged: z.boolean(),
  matchedBy: z.enum([
    'manual_host',
    'manual_services',
    'auto_match',
    'auto_lb_services',
    'auto_shared_host',
    'none',
  ]),
  lbMatch: z
    .object({
      profile: z.enum(['network', 'cloud']).optional(),
      ownerClass: z.string().optional(),
      issue: z
        .enum([
          'missing_reference',
          'unsupported_class',
          'disabled',
          'invalid_name',
          'no_match',
          'ambiguous',
        ])
        .optional(),
      target: z.string().optional(),
    })
    .optional(),
  ambiguousServicePaths: z.array(z.string()).optional(),
  degraded: z.boolean().optional(),
  services: z.array(CentreonServiceCheckSchema),
  lastSyncedAt: z.string().nullable(),
  deepLink: z.string().nullable(),
});
export type ComponentHealth = z.infer<typeof ComponentHealthSchema>;

export const PoolServiceCheckSchema = z.object({
  nodeKey: z.string().min(1).max(200),
  hostId: z.number().int().positive(),
  serviceId: z.number().int().positive(),
  serviceName: z.string().min(1).max(300),
});
export type PoolServiceCheck = z.infer<typeof PoolServiceCheckSchema>;

export const RedundancyGroupSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(120),
  minHealthy: z.number().int().min(1).max(100).default(1),
  color: z.string().default('#3b82f6'),
  positionX: z.number().nullable().optional(),
  positionY: z.number().nullable().optional(),
  width: z.number().nullable().optional(),
  height: z.number().nullable().optional(),
  cmdbPoolSysId: z.string().nullable().optional(),
  serviceChecks: z.array(PoolServiceCheckSchema).max(200).optional(),
});
export type RedundancyGroup = z.infer<typeof RedundancyGroupSchema>;

export interface RollupComponentInput {
  id: string;
  label: string;
  status: HealthStatus;
  impact: ComponentImpact;
  inDowntime: boolean;
  acknowledged: boolean;
  redundancyGroupId: string | null;
  redundancyGroupIds?: string[];
  isDataInterface?: boolean;
  sharedHostId?: number;
  services?: Array<
    Pick<CentreonServiceCheck, 'hostId' | 'serviceId' | 'status' | 'inDowntime' | 'acknowledged'>
  >;
}

export interface RedundancyGroupRollup {
  id: string;
  name: string;
  minHealthy: number;
  status: HealthStatus;
  totalCriticalMembers: number;
  healthyCount: number;
  degradedCount: number;
  downCount: number;
  inDowntime: boolean;
  acknowledged: boolean;
  degraded: boolean;
}

export interface RollupResult {
  status: HealthStatus;
  inDowntime: boolean;
  acknowledged: boolean;
  degraded: boolean;
  counts: {
    total: number;
    ok: number;
    warning: number;
    critical: number;
    unknown: number;
    unmonitored: number;
    inDowntime: number;
    acknowledged: number;
    informational: number;
  };
  groups: RedundancyGroupRollup[];
}

export interface RollupOptions {
  /** If true, CRITICAL/WARNING components currently in Centreon downtime are suppressed from escalating parent status. */
  downtimeSuppressesCritical?: boolean;
}
