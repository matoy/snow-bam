import {
  ServiceNowConfigSchema,
  type ChangeRequestInfo,
  type CmdbRelationRule,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cmdbItems, cmdbRelations, diagramNodes } from '../../db/schema.js';

interface MockState {
  items: Array<{ id: string; sysId: string; kind: string }>;
  relations: Array<{ parentSysId: string; childSysId: string; relationType: string }>;
  nodes: Array<{ environmentItemId: string; nodeKey: string; cmdbItemId: string | null }>;
  snowConfig: ServiceNowConfig | null;
  getDb: { calls: number };
  connector: {
    listUpcomingChangeRequests: (limit: number) => Promise<unknown[]>;
    lookupChangeRequest: (number: string) => Promise<unknown>;
  };
}

const state = vi.hoisted((): MockState => ({
  items: [],
  relations: [],
  nodes: [],
  snowConfig: null,
  getDb: { calls: 0 },
  connector: {
    listUpcomingChangeRequests: () => Promise.resolve([]),
    lookupChangeRequest: () => Promise.resolve(null),
  },
}));

vi.mock('../../db/client.js', () => ({
  getDb: () => {
    state.getDb.calls += 1;
    return {
      select: () => ({
        from: (table: unknown) =>
          Promise.resolve(
            table === cmdbItems
              ? state.items
              : table === cmdbRelations
                ? state.relations
                : table === diagramNodes
                  ? state.nodes
                  : [],
          ),
      }),
    };
  },
}));
vi.mock('../settings.service.js', () => ({
  getServiceNowConfig: async () => state.snowConfig,
  getChangePolicyConfig: async () => ({ requireApprovedChg: true }),
}));
vi.mock('../../connectors/factory.js', () => ({
  getSnowConnector: async () => state.connector,
}));

const { listUpcomingResolvedChanges, lookupResolvedChange, resolveChangesAgainstCmdb } =
  await import('./change-resolution.js');

const DEPENDS = 'Depends on::Used by';
const INSTANTIATES = 'Instantiates::Instance of';

function change(cmdbCiSysId: string | null, number = 'CHG0000001'): ChangeRequestInfo {
  return {
    number,
    sysId: `sys-${number}`,
    shortDescription: 'Patch',
    state: 'scheduled',
    approval: 'approved',
    isApproved: true,
    startDate: null,
    endDate: null,
    cmdbCiSysId,
    cmdbCiName: null,
    cmdbCiClass: null,
    snowDeepLink: null,
    rejectionReason: null,
  };
}

async function resolve(sysId: string | null) {
  const [result] = await resolveChangesAgainstCmdb([change(sysId)]);
  return result!.resolution;
}

function customSchema(relations: CmdbRelationRule[], maxTraversalDepth = 5): ServiceNowConfig {
  return ServiceNowConfigSchema.parse({
    cmdbSchema: { maxTraversalDepth, classes: [], relations },
  });
}

function rule(
  role: CmdbRelationRule['role'],
  relationType: string,
  direction: CmdbRelationRule['direction'],
  enabled = true,
): CmdbRelationRule {
  return {
    id: `${role}-${relationType}-${direction}`,
    label: role,
    role,
    relationType,
    direction,
    fromClasses: [],
    toClasses: [],
    edgeLabel: '',
    edgeStyle: 'solid',
    enabled,
  };
}

const unmatched = {
  matchType: 'unmatched',
  matchedEnvironmentIds: [],
  defaultEnvironmentId: null,
  matchedNodeKey: null,
};

