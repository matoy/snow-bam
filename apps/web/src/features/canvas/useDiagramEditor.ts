import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEdgesState, useNodesState, type Edge, type Node } from '@xyflow/react';
import {
  getNodePoolIds,
  type DiagramAnnotation,
  type DiagramNode,
  type EnvironmentDiagramResponse,
  type RedundancyGroup,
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
  const [suppressedCmdbPoolSysIds, setSuppressedCmdbPoolSysIds] = useState<string[]>([]);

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
      setSuppressedCmdbPoolSysIds(data.suppressedCmdbPoolSysIds ?? []);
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
      const affectsMembership =
        patch.redundancyGroupIds !== undefined || patch.redundancyGroupId !== undefined;
      const affectsPoolHealth = affectsMembership || patch.impact !== undefined;
      const nextGroups = affectsMembership
        ? groups.map((g) => {
            const member = nextModels.find((m) => m.nodeKey === nodeKey);
            const stillMember = member ? getNodePoolIds(member).includes(g.id) : false;
            if (stillMember || !g.serviceChecks?.some((c) => c.nodeKey === nodeKey)) return g;
            return {
              ...g,
              serviceChecks: g.serviceChecks.filter((c) => c.nodeKey !== nodeKey),
            };
          })
        : groups;
      setLocalModels(nextModels);
      if (nextGroups !== groups) setGroups(nextGroups);
      setRfNodes((prev) => {
        const updated = prev.map((n) => {
          if (n.id !== nodeKey) return n;
          const d = n.data as ComponentNodeData;
          const updatedModel = { ...d.model, ...patch };
          const poolNames = getNodePoolIds(updatedModel)
            .map((pid) => nextGroups.find((g) => g.id === pid)?.name)
            .filter((name): name is string => Boolean(name));
          const groupName = poolNames.length > 0 ? poolNames.join(', ') : undefined;
          return { ...n, data: { model: updatedModel, groupName } };
        });
        return syncHaPoolNodes(
          nextGroups,
          nextModels,
          updated,
          affectsPoolHealth ? undefined : activeHealthGroups,
        );
      });
    },
    [localModels, groups, setRfNodes, syncHaPoolNodes, activeHealthGroups],
  );

  const removeMemberFromPool = useCallback(
    (groupId: string, nodeKey: string) => {
      const nextModels = localModels.map((n) => {
        if (n.nodeKey !== nodeKey) return n;
        const currentIds = getNodePoolIds(n);
        if (!currentIds.includes(groupId)) return n;
        const nextIds = currentIds.filter((id) => id !== groupId);
        return {
          ...n,
          redundancyGroupId: nextIds[0] ?? null,
          redundancyGroupIds: nextIds,
          poolMembershipOverride: true,
        };
      });
      setLocalModels(nextModels);
      const nextGroups = groups.map((g) => {
        if (g.id !== groupId || !g.serviceChecks?.some((c) => c.nodeKey === nodeKey)) return g;
        return {
          ...g,
          serviceChecks: g.serviceChecks.filter((c) => c.nodeKey !== nodeKey),
        };
      });
      setGroups(nextGroups);
      const removedCmdbEdges: SuppressedEdge[] = [];
      for (const e of rfEdges) {
        if (e.source === `pool-${groupId}` && e.target === nodeKey) {
          const edgeData = e.data as { source?: string; relationType?: string | null } | undefined;
          if (edgeData?.source === 'cmdb') {
            removedCmdbEdges.push({
              sourceNodeKey: e.source,
              targetNodeKey: e.target,
              relationType: edgeData.relationType ?? null,
            });
          }
        }
      }
      if (removedCmdbEdges.length > 0) {
        setSuppressedCmdbEdges((prev) => {
          const seen = new Set(
            prev.map((s) => `${s.sourceNodeKey}->${s.targetNodeKey}:${s.relationType ?? ''}`),
          );
          const merged = [...prev];
          for (const s of removedCmdbEdges) {
            const k = `${s.sourceNodeKey}->${s.targetNodeKey}:${s.relationType ?? ''}`;
            if (!seen.has(k)) {
              seen.add(k);
              merged.push(s);
            }
          }
          return merged;
        });
      }
      setRfEdges((eds) =>
        eds.filter((e) => !(e.source === `pool-${groupId}` && e.target === nodeKey)),
      );
      setRfNodes((prev) => {
        const updated = prev.map((n) => {
          if (n.id !== nodeKey) return n;
          const d = n.data as ComponentNodeData;
          const currentIds = getNodePoolIds(d.model);
          if (!currentIds.includes(groupId)) return n;
          const nextIds = currentIds.filter((id) => id !== groupId);
          const poolNames = nextIds
            .map((pid) => groups.find((g) => g.id === pid)?.name)
            .filter((name): name is string => Boolean(name));
          return {
            ...n,
            data: {
              model: {
                ...d.model,
                redundancyGroupId: nextIds[0] ?? null,
                redundancyGroupIds: nextIds,
                poolMembershipOverride: true,
              },
              groupName: poolNames.length > 0 ? poolNames.join(', ') : undefined,
            },
          };
        });
        return syncHaPoolNodes(nextGroups, nextModels, updated, undefined);
      });
    },
    [localModels, groups, rfEdges, setRfEdges, setRfNodes, syncHaPoolNodes],
  );

  const fitPoolToMembers = useCallback(
    (groupId: string) => {
      const idx = groups.findIndex((g) => g.id === groupId);
      const group = groups[idx];
      if (!group) return;
      const members = localModels.filter((m) => getNodePoolIds(m).includes(groupId));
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
    const deleted = groups.find((x) => x.id === groupId);
    const nextGroups = groups.filter((x) => x.id !== groupId);
    const nextModels = localModels.map((m) => {
      const currentIds = getNodePoolIds(m);
      if (!currentIds.includes(groupId)) return m;
      const nextIds = currentIds.filter((id) => id !== groupId);
      return {
        ...m,
        redundancyGroupId: nextIds[0] ?? null,
        redundancyGroupIds: nextIds,
        poolMembershipOverride: true,
      };
    });
    setGroups(nextGroups);
    setLocalModels(nextModels);
    if (deleted?.cmdbPoolSysId) {
      const poolSysId = deleted.cmdbPoolSysId;
      setSuppressedCmdbPoolSysIds((prev) =>
        prev.includes(poolSysId) ? prev : [...prev, poolSysId],
      );
    }
    setRfEdges((eds) =>
      eds.filter((e) => e.source !== `pool-${groupId}` && e.target !== `pool-${groupId}`),
    );
    setRfNodes((prev) => syncHaPoolNodes(nextGroups, nextModels, prev, activeHealthGroups));
    clear('group', groupId);
  };

  const updateGroupField = (groupId: string, patch: Partial<RedundancyGroup>) => {
    const next = groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g));
    setGroups(next);
    const affectsHealth = patch.minHealthy !== undefined || patch.serviceChecks !== undefined;
    setRfNodes((prev) =>
      syncHaPoolNodes(next, localModels, prev, affectsHealth ? undefined : activeHealthGroups),
    );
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
    suppressedCmdbPoolSysIds,
    applyDiagramSnapshot,
    updateAnnotationLocal,
    deleteAnnotationLocal,
    addAnnotation,
    updateGroupGeometry,
    updateGroupField,
    deletePoolById,
    fitPoolToMembers,
    updateLocalNode,
    removeMemberFromPool,
  };
}
