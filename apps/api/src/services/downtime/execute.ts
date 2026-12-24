import { inArray } from 'drizzle-orm';
import {
  canUseManualDowntimeWindow,
  type AuthUser,
  type DowntimeExecuteRequest,
  type DowntimePreviewResponse,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { centreonStatusCache, downtimeExecutions } from '../../db/schema.js';
import { getCentreonConnector, getSnowConnector } from '../../connectors/factory.js';
import type { CentreonDowntimeResource } from '../../connectors/centreon/types.js';
import { getEnvironmentAppScope } from '../diagram.service.js';
import { getChangePolicyConfig } from '../settings.service.js';
import { dispatchChangeNotification } from '../notification.service.js';
import { recordAudit } from '../audit.service.js';
import { refreshCentreonLiveForHosts } from '../sync.service.js';
import { previewEnvironmentDowntime } from './preview.js';

export async function executeEnvironmentDowntime(
  req: DowntimeExecuteRequest,
  user: AuthUser,
): Promise<{
  executionId: string;
  appliedCount: number;
  notificationStatus: string;
  resolvedItOwnerEmail: string | null;
}> {
  const environmentId = req.environmentId ?? null;
  const policy = await getChangePolicyConfig();

  let preview: DowntimePreviewResponse | null = null;
  let resolved: Awaited<ReturnType<typeof getEnvironmentAppScope>> = null;

  if (environmentId) {
    [preview, resolved] = await Promise.all([
      previewEnvironmentDowntime(environmentId, user),
      getEnvironmentAppScope(environmentId),
    ]);
    if (!preview || !resolved) {
      throw new Error('Environment not found');
    }
  }

  // Enforce CHG vs manual policy
  const effectiveScope = resolved?.scope ?? { domainIds: [], teamIds: [], teamDomainIds: [] };
  if (req.mode === 'manual') {
    if (!canUseManualDowntimeWindow(user, effectiveScope, policy.requireApprovedChg)) {
      throw new Error(
        'Manual downtime windows are not permitted for your role or policy; provide an approved CHG.',
      );
    }
  } else {
    if (!req.chgNumber || !req.chgNumber.trim()) {
      throw new Error('A ServiceNow Change Request number (CHG) is required.');
    }
    const snow = await getSnowConnector();
    const chg = await snow.lookupChangeRequest(req.chgNumber);
    if (!chg) {
      throw new Error(`Change request ${req.chgNumber} was not found in ServiceNow.`);
    }
    if (!chg.isApproved) {
      throw new Error(chg.rejectionReason ?? `Change request ${req.chgNumber} is not approved.`);
    }
  }

  // Enforce mandatory App Owner coordination safeguard when targeting an environment
  if (preview?.ownerCoordination.requiresSafeguard && !req.ownerCoordinationConfirmed) {
    throw new Error(
      'App Owner coordination confirmation is required before applying downtime to this environment.',
    );
  }

  const startMs = new Date(req.startTime).getTime();
  const endMs = new Date(req.endTime).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw new Error('Invalid downtime window: end time must be after start time.');
  }

  const selectedSet = new Set(req.selectedNodeKeys ?? []);
  const selectedTargets = preview
    ? preview.targets.filter(
        (t) => selectedSet.has(t.nodeKey) && t.centreonTargetType !== 'none' && t.hostId !== null,
      )
    : [];

  const db = getDb();
  const uniqueExtraHostIds = Array.from(
    new Set((req.extraHostIds ?? []).filter((id) => Number.isFinite(id) && id > 0)),
  );
  const extraHosts =
    uniqueExtraHostIds.length > 0
      ? await db
          .select()
          .from(centreonStatusCache)
          .where(inArray(centreonStatusCache.hostId, uniqueExtraHostIds))
      : [];

  if (extraHosts.length !== uniqueExtraHostIds.length) {
    const foundIds = new Set(extraHosts.map((h) => h.hostId));
    const missing = uniqueExtraHostIds.filter((id) => !foundIds.has(id));
    throw new Error(`Manual Centreon host(s) not found in monitored cache: ${missing.join(', ')}`);
  }

  const resources: CentreonDowntimeResource[] = [];
  const hostIdsToRefreshSet = new Set<number>();
  const addedHostLevelIds = new Set<number>();
  const targetSummaries: Array<{
    nodeKey: string;
    label: string;
    hostId: number;
    type: string;
  }> = [];

  for (const t of selectedTargets) {
    if (t.hostId === null) continue;
    hostIdsToRefreshSet.add(t.hostId);
    if (t.centreonTargetType === 'services' && t.services.length > 0) {
      for (const s of t.services) {
        resources.push({ type: 'service', id: s.serviceId, parentHostId: t.hostId });
      }
      targetSummaries.push({
        nodeKey: t.nodeKey,
        label: t.label,
        hostId: t.hostId,
        type: 'services',
      });
    } else if (!addedHostLevelIds.has(t.hostId)) {
      addedHostLevelIds.add(t.hostId);
      resources.push({ type: 'host', id: t.hostId });
      targetSummaries.push({
        nodeKey: t.nodeKey,
        label: t.label,
        hostId: t.hostId,
        type: 'host',
      });
    }
  }

  for (const h of extraHosts) {
    hostIdsToRefreshSet.add(h.hostId);
    if (!addedHostLevelIds.has(h.hostId)) {
      addedHostLevelIds.add(h.hostId);
      resources.push({ type: 'host', id: h.hostId });
      targetSummaries.push({
        nodeKey: `centreon-host:${h.hostId}`,
        label: h.hostName,
        hostId: h.hostId,
        type: 'manual_host',
      });
    }
  }

  if (resources.length === 0) {
    throw new Error('No monitored Centreon targets were selected.');
  }

  const hostIdsToRefresh = Array.from(hostIdsToRefreshSet);
  const chgTag = req.chgNumber ? `[${req.chgNumber.trim().toUpperCase()}] ` : '';
  const fullComment = `${chgTag}${req.comment} (by ${user.email})`;

  const centreon = await getCentreonConnector();
  const res = await centreon.scheduleDowntime({
    startTime: req.startTime,
    endTime: req.endTime,
    comment: fullComment,
    withServices: true,
    resources,
  });

  // Immediately refresh affected Centreon hosts in cache
  await refreshCentreonLiveForHosts(hostIdsToRefresh);

  // Dispatch configured Change / Downtime notifications when targeting an environment
  let notificationStatus = 'skipped';
  let resolvedItOwnerEmail: string | null = null;
  if (environmentId && preview && resolved) {
    const notifTitle = req.chgNumber
      ? `Downtime scheduled: ${preview.environmentName} (${req.chgNumber.toUpperCase()})`
      : `Downtime scheduled: ${preview.environmentName}`;
    const notifBody = [
      `Actor: ${user.displayName} <${user.email}>`,
      `Environment: ${preview.environmentName}`,
      preview.businessAppName ? `Business App: ${preview.businessAppName}` : null,
      req.chgNumber ? `Change Request: ${req.chgNumber.toUpperCase()}` : 'Mode: Manual window',
      `Window: ${new Date(req.startTime).toISOString()} -> ${new Date(req.endTime).toISOString()}`,
      `Targets (${targetSummaries.length}): ${targetSummaries.map((t) => t.label).join(', ')}`,
      `Safeguard confirmed: ${req.ownerCoordinationConfirmed ? 'Yes' : 'No'}`,
      `Comment: ${req.comment}`,
    ]
      .filter(Boolean)
      .join('\n');

    const notif = await dispatchChangeNotification({
      title: notifTitle,
      body: notifBody,
      environmentId,
      chgNumber: req.chgNumber?.trim().toUpperCase() ?? null,
      appItemId: resolved.app?.id ?? null,
      appSysId: resolved.app?.sysId ?? null,
      envSysId: resolved.env.sysId,
      includeStakeholders: req.notifyStakeholders,
      fallbackActorUserId: user.id,
    });
    notificationStatus = notif.status;
    resolvedItOwnerEmail = preview.ownerCoordination.resolvedItOwnerEmail;
  }

  const safeguardRequired = preview?.ownerCoordination.requiresSafeguard ?? false;

  const [execRow] = await db
    .insert(downtimeExecutions)
    .values({
      environmentItemId: environmentId,
      actorUserId: user.id,
      actorEmail: user.email,
      mode: req.mode,
      chgNumber: req.chgNumber?.trim().toUpperCase() ?? null,
      startTime: new Date(req.startTime),
      endTime: new Date(req.endTime),
      comment: fullComment,
      targetsJson: targetSummaries,
      safeguardRequired,
      safeguardConfirmed: req.ownerCoordinationConfirmed,
      resolvedItOwnerEmail,
      notificationStatus,
      status: 'succeeded',
    })
    .returning({ id: downtimeExecutions.id });

  await recordAudit({
    actor: user,
    action: 'downtime.scheduled',
    targetType: environmentId ? 'environment' : 'standalone_hosts',
    targetId: environmentId ?? hostIdsToRefresh.join(','),
    metadata: {
      chgNumber: req.chgNumber ?? null,
      mode: req.mode,
      appliedCount: res.appliedCount,
      extraHostCount: extraHosts.length,
      safeguardRequired,
      safeguardConfirmed: req.ownerCoordinationConfirmed,
      notificationStatus,
      resolvedItOwnerEmail,
    },
  });

  return {
    executionId: execRow?.id ?? '',
    appliedCount: res.appliedCount,
    notificationStatus,
    resolvedItOwnerEmail,
  };
}
