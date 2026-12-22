import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  Controls,
  MiniMap,
  NodeChangeset,
  ReactFlow,
  SelectionMode,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { toPng, toSvg } from 'html-to-image';
import type {
  CmdbItemSummary,
  DiagramAnnotation,
  DiagramNode,
  EnvironmentDiagramResponse,
  IconKey,
  RedundancyGroup,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import {
  ComponentCardNode,
  HaPoolFrameNode,
  StickyNoteNode,
  ZoneFrameNode,
} from '../features/canvas/CanvasNodes';

const canvasNodeTypes = {
  componentNode: ComponentCardNode,
  noteNode: StickyNoteNode,
  zoneNode: ZoneFrameNode,
  haPoolNode: HaPoolFrameNode,
};
import { CanvasToolbar } from '../features/canvas/CanvasToolbar';
import { ComponentInspector } from '../features/canvas/ComponentInspector';
import {
  AnnotationInspector,
  EdgeInspector,
  HaPoolInspector,
} from '../features/canvas/CanvasSideInspectors';
import { CanvasModals } from '../features/canvas/CanvasModals';
import { applyDagreAutoLayout, computePoolFrame } from '../features/canvas/layout';
import type {
  AnnotationNodeData,
  CentreonHostSearchResult,
  ComponentNodeData,
  HaPoolNodeData,
} from '../features/canvas/types';

export function EnvironmentCanvasPage() {
  const { envId } = useParams<{ envId: string }>();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const flowWrapperRef = useRef<HTMLDivElement>(null);
  const zoneTitleClickIdRef = useRef<string | null>(null);

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<Node>([]);
  const [rfEdges, setRfEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [localModels, setLocalModels] = useState<DiagramNode[]>([]);
  const [annotations, setAnnotations] = useState<DiagramAnnotation[]>([]);
  const [groups, setGroups] = useState<RedundancyGroup[]>([]);
  const [suppressedCmdbEdges, setSuppressedCmdbEdges] = useState<
    Array<{ sourceNodeKey: string; targetNodeKey: string; relationType: string | null }>
  >([]);
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [interactionMode, setInteractionMode] = useState<'select' | 'pan'>('select');
  const [bulkPoolTarget, setBulkPoolTarget] = useState('');
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const [thirdPartyOpen, setThirdPartyOpen] = useState(false);
  const [thirdPartyQuery, setThirdPartyQuery] = useState('');
  const [externalOpen, setExternalOpen] = useState(false);
  const [extLabel, setExtLabel] = useState('');
  const [extSubtitle, setExtSubtitle] = useState('');
  const [extIcon, setExtIcon] = useState<IconKey>('external-system');
  const [haModalOpen, setHaModalOpen] = useState(false);
  const [newPoolName, setNewPoolName] = useState('');
  const [newPoolMinHealthy, setNewPoolMinHealthy] = useState(1);

  const [centreonSearch, setCentreonSearch] = useState('');
  const [bindingHost, setBindingHost] = useState<CentreonHostSearchResult | null>(null);
  const [bindingServiceIds, setBindingServiceIds] = useState<number[]>([]);

  const diagramQuery = useQuery({
    queryKey: ['diagram', envId],
    queryFn: () => apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram`),
    enabled: Boolean(envId),
  });

  const ciSearchQuery = useQuery({
    queryKey: ['cmdb-search', thirdPartyQuery],
    queryFn: () =>
      apiFetch<CmdbItemSummary[]>(`/api/v1/cmdb/search?q=${encodeURIComponent(thirdPartyQuery)}`),
    enabled: thirdPartyOpen,
  });

  const centreonSearchQuery = useQuery({
    queryKey: ['centreon-search', centreonSearch],
    queryFn: () =>
      apiFetch<CentreonHostSearchResult[]>(
        `/api/v1/centreon/search?q=${encodeURIComponent(centreonSearch)}`,
      ),
    enabled: Boolean(selectedNodeKey),
  });

  const canEdit = diagramQuery.data?.canEdit ?? false;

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
      setSelectedAnnotationId(null);
    },
    [setRfNodes],
  );

  const selectPoolById = useCallback((groupId: string) => {
    setSelectedNodeKey(null);
    setSelectedAnnotationId(null);
    setSelectedEdgeId(null);
    setSelectedGroupId(groupId);
  }, []);

  const markZoneTitlePointerDown = useCallback((annId: string) => {
    zoneTitleClickIdRef.current = `ann-${annId}`;
  }, []);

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
    ): Node[] => {
      const existingById = new Map(currentNodes.map((n) => [n.id, n]));
      const nonPool = currentNodes.filter((n) => n.type !== 'haPoolNode');
      const healthById = new Map((groupHealthList ?? []).map((g) => [g.id, g]));

      const poolNodes: Node[] = nextGroups.map((group, idx) => {
        const members = models.filter((m) => m.redundancyGroupId === group.id);
        const memberPositions = members.map(
          (m) => existingById.get(m.nodeKey)?.position ?? { x: m.positionX, y: m.positionY },
        );
        const existingPool = existingById.get(`pool-${group.id}`);
        const autoFrame = computePoolFrame(group, memberPositions, idx);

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
            onSelect: selectPoolById,
            onResizeEnd: (gid, geom) => updateGroupGeometry(gid, geom),
          } as HaPoolNodeData,
        };
      });

      return [...poolNodes, ...nonPool];
    },
    [selectPoolById, updateGroupGeometry, canEdit],
  );

  useEffect(() => {
    const data = diagramQuery.data;
    if (!data) return;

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
    setInteractionMode(data.canEdit ? 'select' : 'pan');

    const groupNameById = new Map(data.redundancyGroups.map((g) => [g.id, g.name]));

    const baseFlowNodes: Node[] = [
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
            onTitlePointerDown: markZoneTitlePointerDown,
          } as AnnotationNodeData,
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
        } as ComponentNodeData,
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
          } as AnnotationNodeData,
        })),
    ];

    setRfNodes(
      syncHaPoolNodes(
        data.redundancyGroups,
        data.nodes,
        baseFlowNodes,
        data.health.groups,
        data.canEdit,
      ),
    );
    setRfEdges(
      data.edges.map((e) => ({
        id: e.id,
        source: e.sourceNodeKey,
        target: e.targetNodeKey,
        label: e.label ?? undefined,
        interactionWidth: 20,
        style: e.style === 'dashed' ? { strokeDasharray: '5 5' } : undefined,
        animated: e.source === 'manual',
        data: { source: e.source, relationType: e.relationType },
      })),
    );
  }, [
    diagramQuery.data,
    setRfNodes,
    setRfEdges,
    updateAnnotationLocal,
    syncHaPoolNodes,
    markZoneTitlePointerDown,
  ]);

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      const zoneIds = new Set(rfNodes.filter((n) => n.type === 'zoneNode').map((n) => n.id));
      const filtered = new NodeChangeset(
        changes.toArray().filter((c) => {
          if (c.type === 'select' && c.selected && zoneIds.has(c.id)) {
            if (zoneTitleClickIdRef.current === c.id) {
              zoneTitleClickIdRef.current = null;
              return true;
            }
            return false;
          }
          return true;
        }),
      );
      onNodesChange(filtered);
    },
    [onNodesChange, rfNodes],
  );

  const selectedNode = useMemo(
    () => localModels.find((n) => n.nodeKey === selectedNodeKey) ?? null,
    [localModels, selectedNodeKey],
  );
  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedAnnotationId) ?? null,
    [annotations, selectedAnnotationId],
  );
  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId],
  );
  const selectedEdge = useMemo(
    () => rfEdges.find((e) => e.id === selectedEdgeId) ?? null,
    [rfEdges, selectedEdgeId],
  );
  const selectedTotalCount = useMemo(() => rfNodes.filter((n) => n.selected).length, [rfNodes]);
  const selectedComponentKeys = useMemo(
    () => rfNodes.filter((n) => n.selected && n.type === 'componentNode').map((n) => n.id),
    [rfNodes],
  );

  const flashToast = (msg: string) => {
    setSaveToast(msg);
    setTimeout(() => setSaveToast(null), 2500);
  };

  const refreshLiveMutation = useMutation({
    mutationFn: () =>
      apiFetch<EnvironmentDiagramResponse>(
        `/api/v1/environments/${envId}/diagram/refresh-centreon`,
        { method: 'POST' },
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      flashToast('Centreon statuses refreshed live');
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const nodePositions = new Map(rfNodes.map((n) => [n.id, n.position]));
      const payload = {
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
          relationType:
            (e.data as { relationType?: string | null } | undefined)?.relationType ?? null,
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
          const measuredW = rfNode?.measured?.width ?? Number(rfNode?.style?.width);
          const measuredH = rfNode?.measured?.height ?? Number(rfNode?.style?.height);
          return {
            ...g,
            positionX: rfNode ? rfNode.position.x : (g.positionX ?? null),
            positionY: rfNode ? rfNode.position.y : (g.positionY ?? null),
            width:
              Number.isFinite(measuredW) && measuredW > 0
                ? Math.round(measuredW)
                : (g.width ?? null),
            height:
              Number.isFinite(measuredH) && measuredH > 0
                ? Math.round(measuredH)
                : (g.height ?? null),
          };
        }),
      };
      return apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      flashToast(t('canvas.saved'));
    },
  });

  const addThirdPartyMutation = useMutation({
    mutationFn: (sysId: string) =>
      apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram/third-party-ci`, {
        method: 'POST',
        body: JSON.stringify({ sysId }),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      setThirdPartyOpen(false);
    },
  });

  const addExternalMutation = useMutation({
    mutationFn: () =>
      apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram/external`, {
        method: 'POST',
        body: JSON.stringify({ label: extLabel, subtitle: extSubtitle, customIconKey: extIcon }),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      setExternalOpen(false);
      setExtLabel('');
      setExtSubtitle('');
    },
  });

  const bindingMutation = useMutation({
    mutationFn: (payload: {
      nodeKey: string;
      mode: 'auto' | 'host' | 'services' | 'none';
      hostId: number | null;
      hostName: string | null;
      serviceIds: number[];
      serviceNames: string[];
    }) =>
      apiFetch<EnvironmentDiagramResponse>(
        `/api/v1/environments/${envId}/diagram/nodes/${encodeURIComponent(payload.nodeKey)}/binding`,
        { method: 'PUT', body: JSON.stringify(payload) },
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      flashToast('Centreon binding updated');
    },
  });

  const removeNodeMutation = useMutation({
    mutationFn: (nodeKey: string) =>
      apiFetch<EnvironmentDiagramResponse>(
        `/api/v1/environments/${envId}/diagram/nodes/${encodeURIComponent(nodeKey)}`,
        { method: 'DELETE' },
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      setSelectedNodeKey(null);
    },
  });

  const resolvePoolConnection = useCallback(
    (source: string, target: string): { poolId: string; componentKey: string } | null => {
      const modelKeys = new Set(localModels.map((m) => m.nodeKey));
      if (source.startsWith('pool-') && modelKeys.has(target)) {
        return { poolId: source.slice(5), componentKey: target };
      }
      if (target.startsWith('pool-') && modelKeys.has(source)) {
        return { poolId: target.slice(5), componentKey: source };
      }
      return null;
    },
    [localModels],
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
        return syncHaPoolNodes(groups, nextModels, updated, diagramQuery.data?.health.groups);
      });
    },
    [localModels, groups, setRfNodes, syncHaPoolNodes, diagramQuery.data],
  );

  const bulkAssignPool = useCallback(
    (nodeKeys: string[], poolId: string | null) => {
      if (nodeKeys.length === 0) return;
      const keySet = new Set(nodeKeys);
      const nextModels = localModels.map((n) =>
        keySet.has(n.nodeKey) ? { ...n, redundancyGroupId: poolId } : n,
      );
      setLocalModels(nextModels);
      setRfNodes((prev) => {
        const updated = prev.map((n) => {
          if (!keySet.has(n.id)) return n;
          const d = n.data as ComponentNodeData;
          const updatedModel = { ...d.model, redundancyGroupId: poolId };
          const groupName = poolId ? groups.find((g) => g.id === poolId)?.name : undefined;
          return { ...n, data: { model: updatedModel, groupName } };
        });
        return syncHaPoolNodes(groups, nextModels, updated, diagramQuery.data?.health.groups);
      });
    },
    [localModels, groups, setRfNodes, syncHaPoolNodes, diagramQuery.data],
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
      const frame = computePoolFrame(group, memberPositions, Math.max(0, idx));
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
      m.redundancyGroupId === groupId ? { ...m, redundancyGroupId: null } : m,
    );
    setGroups(nextGroups);
    setLocalModels(nextModels);
    setRfEdges((eds) =>
      eds.filter((e) => e.source !== `pool-${groupId}` && e.target !== `pool-${groupId}`),
    );
    setRfNodes((prev) =>
      syncHaPoolNodes(nextGroups, nextModels, prev, diagramQuery.data?.health.groups),
    );
    if (selectedGroupId === groupId) setSelectedGroupId(null);
  };

  const deleteEdgesByIds = useCallback(
    (edgeIds: string[]) => {
      if (!canEdit || edgeIds.length === 0) return;
      const idSet = new Set(edgeIds);
      const toDelete = rfEdges.filter((e) => idSet.has(e.id));
      if (toDelete.length === 0) return;

      const newlySuppressed: Array<{
        sourceNodeKey: string;
        targetNodeKey: string;
        relationType: string | null;
      }> = [];
      for (const edge of toDelete) {
        const edgeData = edge.data as { source?: string; relationType?: string | null } | undefined;
        if (edgeData?.source === 'cmdb') {
          newlySuppressed.push({
            sourceNodeKey: edge.source,
            targetNodeKey: edge.target,
            relationType: edgeData.relationType ?? null,
          });
        }
        const poolConn = resolvePoolConnection(edge.source, edge.target);
        if (poolConn) {
          const member = localModels.find((m) => m.nodeKey === poolConn.componentKey);
          if (member && member.redundancyGroupId === poolConn.poolId) {
            updateLocalNode(poolConn.componentKey, { redundancyGroupId: null });
          }
        }
      }
      if (newlySuppressed.length > 0) {
        setSuppressedCmdbEdges((prev) => {
          const existingKeys = new Set(
            prev.map((s) => `${s.sourceNodeKey}->${s.targetNodeKey}:${s.relationType ?? ''}`),
          );
          const merged = [...prev];
          for (const s of newlySuppressed) {
            const k = `${s.sourceNodeKey}->${s.targetNodeKey}:${s.relationType ?? ''}`;
            if (!existingKeys.has(k)) {
              existingKeys.add(k);
              merged.push(s);
            }
          }
          return merged;
        });
      }
      setRfEdges((eds) => eds.filter((e) => !idSet.has(e.id)));
      if (selectedEdgeId && idSet.has(selectedEdgeId)) setSelectedEdgeId(null);
    },
    [
      canEdit,
      rfEdges,
      resolvePoolConnection,
      localModels,
      updateLocalNode,
      setRfEdges,
      selectedEdgeId,
    ],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!canEdit || !conn.source || !conn.target) return;
      const poolConn = resolvePoolConnection(conn.source, conn.target);
      if (poolConn) {
        const pool = groups.find((g) => g.id === poolConn.poolId);
        updateLocalNode(poolConn.componentKey, { redundancyGroupId: poolConn.poolId });
        setRfEdges((eds) => {
          const exists = eds.some(
            (e) =>
              (e.source === conn.source && e.target === conn.target) ||
              (e.source === conn.target && e.target === conn.source),
          );
          if (exists) return eds;
          return addEdge(
            {
              ...conn,
              label: pool?.name ?? 'HA',
              interactionWidth: 20,
              style: {
                strokeDasharray: '5 5',
                ...(pool?.color ? { stroke: pool.color } : {}),
              },
              animated: true,
              data: { source: 'manual', poolMembership: true },
            },
            eds,
          );
        });
        return;
      }
      setRfEdges((eds) =>
        addEdge(
          {
            ...conn,
            label: 'Link',
            interactionWidth: 20,
            animated: true,
            data: { source: 'manual' },
          },
          eds,
        ),
      );
    },
    [canEdit, resolvePoolConnection, groups, updateLocalNode, setRfEdges],
  );

  const addAnnotation = (kind: 'note' | 'zone') => {
    const ann: DiagramAnnotation = {
      id: crypto.randomUUID(),
      kind,
      title: kind === 'zone' ? 'New Zone (e.g. DMZ / Cloud)' : 'Note',
      content: kind === 'note' ? 'Architecture note...' : '',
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
                onTitlePointerDown: markZoneTitlePointerDown,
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
    setSelectedNodeKey(null);
    setSelectedGroupId(null);
    setSelectedEdgeId(null);
    setSelectedAnnotationId(ann.id);
  };

  const exportImage = async (format: 'png' | 'svg') => {
    const el = flowWrapperRef.current;
    if (!el) return;
    const dataUrl = format === 'png' ? await toPng(el, { cacheBust: true }) : await toSvg(el);
    const link = document.createElement('a');
    link.download = `snow-bam-${diagramQuery.data?.environment.sysId ?? 'diagram'}.${format}`;
    link.href = dataUrl;
    link.click();
  };

  return (
    <div className="flex-1 flex flex-col min-h-[calc(100vh-3.5rem)]">
      <CanvasToolbar
        envId={envId}
        data={diagramQuery.data}
        canEdit={canEdit}
        interactionMode={interactionMode}
        onInteractionModeChange={setInteractionMode}
        isRefreshing={refreshLiveMutation.isPending}
        isSaving={saveMutation.isPending}
        onRefreshLive={() => refreshLiveMutation.mutate()}
        onAutoLayout={() => setRfNodes((prev) => applyDagreAutoLayout(prev, rfEdges))}
        onOpenThirdParty={() => setThirdPartyOpen(true)}
        onOpenExternal={() => setExternalOpen(true)}
        onAddNote={() => addAnnotation('note')}
        onAddZone={() => addAnnotation('zone')}
        onOpenHaModal={() => setHaModalOpen(true)}
        onSave={() => saveMutation.mutate()}
        onExportImage={(fmt) => void exportImage(fmt)}
      />

      {saveToast && (
        <div className="fixed bottom-4 right-4 z-50 bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg shadow-lg">
          {saveToast}
        </div>
      )}

      <div className="flex-1 flex relative min-h-[540px]">
        <div ref={flowWrapperRef} className="flex-1 h-[calc(100vh-8.5rem)] min-h-[500px]">
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges.map((e) => ({
              ...e,
              selected: e.id === selectedEdgeId || e.selected,
              style:
                e.id === selectedEdgeId
                  ? { ...e.style, stroke: 'var(--accent)', strokeWidth: 2.5 }
                  : e.style,
            }))}
            onNodesChange={handleNodesChange}
            onEdgesChange={onEdgesChange}
            onEdgesDelete={(deleted) => deleteEdgesByIds(deleted.map((e) => e.id))}
            onConnect={onConnect}
            nodeTypes={canvasNodeTypes}
            nodesDraggable={canEdit}
            nodesConnectable={canEdit}
            deleteKeyCode={canEdit ? ['Delete', 'Backspace'] : null}
            selectionOnDrag={interactionMode === 'select'}
            panOnDrag={interactionMode === 'select' ? [1, 2] : true}
            selectionMode={SelectionMode.Partial}
            selectionKeyCode="Shift"
            multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
            onNodeClick={(_ev, node) => {
              setSelectedEdgeId(null);
              if (node.type === 'componentNode') {
                setSelectedNodeKey(node.id);
                setSelectedAnnotationId(null);
                setSelectedGroupId(null);
                setBindingHost(null);
                setBindingServiceIds([]);
              } else if (node.type === 'noteNode' || node.type === 'zoneNode') {
                setSelectedNodeKey(null);
                setSelectedGroupId(null);
                setSelectedAnnotationId(node.id.replace(/^ann-/, ''));
              } else if (node.type === 'haPoolNode') {
                selectPoolById(node.id.replace(/^pool-/, ''));
              }
            }}
            onEdgeClick={(_ev, edge) => {
              setSelectedEdgeId(edge.id);
              setSelectedNodeKey(null);
              setSelectedAnnotationId(null);
              setSelectedGroupId(null);
            }}
            onPaneClick={() => {
              setSelectedNodeKey(null);
              setSelectedAnnotationId(null);
              setSelectedGroupId(null);
              setSelectedEdgeId(null);
            }}
            fitView
          >
            <Background />
            <Controls />
            <MiniMap />
          </ReactFlow>

          {selectedTotalCount > 1 && (
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 surface-card shadow-xl px-4 py-2 flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold">
                {t('canvas.multiSelected', { count: selectedTotalCount })}
              </span>
              {canEdit && selectedComponentKeys.length > 0 && groups.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={bulkPoolTarget}
                    onChange={(e) => setBulkPoolTarget(e.target.value)}
                    className="input-field py-1 px-2 text-xs"
                  >
                    <option value="">{t('canvas.noGroup')}</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => bulkAssignPool(selectedComponentKeys, bulkPoolTarget || null)}
                    className="btn-primary py-1 px-2.5 text-xs cursor-pointer"
                  >
                    {t('canvas.bulkAssignPool')}
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setRfNodes((prev) => prev.map((n) => ({ ...n, selected: false })))}
                className="btn-secondary py-1 px-2.5 text-xs cursor-pointer"
              >
                {t('common.cancel')}
              </button>
            </div>
          )}
        </div>

        {selectedNode && (
          <ComponentInspector
            selectedNode={selectedNode}
            groups={groups}
            canEdit={canEdit}
            onClose={() => setSelectedNodeKey(null)}
            onUpdateNode={updateLocalNode}
            centreonSearch={centreonSearch}
            onCentreonSearchChange={setCentreonSearch}
            centreonResults={centreonSearchQuery.data ?? []}
            bindingHost={bindingHost}
            onSelectBindingHost={(h) => {
              setBindingHost(h);
              setBindingServiceIds([]);
            }}
            bindingServiceIds={bindingServiceIds}
            onBindingServiceIdsChange={setBindingServiceIds}
            onApplyBinding={(payload) => bindingMutation.mutate(payload)}
            onRemoveNode={(nodeKey) => removeNodeMutation.mutate(nodeKey)}
          />
        )}

        {!selectedNode && selectedAnnotation && (
          <AnnotationInspector
            annotation={selectedAnnotation}
            canEdit={canEdit}
            onClose={() => setSelectedAnnotationId(null)}
            onPatch={updateAnnotationLocal}
            onDelete={deleteAnnotationLocal}
          />
        )}

        {!selectedNode && !selectedAnnotation && selectedGroup && (
          <HaPoolInspector
            group={selectedGroup}
            rfNodes={rfNodes}
            localModels={localModels}
            canEdit={canEdit}
            onClose={() => setSelectedGroupId(null)}
            onUpdateGroupField={(groupId, patch) => {
              const next = groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g));
              setGroups(next);
              setRfNodes((prev) =>
                syncHaPoolNodes(next, localModels, prev, diagramQuery.data?.health.groups),
              );
            }}
            onUpdateGroupGeometry={updateGroupGeometry}
            onFitToMembers={fitPoolToMembers}
            onDeleteGroup={deletePoolById}
          />
        )}

        {!selectedNode && !selectedAnnotation && !selectedGroup && selectedEdge && (
          <EdgeInspector
            edge={selectedEdge}
            groups={groups}
            localModels={localModels}
            canEdit={canEdit}
            onClose={() => setSelectedEdgeId(null)}
            onUpdateLabel={(edgeId, label) =>
              setRfEdges((eds) => eds.map((ed) => (ed.id === edgeId ? { ...ed, label } : ed)))
            }
            onUpdateStyle={(edgeId, style) =>
              setRfEdges((eds) =>
                eds.map((ed) =>
                  ed.id === edgeId
                    ? {
                        ...ed,
                        style:
                          style === 'dashed'
                            ? { ...ed.style, strokeDasharray: '5 5' }
                            : { ...ed.style, strokeDasharray: undefined },
                      }
                    : ed,
                ),
              )
            }
            onDelete={(edgeId) => deleteEdgesByIds([edgeId])}
          />
        )}
      </div>

      <CanvasModals
        thirdPartyOpen={thirdPartyOpen}
        onCloseThirdParty={() => setThirdPartyOpen(false)}
        thirdPartyQuery={thirdPartyQuery}
        onThirdPartyQueryChange={setThirdPartyQuery}
        ciResults={ciSearchQuery.data ?? []}
        onAddThirdParty={(sysId) => addThirdPartyMutation.mutate(sysId)}
        externalOpen={externalOpen}
        onCloseExternal={() => setExternalOpen(false)}
        extLabel={extLabel}
        onExtLabelChange={setExtLabel}
        extSubtitle={extSubtitle}
        onExtSubtitleChange={setExtSubtitle}
        extIcon={extIcon}
        onExtIconChange={setExtIcon}
        onSubmitExternal={() => addExternalMutation.mutate()}
        haModalOpen={haModalOpen}
        onCloseHaModal={() => setHaModalOpen(false)}
        groups={groups}
        newPoolName={newPoolName}
        onNewPoolNameChange={setNewPoolName}
        newPoolMinHealthy={newPoolMinHealthy}
        onNewPoolMinHealthyChange={setNewPoolMinHealthy}
        onCreatePool={() => {
          if (!newPoolName.trim()) return;
          const created: RedundancyGroup = {
            id: crypto.randomUUID(),
            name: newPoolName.trim(),
            minHealthy: newPoolMinHealthy,
            color: '#3b82f6',
          };
          const nextGroups = [...groups, created];
          setGroups(nextGroups);
          setRfNodes((prev) =>
            syncHaPoolNodes(nextGroups, localModels, prev, diagramQuery.data?.health.groups),
          );
          setNewPoolName('');
          setNewPoolMinHealthy(1);
        }}
        onDeletePool={deletePoolById}
      />
    </div>
  );
}
