import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  NodeChangeset,
  NodeResizer,
  Position,
  ReactFlow,
  SelectionMode,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import dagre from '@dagrejs/dagre';
import { toPng, toSvg } from 'html-to-image';
import {
  ArrowLeft,
  CalendarClock,
  Download,
  ExternalLink,
  Hand,
  Layers,
  LayoutGrid,
  Maximize2,
  MousePointer2,
  Plus,
  RefreshCw,
  Save,
  Shield,
  StickyNote,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  ICON_CATALOG,
  extractDeviceType,
  type CmdbItemSummary,
  type DiagramAnnotation,
  type DiagramNode,
  type EnvironmentDiagramResponse,
  type IconKey,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { VendorIcon } from '../components/icons/VendorIcons';
import { HealthBadge } from '../components/HealthBadge';
import { ModalDialog } from '../components/ModalDialog';

interface ComponentNodeData extends Record<string, unknown> {
  model: DiagramNode;
  groupName?: string;
}

function ComponentCardNode({ data, selected }: NodeProps<Node<ComponentNodeData>>) {
  const n = data.model;
  const ringColor =
    n.health.status === 'OK'
      ? 'var(--status-ok)'
      : n.health.status === 'WARNING'
        ? 'var(--status-warning)'
        : n.health.status === 'CRITICAL'
          ? 'var(--status-critical)'
          : n.health.status === 'UNKNOWN'
            ? 'var(--status-unknown)'
            : 'var(--border-color)';

  return (
    <div
      className={`rounded-xl bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-md min-w-[215px] max-w-[250px] px-3 py-2.5 transition-shadow ${selected ? 'shadow-xl ring-2 ring-[var(--accent)]' : ''}`}
      style={{ border: `2px solid ${ringColor}` }}
    >
      <Handle type="target" position={Position.Top} className="!w-2 !h-2 !bg-slate-400" />
      <div className="flex items-start gap-2.5">
        <VendorIcon iconKey={n.iconKey} size={18} />
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-xs truncate" title={n.label}>
            {n.label}
          </div>
          <div className="text-[10px] text-[var(--text-secondary)] truncate">
            {n.source === 'external'
              ? 'External'
              : n.source === 'cmdb_third_party'
                ? 'CMDB (3rd-party)'
                : n.subtitle || n.category || n.sysClassName || ''}
          </div>
          {data.groupName && (
            <div className="mt-1 inline-flex items-center gap-1 text-[9px] font-semibold px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-600 dark:text-blue-300">
              <Shield size={9} />
              {data.groupName}
            </div>
          )}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between gap-1">
        <HealthBadge
          status={n.health.status}
          inDowntime={n.health.inDowntime}
          acknowledged={n.health.acknowledged}
          compact
        />
        <div className="flex items-center gap-1">
          {n.impact === 'informational' && (
            <span className="text-[9px] px-1 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              Info
            </span>
          )}
          {n.snowDeepLink && (
            <a
              href={n.snowDeepLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent)]"
              title="ServiceNow"
            >
              <ExternalLink size={11} />
            </a>
          )}
          {n.health.deepLink && (
            <a
              href={n.health.deepLink}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="p-0.5 rounded hover:bg-[var(--bg-subtle)] text-emerald-600"
              title="Centreon"
            >
              <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>
      <Handle type="source" position={Position.Bottom} className="!w-2 !h-2 !bg-slate-400" />
    </div>
  );
}

interface AnnotationNodeData extends Record<string, unknown> {
  annotation: DiagramAnnotation;
  canEdit: boolean;
  onPatch?: (id: string, patch: Partial<DiagramAnnotation>) => void;
  onTitlePointerDown?: (id: string) => void;
}

interface HaPoolNodeData extends Record<string, unknown> {
  group: RedundancyGroup;
  healthyCount: number;
  totalMembers: number;
  status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' | 'UNMONITORED';
  degraded: boolean;
  canEdit: boolean;
  onSelect?: (groupId: string) => void;
  onResizeEnd?: (
    groupId: string,
    geom: { positionX: number; positionY: number; width: number; height: number },
  ) => void;
}

const NOTE_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#e9d5ff', '#fed7aa'];
const ZONE_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#64748b'];

function StickyNoteNode({ data, selected }: NodeProps<Node<AnnotationNodeData>>) {
  const a = data.annotation;
  const [editing, setEditing] = useState(false);

  return (
    <div
      onDoubleClick={(e) => {
        if (!data.canEdit) return;
        e.stopPropagation();
        setEditing(true);
      }}
      className={`rounded-lg border border-amber-400/70 shadow-md p-3 text-slate-900 text-xs w-full h-full flex flex-col ${selected ? 'ring-2 ring-[var(--accent)]' : ''}`}
      style={{
        backgroundColor: a.color || '#fef08a',
        minWidth: 160,
        minHeight: 90,
      }}
    >
      <NodeResizer
        isVisible={Boolean(selected && data.canEdit)}
        minWidth={160}
        minHeight={90}
        lineClassName="!border-[var(--accent)]"
        handleClassName="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-white"
        onResizeEnd={(_ev, params) => {
          data.onPatch?.(a.id, {
            width: Math.round(params.width),
            height: Math.round(params.height),
            positionX: params.x,
            positionY: params.y,
          });
        }}
      />
      {editing ? (
        <div className="nodrag nowheel flex flex-col gap-1.5 flex-1">
          <input
            type="text"
            autoFocus
            value={a.title ?? ''}
            onChange={(e) => data.onPatch?.(a.id, { title: e.target.value })}
            placeholder="Title"
            className="w-full bg-white/75 rounded px-1.5 py-0.5 font-bold text-xs outline-none border border-slate-400/40"
          />
          <textarea
            value={a.content}
            onChange={(e) => data.onPatch?.(a.id, { content: e.target.value })}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false);
            }}
            className="w-full flex-1 resize-none bg-white/75 rounded px-1.5 py-1 text-xs outline-none border border-slate-400/40"
          />
        </div>
      ) : (
        <>
          {a.title && <div className="font-bold mb-1 truncate">{a.title}</div>}
          <div className="whitespace-pre-wrap overflow-y-auto flex-1">
            {a.content || (data.canEdit ? 'Double-click to edit...' : '')}
          </div>
        </>
      )}
    </div>
  );
}

