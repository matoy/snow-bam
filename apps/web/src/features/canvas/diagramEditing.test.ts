import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NodeChangeset } from '@xyflow/react';
import {
  EnvironmentDiagramResponseSchema,
  type DiagramNode,
  type EnvironmentDiagramResponse,
} from '@snow-bam/shared';
import { buildDiagramSavePayload, expandHaPoolDragChanges } from './buildFlowElements';
import { useCanvasSelection } from './useCanvasSelection';
import { useDiagramEdges } from './useDiagramEdges';
import { useDiagramEditor } from './useDiagramEditor';

const POOL_ID = '10000000-0000-4000-8000-000000000001';
const POOL_2_ID = '10000000-0000-4000-8000-000000000002';
const NOTE_ID = '20000000-0000-4000-8000-000000000001';
const ZONE_ID = '20000000-0000-4000-8000-000000000002';

function node(nodeKey: string, patch: Partial<DiagramNode> = {}): DiagramNode {
  return {
    id: crypto.randomUUID(),
    nodeKey,
    source: 'cmdb',
    cmdbItemId: null,
    sysId: nodeKey,
    sysClassName: 'cmdb_ci_server',
    kind: 'server',
    label: nodeKey,
    subtitle: null,
    description: null,
    fqdn: null,
    ipAddress: null,
    category: null,
    manufacturer: null,
    operationalStatus: null,
    ownedBy: null,
    supportGroup: null,
    iconKey: 'server-generic',
    customIconKey: null,
    impact: 'critical',
    redundancyGroupId: null,
    redundancyGroupIds: [],
    positionX: 0,
    positionY: 0,
    parentNodeKey: null,
    isSharedOrNetwork: false,
    attributes: {},
    snowDeepLink: null,
    binding: { mode: 'auto', hostId: null, hostName: null, serviceIds: [], serviceNames: [] },
    health: {
      status: 'OK',
      hostId: null,
      hostName: null,
      hostStatus: null,
      output: null,
      inDowntime: false,
      acknowledged: false,
      matchedBy: 'none',
      services: [],
      lastSyncedAt: null,
      deepLink: null,
    },
    ...patch,
  };
}

const edge = (source: string, target: string) => ({
  id: crypto.randomUUID(),
  sourceNodeKey: source,
  targetNodeKey: target,
  label: null,
  relationType: 'Depends on::Used by',
  source: 'cmdb',
});

const diagram: EnvironmentDiagramResponse = EnvironmentDiagramResponseSchema.parse({
  environment: {
    id: crypto.randomUUID(),
    sysId: 'env',
    name: 'Env',
    businessAppId: null,
    businessAppSysId: null,
    businessAppName: null,
    snowDeepLink: null,
    environmentType: null,
    ownedBy: null,
    ownedByEmail: null,
    supportGroup: null,
    lastCmdbSyncAt: null,
    lastCentreonSyncAt: null,
  },
  canEdit: true,
  requiresSafeguardForDowntime: false,
  manualDowntimeAllowed: true,
  hasLayoutSaved: true,
  nodes: [
    node('web1', { redundancyGroupId: POOL_ID, positionX: 100, positionY: 200 }),
    node('web2', { redundancyGroupId: POOL_ID, positionX: 400, positionY: 200 }),
    node('db', { positionX: 100, positionY: 500 }),
  ],
  edges: [edge('web1', 'db'), edge('web2', 'db')],
  suppressedEdges: [],
  annotations: [
    { id: NOTE_ID, kind: 'note', title: 'N', content: '', positionX: 0, positionY: 0 },
    { id: ZONE_ID, kind: 'zone', title: 'Z', content: '', positionX: 0, positionY: 0 },
  ],
  redundancyGroups: [
    { id: POOL_ID, name: 'Web pool', minHealthy: 1, cmdbPoolSysId: 'pool-sys-1' },
    { id: POOL_2_ID, name: 'Data pool', minHealthy: 2, cmdbPoolSysId: 'pool-sys-2' },
  ],
  health: {
    status: 'OK',
    inDowntime: false,
    acknowledged: false,
    degraded: false,
    counts: {
      total: 3,
      ok: 3,
      warning: 0,
      critical: 0,
      unknown: 0,
      unmonitored: 0,
      inDowntime: 0,
      acknowledged: 0,
      informational: 0,
    },
    groups: [],
  },
});

