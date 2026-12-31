import type { Edge, Node } from '@xyflow/react';
import type {
  DiagramAnnotation,
  DiagramNode,
  EnvironmentDiagramResponse,
  RedundancyGroup,
} from '@snow-bam/shared';
import { computePoolFrame } from './layout';
import type { AnnotationNodeData, ComponentNodeData, HaPoolNodeData } from './types';

export function buildHaPoolNodes(
  nextGroups: RedundancyGroup[],
  models: DiagramNode[],
  currentNodes: Node[],
  groupHealthList: EnvironmentDiagramResponse['health']['groups'] | undefined,
  allowDrag: boolean,
  onSelect: (groupId: string) => void,
  onResizeEnd: (
    groupId: string,
    geom: { positionX?: number; positionY?: number; width?: number; height?: number },
  ) => void,
): Node[] {
  const existingById = new Map(currentNodes.map((n) => [n.id, n]));
  const nonPool = currentNodes.filter((n) => n.type !== 'haPoolNode');
  const healthById = new Map((groupHealthList ?? []).map((g) => [g.id, g]));

  const poolNodes: Node[] = nextGroups.map((group, idx) => {
    const members = models.filter((m) => m.redundancyGroupId === group.id);
    const memberPositions = members.map(
      (m) => existingById.get(m.nodeKey)?.position ?? { x: m.positionX, y: m.positionY },
    );
    const existingPool = existingById.get(`pool-${group.id}`);
    const autoFrame = computePoolFrame(memberPositions, idx);

    const posX =
      existingPool?.position.x ??
      (typeof group.positionX === 'number' ? group.positionX : autoFrame.x);
    const posY =
      existingPool?.position.y ??
      (typeof group.positionY === 'number' ? group.positionY : autoFrame.y);
    const existingW = Number(existingPool?.style?.width);
    const existingH = Number(existingPool?.style?.height);
    const width =
      Number.isFinite(existingW) && existingW > 0
        ? existingW
        : typeof group.width === 'number' && group.width > 0
          ? group.width
          : autoFrame.width;
    const height =
      Number.isFinite(existingH) && existingH > 0
        ? existingH
        : typeof group.height === 'number' && group.height > 0
          ? group.height
          : autoFrame.height;

    const serverHealth = healthById.get(group.id);
    const criticalMembers = members.filter((m) => m.impact === 'critical');
    const healthyFallback = criticalMembers.filter((m) => m.health.status === 'OK').length;
    const statusFallback =
      criticalMembers.length === 0
        ? 'UNMONITORED'
        : healthyFallback >= group.minHealthy
          ? healthyFallback < criticalMembers.length
            ? 'WARNING'
            : 'OK'
          : 'CRITICAL';
    return {
      id: `pool-${group.id}`,
      type: 'haPoolNode',
      position: { x: posX, y: posY },
      style: { width, height },
      selected: existingPool?.selected ?? false,
      draggable: allowDrag,
      selectable: true,
      deletable: false,
      dragHandle: '.ha-pool-interactive',
      zIndex: 0,
      data: {
        group: { ...group, positionX: posX, positionY: posY, width, height },
        healthyCount: serverHealth?.healthyCount ?? healthyFallback,
        totalMembers: serverHealth?.totalCriticalMembers ?? criticalMembers.length,
        status: serverHealth?.status ?? statusFallback,
        degraded: serverHealth?.degraded ?? false,
        canEdit: allowDrag,
        onSelect,
        onResizeEnd,
      } satisfies HaPoolNodeData,
    };
  });

  return [...poolNodes, ...nonPool];
}

export function buildBaseFlowNodes(
  data: EnvironmentDiagramResponse,
  updateAnnotationLocal: (id: string, patch: Partial<DiagramAnnotation>) => void,
): Node[] {
  const groupNameById = new Map(data.redundancyGroups.map((g) => [g.id, g.name]));
  return [
    ...data.annotations
      .filter((a) => a.kind === 'zone')
      .map((a) => ({
        id: `ann-${a.id}`,
        type: 'zoneNode',
        position: { x: a.positionX, y: a.positionY },
        style: { width: a.width || 400, height: a.height || 260 },
        dragHandle: '.zone-title-handle',
        deletable: false,
        data: {
          annotation: a,
          canEdit: data.canEdit,
          onPatch: updateAnnotationLocal,
        } satisfies AnnotationNodeData,
        zIndex: -2,
      })),
    ...data.nodes.map((n) => ({
      id: n.nodeKey,
      type: 'componentNode',
      position: { x: n.positionX, y: n.positionY },
      deletable: false,
      zIndex: 10,
      data: {
        model: n,
        groupName: n.redundancyGroupId ? groupNameById.get(n.redundancyGroupId) : undefined,
      } satisfies ComponentNodeData,
    })),
    ...data.annotations
      .filter((a) => a.kind === 'note')
      .map((a) => ({
        id: `ann-${a.id}`,
        type: 'noteNode',
        position: { x: a.positionX, y: a.positionY },
        style: { width: a.width || 220, height: a.height || 120 },
        deletable: false,
        zIndex: 12,
        data: {
          annotation: a,
          canEdit: data.canEdit,
          onPatch: updateAnnotationLocal,
        } satisfies AnnotationNodeData,
      })),
  ];
}