function ZoneFrameNode({ data, selected }: NodeProps<Node<AnnotationNodeData>>) {
  const a = data.annotation;
  return (
    <div
      className={`rounded-2xl border-2 border-dashed p-3 w-full h-full ${selected ? 'ring-2 ring-[var(--accent)]' : ''}`}
      style={{
        borderColor: a.color || '#6366f1',
        backgroundColor: `${a.color || '#6366f1'}12`,
        minWidth: 180,
        minHeight: 120,
      }}
    >
      <NodeResizer
        isVisible={Boolean(selected && data.canEdit)}
        minWidth={180}
        minHeight={120}
        lineClassName="!border-[var(--accent)]"
        handleClassName="!w-3 !h-3 !bg-[var(--accent)] !border-white"
        onResizeEnd={(_ev, params) => {
          data.onPatch?.(a.id, {
            width: Math.round(params.width),
            height: Math.round(params.height),
            positionX: params.x,
            positionY: params.y,
          });
        }}
      />
      <div
        onPointerDown={() => data.onTitlePointerDown?.(a.id)}
        className="zone-title-handle inline-block text-xs font-bold px-2.5 py-1 rounded text-white shadow-sm cursor-grab active:cursor-grabbing select-none"
        style={{ backgroundColor: a.color || '#6366f1' }}
      >
        {a.title || 'Zone'}
      </div>
    </div>
  );
}

function HaPoolFrameNode({ data, selected }: NodeProps<Node<HaPoolNodeData>>) {
  const { group, healthyCount, totalMembers, status, degraded } = data;
  const accent = group.color || '#3b82f6';
  return (
    <div
      className={`rounded-2xl border-2 w-full h-full relative ${selected ? 'ring-2 ring-[var(--accent)]' : ''}`}
      style={{
        borderColor: accent,
        backgroundColor: `${accent}10`,
      }}
    >
      <NodeResizer
        isVisible={Boolean(selected && data.canEdit)}
        minWidth={220}
        minHeight={100}
        lineClassName="!border-[var(--accent)]"
        handleClassName="!w-3 !h-3 !bg-[var(--accent)] !border-white"
        onResizeEnd={(_ev, params) => {
          data.onResizeEnd?.(group.id, {
            positionX: params.x,
            positionY: params.y,
            width: Math.round(params.width),
            height: Math.round(params.height),
          });
        }}
      />
      <Handle
        id="t"
        type="target"
        position={Position.Top}
        className="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-white"
      />
      <Handle
        id="l"
        type="target"
        position={Position.Left}
        className="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-white"
      />
      <div
        onClick={(e) => {
          e.stopPropagation();
          data.onSelect?.(group.id);
        }}
        className="ha-pool-interactive absolute top-2 left-3 right-3 flex items-center justify-between gap-2 text-left cursor-grab active:cursor-grabbing select-none"
      >
        <div
          className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-md text-white shadow-sm truncate"
          style={{ backgroundColor: accent }}
        >
          <Shield size={11} />
          <span className="truncate">{group.name}</span>
          <span className="opacity-85 font-normal">
            ({healthyCount}/{totalMembers}, min {group.minHealthy})
          </span>
        </div>
        <HealthBadge status={status} degraded={degraded} compact />
      </div>
      {totalMembers === 0 && (
        <div className="absolute inset-x-3 bottom-3 text-[11px] text-[var(--text-secondary)] italic">
          Assign components in Inspector
        </div>
      )}
      <Handle
        id="b"
        type="source"
        position={Position.Bottom}
        className="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-white"
      />
      <Handle
        id="r"
        type="source"
        position={Position.Right}
        className="!w-2.5 !h-2.5 !bg-[var(--accent)] !border-white"
      />
    </div>
  );
}

const nodeTypes = {
  componentNode: ComponentCardNode,
  noteNode: StickyNoteNode,
  zoneNode: ZoneFrameNode,
  haPoolNode: HaPoolFrameNode,
};