beforeEach(() => {
  state.snowConfig = ServiceNowConfigSchema.parse({});
  state.getDb.calls = 0;
  state.items = [
    { id: 'app-1', sysId: 'app', kind: 'business_app' },
    { id: 'lonely-app', sysId: 'lonely', kind: 'business_app' },
    { id: 'single-app', sysId: 'single', kind: 'business_app' },
    { id: 'env-1', sysId: 'env1', kind: 'business_service' },
    { id: 'env-2', sysId: 'env2', kind: 'business_service' },
    { id: 'srv-1', sysId: 'srv1', kind: 'server' },
    { id: 'srv-2', sysId: 'srv2', kind: 'server' },
    { id: 'lbs-1', sysId: 'lbs', kind: 'load_balancer' },
    { id: 'pool-1', sysId: 'pool', kind: 'ha_pool' },
    { id: 'orphan-1', sysId: 'orphan', kind: 'server' },
    { id: 'direct-1', sysId: 'direct', kind: 'server' },
  ];
  state.relations = [
    { parentSysId: 'app', childSysId: 'env1', relationType: INSTANTIATES },
    { parentSysId: 'app', childSysId: 'env2', relationType: INSTANTIATES },
    { parentSysId: 'app', childSysId: 'srv1', relationType: INSTANTIATES },
    { parentSysId: 'single', childSysId: 'env2', relationType: INSTANTIATES },
    { parentSysId: 'env1', childSysId: 'srv1', relationType: DEPENDS },
    { parentSysId: 'env2', childSysId: 'lbs', relationType: DEPENDS },
    { parentSysId: 'lbs', childSysId: 'pool', relationType: DEPENDS },
    { parentSysId: 'pool', childSysId: 'srv2', relationType: DEPENDS },
    { parentSysId: 'lonely', childSysId: 'direct', relationType: DEPENDS },
    { parentSysId: 'srv2', childSysId: 'orphan', relationType: 'Unknown' },
  ];
  state.nodes = [];
});

describe('resolveChangesAgainstCmdb', () => {
  it('returns nothing without touching the database for an empty list', async () => {
    expect(await resolveChangesAgainstCmdb([])).toEqual([]);
    expect(state.getDb.calls).toBe(0);
  });

  it('keeps the change fields and reports unknown CIs as unmatched', async () => {
    const [result] = await resolveChangesAgainstCmdb([change(null, 'CHG1')]);
    expect(result).toEqual({ ...change(null, 'CHG1'), resolution: unmatched });
    expect(await resolve('missing')).toEqual(unmatched);
    expect(await resolve('orphan')).toEqual(unmatched);
  });

  it('matches environments and business apps', async () => {
    expect(await resolve('env1')).toEqual({
      matchType: 'environment',
      matchedEnvironmentIds: ['env-1'],
      defaultEnvironmentId: 'env-1',
      matchedNodeKey: null,
    });
    expect(await resolve('app')).toEqual({
      matchType: 'business_app',
      matchedEnvironmentIds: ['env-1', 'env-2'],
      defaultEnvironmentId: null,
      matchedNodeKey: null,
    });
    expect(await resolve('single')).toEqual({
      matchType: 'business_app',
      matchedEnvironmentIds: ['env-2'],
      defaultEnvironmentId: 'env-2',
      matchedNodeKey: null,
    });
    expect(await resolve('lonely')).toEqual({
      matchType: 'business_app',
      matchedEnvironmentIds: ['lonely-app'],
      defaultEnvironmentId: 'lonely-app',
      matchedNodeKey: null,
    });
  });

  it('resolves components through relations, upstream components and diagram nodes', async () => {
    expect(await resolve('srv1')).toEqual({
      matchType: 'component',
      matchedEnvironmentIds: ['env-1'],
      defaultEnvironmentId: 'env-1',
      matchedNodeKey: 'srv1',
    });
    expect(await resolve('srv2')).toMatchObject({
      matchType: 'component',
      matchedEnvironmentIds: ['env-2'],
      matchedNodeKey: 'srv2',
    });
    expect(await resolve('direct')).toMatchObject({
      matchedEnvironmentIds: ['lonely-app'],
      defaultEnvironmentId: 'lonely-app',
    });

    state.nodes = [
      { environmentItemId: 'env-1', nodeKey: 'other-key', cmdbItemId: null },
      { environmentItemId: 'env-2', nodeKey: 'custom-key', cmdbItemId: 'srv-1' },
      { environmentItemId: 'env-1', nodeKey: 'srv1', cmdbItemId: null },
      { environmentItemId: 'env-1', nodeKey: 'pool', cmdbItemId: 'pool-1' },
    ];
    expect(await resolve('srv1')).toEqual({
      matchType: 'component',
      matchedEnvironmentIds: ['env-2', 'env-1'],
      defaultEnvironmentId: 'env-2',
      matchedNodeKey: 'custom-key',
    });
    expect(await resolve('orphan')).toEqual(unmatched);
  });

  it('limits upstream traversal to the configured depth', async () => {
    const rules = [
      rule('environment_to_component', DEPENDS, 'parent_to_child'),
      rule('component_to_component', DEPENDS, 'parent_to_child'),
    ];
    state.snowConfig = customSchema(rules, 1);
    expect(await resolve('pool')).toMatchObject({ matchedEnvironmentIds: ['env-2'] });
    expect(await resolve('srv2')).toEqual(unmatched);
    state.snowConfig = customSchema(rules, 2);
    expect(await resolve('srv2')).toMatchObject({ matchedEnvironmentIds: ['env-2'] });
  });

  it.each(['child_to_parent', 'both'] as const)(
    'supports %s relation rules and ignores disabled ones',
    async (direction) => {
      state.relations = [
        { parentSysId: 'env1', childSysId: 'app', relationType: 'A2E' },
        { parentSysId: 'srv1', childSysId: 'env1', relationType: 'E2C' },
        { parentSysId: 'srv2', childSysId: 'srv1', relationType: 'C2C' },
        { parentSysId: 'direct', childSysId: 'lonely', relationType: 'E2C' },
        { parentSysId: 'pool', childSysId: 'env2', relationType: 'OFF' },
      ];
      state.snowConfig = customSchema([
        rule('app_to_environment', 'A2E', direction),
        rule('environment_to_component', 'E2C', direction),
        rule('component_to_component', 'C2C', direction),
        rule('environment_to_component', 'OFF', direction, false),
      ]);
      expect(await resolve('app')).toMatchObject({ matchedEnvironmentIds: ['env-1'] });
      expect(await resolve('srv1')).toMatchObject({ matchedEnvironmentIds: ['env-1'] });
      expect(await resolve('srv2')).toMatchObject({ matchedEnvironmentIds: ['env-1'] });
      expect(await resolve('direct')).toMatchObject({ matchedEnvironmentIds: ['lonely-app'] });
      expect(await resolve('pool')).toEqual(unmatched);
    },
  );
});

