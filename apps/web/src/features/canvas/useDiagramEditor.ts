import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEdgesState, useNodesState, type Edge, type Node } from '@xyflow/react';
import type {
  DiagramAnnotation,
  DiagramNode,
  EnvironmentDiagramResponse,
  RedundancyGroup,
} from '@snow-bam/shared';
import { buildBaseFlowNodes, buildFlowEdges, buildHaPoolNodes } from './buildFlowElements';
import { applyAutoLayout, computePoolFrame } from './layout';
import type { AnnotationNodeData, ComponentNodeData, HaPoolNodeData } from './types';
import type { CanvasSelection } from './useCanvasSelection';

export interface SuppressedEdge {
  sourceNodeKey: string;
  targetNodeKey: string;
  relationType: string | null;
}

interface UseDiagramEditorOptions {
  canEdit: boolean;
  activeHealthGroups: EnvironmentDiagramResponse['health']['groups'] | undefined;
  selection: CanvasSelection;
  onZoneTitlePointerDown: (annotationId: string) => void;
}

/** Unsaved diagram state (components, HA pools, notes and zones) and the edits applied to it. */
export function useDiagramEditor({
  canEdit,
  activeHealthGroups,
  selection,
  onZoneTitlePointerDown,
}: UseDiagramEditorOptions) {
  const { t } = useTranslation();
  const { select, clear } = selection;

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<Node>([]);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [localModels, setLocalModels] = useState<DiagramNode[]>([]);
  const [annotations, setAnnotations] = useState<DiagramAnnotation[]>([]);
  const [groups, setGroups] = useState<RedundancyGroup[]>([]);
  const [suppressedCmdbEdges, setSuppressedCmdbEdges] = useState<SuppressedEdge[]>([]);

  const updateAnnotationLocal = useCallback(
    (id: string, patch: Partial<DiagramAnnotation>) => {
      setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a)));
      setRfNodes((prev) =>
        prev.map((n) => {
          if (n.id !== `ann-${id}`) return n;
          const cur = (n.data as AnnotationNodeData).annotation;
          const next = { ...cur, ...patch };
          return {
            ...n,
            ...(patch.positionX !== undefined && patch.positionY !== undefined
              ? { position: { x: patch.positionX, y: patch.positionY } }
              : {}),
            style: { ...n.style, width: next.width, height: next.height },
            data: { ...(n.data as AnnotationNodeData), annotation: next },
          };
        }),
      );
    },
    [setRfNodes],
  );

  const deleteAnnotationLocal = useCallback(
    (id: string) => {
      setAnnotations((prev) => prev.filter((a) => a.id !== id));
      setRfNodes((prev) => prev.filter((n) => n.id !== `ann-${id}`));
      clear('annotation', id);
    },
    [setRfNodes, clear],
  );

  const selectPoolById = useCallback((groupId: string) => select('group', groupId), [select]);

  const updateGroupGeometry = useCallback(
    (
      groupId: string,
      geom: { positionX?: number; positionY?: number; width?: number; height?: number },
    ) => {
      setGroups((prev) => prev.map((g) => (g.id === groupId ? { ...g, ...geom } : g)));
      setRfNodes((prev) =>
        prev.map((n) => {
          if (n.id !== `pool-${groupId}`) return n;
          const nextPos =
            geom.positionX !== undefined && geom.positionY !== undefined
              ? { x: geom.positionX, y: geom.positionY }
              : n.position;
          const nextStyle = {
            ...n.style,
            ...(geom.width !== undefined ? { width: geom.width } : {}),
            ...(geom.height !== undefined ? { height: geom.height } : {}),
          };
          const d = n.data as HaPoolNodeData;
          return {
            ...n,
            position: nextPos,
            style: nextStyle,
            data: { ...d, group: { ...d.group, ...geom } },
          };
        }),
      );
    },
    [setRfNodes],
  );

  const syncHaPoolNodes = useCallback(
    (
      nextGroups: RedundancyGroup[],
      models: DiagramNode[],
      currentNodes: Node[],
      groupHealthList?: EnvironmentDiagramResponse['health']['groups'],
      allowDrag = canEdit,
    ): Node[] =>
      buildHaPoolNodes(
        nextGroups,
        models,
        currentNodes,
        groupHealthList,
        allowDrag,
        selectPoolById,
        updateGroupGeometry,
      ),
    [selectPoolById, updateGroupGeometry, canEdit],
  );

  const applyDiagramSnapshot = useCallback(
    (data: EnvironmentDiagramResponse, autoLayout: boolean) => {
      setLocalModels(data.nodes);
      setAnnotations(data.annotations);
      setGroups(data.redundancyGroups);
      setSuppressedCmdbEdges(
        (data.suppressedEdges ?? []).map((s) => ({
          sourceNodeKey: s.sourceNodeKey,
          targetNodeKey: s.targetNodeKey,
          relationType: s.relationType ?? null,
        })),
      );
      clear();
      const baseFlowNodes = buildBaseFlowNodes(data, updateAnnotationLocal);
      const flowEdges = buildFlowEdges(data);
      const flowNodes = syncHaPoolNodes(
        data.redundancyGroups,
        data.nodes,
        baseFlowNodes,
        data.health.groups,
        data.canEdit,
      );
      setRfNodes(autoLayout ? applyAutoLayout(flowNodes, flowEdges, 'dependencies') : flowNodes);
      setRfEdges(flowEdges);
    },
    [clear, setRfEdges, setRfNodes, syncHaPoolNodes, updateAnnotationLocal],
  );

  const updateLocalNode = useCallback(
    (nodeKey: string, patch: Partial<DiagramNode>) => {
      const nextModels = localModels.map((n) => (n.nodeKey === nodeKey ? { ...n, ...patch } : n));
      setLocalModels(nextModels);
      setRfNodes((prev) => {
        const updated = prev.map((n) => {
          if (n.id !== nodeKey) return n;
          const d = n.data as ComponentNodeData;
          const updatedModel = { ...d.model, ...patch };
          const groupName = updatedModel.redundancyGroupId
            ? groups.find((g) => g.id === updatedModel.redundancyGroupId)?.name
            : undefined;
          return { ...n, data: { model: updatedModel, groupName } };
        });
        return syncHaPoolNodes(groups, nextModels, updated, activeHealthGroups);
      });
    },
    [localModels, groups, setRfNodes, syncHaPoolNodes, activeHealthGroups],
  );

  const bulkAssignPool = useCallback(
    (nodeKeys: string[], poolId: string | null) => {
      if (nodeKeys.length === 0) return;
      const keySet = new Set(nodeKeys);
      const nextModels = localModels.map((n) =>
        keySet.has(n.nodeKey)
          ? { ...n, redundancyGroupId: poolId, poolMembershipOverride: true }
          : n,
      );
      setLocalModels(nextModels);
      setRfNodes((prev) => {
        const updated = prev.map((n) => {
          if (!keySet.has(n.id)) return n;
          const d = n.data as ComponentNodeData;
          const updatedModel = {
            ...d.model,
            redundancyGroupId: poolId,
            poolMembershipOverride: true,
          };
          const groupName = poolId ? groups.find((g) => g.id === poolId)?.name : undefined;
          return { ...n, data: { model: updatedModel, groupName } };
        });
        return syncHaPoolNodes(groups, nextModels, updated, activeHealthGroups);
      });
    },
    [localModels, groups, setRfNodes, syncHaPoolNodes, activeHealthGroups],
  );

  const fitPoolToMembers = useCallback(
    (groupId: string) => {
      const idx = groups.findIndex((g) => g.id === groupId);
      const group = groups[idx];
      if (!group) return;
      const members = localModels.filter((m) => m.redundancyGroupId === groupId);
      const posById = new Map(rfNodes.map((n) => [n.id, n.position]));
      const memberPositions = members.map(
        (m) => posById.get(m.nodeKey) ?? { x: m.positionX, y: m.positionY },
      );
      const frame = computePoolFrame(memberPositions, idx);
      updateGroupGeometry(groupId, {
        positionX: frame.x,
        positionY: frame.y,
        width: frame.width,
        height: frame.height,
      });
    },
    [groups, localModels, rfNodes, updateGroupGeometry],
  );

  const deletePoolById = (groupId: string) => {
    const nextGroups = groups.filter((x) => x.id !== groupId);
    const nextModels = localModels.map((m) =>
      m.redundancyGroupId === groupId
        ? { ...m, redundancyGroupId: null, poolMembershipOverride: true }
        : m,
    );
    setGroups(nextGroups);
    setLocalModels(nextModels);
    setRfEdges((eds) =>
      eds.filter((e) => e.source !== `pool-${groupId}` && e.target !== `pool-${groupId}`),
    );
    setRfNodes((prev) => syncHaPoolNodes(nextGroups, nextModels, prev, activeHealthGroups));
    clear('group', groupId);
  };

  const updateGroupField = (groupId: string, patch: Partial<RedundancyGroup>) => {
    const next = groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g));
    setGroups(next);
    setRfNodes((prev) => syncHaPoolNodes(next, localModels, prev, activeHealthGroups));
  };

  const addPool = (name: string, minHealthy: number) => {
    const next: RedundancyGroup[] = [
      ...groups,
      { id: crypto.randomUUID(), name, minHealthy, color: '#3b82f6' },
    ];
    setGroups(next);
    setRfNodes((prev) => syncHaPoolNodes(next, localModels, prev, activeHealthGroups));
  };

  const addAnnotation = (kind: 'note' | 'zone') => {
    const ann: DiagramAnnotation = {
      id: crypto.randomUUID(),
      kind,
      title: kind === 'zone' ? t('canvas.defaultZoneTitle') : t('canvas.defaultNoteTitle'),
      content: kind === 'note' ? t('canvas.defaultNoteContent') : '',
      color: kind === 'zone' ? '#6366f1' : '#fef08a',
      positionX: 80 + annotations.length * 30,
      positionY: 80 + annotations.length * 30,
      width: kind === 'zone' ? 400 : 220,
      height: kind === 'zone' ? 260 : 120,
    };
    setAnnotations((prev) => [...prev, ann]);
    setRfNodes((prev) => [
      ...(kind === 'zone'
        ? [
            {
              id: `ann-${ann.id}`,
              type: 'zoneNode',
              position: { x: ann.positionX, y: ann.positionY },
              style: { width: ann.width, height: ann.height },
              dragHandle: '.zone-title-handle',
              deletable: false,
              data: {
                annotation: ann,
                canEdit,
                onPatch: updateAnnotationLocal,
                onTitlePointerDown: onZoneTitlePointerDown,
              } as AnnotationNodeData,
              zIndex: -2,
            },
          ]
        : []),
      ...prev,
      ...(kind === 'note'
        ? [
            {
              id: `ann-${ann.id}`,
              type: 'noteNode',
              position: { x: ann.positionX, y: ann.positionY },
              style: { width: ann.width, height: ann.height },
              deletable: false,
              zIndex: 12,
              data: {
                annotation: ann,
                canEdit,
                onPatch: updateAnnotationLocal,
              } as AnnotationNodeData,
            },
          ]
        : []),
    ]);
    select('annotation', ann.id);
  };

  return {
    rfNodes,
    setRfNodes,
    onNodesChange,
    rfEdges,
    setRfEdges,
    onEdgesChange,
    localModels,
    annotations,
    groups,
    suppressedCmdbEdges,
    setSuppressedCmdbEdges,
    applyDiagramSnapshot,
    updateAnnotationLocal,
    deleteAnnotationLocal,
    addAnnotation,
    updateGroupGeometry,
    updateGroupField,
    addPool,
    deletePoolById,
    fitPoolToMembers,
    updateLocalNode,
    bulkAssignPool,
  };
}
