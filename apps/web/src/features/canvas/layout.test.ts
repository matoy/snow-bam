import type { DiagramNode, RedundancyGroup } from '@snow-bam/shared';
import type { Edge, Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import { buildDiagramSavePayload } from './buildFlowElements';
import { applyAutoLayout } from './layout';

function card(
  id: string,
  kind: DiagramNode['kind'] = 'server',
  redundancyGroupId: string | null = null,
): Node {
  return {
    id,
    type: 'componentNode',
    position: { x: 0, y: 0 },
    measured: { width: 310, height: 145 },
    data: { model: { kind, redundancyGroupId } },
  };
}

function edge(source: string, target: string): Edge {
  return { id: `${source}-${target}`, source, target };
}

function find(nodes: Node[], id: string): Node {
  const node = nodes.find((n) => n.id === id);
  if (!node) throw new Error(`Missing node ${id}`);
  return node;
}

describe('applyAutoLayout', () => {
  it('places dependencies top to bottom and wraps isolated cards in a separate grid', () => {
    const isolated = Array.from({ length: 5 }, (_, index) => card(`isolated-${index}`));
    const nodes = applyAutoLayout(
      [card('proxy'), card('server'), card('db', 'database'), ...isolated],
      [edge('proxy', 'server'), edge('server', 'db'), edge('isolated-0', 'missing')],
      'dependencies',
    );
    const proxy = find(nodes, 'proxy');
    const server = find(nodes, 'server');
    const db = find(nodes, 'db');
    expect(server.position.y).toBeGreaterThan(proxy.position.y + 145);
    expect(db.position.y).toBeGreaterThan(server.position.y + 145);
    const isolatedPositions = isolated.map(({ id }) => find(nodes, id).position);
    expect(new Set(isolatedPositions.map(({ y }) => y)).size).toBe(2);
    expect(isolatedPositions.every(({ y }) => y > db.position.y + 145)).toBe(true);
  });

  it('uses the card dimensions to avoid overlap when arranging a grid', () => {
    const cards = [card('a'), card('b'), card('c'), card('d')];
    const nodes = applyAutoLayout(cards, [edge('a', 'b'), edge('b', 'c')], 'grid');
    const a = find(nodes, 'a').position;
    const b = find(nodes, 'b').position;
    const c = find(nodes, 'c').position;
    const d = find(nodes, 'd').position;
    expect(b.y).toBe(a.y);
    expect(b.x - a.x).toBeGreaterThan(310);
    expect(c.x).toBe(a.x);
    expect(c.y - a.y).toBeGreaterThan(145);
    expect(d).toEqual({ x: b.x, y: c.y });
  });

  it('separates roles into columns, keeps the HA pool together, and preserves annotations', () => {
    const group: RedundancyGroup = { id: 'ha', name: 'Web', color: '#3b82f6', minHealthy: 1 };
    const pool: Node = {
      id: 'pool-ha',
      type: 'haPoolNode',
      position: { x: 0, y: 0 },
      measured: { width: 280, height: 110 },
      style: { width: 280, height: 110 },
      data: { group },
    };
    const note: Node = { id: 'note', type: 'noteNode', position: { x: 12, y: 15 }, data: {} };
    const zone: Node = { id: 'zone', type: 'zoneNode', position: { x: 25, y: 15 }, data: {} };
    const nodes = applyAutoLayout(
      [
        card('db', 'database'),
        card('external', 'external'),
        card('router', 'network_device'),
        card('lb', 'load_balancer'),
        card('srvA', 'server', group.id),
        card('srvB', 'server', group.id),
        pool,
        note,
        zone,
      ],
      [edge('db', 'router')],
      'roles',
    );
    const { position: p, style } = find(nodes, pool.id);
    const width = Number(style?.width);
    const height = Number(style?.height);
    const router = find(nodes, 'router').position;
    const lb = find(nodes, 'lb').position;
    const db = find(nodes, 'db').position;
    expect(lb.x).toBe(router.x);
    expect(lb.y - router.y).toBeGreaterThan(145);
    expect(p.x).toBeGreaterThan(router.x + 310);
    expect(db.x).toBeGreaterThan(p.x + width);
    expect(find(nodes, 'external').position.x).toBeGreaterThan(db.x + 310);
    for (const id of ['srvA', 'srvB']) {
      const { x, y } = find(nodes, id).position;
      expect(x).toBeGreaterThan(p.x);
      expect(x + 310).toBeLessThan(p.x + width);
      expect(y).toBeGreaterThan(p.y);
      expect(y + 145).toBeLessThan(p.y + height);
    }
    expect(find(nodes, note.id)).toBe(note);
    expect(find(nodes, zone.id)).toBe(zone);
    expect(
      buildDiagramSavePayload({
        localModels: [],
        rfNodes: nodes,
        rfEdges: [],
        suppressedCmdbEdges: [],
        annotations: [],
        groups: [group],
      }).redundancyGroups,
    ).toMatchObject([{ positionX: p.x, positionY: p.y, width, height }]);
  });

  it('places components shared across multiple pools outside pool frames', () => {
    const g1: RedundancyGroup = { id: 'g1', name: 'Pool 1', minHealthy: 1, color: '#3b82f6' };
    const g2: RedundancyGroup = { id: 'g2', name: 'Pool 2', minHealthy: 1, color: '#10b981' };
    const makePool = (group: RedundancyGroup): Node => ({
      id: `pool-${group.id}`,
      type: 'haPoolNode',
      position: { x: 0, y: 0 },
      measured: { width: 280, height: 110 },
      style: { width: 280, height: 110 },
      data: { group },
    });
    const shared: Node = {
      id: 'shared',
      type: 'componentNode',
      position: { x: 0, y: 0 },
      data: {
        model: { kind: 'server', redundancyGroupId: 'g1', redundancyGroupIds: ['g1', 'g2'] },
      },
    };
    const nodes = applyAutoLayout(
      [
        makePool(g1),
        makePool(g2),
        card('only1', 'server', 'g1'),
        card('only2', 'server', 'g2'),
        shared,
      ],
      [
        { id: 'e1', source: 'pool-g1', target: 'shared' },
        { id: 'e2', source: 'pool-g2', target: 'shared' },
      ],
      'dependencies',
    );
    const p1 = find(nodes, 'pool-g1');
    const p2 = find(nodes, 'pool-g2');
    const sharedPos = find(nodes, 'shared').position;
    expect(sharedPos.y).toBeGreaterThan(p1.position.y + Number(p1.style?.height));
    expect(sharedPos.y).toBeGreaterThan(p2.position.y + Number(p2.style?.height));
  });
});