describe('ServiceNow change lookups', () => {
  it('lists upcoming changes with their resolution and reports connector failures', async () => {
    const list = vi.fn(async () => [change('env1')]);
    state.connector.listUpcomingChangeRequests = list;
    expect(await listUpcomingResolvedChanges()).toEqual({
      changes: [
        { ...change('env1'), resolution: expect.objectContaining({ matchType: 'environment' }) },
      ],
      error: null,
      requireApprovedChg: true,
    });
    expect(list).toHaveBeenCalledWith(100);

    state.connector.listUpcomingChangeRequests = async () => {
      throw new Error('ServiceNow unreachable');
    };
    expect(await listUpcomingResolvedChanges()).toEqual({
      changes: [],
      error: 'ServiceNow unreachable',
      requireApprovedChg: true,
    });
    state.connector.listUpcomingChangeRequests = () => Promise.reject('');
    expect((await listUpcomingResolvedChanges()).error).toBe(
      'Failed to load upcoming ServiceNow changes',
    );
  });

  it('resolves a single change by number', async () => {
    state.connector.lookupChangeRequest = async () => null;
    expect(await lookupResolvedChange('CHG404')).toBeNull();
    const lookup = vi.fn(async () => change('srv1', 'CHG2'));
    state.connector.lookupChangeRequest = lookup;
    expect(await lookupResolvedChange('CHG2')).toMatchObject({
      number: 'CHG2',
      resolution: { matchType: 'component', defaultEnvironmentId: 'env-1' },
    });
    expect(lookup).toHaveBeenCalledWith('CHG2');
  });
});
