import { z } from 'zod';
import { HealthStatusSchema } from './health.js';
import { IconKeySchema } from '../icons/catalog.js';

export const LB_SERVICE_CLASS = 'cmdb_ci_lb_service';
export const LB_REFERENCE_CLASS_FIELD = 'load_balancer.sys_class_name';

export const CmdbItemKindSchema = z.enum([
  'business_app',
  'business_service',
  'server',
  'database',
  'cloud_resource',
  'network_device',
  'load_balancer',
  'ha_pool',
  'data_interface',
  'workstation',
  'vpn',
  'generic_ci',
  'external',
]);
export type CmdbItemKind = z.infer<typeof CmdbItemKindSchema>;

export const CmdbItemSummarySchema = z.object({
  id: z.uuid(),
  sysId: z.string(),
  sysClassName: z.string(),
  kind: CmdbItemKindSchema,
  name: z.string(),
  fqdn: z.string().nullable(),
  ipAddress: z.string().nullable(),
  category: z.string().nullable(),
  manufacturer: z.string().nullable(),
  os: z.string().nullable(),
  itDomain: z.string().nullable(),
  businessCriticality: z.string().nullable(),
  operationalStatus: z.string().nullable(),
  ownedBy: z.string().nullable(),
  ownedByEmail: z.string().nullable(),
  itApplicationOwner: z.string().nullable().optional(),
  managedByGroup: z.string().nullable().optional(),
  supportGroup: z.string().nullable(),
  description: z.string().nullable(),
  environmentName: z.string().nullable(),
  snowDeepLink: z.string().nullable(),
  attributes: z.record(z.string(), z.unknown()),
  inferredIcon: IconKeySchema,
});
export type CmdbItemSummary = z.infer<typeof CmdbItemSummarySchema>;

export const CmdbRelationSchema = z.object({
  id: z.uuid(),
  parentSysId: z.string(),
  childSysId: z.string(),
  relationType: z.string(),
  source: z.enum(['cmdb', 'manual']),
});
export type CmdbRelation = z.infer<typeof CmdbRelationSchema>;

export const DataInterfaceFlowSchema = z.object({
  sysId: z.string(),
  name: z.string(),
  direction: z.enum(['inbound', 'outbound']),
  counterpartAppSysId: z.string().nullable(),
  counterpartAppName: z.string().nullable(),
  description: z.string().nullable(),
  snowDeepLink: z.string().nullable(),
});
export type DataInterfaceFlow = z.infer<typeof DataInterfaceFlowSchema>;

export const EnvironmentCardSchema = z.object({
  id: z.uuid(),
  sysId: z.string(),
  name: z.string(),
  environmentType: z.string().nullable(),
  usedFor: z.string().nullable().optional(),
  operationalStatus: z.string().nullable(),
  ownedBy: z.string().nullable(),
  supportGroup: z.string().nullable(),
  healthStatus: HealthStatusSchema,
  inDowntime: z.boolean(),
  acknowledged: z.boolean(),
  degraded: z.boolean(),
  componentCount: z.number().int(),
  lastSyncedAt: z.string().nullable(),
  snowDeepLink: z.string().nullable(),
});
export type EnvironmentCard = z.infer<typeof EnvironmentCardSchema>;

export const ApplicationSummarySchema = z.object({
  id: z.uuid(),
  sysId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  itDomain: z.string().nullable(),
  businessCriticality: z.string().nullable(),
  operationalStatus: z.string().nullable(),
  ownedBy: z.string().nullable(),
  ownedByEmail: z.string().nullable(),
  itApplicationOwner: z.string().nullable().optional(),
  managedByGroup: z.string().nullable().optional(),
  supportGroup: z.string().nullable(),
  snowDeepLink: z.string().nullable(),
  healthStatus: HealthStatusSchema,
  inDowntime: z.boolean(),
  acknowledged: z.boolean(),
  degraded: z.boolean(),
  environments: z.array(EnvironmentCardSchema),
  assignedDomains: z.array(z.object({ id: z.uuid(), name: z.string() })),
  assignedTeams: z.array(z.object({ id: z.uuid(), name: z.string(), domainId: z.uuid() })),
  canEdit: z.boolean(),
  lastSyncedAt: z.string().nullable(),
});
export type ApplicationSummary = z.infer<typeof ApplicationSummarySchema>;

export const ApplicationDetailSchema = ApplicationSummarySchema.extend({
  dataInterfaces: z.array(DataInterfaceFlowSchema),
  attributes: z.record(z.string(), z.unknown()),
});
export type ApplicationDetail = z.infer<typeof ApplicationDetailSchema>;

const multiStringParam = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return [];
  const arr = Array.isArray(val) ? val : [val];
  return arr.map((v) => String(v).trim()).filter((v) => v.length > 0);
}, z.array(z.string()));

const multiUuidParam = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return [];
  const arr = Array.isArray(val) ? val : [val];
  return arr.map((v) => String(v).trim()).filter((v) => v.length > 0);
}, z.array(z.uuid()));

const multiHealthParam = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return [];
  const arr = Array.isArray(val) ? val : [val];
  return arr.map((v) => String(v).trim()).filter((v) => v.length > 0);
}, z.array(HealthStatusSchema));

const optionalPositiveIntParam = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return undefined;
  return val;
}, z.coerce.number().int().min(1).optional());

const optionalPageSizeParam = z.preprocess((val) => {
  if (val === undefined || val === null || val === '') return undefined;
  return val;
}, z.coerce.number().int().min(1).max(200).optional());

export const CatalogFiltersSchema = z.object({
  search: z.string().optional(),
  itDomain: multiStringParam.default([]),
  businessCriticality: multiStringParam.default([]),
  operationalStatus: multiStringParam.default([]),
  ownedBy: multiStringParam.default([]),
  itApplicationOwner: multiStringParam.default([]),
  managedByGroup: multiStringParam.default([]),
  supportGroup: multiStringParam.default([]),
  usedFor: multiStringParam.default([]),
  healthStatus: multiHealthParam.default([]),
  domainId: multiUuidParam.default([]),
  teamId: multiUuidParam.default([]),
  page: optionalPositiveIntParam,
  pageSize: optionalPageSizeParam,
});
export type CatalogFilters = z.infer<typeof CatalogFiltersSchema>;
