import type { Edge, Node, NodeChange } from '@xyflow/react';
import {
  computeRedundancyGroupRollup,
  getNodePoolIds,
  type DiagramAnnotation,
  type DiagramNode,
  type EnvironmentDiagramResponse,
  type RedundancyGroup,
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
    const members = models.filter((m) => getNodePoolIds(m).includes(group.id));
    const exclusiveMembers = members.filter((m) => getNodePoolIds(m).length === 1);
    const frameMembers = exclusiveMembers.length > 0 ? exclusiveMembers : [];
    const memberPositions = frameMembers.map(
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
    const computedHealth = serverHealth
      ? null
      : computeRedundancyGroupRollup(
          group,
          members.map((m) => ({
            id: m.nodeKey,
            label: m.label,
            status: m.health.status,
            impact: m.impact,
            inDowntime: m.health.inDowntime,
            acknowledged: m.health.acknowledged,
            redundancyGroupId: m.redundancyGroupId,
            redundancyGroupIds: m.redundancyGroupIds,
            isDataInterface: m.kind === 'data_interface',
            sharedHostId:
              m.health.matchedBy === 'auto_shared_host'
                ? (m.health.hostId ?? undefined)
                : undefined,
            services: m.health.services,
          })),
        );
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
        healthyCount: serverHealth?.healthyCount ?? computedHealth!.healthyCount,
        totalMembers: serverHealth?.totalCriticalMembers ?? computedHealth!.totalCriticalMembers,
        status: serverHealth?.status ?? computedHealth!.status,
        degraded: serverHealth?.degraded ?? computedHealth!.degraded,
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
        groupName: (() => {
          const names = getNodePoolIds(n)
            .map((pid) => groupNameById.get(pid))
            .filter((name): name is string => Boolean(name));
          return names.length > 0 ? names.join(', ') : undefined;
        })(),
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
  suppressedCmdbPoolSysIds?: string[];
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
        redundancyGroupId: getNodePoolIds(n)[0] ?? null,
        redundancyGroupIds: getNodePoolIds(n),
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
    suppressedCmdbPoolSysIds: args.wasReset ? [] : (args.suppressedCmdbPoolSysIds ?? []),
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
        serviceChecks: args.wasReset ? [] : (g.serviceChecks ?? []),
      };
    }),
    resetCentreonBindings: Boolean(args.resetCentreonBindings),
    wasReset: Boolean(args.wasReset),
  };
}

/**
 * When an HA pool frame (`haPoolNode`) is dragged, translate its member component nodes
 * by the same delta so the pool moves as a single unit without double-moving multi-selected
 * members or shifting members during frame resize.
 */
export function expandHaPoolDragChanges(
  changes: NodeChange[],
  currentNodes: Node[],
  localModels: DiagramNode[],
): NodeChange[] {
  const nodeById = new Map(currentNodes.map((n) => [n.id, n]));
  const movingPositionIds = new Set(changes.filter((c) => c.type === 'position').map((c) => c.id));
  const resizingIds = new Set(changes.filter((c) => c.type === 'dimensions').map((c) => c.id));
  const extra: NodeChange[] = [];

  for (const change of changes) {
    if (
      change.type !== 'position' ||
      !change.id.startsWith('pool-') ||
      resizingIds.has(change.id)
    ) {
      continue;
    }
    const prevPool = nodeById.get(change.id);
    if (!prevPool || prevPool.type !== 'haPoolNode') continue;

    const groupId = change.id.slice('pool-'.length);
    const memberKeys = localModels
      .filter((m) => getNodePoolIds(m).includes(groupId))
      .map((m) => m.nodeKey);

    if (change.dragging === true && change.position) {
      const dx = change.position.x - prevPool.position.x;
      const dy = change.position.y - prevPool.position.y;
      if (dx === 0 && dy === 0) continue;

      for (const memberKey of memberKeys) {
        if (movingPositionIds.has(memberKey)) continue;
        const memberNode = nodeById.get(memberKey);
        if (!memberNode) continue;
        movingPositionIds.add(memberKey);
        extra.push({
          id: memberKey,
          type: 'position',
          dragging: true,
          position: { x: memberNode.position.x + dx, y: memberNode.position.y + dy },
        });
      }
    } else if (change.dragging === false) {
      for (const memberKey of memberKeys) {
        if (movingPositionIds.has(memberKey)) continue;
        const memberNode = nodeById.get(memberKey);
        if (!memberNode?.dragging) continue;
        movingPositionIds.add(memberKey);
        extra.push({
          id: memberKey,
          type: 'position',
          dragging: false,
        });
      }
    }
  }

  return extra.length > 0 ? [...changes, ...extra] : changes;
}
