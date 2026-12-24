import { inArray } from 'drizzle-orm';
import {
  canUseManualDowntimeWindow,
  requiresOwnerCoordinationSafeguard,
  resolveEffectiveCmdbSchema,
  type AuthUser,
  type ChangeRequestInfo,
  type ChangeResolution,
  type DowntimeExecuteRequest,
  type DowntimePreviewResponse,
  type DowntimeTargetPreview,
  type UpcomingChangeItem,
} from '@snow-bam/shared';
import { getDb } from '../db/client.js';
import {
  centreonStatusCache,
  cmdbItems,
  cmdbRelations,
  diagramNodes,
  downtimeExecutions,
} from '../db/schema.js';
import { getCentreonConnector, getSnowConnector } from '../connectors/factory.js';
import type { CentreonDowntimeResource } from '../connectors/centreon/types.js';
import { buildEnvironmentDiagram, getEnvironmentAppScope } from './diagram.service.js';
import { getChangePolicyConfig, getServiceNowConfig } from './settings.service.js';
import {
  dispatchChangeNotification,
  resolveChangeNotificationRecipients,
} from './notification.service.js';
import { recordAudit } from './audit.service.js';
import { refreshCentreonLiveForHosts } from './sync.service.js';
import { formatHttpError } from '../security/http-client.js';

