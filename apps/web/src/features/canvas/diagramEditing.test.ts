import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  EnvironmentDiagramResponseSchema,
  type DiagramNode,
  type EnvironmentDiagramResponse,
} from '@snow-bam/shared';
import { buildDiagramSavePayload } from './buildFlowElements';
import { useCanvasSelection } from './useCanvasSelection';
import { useDiagramEdges } from './useDiagramEdges';
import { useDiagramEditor } from './useDiagramEditor';

const POOL_ID = '10000000-0000-4000-8000-000000000001';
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
  redundancyGroups: [{ id: POOL_ID, name: 'Web pool', minHealthy: 1 }],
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

  it('turns a link to a pool into a membership, and back when the link is removed', () => {
    const { result, payload } = setup();
    act(() => result.current.onConnect(connect('db', `pool-${POOL_ID}`)));
    act(() => result.current.onConnect(connect(`pool-${POOL_ID}`, 'db')));
    const links = result.current.rfEdges.filter(({ id }) => id.includes('pool-'));
    expect(links).toHaveLength(1);
    expect(links[0]!.label).toBe('Web pool');
    expect(payload().nodes[2]).toMatchObject({
      redundancyGroupId: POOL_ID,
      poolMembershipOverride: true,
    });

    act(() => result.current.deleteEdgesByIds([links[0]!.id]));
    expect(payload().nodes[2]).toMatchObject({
      redundancyGroupId: null,
      poolMembershipOverride: true,
    });
  });

  it('deletes a pool with its links, keeps its members and closes its inspector', () => {
    const { result, payload } = setup();
    act(() => result.current.onConnect(connect('db', `pool-${POOL_ID}`)));
    act(() => result.current.selection.select('group', POOL_ID));
    act(() => result.current.deletePoolById(POOL_ID));
    const saved = payload();
    expect(saved.redundancyGroups).toEqual([]);
    expect(saved.nodes.map((n) => n.redundancyGroupId)).toEqual([null, null, null]);
    expect(saved.edges).toHaveLength(2);
    expect(result.current.rfNodes.some(({ type }) => type === 'haPoolNode')).toBe(false);
    expect(result.current.selection.idOf('group')).toBeNull();
  });

  it('assigns several components to a new pool and frames them', () => {
    const { result, payload } = setup();
    act(() => result.current.addPool('Data pool', 2));
    const pool = result.current.groups.find(({ name }) => name === 'Data pool')!;
    act(() => result.current.bulkAssignPool(['web2', 'db'], pool.id));
    act(() => result.current.fitPoolToMembers(pool.id));
    const saved = payload();
    expect(saved.nodes.map((n) => n.redundancyGroupId)).toEqual([POOL_ID, pool.id, pool.id]);
    const frame = saved.redundancyGroups.find(({ id }) => id === pool.id)!;
    expect(frame.positionX!).toBeLessThan(100);
    expect(frame.positionY!).toBeLessThan(200);
    expect(frame.positionX! + frame.width!).toBeGreaterThan(400);
    expect(frame.positionY! + frame.height!).toBeGreaterThan(500);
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
});
