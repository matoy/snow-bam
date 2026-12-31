import {
  DEFAULT_CMDB_SCHEMA,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { describe, expect, it } from 'vitest';
import type { cmdbItems, cmdbRelations } from '../../db/schema.js';
import {
  buildRelationAdjacency,
  deriveCmdbHaPools,
  diagramRelationTypes,
  isCmdbItemVisibleOnDiagram,
  resolvePoolMembership,
  traverseEnvironmentCmdbGraph,
} from './scope.js';

type Item = typeof cmdbItems.$inferSelect;
type Relation = typeof cmdbRelations.$inferSelect;

const schema = DEFAULT_CMDB_SCHEMA;
const DEPENDS = 'Depends on::Used by';
const HOSTED = 'Hosted on::Hosts';

function item(sysId: string, sysClassName: string, overrides: Partial<Item> = {}): Item {
  return {
    id: `id-${sysId}`,
    sysId,
    sysClassName,
    kind: 'generic_ci',
    name: sysId.toUpperCase(),
    fqdn: null,
    ipAddress: null,
    category: null,
    manufacturer: null,
    os: null,
    itDomain: null,
    businessCriticality: null,
    operationalStatus: null,
    ownedBy: null,
    ownedByEmail: null,
    itApplicationOwner: null,
    managedByGroup: null,
    supportGroup: null,
    description: null,
    environmentName: null,
    snowDeepLink: null,
    attributes: {},
    lastSyncedAt: new Date(0),
    ...overrides,
  };
}

let relSeq = 0;
function rel(parentSysId: string, childSysId: string, relationType = DEPENDS): Relation {
  relSeq += 1;
  return {
    id: `rel-${relSeq}`,
    parentSysId,
    childSysId,
    relationType,
    source: 'cmdb',
    lastSyncedAt: new Date(0),
  };
}

function bySysId(items: Item[]): Map<string, Item> {
  return new Map(items.map((i) => [i.sysId, i]));
}

function withRelations(relations: CmdbRelationRule[], maxTraversalDepth = 5): CmdbSchemaConfig {
  return { ...schema, maxTraversalDepth, relations };
}

const envToComp = schema.relations.find((r) => r.role === 'environment_to_component')!;

describe('diagramRelationTypes', () => {
  it('keeps unique, enabled, non-empty diagram relation types only', () => {
    expect(diagramRelationTypes(schema)).toEqual([DEPENDS, HOSTED, 'Members::Member of']);
    const custom = withRelations([
      { ...envToComp, relationType: 'A' },
      { ...envToComp, relationType: 'B', enabled: false },
      { ...envToComp, relationType: '' },
      { ...envToComp, relationType: 'C', role: 'app_to_environment' },
      { ...envToComp, relationType: 'D', role: 'data_interface' },
      { ...envToComp, relationType: 'A', role: 'component_to_component' },
    ]);
    expect(diagramRelationTypes(custom)).toEqual(['A']);
  });
});

describe('buildRelationAdjacency', () => {
  it('indexes relations by parent and by child', () => {
    const a = rel('p', 'c1');
    const b = rel('p', 'c2');
    const index = buildRelationAdjacency([a, b]);
    expect(index.byParent.get('p')).toEqual([a, b]);
    expect(index.byChild.get('c1')).toEqual([a]);
    expect(index.byChild.get('c2')).toEqual([b]);
    expect(index.byParent.has('c1')).toBe(false);
  });
});

describe('isCmdbItemVisibleOnDiagram', () => {
  it.each([
    ['a server', item('s', 'cmdb_ci_server'), true],
    ['a retired server', item('s', 'cmdb_ci_server', { operationalStatus: ' Retired ' }), false],
    ['a data interface', item('d', 'cmdb_ci_server', { kind: 'data_interface' }), false],
    [
      'a wireless AP by category',
      item('w', 'cmdb_ci_netgear', { category: 'Wireless Access Point' }),
      false,
    ],
    [
      'a wireless AP by device type',
      item('w', 'cmdb_ci_netgear', { attributes: { device_type: 'Wireless Access Point' } }),
      false,
    ],
    ['an unknown class', item('u', 'cmdb_ci_unknown'), true],
  ])('handles %s', (_label, ci, expected) => {
    expect(isCmdbItemVisibleOnDiagram(ci, schema)).toBe(expected);
  });
});

describe('resolvePoolMembership', () => {
  const lb = 'cmdb_ci_lb_service';

  it('follows the automatic pool when nothing was saved', () => {
    expect(resolvePoolMembership(undefined, lb, 'auto')).toEqual({
      autoRedundancyGroupId: 'auto',
      autoRedundancyGroupIds: ['auto'],
      poolMembershipOverride: false,
      redundancyGroupId: 'auto',
      redundancyGroupIds: ['auto'],
    });
    expect(resolvePoolMembership(undefined, 'cmdb_ci_server', undefined)).toEqual({
      autoRedundancyGroupId: null,
      autoRedundancyGroupIds: [],
      poolMembershipOverride: false,
      redundancyGroupId: null,
      redundancyGroupIds: [],
    });
    expect(resolvePoolMembership(undefined, 'cmdb_ci_server', ['p1', 'p2'])).toEqual({
      autoRedundancyGroupId: 'p1',
      autoRedundancyGroupIds: ['p1', 'p2'],
      poolMembershipOverride: false,
      redundancyGroupId: 'p1',
      redundancyGroupIds: ['p1', 'p2'],
    });
  });

  it('treats legacy null overrides as automatic only for LB services without a saved pool', () => {
    const legacy = { redundancyGroupId: null, poolMembershipOverride: null };
    expect(resolvePoolMembership(legacy, lb, 'auto')).toMatchObject({
      poolMembershipOverride: false,
      redundancyGroupId: 'auto',
      redundancyGroupIds: ['auto'],
    });
    expect(resolvePoolMembership(legacy, 'cmdb_ci_server', 'auto')).toMatchObject({
      poolMembershipOverride: true,
      redundancyGroupId: null,
      redundancyGroupIds: [],
    });
    expect(
      resolvePoolMembership({ ...legacy, redundancyGroupId: 'manual' }, lb, 'auto'),
    ).toMatchObject({
      poolMembershipOverride: true,
      redundancyGroupId: 'manual',
      redundancyGroupIds: ['manual'],
    });
  });

  it('honours an explicit override flag', () => {
    expect(
      resolvePoolMembership(
        { redundancyGroupId: 'manual', poolMembershipOverride: false },
        'cmdb_ci_server',
        'auto',
      ),
    ).toMatchObject({
      poolMembershipOverride: false,
      redundancyGroupId: 'auto',
      redundancyGroupIds: ['auto'],
    });
    expect(
      resolvePoolMembership({ redundancyGroupId: null, poolMembershipOverride: true }, lb, 'auto'),
    ).toEqual({
      autoRedundancyGroupId: 'auto',
      autoRedundancyGroupIds: ['auto'],
      poolMembershipOverride: true,
      redundancyGroupId: null,
      redundancyGroupIds: [],
    });
  });
});

describe('traverseEnvironmentCmdbGraph', () => {
  const env = item('env', 'cmdb_ci_service', { kind: 'business_service' });
  const lbs = item('lbs', 'cmdb_ci_lb_service');
  const pool = item('pool', 'cmdb_ci_lb_pool');
  const s1 = item('s1', 'cmdb_ci_server');
  const s2 = item('s2', 'cmdb_ci_server');
  const db = item('db', 'cmdb_ci_database');
  const cmdb = bySysId([env, lbs, pool, s1, s2, db]);
  const relations = [
    rel('env', 'lbs'),
    rel('lbs', 'pool'),
    rel('pool', 's1'),
    rel('pool', 's2'),
    rel('pool', 's1'),
    rel('db', 's1', HOSTED),
    rel('s2', 'env'),
  ];

  it('walks environment and component rules, recording labelled edges once', () => {
    const result = traverseEnvironmentCmdbGraph(
      'env',
      buildRelationAdjacency(relations),
      cmdb,
      schema,
    );
    expect([...result.componentSysIds].sort()).toEqual(['db', 'lbs', 'pool', 's1', 's2']);
    expect(
      result.componentEdges.map((e) => [e.sourceSysId, e.targetSysId, e.edgeLabel, e.edgeStyle]),
    ).toEqual([
      ['lbs', 'pool', 'Pool', 'solid'],
      ['pool', 's1', 'Member', 'dashed'],
      ['pool', 's2', 'Member', 'dashed'],
      ['s1', 'db', 'Hosts', 'solid'],
    ]);
    expect(result.componentEdges[0]).toMatchObject({ id: 'rel-2', relationType: DEPENDS });
    expect(result.parentByChildSysId.get('db')).toBe('s1');
    expect(result.parentByChildSysId.has('lbs')).toBe(false);
  });

  it('stops at the configured traversal depth', () => {
    const shallow = { ...schema, maxTraversalDepth: 1 };
    const result = traverseEnvironmentCmdbGraph(
      'env',
      buildRelationAdjacency(relations),
      cmdb,
      shallow,
    );
    expect([...result.componentSysIds].sort()).toEqual(['lbs', 'pool']);
  });

  it('enforces class filters except for the source of a fallback business app', () => {
    const app = item('app', 'cmdb_ci_business_app', { kind: 'business_app' });
    const notEnv = item('other', 'cmdb_ci_appl', { kind: 'generic_ci' });
    const workstation = item('pc', 'cmdb_ci_computer');
    const graph = bySysId([app, notEnv, workstation, s1]);
    const adjacency = buildRelationAdjacency([
      rel('app', 's1'),
      rel('other', 's1'),
      rel('app', 'pc'),
    ]);
    expect([
      ...traverseEnvironmentCmdbGraph('app', adjacency, graph, schema).componentSysIds,
    ]).toEqual(['s1']);
    expect(
      traverseEnvironmentCmdbGraph('other', adjacency, graph, schema).componentSysIds.size,
    ).toBe(0);
  });

  it('supports reverse and bidirectional rules with blank labels', () => {
    const rules = withRelations([
      { ...envToComp, direction: 'child_to_parent', fromClasses: [], toClasses: [] },
      {
        ...envToComp,
        role: 'component_to_component',
        relationType: 'Peer',
        direction: 'both',
        fromClasses: [],
        toClasses: [],
        edgeLabel: '  ',
        edgeStyle: 'dashed',
      },
    ]);
    const adjacency = buildRelationAdjacency([
      rel('s1', 'env'),
      rel('s1', 's2', 'Peer'),
      rel('db', 's2', 'Peer'),
      rel('s1', 'env', 'Peer'),
    ]);
    const result = traverseEnvironmentCmdbGraph('env', adjacency, cmdb, rules);
    expect([...result.componentSysIds]).toEqual(['s1', 's2', 'db']);
    expect(result.componentEdges.map((e) => [e.sourceSysId, e.targetSysId, e.edgeLabel])).toEqual([
      ['s1', 's2', null],
      ['s1', 'env', null],
      ['s2', 's1', null],
      ['s2', 'db', null],
      ['db', 's2', null],
    ]);
    expect(result.parentByChildSysId.get('s1')).toBe('s2');
    expect(result.parentByChildSysId.get('db')).toBe('s2');
  });
});

describe('deriveCmdbHaPools', () => {
  const pool = item('pool', 'cmdb_ci_lb_pool');
  const pool2 = item('pool2', 'cmdb_ci_lb_pool');
  const lbs = item('lbs', 'cmdb_ci_lb_service');
  const s1 = item('s1', 'cmdb_ci_server');
  const s2 = item('s2', 'cmdb_ci_server');
  const retired = item('old', 'cmdb_ci_server', { operationalStatus: 'retired' });
  const outside = item('out', 'cmdb_ci_server');
  const cmdb = bySysId([pool, pool2, lbs, s1, s2, retired, outside]);
  const edge = (sourceSysId: string, targetSysId: string) => ({
    id: `${sourceSysId}-${targetSysId}`,
    sourceSysId,
    targetSysId,
    relationType: DEPENDS,
    edgeLabel: null,
    edgeStyle: 'solid' as const,
  });
  const traversed = {
    componentSysIds: new Set(['pool', 'pool2', 'lbs', 's1', 's2', 'old']),
    componentEdges: [
      edge('pool', 's1'),
      edge('pool', 'lbs'),
      edge('pool', 'pool2'),
      edge('pool', 'old'),
      edge('pool', 'out'),
      edge('pool', 'missing'),
      edge('s2', 's1'),
      edge('pool2', 's1'),
      edge('pool2', 's2'),
    ],
  };
  const saved: RedundancyGroup = {
    id: 'saved-group',
    name: 'Saved',
    minHealthy: 2,
    color: '#000000',
    positionX: 1,
    positionY: 2,
    width: 3,
    height: 4,
    cmdbPoolSysId: 'pool2',
  };

  it('creates deterministic groups for new pools, reuses saved ones and assigns members', () => {
    const result = deriveCmdbHaPools('env-1', traversed, cmdb, [saved], schema);
    expect([...result.poolSysIds]).toEqual(['pool', 'pool2']);
    const created = result.groupByPoolSysId.get('pool')!;
    expect(created).toMatchObject({
      name: 'POOL',
      minHealthy: 1,
      color: '#0ea5e9',
      positionX: null,
      positionY: null,
      width: null,
      height: null,
      cmdbPoolSysId: 'pool',
    });
    expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(
      deriveCmdbHaPools('env-1', traversed, cmdb, [], schema).groupByPoolSysId.get('pool')!.id,
    ).toBe(created.id);
    expect(
      deriveCmdbHaPools('env-2', traversed, cmdb, [], schema).groupByPoolSysId.get('pool')!.id,
    ).not.toBe(created.id);
    expect(result.groupByPoolSysId.get('pool2')).toBe(saved);
    expect(result.mergedGroups).toEqual([saved, created]);
    expect(Object.fromEntries(result.autoGroupIdByMemberSysId)).toEqual({
      s1: created.id,
      lbs: created.id,
      s2: 'saved-group',
    });
    expect(Object.fromEntries(result.autoGroupIdsByMemberSysId)).toEqual({
      s1: [created.id, 'saved-group'],
      lbs: [created.id],
      s2: ['saved-group'],
    });
  });

  it('can exclude LB services from pool membership and ignores retired pools', () => {
    const result = deriveCmdbHaPools('env-1', traversed, cmdb, [], schema, false);
    expect(result.autoGroupIdByMemberSysId.has('lbs')).toBe(false);
    expect(result.mergedGroups).toHaveLength(2);

    const retiredPools = bySysId([
      { ...pool, operationalStatus: 'Retired' },
      { ...pool2, operationalStatus: 'retired' },
      s1,
    ]);
    const none = deriveCmdbHaPools('env-1', traversed, retiredPools, [], schema);
    expect(none.poolSysIds.size).toBe(0);
    expect(none.autoGroupIdByMemberSysId.size).toBe(0);
    expect(none.mergedGroups).toEqual([]);
  });

  it('skips members that are load balancers or hidden pools', () => {
    const lbSchema: CmdbSchemaConfig = {
      ...schema,
      classes: [
        ...schema.classes,
        {
          id: 'lb_appliance',
          sysClassName: 'cmdb_ci_lb_appliance',
          label: 'LB appliance',
          kind: 'load_balancer',
          matchMode: 'exact',
          categoryFilter: [],
          showOnDiagram: true,
          enabled: true,
        },
      ],
    };
    const hiddenPools: CmdbSchemaConfig = {
      ...lbSchema,
      classes: lbSchema.classes.map((c) =>
        c.id === 'lb_pool' ? { ...c, showOnDiagram: false } : c,
      ),
    };
    const graph = {
      componentSysIds: new Set(['pool', 'f5', 's1']),
      componentEdges: [edge('pool', 'f5'), edge('pool', 's1')],
    };
    const members = bySysId([pool, item('f5', 'cmdb_ci_lb_appliance'), s1]);
    const result = deriveCmdbHaPools('env', graph, members, [], lbSchema);
    expect([...result.autoGroupIdByMemberSysId.keys()]).toEqual(['s1']);
    expect(deriveCmdbHaPools('env', graph, members, [], hiddenPools).poolSysIds.size).toBe(0);
  });

  it('omits suppressed CMDB pools while keeping their sysIds excluded from plain nodes', () => {
    const result = deriveCmdbHaPools('env-1', traversed, cmdb, [saved], schema, true, ['pool']);
    expect([...result.poolSysIds]).toEqual(['pool', 'pool2']);
    expect(result.groupByPoolSysId.has('pool')).toBe(false);
    expect(result.groupByPoolSysId.get('pool2')).toBe(saved);
    expect(result.mergedGroups).toEqual([saved]);
    expect(Object.fromEntries(result.autoGroupIdByMemberSysId)).toEqual({
      s1: 'saved-group',
      s2: 'saved-group',
    });
  });
});
