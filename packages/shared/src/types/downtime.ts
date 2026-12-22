import { z } from 'zod';

export const ChangeRequestInfoSchema = z.object({
  number: z.string(),
  sysId: z.string(),
  shortDescription: z.string(),
  state: z.string(),
  approval: z.string(),
  isApproved: z.boolean(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  cmdbCiSysId: z.string().nullable().default(null),
  cmdbCiName: z.string().nullable().default(null),
  cmdbCiClass: z.string().nullable().default(null),
  snowDeepLink: z.string().nullable(),
  rejectionReason: z.string().nullable(),
});
export type ChangeRequestInfo = z.infer<typeof ChangeRequestInfoSchema>;

export const ChangeResolutionSchema = z.object({
  matchType: z.enum(['environment', 'business_app', 'component', 'unmatched']),
  matchedEnvironmentIds: z.array(z.string().uuid()),
  defaultEnvironmentId: z.string().uuid().nullable(),
  matchedNodeKey: z.string().nullable(),
});
export type ChangeResolution = z.infer<typeof ChangeResolutionSchema>;

export const UpcomingChangeItemSchema = ChangeRequestInfoSchema.extend({
  resolution: ChangeResolutionSchema,
});
export type UpcomingChangeItem = z.infer<typeof UpcomingChangeItemSchema>;

export const DowntimeTargetPreviewSchema = z.object({
  nodeKey: z.string(),
  label: z.string(),
  source: z.enum(['cmdb', 'cmdb_third_party', 'external']),
  kind: z.string(),
  isSharedOrNetwork: z.boolean(),
  defaultSelected: z.boolean(),
  centreonTargetType: z.enum(['host', 'services', 'none']),
  hostId: z.number().int().nullable(),
  hostName: z.string().nullable(),
  services: z.array(z.object({ serviceId: z.number().int(), name: z.string() })),
  deepLink: z.string().nullable(),
});
export type DowntimeTargetPreview = z.infer<typeof DowntimeTargetPreviewSchema>;

export const OwnerCoordinationInfoSchema = z.object({
  requiresSafeguard: z.boolean(),
  resolvedItOwnerName: z.string().nullable(),
  resolvedItOwnerEmail: z.string().nullable(),
  resolvedFromLevel: z.enum(['business_app', 'business_service', 'none']),
  resolvedFromField: z.string(),
  teamManagers: z.array(z.object({ email: z.string(), displayName: z.string() })),
  notificationsEnabled: z.boolean(),
  willNotifyCount: z.number().int(),
  stakeholdersEnabled: z.boolean().default(false),
  stakeholdersEmails: z.array(z.string()).default([]),
});
export type OwnerCoordinationInfo = z.infer<typeof OwnerCoordinationInfoSchema>;

export const DowntimePreviewResponseSchema = z.object({
  environmentId: z.string().uuid(),
  environmentName: z.string(),
  businessAppName: z.string().nullable(),
  manualWindowAllowed: z.boolean(),
  requireApprovedChg: z.boolean(),
  targets: z.array(DowntimeTargetPreviewSchema),
  ownerCoordination: OwnerCoordinationInfoSchema,
});
export type DowntimePreviewResponse = z.infer<typeof DowntimePreviewResponseSchema>;

export const DowntimeExecuteRequestSchema = z
  .object({
    environmentId: z.string().uuid().nullable().optional(),
    mode: z.enum(['chg', 'manual']),
    chgNumber: z.string().optional(),
    startTime: z.string().min(1),
    endTime: z.string().min(1),
    comment: z.string().min(3).max(500),
    selectedNodeKeys: z.array(z.string()).default([]),
    extraHostIds: z.array(z.number().int().positive()).default([]),
    ownerCoordinationConfirmed: z.boolean().default(false),
    notifyStakeholders: z.boolean().optional(),
  })
  .refine((d) => d.selectedNodeKeys.length > 0 || d.extraHostIds.length > 0, {
    message: 'Select at least one monitored component or manual Centreon host',
  });
export type DowntimeExecuteRequest = z.infer<typeof DowntimeExecuteRequestSchema>;

export const NotificationItemSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  body: z.string(),
  category: z.string(),
  environmentId: z.string().uuid().nullable(),
  chgNumber: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
});
export type NotificationItem = z.infer<typeof NotificationItemSchema>;
