import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import { getNodePoolIds, type DiagramNode } from '@snow-bam/shared';
import type { ComponentNodeData, HaPoolNodeData } from './types';

export const AUTO_LAYOUT_MODES = ['dependencies', 'grid', 'roles'] as const;
export type AutoLayoutMode = (typeof AUTO_LAYOUT_MODES)[number];

type Point = Node['position'];
type Size = { width: number; height: number };
const ROLES = ['network', 'application', 'data', 'external', 'other'] as const;
type Role = (typeof ROLES)[number];
type LayoutCard = Size & { id: string; role: Role };
type LayoutItem = LayoutCard & { members?: Array<LayoutCard & Point> };
type PlacedItem = LayoutItem & Point;

const CARD_SIZE = { width: 250, height: 110 };
const GRID_GAP = 48;
const RANK_GAP = 90;

export function computePoolFrame(members: Array<Point & Partial<Size>>, index = 0): Point & Size {
  if (members.length === 0) {
    return { x: 80 + index * 310, y: 40, width: 280, height: 110 };
  }
  const x = Math.min(...members.map((p) => p.x)) - 28;
  const y = Math.min(...members.map((p) => p.y)) - 54;
  return {
    x,
    y,
    width: Math.max(
      280,
      Math.max(...members.map((p) => p.x + (p.width ?? CARD_SIZE.width))) - x + 28,
    ),
    height: Math.max(
      150,
      Math.max(...members.map((p) => p.y + (p.height ?? CARD_SIZE.height))) - y + 24,
    ),
  };
}

function isComponent(node: Node): node is Node<ComponentNodeData> {
  return node.type === 'componentNode';
}

function isPool(node: Node): node is Node<HaPoolNodeData> {
  return node.type === 'haPoolNode';
}

function nodeSize(node: Node, fallback: Size): Size {
  return {
    width: Number(node.style?.width) || node.measured?.width || node.width || fallback.width,
    height: Number(node.style?.height) || node.measured?.height || node.height || fallback.height,
  };
}

function componentRole(kind: DiagramNode['kind']): Role {
  switch (kind) {
    case 'network_device':
    case 'load_balancer':
    case 'vpn':
      return 'network';
    case 'business_app':
    case 'business_service':
    case 'server':
    case 'cloud_resource':
      return 'application';
    case 'database':
    case 'data_interface':
      return 'data';
    case 'external':
      return 'external';
    default:
      return 'other';
  }
}

function trackStarts(sizes: number[]): number[] {
  let offset = 0;
  return sizes.map((size) => {
    const start = offset;
    offset += size + GRID_GAP;
    return start;
  });
}

function arrangeGrid(items: LayoutItem[], startY = 0): PlacedItem[] {
  if (items.length === 0) return [];
  const columns = Math.ceil(Math.sqrt(items.length));
  const widths = Array<number>(columns).fill(0);
  const heights = Array<number>(Math.ceil(items.length / columns)).fill(0);
  items.forEach((item, index) => {
    const col = index % columns;
    const row = Math.floor(index / columns);
    widths[col] = Math.max(widths[col] ?? 0, item.width);
    heights[row] = Math.max(heights[row] ?? 0, item.height);
  });
  const xs = trackStarts(widths);
  const ys = trackStarts(heights);
  return items.map((item, index) => ({
    ...item,
    x: xs[index % columns] ?? 0,
    y: startY + (ys[Math.floor(index / columns)] ?? 0),
  }));
}

function arrangeByRole(items: LayoutItem[]): PlacedItem[] {
  const arranged: PlacedItem[] = [];
  let x = 0;
  for (const role of ROLES) {
    const lane = items.filter((item) => item.role === role);
    if (lane.length === 0) continue;
    let y = 0;
    for (const item of lane) {
      arranged.push({ ...item, x, y });
      y += item.height + GRID_GAP;
    }
    x += Math.max(...lane.map((item) => item.width)) + RANK_GAP;
  }
  return arranged;
}