function computePoolFrame(
  group: RedundancyGroup,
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

interface CentreonHostSearchResult {
  hostId: number;
  hostName: string;
  hostAlias: string | null;
  hostStatus: string;
  services: Array<{ serviceId: number; name: string; status: string }>;
}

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

  // Modals
  const [thirdPartyOpen, setThirdPartyOpen] = useState(false);
  const [thirdPartyQuery, setThirdPartyQuery] = useState('');
  const [externalOpen, setExternalOpen] = useState(false);
  const [extLabel, setExtLabel] = useState('');
  const [extSubtitle, setExtSubtitle] = useState('');
  const [extIcon, setExtIcon] = useState<IconKey>('external-system');
  const [haModalOpen, setHaModalOpen] = useState(false);
  const [newPoolName, setNewPoolName] = useState('');
  const [newPoolMinHealthy, setNewPoolMinHealthy] = useState(1);

  // Centreon manual binding search inside Inspector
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
            style: {
              ...n.style,
              width: next.width,
              height: next.height,
            },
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

  // Hydrate React Flow graph whenever diagram loads/refreshes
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

    const flowNodes = syncHaPoolNodes(
      data.redundancyGroups,
      data.nodes,
      baseFlowNodes,
      data.health.groups,
      data.canEdit,
    );

    const flowEdges: Edge[] = data.edges.map((e) => ({
      id: e.id,
      source: e.sourceNodeKey,
      target: e.targetNodeKey,
      label: e.label ?? undefined,
      interactionWidth: 20,
      style: e.style === 'dashed' ? { strokeDasharray: '5 5' } : undefined,
      animated: e.source === 'manual',
      data: { source: e.source, relationType: e.relationType },
    }));

    setRfNodes(flowNodes);
    setRfEdges(flowEdges);
  }, [
    diagramQuery.data,
    setRfNodes,
    setRfEdges,
    updateAnnotationLocal,
    syncHaPoolNodes,
    markZoneTitlePointerDown,
  ]);

  // Enforce title-only selection on zones and sync pool metadata when dragging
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
        {
          method: 'POST',
        },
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
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        },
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
      if (selectedEdgeId && idSet.has(selectedEdgeId)) {
        setSelectedEdgeId(null);
      }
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

  const runAutoLayout = () => {
    const g = new dagre.graphlib.Graph();
    g.setGraph({ rankdir: 'TB', nodesep: 60, ranksep: 90 });
    g.setDefaultEdgeLabel(() => ({}));
    const compNodes = rfNodes.filter((n) => n.type === 'componentNode');
    for (const n of compNodes) g.setNode(n.id, { width: 240, height: 100 });
    for (const e of rfEdges) g.setEdge(e.source, e.target);
    dagre.layout(g);

    setRfNodes((prev) =>
      prev.map((n) => {
        if (n.type !== 'componentNode') return n;
        const pos = g.node(n.id);
        return pos ? { ...n, position: { x: pos.x - 120, y: pos.y - 50 } } : n;
      }),
    );
  };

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

  const data = diagramQuery.data;

  return (
    <div className="flex-1 flex flex-col min-h-[calc(100vh-3.5rem)]">
      {/* Header & Canvas Toolbar */}
      <div className="border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <Link
            to={
              data?.environment.businessAppId
                ? `/applications/${data.environment.businessAppId}`
                : '/'
            }
            className="p-1.5 rounded-lg hover:bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
            aria-label={t('appDetail.backToCatalog')}
          >
            <ArrowLeft size={18} />
          </Link>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-bold text-sm truncate">
                {data?.environment.name ?? t('common.loading')}
              </h1>
              {data && (
                <HealthBadge
                  status={data.health.status}
                  degraded={data.health.degraded}
                  inDowntime={data.health.inDowntime}
                  acknowledged={data.health.acknowledged}
                />
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
              <Layers size={11} />
              <span>{data?.environment.businessAppName ?? ''}</span>
              {data?.environment.snowDeepLink && (
                <a
                  href={data.environment.snowDeepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[var(--accent)] hover:underline"
                >
                  <ExternalLink size={10} /> ServiceNow
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => refreshLiveMutation.mutate()}
            disabled={refreshLiveMutation.isPending}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
          >
            <RefreshCw size={13} className={refreshLiveMutation.isPending ? 'animate-spin' : ''} />
            {t('canvas.refreshCentreon')}
          </button>

          <Link
            to={`/downtime?envId=${envId}`}
            className="btn-secondary inline-flex items-center gap-1 text-xs"
          >
            <CalendarClock size={13} />
            {t('appDetail.scheduleDowntime')}
          </Link>

          <div className="inline-flex rounded-lg border border-[var(--border-color)] overflow-hidden">
            <button
              type="button"
              onClick={() => setInteractionMode('select')}
              className={`px-2 py-1 text-xs inline-flex items-center gap-1 cursor-pointer ${
                interactionMode === 'select'
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
              title={t('canvas.toolSelect')}
            >
              <MousePointer2 size={12} />
              {t('canvas.toolSelect')}
            </button>
            <button
              type="button"
              onClick={() => setInteractionMode('pan')}
              className={`px-2 py-1 text-xs inline-flex items-center gap-1 cursor-pointer ${
                interactionMode === 'pan'
                  ? 'bg-[var(--accent)] text-white'
                  : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
              title={t('canvas.toolPan')}
            >
              <Hand size={12} />
              {t('canvas.toolPan')}
            </button>
          </div>

          <button
            type="button"
            onClick={runAutoLayout}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
          >
            <LayoutGrid size={13} />
            {t('canvas.autoLayout')}
          </button>

          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setThirdPartyOpen(true)}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Plus size={13} />
                {t('canvas.addThirdParty')}
              </button>
              <button
                type="button"
                onClick={() => setExternalOpen(true)}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Plus size={13} />
                {t('canvas.addExternal')}
              </button>
              <button
                type="button"
                onClick={() => addAnnotation('note')}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <StickyNote size={13} />
                {t('canvas.addNote')}
              </button>
              <button
                type="button"
                onClick={() => addAnnotation('zone')}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Square size={13} />
                {t('canvas.addZone')}
              </button>
              <button
                type="button"
                onClick={() => setHaModalOpen(true)}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Shield size={13} />
                {t('canvas.manageHa')}
              </button>
              <button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending}
                className="btn-primary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Save size={13} />
                {t('canvas.saveLayout')}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void exportImage('png')}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
            title={t('canvas.exportPng')}
          >
            <Download size={13} />
            PNG
          </button>
          <button
            type="button"
            onClick={() => void exportImage('svg')}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
            title={t('canvas.exportSvg')}
          >
            SVG
          </button>
        </div>
      </div>

      {/* HA Pool Status Summary Bar */}
      {(data?.health.groups ?? []).length > 0 && (
        <div className="bg-[var(--bg-subtle)] border-b border-[var(--border-color)] px-4 py-1.5 flex flex-wrap items-center gap-3 text-xs">
          {data?.health.groups.map((g) => (
            <div key={g.id} className="inline-flex items-center gap-2">
              <Shield size={12} className="text-blue-600 dark:text-blue-400" />
              <span className="font-semibold">{g.name}:</span>
              <span className="text-[var(--text-secondary)]">
                {g.healthyCount}/{g.totalCriticalMembers} OK (min {g.minHealthy})
              </span>
              <HealthBadge status={g.status} degraded={g.degraded} compact />
            </div>
          ))}
        </div>
      )}

      {saveToast && (
        <div className="fixed bottom-4 right-4 z-50 bg-emerald-600 text-white text-xs font-semibold px-4 py-2 rounded-lg shadow-lg">
          {saveToast}
        </div>
      )}

      {/* Main Canvas + Inspector */}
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
            nodeTypes={nodeTypes}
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

          {/* Floating Multi-Selection Action Bar */}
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

        {/* Right Slide-Over Component Inspector Drawer */}
        {selectedNode && (
          <aside className="w-96 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <VendorIcon iconKey={selectedNode.iconKey} size={22} />
                <div className="min-w-0">
                  <h2 className="font-bold text-sm truncate">{selectedNode.label}</h2>
                  <p className="text-[11px] text-[var(--text-secondary)] truncate">
                    {selectedNode.sysClassName ?? selectedNode.source}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeKey(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <HealthBadge
                status={selectedNode.health.status}
                inDowntime={selectedNode.health.inDowntime}
                acknowledged={selectedNode.health.acknowledged}
              />
              {selectedNode.snowDeepLink && (
                <a
                  href={selectedNode.snowDeepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1"
                >
                  <ExternalLink size={11} /> ServiceNow
                </a>
              )}
              {selectedNode.health.deepLink && (
                <a
                  href={selectedNode.health.deepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary text-[11px] py-1 px-2 inline-flex items-center gap-1"
                >
                  <ExternalLink size={11} /> Centreon
                </a>
              )}
            </div>

            {/* Key CMDB attributes */}
            <dl className="grid grid-cols-2 gap-2 text-xs bg-[var(--bg-subtle)] p-3 rounded-lg">
              {selectedNode.fqdn && (
                <>
                  <dt className="text-[var(--text-secondary)]">FQDN</dt>
                  <dd className="font-mono text-[11px] truncate" title={selectedNode.fqdn}>
                    {selectedNode.fqdn}
                  </dd>
                </>
              )}
              {selectedNode.ipAddress && (
                <>
                  <dt className="text-[var(--text-secondary)]">IP</dt>
                  <dd className="font-mono text-[11px]">{selectedNode.ipAddress}</dd>
                </>
              )}
              {selectedNode.category && (
                <>
                  <dt className="text-[var(--text-secondary)]">Category</dt>
                  <dd>{selectedNode.category}</dd>
                </>
              )}
              {(() => {
                const dt = extractDeviceType(selectedNode.attributes);
                if (!dt) return null;
                return (
                  <>
                    <dt className="text-[var(--text-secondary)]">Device Type</dt>
                    <dd>{dt}</dd>
                  </>
                );
              })()}
              {selectedNode.manufacturer && (
                <>
                  <dt className="text-[var(--text-secondary)]">Vendor</dt>
                  <dd>{selectedNode.manufacturer}</dd>
                </>
              )}
              {selectedNode.supportGroup && (
                <>
                  <dt className="text-[var(--text-secondary)]">Support</dt>
                  <dd>{selectedNode.supportGroup}</dd>
                </>
              )}
            </dl>

            {/* Customization controls (Editors only) */}
            {canEdit && (
              <div className="space-y-3 border-t border-[var(--border-color)] pt-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">{t('canvas.impact')}</label>
                  <select
                    value={selectedNode.impact}
                    onChange={(e) =>
                      updateLocalNode(selectedNode.nodeKey, {
                        impact: e.target.value as 'critical' | 'informational',
                      })
                    }
                    className="input-field w-full text-xs"
                  >
                    <option value="critical">{t('canvas.impactCritical')}</option>
                    <option value="informational">{t('canvas.impactInfo')}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {t('canvas.redundancyGroup')}
                  </label>
                  <select
                    value={selectedNode.redundancyGroupId ?? ''}
                    onChange={(e) =>
                      updateLocalNode(selectedNode.nodeKey, {
                        redundancyGroupId: e.target.value || null,
                      })
                    }
                    className="input-field w-full text-xs"
                  >
                    <option value="">{t('canvas.noGroup')}</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} (min {g.minHealthy})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">{t('canvas.icon')}</label>
                  <div className="grid grid-cols-5 gap-1.5 max-h-40 overflow-y-auto p-1 border border-[var(--border-color)] rounded-lg">
                    {ICON_CATALOG.map((entry) => (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() =>
                          updateLocalNode(selectedNode.nodeKey, {
                            iconKey: entry.key,
                            customIconKey: entry.key,
                          })
                        }
                        className={`flex flex-col items-center p-1 rounded hover:bg-[var(--bg-subtle)] ${selectedNode.iconKey === entry.key ? 'ring-2 ring-[var(--accent)]' : ''}`}
                        title={entry.label}
                      >
                        <VendorIcon iconKey={entry.key} size={13} />
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Centreon Monitored Services */}
            <div className="border-t border-[var(--border-color)] pt-3 space-y-2">
              <h3 className="text-xs font-semibold">{t('canvas.services')}</h3>
              {selectedNode.health.services.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">{t('canvas.noServices')}</p>
              ) : (
                <ul className="space-y-1.5">
                  {selectedNode.health.services.map((s) => (
                    <li
                      key={s.serviceId}
                      className="text-xs p-2 rounded-lg border border-[var(--border-color)] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium truncate">{s.name}</span>
                        <HealthBadge
                          status={s.status}
                          inDowntime={s.inDowntime}
                          acknowledged={s.acknowledged}
                          compact
                        />
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">{s.output}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Manual Centreon Binding */}
            {canEdit && (
              <div className="border-t border-[var(--border-color)] pt-3 space-y-2">
                <h3 className="text-xs font-semibold">{t('canvas.centreonBinding')}</h3>
                <div className="text-[11px] text-[var(--text-secondary)]">
                  Current: <strong>{selectedNode.binding.mode}</strong>{' '}
                  {selectedNode.health.hostName ? `(${selectedNode.health.hostName})` : ''}
                </div>
                <input
                  type="search"
                  value={centreonSearch}
                  onChange={(e) => setCentreonSearch(e.target.value)}
                  placeholder="Search Centreon host..."
                  className="input-field w-full text-xs"
                />
                <div className="max-h-32 overflow-y-auto space-y-1">
                  {(centreonSearchQuery.data ?? []).slice(0, 6).map((h) => (
                    <button
                      key={h.hostId}
                      type="button"
                      onClick={() => {
                        setBindingHost(h);
                        setBindingServiceIds([]);
                      }}
                      className={`w-full text-left px-2 py-1 rounded text-xs border ${bindingHost?.hostId === h.hostId ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'}`}
                    >
                      <div className="font-medium truncate">{h.hostName}</div>
                      <div className="text-[10px] text-[var(--text-secondary)]">
                        {h.services.length} services
                      </div>
                    </button>
                  ))}
                </div>
                {bindingHost && (
                  <div className="space-y-2 p-2 rounded-lg bg-[var(--bg-subtle)]">
                    <div className="text-[11px] font-semibold">
                      Optional: select specific services (shared host)
                    </div>
                    {bindingHost.services.map((s) => (
                      <label key={s.serviceId} className="flex items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={bindingServiceIds.includes(s.serviceId)}
                          onChange={(e) =>
                            setBindingServiceIds((prev) =>
                              e.target.checked
                                ? [...prev, s.serviceId]
                                : prev.filter((id) => id !== s.serviceId),
                            )
                          }
                        />
                        <span>{s.name}</span>
                      </label>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        bindingMutation.mutate({
                          nodeKey: selectedNode.nodeKey,
                          mode: bindingServiceIds.length > 0 ? 'services' : 'host',
                          hostId: bindingHost.hostId,
                          hostName: bindingHost.hostName,
                          serviceIds: bindingServiceIds,
                          serviceNames: bindingHost.services
                            .filter((s) => bindingServiceIds.includes(s.serviceId))
                            .map((s) => s.name),
                        })
                      }
                      className="btn-primary w-full text-xs cursor-pointer"
                    >
                      Apply Binding
                    </button>
                  </div>
                )}
                {selectedNode.source !== 'cmdb' && (
                  <button
                    type="button"
                    onClick={() => removeNodeMutation.mutate(selectedNode.nodeKey)}
                    className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Trash2 size={13} />
                    {t('canvas.removeNode')}
                  </button>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Right Slide-Over Annotation (Zone / Note) Inspector */}
        {!selectedNode && selectedAnnotation && (
          <aside className="w-80 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm">
                {selectedAnnotation.kind === 'zone' ? t('canvas.editZone') : t('canvas.editNote')}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedAnnotationId(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                {t('governance.nameLabel')}
              </label>
              <input
                type="text"
                disabled={!canEdit}
                value={selectedAnnotation.title ?? ''}
                onChange={(e) =>
                  updateAnnotationLocal(selectedAnnotation.id, { title: e.target.value })
                }
                className="input-field w-full text-xs"
              />
            </div>

            {selectedAnnotation.kind === 'note' && (
              <div>
                <label className="block text-xs font-semibold mb-1">{t('canvas.noteText')}</label>
                <textarea
                  rows={5}
                  disabled={!canEdit}
                  value={selectedAnnotation.content}
                  onChange={(e) =>
                    updateAnnotationLocal(selectedAnnotation.id, { content: e.target.value })
                  }
                  className="input-field w-full text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">{t('canvas.color')}</label>
              <div className="flex flex-wrap gap-2">
                {(selectedAnnotation.kind === 'zone' ? ZONE_COLORS : NOTE_COLORS).map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => updateAnnotationLocal(selectedAnnotation.id, { color: hex })}
                    className={`w-6 h-6 rounded-full border-2 cursor-pointer ${selectedAnnotation.color === hex ? 'border-[var(--text-primary)] scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: hex }}
                    aria-label={hex}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Width (px)
                </label>
                <input
                  type="number"
                  disabled={!canEdit}
                  min={140}
                  max={2400}
                  value={Math.round(selectedAnnotation.width)}
                  onChange={(e) =>
                    updateAnnotationLocal(selectedAnnotation.id, {
                      width: Math.max(140, Number(e.target.value) || 220),
                    })
                  }
                  className="input-field w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Height (px)
                </label>
                <input
                  type="number"
                  disabled={!canEdit}
                  min={80}
                  max={1800}
                  value={Math.round(selectedAnnotation.height)}
                  onChange={(e) =>
                    updateAnnotationLocal(selectedAnnotation.id, {
                      height: Math.max(80, Number(e.target.value) || 120),
                    })
                  }
                  className="input-field w-full text-xs"
                />
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => deleteAnnotationLocal(selectedAnnotation.id)}
                className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Trash2 size={13} />
                {t('common.delete')}
              </button>
            )}
          </aside>
        )}

        {/* Right Slide-Over HA Pool Inspector */}
        {!selectedNode && !selectedAnnotation && selectedGroup && (
          <aside className="w-80 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm flex items-center gap-1.5">
                <Shield size={15} /> {t('canvas.haPoolInspector')}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedGroupId(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">{t('canvas.poolName')}</label>
              <input
                type="text"
                disabled={!canEdit}
                value={selectedGroup.name}
                onChange={(e) => {
                  const next = groups.map((g) =>
                    g.id === selectedGroup.id ? { ...g, name: e.target.value } : g,
                  );
                  setGroups(next);
                  setRfNodes((prev) =>
                    syncHaPoolNodes(next, localModels, prev, diagramQuery.data?.health.groups),
                  );
                }}
                className="input-field w-full text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">{t('canvas.minHealthy')}</label>
              <input
                type="number"
                disabled={!canEdit}
                min={1}
                max={20}
                value={selectedGroup.minHealthy}
                onChange={(e) => {
                  const next = groups.map((g) =>
                    g.id === selectedGroup.id
                      ? { ...g, minHealthy: Math.max(1, Number(e.target.value) || 1) }
                      : g,
                  );
                  setGroups(next);
                  setRfNodes((prev) =>
                    syncHaPoolNodes(next, localModels, prev, diagramQuery.data?.health.groups),
                  );
                }}
                className="input-field w-24 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">{t('canvas.color')}</label>
              <div className="flex flex-wrap gap-2">
                {ZONE_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => {
                      const next = groups.map((g) =>
                        g.id === selectedGroup.id ? { ...g, color: hex } : g,
                      );
                      setGroups(next);
                      setRfNodes((prev) =>
                        syncHaPoolNodes(next, localModels, prev, diagramQuery.data?.health.groups),
                      );
                    }}
                    className={`w-6 h-6 rounded-full border-2 cursor-pointer ${selectedGroup.color === hex ? 'border-[var(--text-primary)] scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: hex }}
                    aria-label={hex}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Width (px)
                </label>
                <input
                  type="number"
                  disabled={!canEdit}
                  min={220}
                  max={2400}
                  value={Math.round(
                    Number(
                      rfNodes.find((n) => n.id === `pool-${selectedGroup.id}`)?.style?.width,
                    ) ||
                      selectedGroup.width ||
                      280,
                  )}
                  onChange={(e) =>
                    updateGroupGeometry(selectedGroup.id, {
                      width: Math.max(220, Number(e.target.value) || 280),
                    })
                  }
                  className="input-field w-full text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--text-secondary)] mb-1">
                  Height (px)
                </label>
                <input
                  type="number"
                  disabled={!canEdit}
                  min={100}
                  max={1800}
                  value={Math.round(
                    Number(
                      rfNodes.find((n) => n.id === `pool-${selectedGroup.id}`)?.style?.height,
                    ) ||
                      selectedGroup.height ||
                      140,
                  )}
                  onChange={(e) =>
                    updateGroupGeometry(selectedGroup.id, {
                      height: Math.max(100, Number(e.target.value) || 140),
                    })
                  }
                  className="input-field w-full text-xs"
                />
              </div>
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => fitPoolToMembers(selectedGroup.id)}
                className="btn-secondary w-full text-xs inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Maximize2 size={12} />
                {t('canvas.fitToMembers')}
              </button>
            )}

            <div className="space-y-1">
              <div className="text-xs font-semibold">Members</div>
              <ul className="space-y-1 text-xs">
                {localModels
                  .filter((m) => m.redundancyGroupId === selectedGroup.id)
                  .map((m) => (
                    <li
                      key={m.nodeKey}
                      className="px-2 py-1 rounded bg-[var(--bg-subtle)] flex items-center justify-between gap-2"
                    >
                      <span className="truncate">{m.label}</span>
                      <HealthBadge status={m.health.status} compact />
                    </li>
                  ))}
              </ul>
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  const nextGroups = groups.filter((g) => g.id !== selectedGroup.id);
                  const nextModels = localModels.map((m) =>
                    m.redundancyGroupId === selectedGroup.id
                      ? { ...m, redundancyGroupId: null }
                      : m,
                  );
                  setGroups(nextGroups);
                  setLocalModels(nextModels);
                  setRfEdges((eds) =>
                    eds.filter(
                      (e) =>
                        e.source !== `pool-${selectedGroup.id}` &&
                        e.target !== `pool-${selectedGroup.id}`,
                    ),
                  );
                  setRfNodes((prev) =>
                    syncHaPoolNodes(nextGroups, nextModels, prev, diagramQuery.data?.health.groups),
                  );
                  setSelectedGroupId(null);
                }}
                className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Trash2 size={13} />
                {t('common.delete')}
              </button>
            )}
          </aside>
        )}

        {/* Right Slide-Over Edge / Link Inspector */}
        {!selectedNode && !selectedAnnotation && !selectedGroup && selectedEdge && (
          <aside className="w-80 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-bold text-sm">{t('canvas.editEdge')}</h2>
              <button
                type="button"
                onClick={() => setSelectedEdgeId(null)}
                className="p-1 rounded hover:bg-[var(--bg-subtle)]"
                aria-label={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>

            <div className="text-xs bg-[var(--bg-subtle)] rounded-lg p-3 space-y-1">
              <div className="font-semibold">
                {(() => {
                  const srcPool = selectedEdge.source.startsWith('pool-')
                    ? groups.find((g) => `pool-${g.id}` === selectedEdge.source)?.name
                    : localModels.find((m) => m.nodeKey === selectedEdge.source)?.label;
                  const tgtPool = selectedEdge.target.startsWith('pool-')
                    ? groups.find((g) => `pool-${g.id}` === selectedEdge.target)?.name
                    : localModels.find((m) => m.nodeKey === selectedEdge.target)?.label;
                  return `${srcPool ?? selectedEdge.source} → ${tgtPool ?? selectedEdge.target}`;
                })()}
              </div>
              <div className="text-[10px] uppercase font-semibold text-[var(--text-secondary)]">
                {((selectedEdge.data as { source?: string } | undefined)?.source ?? 'manual') ===
                'cmdb'
                  ? 'CMDB'
                  : 'Manual'}
              </div>
            </div>

            {canEdit &&
              ((selectedEdge.data as { source?: string } | undefined)?.source ?? 'manual') ===
                'manual' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {t('canvas.edgeLabel')}
                    </label>
                    <input
                      type="text"
                      value={typeof selectedEdge.label === 'string' ? selectedEdge.label : ''}
                      onChange={(e) =>
                        setRfEdges((eds) =>
                          eds.map((ed) =>
                            ed.id === selectedEdge.id ? { ...ed, label: e.target.value } : ed,
                          ),
                        )
                      }
                      className="input-field w-full text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {t('canvas.edgeStyle')}
                    </label>
                    <select
                      value={selectedEdge.style?.strokeDasharray ? 'dashed' : 'solid'}
                      onChange={(e) =>
                        setRfEdges((eds) =>
                          eds.map((ed) =>
                            ed.id === selectedEdge.id
                              ? {
                                  ...ed,
                                  style:
                                    e.target.value === 'dashed'
                                      ? { ...ed.style, strokeDasharray: '5 5' }
                                      : { ...ed.style, strokeDasharray: undefined },
                                }
                              : ed,
                          ),
                        )
                      }
                      className="input-field w-full text-xs"
                    >
                      <option value="solid">Solid</option>
                      <option value="dashed">Dashed</option>
                    </select>
                  </div>
                </>
              )}

            {canEdit && (
              <button
                type="button"
                onClick={() => deleteEdgesByIds([selectedEdge.id])}
                className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Trash2 size={13} />
                {t('canvas.deleteEdge')}
              </button>
            )}
          </aside>
        )}
      </div>

      {/* Add Third-Party CMDB CI Modal */}
      <ModalDialog
        open={thirdPartyOpen}
        onClose={() => setThirdPartyOpen(false)}
        title={t('canvas.thirdPartyModalTitle')}
      >
        <div className="space-y-3">
          <input
            type="search"
            autoFocus
            value={thirdPartyQuery}
            onChange={(e) => setThirdPartyQuery(e.target.value)}
            placeholder="Search CI name, FQDN, IP..."
            className="input-field w-full"
          />
          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-color)] border border-[var(--border-color)] rounded-lg">
            {(ciSearchQuery.data ?? []).map((ci) => (
              <div key={ci.sysId} className="p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <VendorIcon iconKey={ci.inferredIcon} size={16} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{ci.name}</div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {ci.sysClassName} {ci.category ? `• ${ci.category}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => addThirdPartyMutation.mutate(ci.sysId)}
                  className="btn-primary text-xs shrink-0 cursor-pointer"
                >
                  {t('common.add')}
                </button>
              </div>
            ))}
          </div>
        </div>
      </ModalDialog>

      {/* Add External Component Modal */}
      <ModalDialog
        open={externalOpen}
        onClose={() => setExternalOpen(false)}
        title={t('canvas.externalModalTitle')}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addExternalMutation.mutate();
          }}
          className="space-y-3"
        >
          <div>
            <label className="block text-xs font-medium mb-1">Name</label>
            <input
              type="text"
              required
              autoFocus
              value={extLabel}
              onChange={(e) => setExtLabel(e.target.value)}
              placeholder="e.g. Third-party Payment SaaS"
              className="input-field w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Subtitle / Role</label>
            <input
              type="text"
              value={extSubtitle}
              onChange={(e) => setExtSubtitle(e.target.value)}
              placeholder="e.g. External HTTPS API"
              className="input-field w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{t('canvas.icon')}</label>
            <select
              value={extIcon}
              onChange={(e) => setExtIcon(e.target.value as IconKey)}
              className="input-field w-full"
            >
              {ICON_CATALOG.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setExternalOpen(false)}
              className="btn-secondary text-sm cursor-pointer"
            >
              {t('common.cancel')}
            </button>
            <button type="submit" className="btn-primary text-sm cursor-pointer">
              {t('common.add')}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Manage HA Redundancy Pools Modal */}
      <ModalDialog
        open={haModalOpen}
        onClose={() => setHaModalOpen(false)}
        title={t('canvas.haModalTitle')}
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">{t('canvas.haExplain')}</p>
          <div className="flex gap-2">
            <input
              type="text"
              value={newPoolName}
              onChange={(e) => setNewPoolName(e.target.value)}
              placeholder={t('canvas.poolName')}
              className="input-field flex-1 text-sm"
            />
            <input
              type="number"
              min={1}
              max={20}
              value={newPoolMinHealthy}
              onChange={(e) => setNewPoolMinHealthy(Number(e.target.value) || 1)}
              className="input-field w-20 text-sm"
              aria-label={t('canvas.minHealthy')}
              title={t('canvas.minHealthy')}
            />
            <button
              type="button"
              onClick={() => {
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
              className="btn-primary text-xs cursor-pointer"
            >
              {t('common.add')}
            </button>
          </div>
          <ul className="space-y-2">
            {groups.map((g) => (
              <li
                key={g.id}
                className="flex items-center justify-between p-2.5 rounded-lg border border-[var(--border-color)] text-sm"
              >
                <div>
                  <span className="font-semibold">{g.name}</span>
                  <span className="ml-2 text-xs text-[var(--text-secondary)]">
                    min healthy: {g.minHealthy}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextGroups = groups.filter((x) => x.id !== g.id);
                    const nextModels = localModels.map((m) =>
                      m.redundancyGroupId === g.id ? { ...m, redundancyGroupId: null } : m,
                    );
                    setGroups(nextGroups);
                    setLocalModels(nextModels);
                    setRfEdges((eds) =>
                      eds.filter((e) => e.source !== `pool-${g.id}` && e.target !== `pool-${g.id}`),
                    );
                    setRfNodes((prev) =>
                      syncHaPoolNodes(
                        nextGroups,
                        nextModels,
                        prev,
                        diagramQuery.data?.health.groups,
                      ),
                    );
                  }}
                  className="text-xs text-red-600 hover:underline cursor-pointer"
                >
                  {t('common.delete')}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-[var(--text-secondary)]">
            Assign components to a pool in the Inspector Drawer, then click Save Changes.
          </p>
        </div>
      </ModalDialog>
    </div>
  );
}
