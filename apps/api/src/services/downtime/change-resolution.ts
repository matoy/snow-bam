import {
  resolveEffectiveCmdbSchema,
  type ChangeRequestInfo,
  type ChangeResolution,
  type UpcomingChangeItem,
} from '@snow-bam/shared';
import { getDb } from '../../db/client.js';
import { cmdbItems, cmdbRelations, diagramNodes } from '../../db/schema.js';
import { getSnowConnector } from '../../connectors/factory.js';
import { getChangePolicyConfig, getServiceNowConfig } from '../settings.service.js';
import { formatHttpError } from '../../security/http-client.js';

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