function arrangeByDependencies(
  items: LayoutItem[],
  edges: Edge[],
  endpoints: Map<string, string>,
): PlacedItem[] {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: 'TB', nodesep: 60, ranksep: RANK_GAP });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const edge of edges) {
    const source = endpoints.get(edge.source);
    const target = endpoints.get(edge.target);
    if (source && target && source !== target) graph.setEdge(source, target);
  }
  if (graph.nodeCount() === 0) return arrangeGrid(items);

  const connected = items.filter((item) => graph.hasNode(item.id));
  for (const { id, width, height } of connected) graph.setNode(id, { width, height });
  dagre.layout(graph);

  return [
    ...connected.map((item) => {
      const center = graph.node(item.id);
      return { ...item, x: center.x - item.width / 2, y: center.y - item.height / 2 };
    }),
    ...arrangeGrid(
      items.filter((item) => !graph.hasNode(item.id)),
      (graph.graph().height ?? 0) + RANK_GAP,
    ),
  ];
}

export function applyAutoLayout(nodes: Node[], edges: Edge[], mode: AutoLayoutMode): Node[] {
  const pools = new Map<string, { node: Node<HaPoolNodeData>; members: LayoutCard[] }>();
  const endpoints = new Map<string, string>();
  const items: LayoutItem[] = [];
  for (const node of nodes.filter(isPool)) {
    pools.set(node.data.group.id, { node, members: [] });
    endpoints.set(node.id, node.id);
  }

  for (const node of nodes.filter(isComponent)) {
    const { kind } = node.data.model;
    const item = { id: node.id, role: componentRole(kind), ...nodeSize(node, CARD_SIZE) };
    const matchedPoolIds = getNodePoolIds(node.data.model).filter((id) => pools.has(id));
    if (matchedPoolIds.length === 1) {
      const pool = pools.get(matchedPoolIds[0]!)!;
      endpoints.set(node.id, pool.node.id);
      pool.members.push(item);
    } else {
      // Standalone or shared across multiple pools: place outside pool frames so dashed links connect cleanly.
      endpoints.set(node.id, node.id);
      items.push(item);
    }
  }

  for (const { node, members } of pools.values()) {
    const [first] = members;
    if (!first) {
      items.push({ id: node.id, role: 'other', ...nodeSize(node, { width: 280, height: 110 }) });
      continue;
    }

    // Keep the pool together and use its outer frame for the inter-component layout.
    const placedMembers = arrangeGrid(members);
    const frame = computePoolFrame(placedMembers);
    const role = members.every((member) => member.role === first.role) ? first.role : 'other';
    items.push({
      id: node.id,
      role,
      width: frame.width,
      height: frame.height,
      members: placedMembers.map((member) => ({
        ...member,
        x: member.x - frame.x,
        y: member.y - frame.y,
      })),
    });
  }

  if (items.length === 0) return nodes;
  const arranged =
    mode === 'dependencies'
      ? arrangeByDependencies(items, edges, endpoints)
      : mode === 'roles'
        ? arrangeByRole(items)
        : arrangeGrid(items);

  const positions = new Map<string, { position: Point; size?: Size }>();
  for (const { id, x, y, width, height, members } of arranged) {
    positions.set(id, { position: { x, y }, size: members ? { width, height } : undefined });
    for (const member of members ?? []) {
      positions.set(member.id, { position: { x: x + member.x, y: y + member.y } });
    }
  }

  return nodes.map((node) => {
    const geometry = positions.get(node.id);
    if (!geometry) return node;
    const { position, size } = geometry;
    if (!isPool(node)) return { ...node, position };
    return {
      ...node,
      position,
      ...(size ? { style: { ...node.style, ...size } } : {}),
      data: {
        ...node.data,
        group: {
          ...node.data.group,
          positionX: position.x,
          positionY: position.y,
          ...size,
        },
      },
    };
  });
}
