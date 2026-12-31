import {
  canUseManualDowntimeWindow,
  requiresOwnerCoordinationSafeguard,
  type AuthUser,
  type DowntimePreviewResponse,
  type DowntimeTargetPreview,
} from '@snow-bam/shared';
import { buildEnvironmentDiagram, getEnvironmentAppScope } from '../diagram.service.js';
import { getChangePolicyConfig } from '../settings.service.js';
import { resolveChangeNotificationRecipients } from '../notification.service.js';

export async function previewEnvironmentDowntime(
  environmentId: string,
  user: AuthUser,
): Promise<DowntimePreviewResponse | null> {
  const [diagram, resolved, policy] = await Promise.all([
    buildEnvironmentDiagram(environmentId, user),
    getEnvironmentAppScope(environmentId),
    getChangePolicyConfig(),
  ]);
  if (!diagram || !resolved) return null;

  const recipients = await resolveChangeNotificationRecipients({
    appItemId: resolved.app?.id ?? null,
    appSysId: resolved.app?.sysId ?? null,
    envSysId: resolved.env.sysId,
  });

  const requiresSafeguard =
    policy.alwaysRequireSafeguard || requiresOwnerCoordinationSafeguard(user, resolved.scope);

  const targets: DowntimeTargetPreview[] = diagram.nodes
    .filter((n) => n.kind !== 'data_interface')
    .map((n) => {
      const hasServicesOnly = n.binding.mode === 'services' && n.binding.serviceIds.length > 0;
      const centreonTargetType: DowntimeTargetPreview['centreonTargetType'] =
        n.health.hostId === null || n.health.matchedBy === 'auto_shared_host'
          ? 'none'
          : hasServicesOnly
            ? 'services'
            : 'host';

      // Direct CMDB components checked by default; third-party/network shared unchecked by default
      const defaultSelected =
        centreonTargetType !== 'none' && n.source === 'cmdb' && !n.isSharedOrNetwork;

      return {
        nodeKey: n.nodeKey,
        label: n.label,
        source: n.source,
        kind: n.kind,
        isSharedOrNetwork: n.isSharedOrNetwork,
        defaultSelected,
        centreonTargetType,
        hostId: n.health.hostId,
        hostName: n.health.hostName,
        services: n.health.services.map((s) => ({ serviceId: s.serviceId, name: s.name })),
        deepLink: n.health.deepLink,
      };
    });

  return {
    environmentId: diagram.environment.id,
    environmentName: diagram.environment.name,
    businessAppName: diagram.environment.businessAppName,
    manualWindowAllowed: canUseManualDowntimeWindow(
      user,
      resolved.scope,
      policy.requireApprovedChg,
    ),
    requireApprovedChg: policy.requireApprovedChg,
    targets,
    ownerCoordination: {
      requiresSafeguard,
      resolvedItOwnerName: recipients.resolvedOwner.name,
      resolvedItOwnerEmail: recipients.resolvedOwner.email,
      resolvedFromLevel: recipients.resolvedOwner.fromLevel,
      resolvedFromField: recipients.resolvedOwner.fromField,
      teamManagers: recipients.teamManagers,
      notificationsEnabled: recipients.config.enabled,
      willNotifyCount: recipients.config.enabled ? recipients.emails.length : 0,
      stakeholdersEnabled:
        recipients.config.enabled && recipients.config.notifyBusinessServiceStakeholders,
      stakeholdersEmails: recipients.stakeholdersEmails,
    },
  };
}