export async function resolveChangesAgainstCmdb(
  changes: ChangeRequestInfo[],
): Promise<UpcomingChangeItem[]> {
  if (changes.length === 0) return [];

  const db = getDb();
  const [snowCfg, allItems, allRelations, allNodes] = await Promise.all([
    getServiceNowConfig(),
    db
      .select({
        id: cmdbItems.id,
        sysId: cmdbItems.sysId,
        kind: cmdbItems.kind,
      })
      .from(cmdbItems),
    db
      .select({
        parentSysId: cmdbRelations.parentSysId,
        childSysId: cmdbRelations.childSysId,
        relationType: cmdbRelations.relationType,
      })
      .from(cmdbRelations),
    db
      .select({
        environmentItemId: diagramNodes.environmentItemId,
        nodeKey: diagramNodes.nodeKey,
        cmdbItemId: diagramNodes.cmdbItemId,
      })
      .from(diagramNodes),
  ]);

  const itemBySysId = new Map(allItems.map((i) => [i.sysId, i]));
  const envIdBySysId = new Map(
    allItems.filter((i) => i.kind === 'business_service').map((i) => [i.sysId, i.id]),
  );

  const schema = resolveEffectiveCmdbSchema(snowCfg);
  const enabledRules = schema.relations.filter((r) => r.enabled);
  const appToEnvRules = enabledRules.filter((r) => r.role === 'app_to_environment');
  const envToCompRules = enabledRules.filter((r) => r.role === 'environment_to_component');
  const compToCompRules = enabledRules.filter((r) => r.role === 'component_to_component');

  const appToEnvIds = new Map<string, Set<string>>();
  const ciToEnvIdsViaRel = new Map<string, Set<string>>();
  const reverseCompAdj = new Map<string, Set<string>>();

  const addToMapSet = (map: Map<string, Set<string>>, key: string, value: string) => {
    let set = map.get(key);
    if (!set) {
      set = new Set<string>();
      map.set(key, set);
    }
    set.add(value);
  };

  for (const rel of allRelations) {
    for (const rule of appToEnvRules) {
      if (rel.relationType !== rule.relationType) continue;
      if (rule.direction === 'parent_to_child' || rule.direction === 'both') {
        const envId = envIdBySysId.get(rel.childSysId);
        if (envId) addToMapSet(appToEnvIds, rel.parentSysId, envId);
      }
      if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
        const envId = envIdBySysId.get(rel.parentSysId);
        if (envId) addToMapSet(appToEnvIds, rel.childSysId, envId);
      }
    }
    for (const rule of compToCompRules) {
      if (rel.relationType !== rule.relationType) continue;
      // Reverse links map discovered component -> upstream component toward the environment
      if (rule.direction === 'parent_to_child' || rule.direction === 'both') {
        addToMapSet(reverseCompAdj, rel.childSysId, rel.parentSysId);
      }
      if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
        addToMapSet(reverseCompAdj, rel.parentSysId, rel.childSysId);
      }
    }
  }

  // Fallback Business Apps with zero child Business Services
  const fallbackAppIdBySysId = new Map(
    allItems
      .filter((i) => i.kind === 'business_app' && !appToEnvIds.has(i.sysId))
      .map((i) => [i.sysId, i.id]),
  );

  for (const rel of allRelations) {
    for (const rule of envToCompRules) {
      if (rel.relationType !== rule.relationType) continue;
      if (rule.direction === 'parent_to_child' || rule.direction === 'both') {
        const envId =
          envIdBySysId.get(rel.parentSysId) ?? fallbackAppIdBySysId.get(rel.parentSysId);
        if (envId) addToMapSet(ciToEnvIdsViaRel, rel.childSysId, envId);
      }
      if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
        const envId = envIdBySysId.get(rel.childSysId) ?? fallbackAppIdBySysId.get(rel.childSysId);
        if (envId) addToMapSet(ciToEnvIdsViaRel, rel.parentSysId, envId);
      }
    }
  }

  const nodeEnvsByItemId = new Map<string, Array<{ envId: string; nodeKey: string }>>();
  const nodeEnvsByNodeKey = new Map<string, Array<{ envId: string; nodeKey: string }>>();
  for (const n of allNodes) {
    if (n.cmdbItemId) {
      const list = nodeEnvsByItemId.get(n.cmdbItemId) ?? [];
      list.push({ envId: n.environmentItemId, nodeKey: n.nodeKey });
      nodeEnvsByItemId.set(n.cmdbItemId, list);
    }
    const byKey = nodeEnvsByNodeKey.get(n.nodeKey) ?? [];
    byKey.push({ envId: n.environmentItemId, nodeKey: n.nodeKey });
    nodeEnvsByNodeKey.set(n.nodeKey, byKey);
  }

  return changes.map((chg) => {
    const unmatched: ChangeResolution = {
      matchType: 'unmatched',
      matchedEnvironmentIds: [],
      defaultEnvironmentId: null,
      matchedNodeKey: null,
    };

    if (!chg.cmdbCiSysId) {
      return { ...chg, resolution: unmatched };
    }

    const item = itemBySysId.get(chg.cmdbCiSysId);
    if (!item) {
      return { ...chg, resolution: unmatched };
    }

    if (item.kind === 'business_service') {
      return {
        ...chg,
        resolution: {
          matchType: 'environment',
          matchedEnvironmentIds: [item.id],
          defaultEnvironmentId: item.id,
          matchedNodeKey: null,
        },
      };
    }

    if (item.kind === 'business_app') {
      const envIds = Array.from(appToEnvIds.get(item.sysId) ?? []);
      if (envIds.length === 0) {
        // Fallback directly to the Business App itself
        return {
          ...chg,
          resolution: {
            matchType: 'business_app',
            matchedEnvironmentIds: [item.id],
            defaultEnvironmentId: item.id,
            matchedNodeKey: null,
          },
        };
      }
      return {
        ...chg,
        resolution: {
          matchType: 'business_app',
          matchedEnvironmentIds: envIds,
          defaultEnvironmentId: envIds.length === 1 ? (envIds[0] ?? null) : null,
          matchedNodeKey: null,
        },
      };
    }

    // Infrastructure CI: collect environments from diagramNodes and CMDB relations
    const envIdsSet = new Set<string>();
    const nodeMatches = [
      ...(nodeEnvsByItemId.get(item.id) ?? []),
      ...(nodeEnvsByNodeKey.get(item.sysId) ?? []),
    ];
    for (const nm of nodeMatches) envIdsSet.add(nm.envId);

    for (const envId of ciToEnvIdsViaRel.get(item.sysId) ?? []) envIdsSet.add(envId);

    // Bounded reverse traversal across component-to-component relations
    let frontier: string[] = [item.sysId];
    const visited = new Set<string>(frontier);
    for (let depth = 0; depth < schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
      const nextFrontier: string[] = [];
      for (const cur of frontier) {
        for (const upstream of reverseCompAdj.get(cur) ?? []) {
          for (const envId of ciToEnvIdsViaRel.get(upstream) ?? []) envIdsSet.add(envId);
          if (!visited.has(upstream)) {
            visited.add(upstream);
            nextFrontier.push(upstream);
          }
        }
      }
      frontier = nextFrontier;
    }

    const envIds = Array.from(envIdsSet);
    if (envIds.length === 0) {
      return { ...chg, resolution: unmatched };
    }

    const defaultEnvId = envIds[0] ?? null;
    const nodeInDefaultEnv = nodeMatches.find((nm) => nm.envId === defaultEnvId);

    return {
      ...chg,
      resolution: {
        matchType: 'component',
        matchedEnvironmentIds: envIds,
        defaultEnvironmentId: defaultEnvId,
        matchedNodeKey: nodeInDefaultEnv?.nodeKey ?? item.sysId,
      },
    };
  });
}

export async function listUpcomingResolvedChanges(): Promise<{
  changes: UpcomingChangeItem[];
  error: string | null;
  requireApprovedChg: boolean;
}> {
  const policy = await getChangePolicyConfig();
  try {
    const snow = await getSnowConnector();
    const raw = await snow.listUpcomingChangeRequests(100);
    const changes = await resolveChangesAgainstCmdb(raw);
    return {
      changes,
      error: null,
      requireApprovedChg: policy.requireApprovedChg,
    };
  } catch (err) {
    return {
      changes: [],
      error: formatHttpError(err) || 'Failed to load upcoming ServiceNow changes',
      requireApprovedChg: policy.requireApprovedChg,
    };
  }
}

export async function lookupResolvedChange(chgNumber: string): Promise<UpcomingChangeItem | null> {
  const snow = await getSnowConnector();
  const chg = await snow.lookupChangeRequest(chgNumber);
  if (!chg) return null;
  const [resolved] = await resolveChangesAgainstCmdb([chg]);
  return resolved ?? null;
}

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