export function buildFlowEdges(data: EnvironmentDiagramResponse): Edge[] {
  return data.edges.map((e) => ({
    id: e.id,
    source: e.sourceNodeKey,
    target: e.targetNodeKey,
    label: e.label ?? undefined,
    interactionWidth: 20,
    style: e.style === 'dashed' ? { strokeDasharray: '5 5' } : undefined,
    animated: e.source === 'manual',
    data: { source: e.source, relationType: e.relationType },
  }));
}

export function buildDiagramSavePayload(args: {
  localModels: DiagramNode[];
  rfNodes: Node[];
  rfEdges: Edge[];
  suppressedCmdbEdges: Array<{
    sourceNodeKey: string;
    targetNodeKey: string;
    relationType: string | null;
  }>;
  annotations: DiagramAnnotation[];
  groups: RedundancyGroup[];
  resetCentreonBindings?: boolean;
  wasReset?: boolean;
}) {
  const { localModels, rfNodes, rfEdges, suppressedCmdbEdges, annotations, groups } = args;
  const nodePositions = new Map(rfNodes.map((n) => [n.id, n.position]));
  return {
    nodes: localModels.map((n) => {
      const pos = nodePositions.get(n.nodeKey) ?? { x: n.positionX, y: n.positionY };
      return {
        nodeKey: n.nodeKey,
        label: n.label,
        subtitle: n.subtitle,
        description: n.description,
        source: n.source,
        cmdbItemId: n.cmdbItemId,
        customIconKey: n.customIconKey,
        impact: n.impact,
        redundancyGroupId: n.redundancyGroupId,
        poolMembershipOverride: n.poolMembershipOverride,
        positionX: pos.x,
        positionY: pos.y,
        parentNodeKey: n.parentNodeKey,
        isSharedOrNetwork: n.isSharedOrNetwork,
      };
    }),
    edges: rfEdges.map((e) => ({
      sourceNodeKey: e.source,
      targetNodeKey: e.target,
      label: typeof e.label === 'string' ? e.label : null,
      relationType: (e.data as { relationType?: string | null } | undefined)?.relationType ?? null,
      source: (e.data as { source?: 'cmdb' | 'manual' } | undefined)?.source ?? 'manual',
      style: e.style?.strokeDasharray ? 'dashed' : 'solid',
    })),
    suppressedEdges: suppressedCmdbEdges,
    annotations: annotations.map((a) => {
      const rfNode = rfNodes.find((n) => n.id === `ann-${a.id}`);
      const pos = rfNode?.position ?? { x: a.positionX, y: a.positionY };
      const measuredW = rfNode?.measured?.width ?? Number(rfNode?.style?.width);
      const measuredH = rfNode?.measured?.height ?? Number(rfNode?.style?.height);
      return {
        ...a,
        positionX: pos.x,
        positionY: pos.y,
        width: Number.isFinite(measuredW) && measuredW > 0 ? Math.round(measuredW) : a.width,
        height: Number.isFinite(measuredH) && measuredH > 0 ? Math.round(measuredH) : a.height,
      };
    }),
    redundancyGroups: groups.map((g) => {
      const rfNode = rfNodes.find((n) => n.id === `pool-${g.id}`);
      const width = Number(rfNode?.style?.width) || rfNode?.measured?.width;
      const height = Number(rfNode?.style?.height) || rfNode?.measured?.height;
      return {
        ...g,
        positionX: rfNode ? rfNode.position.x : (g.positionX ?? null),
        positionY: rfNode ? rfNode.position.y : (g.positionY ?? null),
        width: width && Number.isFinite(width) && width > 0 ? Math.round(width) : (g.width ?? null),
        height:
          height && Number.isFinite(height) && height > 0 ? Math.round(height) : (g.height ?? null),
      };
    }),
    resetCentreonBindings: Boolean(args.resetCentreonBindings),
    wasReset: Boolean(args.wasReset),
  };
}