function setup(canEdit = true) {
  const { result } = renderHook(() => {
    const selection = useCanvasSelection();
    const editor = useDiagramEditor({
      canEdit,
      activeHealthGroups: undefined,
      selection,
      onZoneTitlePointerDown: vi.fn(),
    });
    const edges = useDiagramEdges({ ...editor, canEdit, selection });
    return { selection, ...editor, ...edges };
  });
  act(() => result.current.applyDiagramSnapshot(diagram, false));
  return { result, payload: () => buildDiagramSavePayload(result.current) };
}

const connect = (source: string, target: string) => ({
  source,
  target,
  sourceHandle: null,
  targetHandle: null,
});

describe('diagram editing', () => {
  it('saves an untouched diagram unchanged', () => {
    const saved = setup().payload();
    expect(
      saved.nodes.map(({ nodeKey, positionX, positionY }) => [nodeKey, positionX, positionY]),
    ).toEqual([
      ['web1', 100, 200],
      ['web2', 400, 200],
      ['db', 100, 500],
    ]);
    expect(saved.edges).toHaveLength(2);
    expect(saved.suppressedEdges).toEqual([]);
    expect(saved.annotations.map(({ id }) => id)).toEqual([NOTE_ID, ZONE_ID]);
  });

  it('draws zones and pools behind components, and notes in front', () => {
    const { result } = setup();
    const zIndex = (id: string) => result.current.rfNodes.find((n) => n.id === id)!.zIndex!;
    expect(zIndex(`ann-${ZONE_ID}`)).toBeLessThan(zIndex(`pool-${POOL_ID}`));
    expect(zIndex(`pool-${POOL_ID}`)).toBeLessThan(zIndex('web1'));
    expect(zIndex('web1')).toBeLessThan(zIndex(`ann-${NOTE_ID}`));
  });

  it('remembers a removed CMDB link once, so that the next sync does not restore it', () => {
    const { result, payload } = setup();
    const [first] = result.current.rfEdges;
    act(() => result.current.selection.select('edge', first!.id));
    act(() => result.current.deleteEdgesByIds([first!.id]));
    expect(result.current.selection.idOf('edge')).toBeNull();
    expect(payload().suppressedEdges).toEqual([
      { sourceNodeKey: 'web1', targetNodeKey: 'db', relationType: 'Depends on::Used by' },
    ]);

    act(() => result.current.onConnect(connect('web1', 'db')));
    const manual = result.current.rfEdges.find(({ source }) => source === 'web1')!;
    act(() => result.current.deleteEdgesByIds([manual.id]));
    expect(payload().suppressedEdges).toHaveLength(1);
  });

  it('turns only Pool -> Component links into memberships, keeps Component -> Pool normal, and supports multi-pool membership', () => {
    const { result, payload } = setup();
    // Component -> Pool is a normal upstream link and must NOT assign membership
    act(() => result.current.onConnect(connect('db', `pool-${POOL_ID}`)));
    expect(payload().nodes[2]).toMatchObject({ redundancyGroupId: null, redundancyGroupIds: [] });
    const upstreamLink = result.current.rfEdges.find(
      (e) => e.source === 'db' && e.target === `pool-${POOL_ID}`,
    )!;
    expect(upstreamLink).toBeDefined();
    expect(
      (upstreamLink.data as { poolMembership?: boolean } | undefined)?.poolMembership,
    ).toBeUndefined();

    // Deleting an upstream Component -> Pool link leaves membership untouched
    act(() => result.current.deleteEdgesByIds([upstreamLink.id]));
    expect(payload().nodes[2]).toMatchObject({ redundancyGroupId: null, redundancyGroupIds: [] });

    // Pool -> Component assigns membership with a dashed link
    act(() => result.current.onConnect(connect(`pool-${POOL_ID}`, 'db')));
    act(() => result.current.onConnect(connect(`pool-${POOL_ID}`, 'db')));
    let poolLinks = result.current.rfEdges.filter(
      (e) => e.source.startsWith('pool-') && e.target === 'db',
    );
    expect(poolLinks).toHaveLength(1);
    expect(poolLinks[0]!.label).toBe('Web pool');
    expect(payload().nodes[2]).toMatchObject({
      redundancyGroupId: POOL_ID,
      redundancyGroupIds: [POOL_ID],
      poolMembershipOverride: true,
    });

    // Linking from a second pool adds db to BOTH pools and keeps both dashed links
    act(() => result.current.onConnect(connect(`pool-${POOL_2_ID}`, 'db')));
    poolLinks = result.current.rfEdges.filter(
      (e) => e.source.startsWith('pool-') && e.target === 'db',
    );
    expect(poolLinks.map((e) => e.source).sort()).toEqual([`pool-${POOL_ID}`, `pool-${POOL_2_ID}`]);
    expect(payload().nodes[2]).toMatchObject({
      redundancyGroupId: POOL_ID,
      redundancyGroupIds: [POOL_ID, POOL_2_ID],
      poolMembershipOverride: true,
    });

    // Deleting the first link detaches ONLY POOL_ID while keeping POOL_2_ID
    const firstPoolLink = poolLinks.find((e) => e.source === `pool-${POOL_ID}`)!;
    act(() => result.current.deleteEdgesByIds([firstPoolLink.id]));
    expect(payload().nodes[2]).toMatchObject({
      redundancyGroupId: POOL_2_ID,
      redundancyGroupIds: [POOL_2_ID],
      poolMembershipOverride: true,
    });
  });

  it('deletes a CMDB pool with its links, keeps its members, records suppression and closes its inspector', () => {
    const { result, payload } = setup();
    act(() => result.current.onConnect(connect(`pool-${POOL_ID}`, 'db')));
    act(() => result.current.selection.select('group', POOL_ID));
    act(() => result.current.deletePoolById(POOL_ID));
    const saved = payload();
    expect(saved.redundancyGroups.map((g) => g.id)).toEqual([POOL_2_ID]);
    expect(saved.suppressedCmdbPoolSysIds).toEqual(['pool-sys-1']);
    expect(saved.nodes.map((n) => n.redundancyGroupId)).toEqual([null, null, null]);
    expect(saved.edges).toHaveLength(2);
    expect(result.current.rfNodes.some(({ id }) => id === `pool-${POOL_ID}`)).toBe(false);
    expect(result.current.selection.idOf('group')).toBeNull();
  });

  it('assigns components to a pool via Pool -> Component links, frames them, and detaches a member cleanly', () => {
    const { result, payload } = setup();
    act(() => result.current.onConnect(connect(`pool-${POOL_2_ID}`, 'web2')));
    act(() => result.current.onConnect(connect(`pool-${POOL_2_ID}`, 'db')));
    act(() => result.current.fitPoolToMembers(POOL_2_ID));
    const saved = payload();
    expect(saved.nodes.map((n) => n.redundancyGroupIds)).toEqual([
      [POOL_ID],
      [POOL_ID, POOL_2_ID],
      [POOL_2_ID],
    ]);
    const frame = saved.redundancyGroups.find(({ id }) => id === POOL_2_ID)!;
    expect(frame.positionX!).toBeLessThan(100);
    expect(frame.positionY!).toBeLessThan(200);
    expect(frame.positionX! + frame.width!).toBeGreaterThan(400);
    expect(frame.positionY! + frame.height!).toBeGreaterThan(500);

    // Detaching db clears its membership and removes its manual pool -> db link
    act(() => result.current.removeMemberFromPool(POOL_2_ID, 'db'));
    expect(payload().nodes[2]).toMatchObject({
      redundancyGroupId: null,
      poolMembershipOverride: true,
    });
    expect(
      result.current.rfEdges.some((e) => e.source === `pool-${POOL_2_ID}` && e.target === 'db'),
    ).toBe(false);

    // Detaching a CMDB pool member also suppresses its CMDB pool -> member edge
    act(() =>
      result.current.setRfEdges((eds) => [
        ...eds,
        {
          id: 'cmdb-pool-web1',
          source: `pool-${POOL_ID}`,
          target: 'web1',
          label: 'Member',
          style: { strokeDasharray: '5 5' },
          data: { source: 'cmdb', relationType: 'Depends on::Used by' },
        },
      ]),
    );
    act(() => result.current.removeMemberFromPool(POOL_ID, 'web1'));
    expect(payload().nodes[0]).toMatchObject({
      redundancyGroupId: null,
      poolMembershipOverride: true,
    });
    expect(payload().suppressedEdges).toContainEqual({
      sourceNodeKey: `pool-${POOL_ID}`,
      targetNodeKey: 'web1',
      relationType: 'Depends on::Used by',
    });
    expect(result.current.rfEdges.some((e) => e.id === 'cmdb-pool-web1')).toBe(false);
  });

  it('adds, edits and removes notes and zones', () => {
    const { result, payload } = setup();
    act(() => result.current.addAnnotation('zone'));
    const id = result.current.selection.idOf('annotation')!;
    act(() =>
      result.current.updateAnnotationLocal(id, { title: 'DMZ', positionX: 7, positionY: 8 }),
    );
    expect(payload().annotations.find((a) => a.id === id)).toMatchObject({
      kind: 'zone',
      title: 'DMZ',
      positionX: 7,
      positionY: 8,
      width: 400,
    });
    act(() => result.current.deleteAnnotationLocal(id));
    act(() => result.current.deleteAnnotationLocal(NOTE_ID));
    expect(payload().annotations.map((a) => a.id)).toEqual([ZONE_ID]);
    expect(result.current.selection.idOf('annotation')).toBeNull();
  });

  it('ignores link changes when the user cannot edit', () => {
    const { result } = setup(false);
    act(() => result.current.deleteEdgesByIds(result.current.rfEdges.map(({ id }) => id)));
    act(() => result.current.onConnect(connect('web1', 'web2')));
    expect(result.current.rfEdges).toHaveLength(2);
  });

  it('moves HA pool members along with their pool on drag without double-moving or shifting on resize', () => {
    const { result, payload } = setup();
    const poolNode = result.current.rfNodes.find((n) => n.id === `pool-${POOL_ID}`)!;
    const dragChange = {
      id: `pool-${POOL_ID}`,
      type: 'position' as const,
      dragging: true,
      position: { x: poolNode.position.x + 50, y: poolNode.position.y - 30 },
    };

    const expanded = expandHaPoolDragChanges(
      [dragChange],
      result.current.rfNodes,
      result.current.localModels,
    );
    expect(expanded).toHaveLength(3);
    act(() => result.current.onNodesChange(new NodeChangeset(expanded)));

    const saved = payload();
    expect(
      saved.nodes.map(({ nodeKey, positionX, positionY }) => [nodeKey, positionX, positionY]),
    ).toEqual([
      ['web1', 150, 170],
      ['web2', 450, 170],
      ['db', 100, 500],
    ]);

    // Multi-select drag containing a member must not duplicate its position change
    const multiExpanded = expandHaPoolDragChanges(
      [
        {
          id: `pool-${POOL_ID}`,
          type: 'position',
          dragging: true,
          position: { x: poolNode.position.x + 60, y: poolNode.position.y - 20 },
        },
        {
          id: 'web1',
          type: 'position',
          dragging: true,
          position: { x: 160, y: 180 },
        },
      ],
      result.current.rfNodes,
      result.current.localModels,
    );
    expect(multiExpanded.filter((c) => c.id === 'web1')).toHaveLength(1);
    expect(multiExpanded.filter((c) => c.id === 'web2')).toHaveLength(1);

    // Resize (no dragging:true or paired with dimensions change) must not move members
    expect(
      expandHaPoolDragChanges(
        [
          {
            id: `pool-${POOL_ID}`,
            type: 'position',
            position: { x: poolNode.position.x + 10, y: poolNode.position.y + 10 },
          },
        ],
        result.current.rfNodes,
        result.current.localModels,
      ),
    ).toHaveLength(1);
    expect(
      expandHaPoolDragChanges(
        [
          dragChange,
          { id: `pool-${POOL_ID}`, type: 'dimensions', dimensions: { width: 500, height: 300 } },
        ],
        result.current.rfNodes,
        result.current.localModels,
      ),
    ).toHaveLength(2);

    // Drag end clears dragging on member nodes
    const endExpanded = expandHaPoolDragChanges(
      [{ id: `pool-${POOL_ID}`, type: 'position', dragging: false }],
      result.current.rfNodes,
      result.current.localModels,
    );
    expect(endExpanded).toEqual([
      { id: `pool-${POOL_ID}`, type: 'position', dragging: false },
      { id: 'web1', type: 'position', dragging: false },
      { id: 'web2', type: 'position', dragging: false },
    ]);
  });
});
