import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import type { RedundancyGroup } from '@snow-bam/shared';

export function computePoolFrame(
  _group: RedundancyGroup,
  memberPositions: Array<{ x: number; y: number }>,
  index: number,
): { x: number; y: number; width: number; height: number } {
  if (memberPositions.length === 0) {
    return { x: 80 + index * 310, y: 40, width: 280, height: 110 };
  }
  const minX = Math.min(...memberPositions.map((p) => p.x));
  const minY = Math.min(...memberPositions.map((p) => p.y));
  const maxX = Math.max(...memberPositions.map((p) => p.x));
  const maxY = Math.max(...memberPositions.map((p) => p.y));
  return {
    x: minX - 28,
    y: minY - 54,
    width: Math.max(280, maxX + 245 - (minX - 28) + 28),
    height: Math.max(150, maxY + 110 - (minY - 54) + 24),
  };
}

export function applyDagreAutoLayout(nodes: Node[], edges: Edge[]): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 60, ranksep: 90 });
  g.setDefaultEdgeLabel(() => ({}));
  const compNodes = nodes.filter((n) => n.type === 'componentNode');
  for (const n of compNodes) g.setNode(n.id, { width: 240, height: 100 });
  for (const e of edges) g.setEdge(e.source, e.target);
  dagre.layout(g);

  return nodes.map((n) => {
    if (n.type !== 'componentNode') return n;
    const pos = g.node(n.id);
    return pos ? { ...n, position: { x: pos.x - 120, y: pos.y - 50 } } : n;
  });
}
