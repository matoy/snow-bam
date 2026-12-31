import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  Background,
  Controls,
  MiniMap,
  NodeChangeset,
  ReactFlow,
  SelectionMode,
  type Edge,
  type Node,
  type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type {
  CmdbItemSummary,
  DiagramMonitoringOverrides,
  EnvironmentDiagramResponse,
  IconKey,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import {
  appendScopeParams,
  extractScopeParams,
  usePublishBreadcrumbEntities,
} from '../lib/breadcrumbs';
import {
  ComponentCardNode,
  HaPoolFrameNode,
  StickyNoteNode,
  ZoneFrameNode,
} from '../features/canvas/CanvasNodes';
import { CanvasToolbar } from '../features/canvas/CanvasToolbar';
import { ComponentInspector } from '../features/canvas/ComponentInspector';
import { DiagramHistoryPanel } from '../features/canvas/DiagramHistoryPanel';
import { DiagramMonitoringDialog } from '../features/canvas/DiagramMonitoringDialog';
import {
  AnnotationInspector,
  EdgeInspector,
  HaPoolInspector,
} from '../features/canvas/CanvasSideInspectors';
import { CanvasModals } from '../features/canvas/CanvasModals';
import { expandHaPoolDragChanges } from '../features/canvas/buildFlowElements';
import { applyAutoLayout, type AutoLayoutMode } from '../features/canvas/layout';
import { useCanvasActions } from '../features/canvas/useCanvasActions';
import type { CentreonHostSearchResult } from '../features/canvas/types';
import { ResetPendingBanner } from '../features/canvas/ResetPendingBanner';
import { SelectionBar } from '../features/canvas/SelectionBar';
import { useCanvasSelection } from '../features/canvas/useCanvasSelection';
import { useDiagramEdges } from '../features/canvas/useDiagramEdges';
import { useDiagramEditor } from '../features/canvas/useDiagramEditor';

const canvasNodeTypes = {
  componentNode: ComponentCardNode,
  noteNode: StickyNoteNode,
  zoneNode: ZoneFrameNode,
  haPoolNode: HaPoolFrameNode,
};

export function EnvironmentCanvasPage() {
  const { envId } = useParams<{ envId: string }>();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation();
  const publishBreadcrumb = usePublishBreadcrumbEntities();
  const breadcrumbScope = useMemo(
    () => extractScopeParams(searchParams.toString()),
    [searchParams],
  );
  const flowWrapperRef = useRef<HTMLDivElement>(null);
  const flowInstanceRef = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  const zoneTitleClickIdRef = useRef<string | null>(null);

  const [interactionMode, setInteractionMode] = useState<'select' | 'pan'>('select');
  const [historyEnvId, setHistoryEnvId] = useState<string | null>(null);

  const [thirdPartyOpen, setThirdPartyOpen] = useState(false);
  const [thirdPartyQuery, setThirdPartyQuery] = useState('');
  const [pendingSelectPoolSysId, setPendingSelectPoolSysId] = useState<string | null>(null);
  const [externalOpen, setExternalOpen] = useState(false);
  const [extLabel, setExtLabel] = useState('');
  const [extSubtitle, setExtSubtitle] = useState('');
  const [extIcon, setExtIcon] = useState<IconKey>('external-system');
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetIncludeBindings, setResetIncludeBindings] = useState(false);
  const [pendingReset, setPendingReset] = useState(false);
  const [pendingResetBindings, setPendingResetBindings] = useState(false);
  const [monitoringOpen, setMonitoringOpen] = useState(false);
  const [monitoringDraft, setMonitoringDraft] = useState<{
    envId: string;
    value: DiagramMonitoringOverrides;
  } | null>(null);
  const [previewHealthGroups, setPreviewHealthGroups] = useState<
    EnvironmentDiagramResponse['health']['groups'] | null
  >(null);

  const [centreonSearch, setCentreonSearch] = useState('');
  const [bindingHost, setBindingHost] = useState<CentreonHostSearchResult | null>(null);
  const [bindingServiceIds, setBindingServiceIds] = useState<number[]>([]);

  const selection = useCanvasSelection();

  const diagramQuery = useQuery({
    queryKey: ['diagram', envId],
    queryFn: () => apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram`),
    enabled: Boolean(envId),
  });

  const envMeta = diagramQuery.data?.environment;
  useEffect(() => {
    if (!envMeta) return;
    publishBreadcrumb({
      envs: {
        [envMeta.id]: {
          name: envMeta.name,
          businessAppId: envMeta.businessAppId,
          businessAppName: envMeta.businessAppName,
        },
      },
      ...(envMeta.businessAppId && envMeta.businessAppName
        ? { apps: { [envMeta.businessAppId]: envMeta.businessAppName } }
        : {}),
    });
  }, [envMeta, publishBreadcrumb]);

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
    enabled: selection.idOf('node') !== null,
  });

  const canEdit = diagramQuery.data?.canEdit ?? false;

  const markZoneTitlePointerDown = useCallback((annId: string) => {
    zoneTitleClickIdRef.current = `ann-${annId}`;
  }, []);

  const activeHealthGroups = previewHealthGroups ?? diagramQuery.data?.health.groups;
  const {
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
  } = useDiagramEditor({
    canEdit,
    activeHealthGroups,
    selection,
    onZoneTitlePointerDown: markZoneTitlePointerDown,
  });
  const { deleteEdgesByIds, onConnect } = useDiagramEdges({
    canEdit,
    rfEdges,
    setRfEdges,
    setSuppressedCmdbEdges,
    localModels,
    groups,
    updateLocalNode,
    selection,
  });
  const selectedNode = localModels.find((n) => n.nodeKey === selection.idOf('node')) ?? null;
  const selectedAnnotation = annotations.find((a) => a.id === selection.idOf('annotation')) ?? null;
  const selectedGroup = groups.find((g) => g.id === selection.idOf('group')) ?? null;
  const selectedEdgeId = selection.idOf('edge');
  const selectedEdge = rfEdges.find((e) => e.id === selectedEdgeId) ?? null;
  const monitoring = diagramQuery.data?.monitoring;
  const pendingMonitoring = monitoringDraft?.envId === envId ? monitoringDraft?.value : undefined;

  const [prevDiagramData, setPrevDiagramData] = useState<EnvironmentDiagramResponse | undefined>(
    undefined,
  );
  if (diagramQuery.data && diagramQuery.data !== prevDiagramData) {
    const data = diagramQuery.data;
    setPrevDiagramData(data);
    setPendingReset(false);
    setPendingResetBindings(false);
    setPreviewHealthGroups(null);
    setInteractionMode(data.canEdit ? 'select' : 'pan');
    applyDiagramSnapshot(data, false);
    if (pendingSelectPoolSysId) {
      const addedPool = data.redundancyGroups.find(
        (g) => g.cmdbPoolSysId === pendingSelectPoolSysId,
      );
      if (addedPool) {
        setHistoryEnvId(null);
        selection.select('group', addedPool.id);
      }
      setPendingSelectPoolSysId(null);
    }
  }

  const cancelPendingReset = useCallback(() => {
    if (!diagramQuery.data) return;
    applyDiagramSnapshot(diagramQuery.data, false);
    setPendingReset(false);
    setPendingResetBindings(false);
    setPreviewHealthGroups(null);
  }, [applyDiagramSnapshot, diagramQuery.data]);

  const actions = useCanvasActions({
    envId,
    diagramSysId: diagramQuery.data?.environment.sysId,
    flowWrapperRef,
    localModels,
    rfNodes,
    rfEdges,
    suppressedCmdbEdges,
    suppressedCmdbPoolSysIds,
    annotations,
    groups,
    extLabel,
    extSubtitle,
    extIcon,
    pendingReset,
    pendingResetBindings,
    monitoringOverrides: pendingMonitoring,
    onAfterSave: () => {
      setMonitoringDraft(null);
      setPendingReset(false);
      setPendingResetBindings(false);
      setPreviewHealthGroups(null);
    },
    onAfterPreviewReset: (fresh, resetBindings) => {
      applyDiagramSnapshot(fresh, true);
      setPendingReset(true);
      setPendingResetBindings(resetBindings);
      setPreviewHealthGroups(fresh.health.groups);
      setResetModalOpen(false);
      setResetIncludeBindings(false);
    },
    onAfterAddThirdParty: (updated, sysId) => {
      setThirdPartyOpen(false);
      if (updated.redundancyGroups.some((g) => g.cmdbPoolSysId === sysId)) {
        setPendingSelectPoolSysId(sysId);
      }
    },
    onAfterAddExternal: () => {
      setExternalOpen(false);
      setExtLabel('');
      setExtSubtitle('');
    },
    onAfterRemoveNode: () => selection.clear('node'),
  });

  const handleNodesChange = useCallback(
    (changes: Parameters<typeof onNodesChange>[0]) => {
      const zoneIds = new Set(rfNodes.filter((n) => n.type === 'zoneNode').map((n) => n.id));
      const filteredChanges = changes.toArray().filter((c) => {
        if (c.type === 'select' && c.selected && zoneIds.has(c.id)) {
          if (zoneTitleClickIdRef.current === c.id) {
            zoneTitleClickIdRef.current = null;
            return true;
          }
          return false;
        }
        return true;
      });
      const expanded = expandHaPoolDragChanges(filteredChanges, rfNodes, localModels);
      onNodesChange(new NodeChangeset(expanded));
    },
    [onNodesChange, rfNodes, localModels],
  );

  const selectedTotalCount = useMemo(() => rfNodes.filter((n) => n.selected).length, [rfNodes]);

  const showHistory =
    canEdit &&
    Boolean(envId) &&
    historyEnvId === envId &&
    !selectedNode &&
    !selectedAnnotation &&
    !selectedGroup &&
    !selectedEdge;

  const arrangeCanvas = (mode: AutoLayoutMode) => {
    const arranged = applyAutoLayout(rfNodes, rfEdges, mode);
    if (arranged === rfNodes) return;
    setRfNodes(arranged);
    void flowInstanceRef.current?.fitView({ padding: 0.15 });
  };

  return (
    <div className="flex-1 flex flex-col min-h-[calc(100vh-3.5rem)]">
      <CanvasToolbar
        envId={envId}
        downtimeUrl={
          envId ? appendScopeParams(`/downtime?envId=${envId}`, breadcrumbScope) : undefined
        }
        data={diagramQuery.data}
        canEdit={canEdit}
        interactionMode={interactionMode}
        onInteractionModeChange={setInteractionMode}
        isRefreshing={actions.refreshLiveMutation.isPending}
        isSaving={actions.saveMutation.isPending}
        isResetting={actions.previewResetMutation.isPending}
        onRefreshLive={() => actions.refreshLiveMutation.mutate()}
        onAutoLayout={arrangeCanvas}
        onOpenThirdParty={() => setThirdPartyOpen(true)}
        onOpenExternal={() => setExternalOpen(true)}
        onAddNote={() => addAnnotation('note')}
        onAddZone={() => addAnnotation('zone')}
        onOpenMonitoring={monitoring ? () => setMonitoringOpen(true) : undefined}
        onOpenResetModal={() => {
          setResetIncludeBindings(false);
          setResetModalOpen(true);
        }}
        onSave={() => actions.saveMutation.mutate()}
        onExportImage={(fmt) => void actions.exportImage(fmt)}
        historyOpen={showHistory}
        onToggleHistory={() => {
          if (!showHistory) {
            selection.clear();
            setHistoryEnvId(envId ?? null);
          } else {
            setHistoryEnvId(null);
          }
        }}
      />

      {canEdit && pendingMonitoring && (
        <p role="status" className="border-b border-[var(--border-color)] px-4 py-2 text-xs">
          {t('monitoring.stageHint')}
        </p>
      )}
      {canEdit && monitoringOpen && monitoring && envId && (
        <DiagramMonitoringDialog
          key={envId}
          envId={envId}
          rules={monitoring.defaults}
          overrides={pendingMonitoring ?? monitoring.overrides}
          onStage={(value) => {
            setMonitoringDraft({ envId, value });
            setMonitoringOpen(false);
          }}
          onClose={() => setMonitoringOpen(false)}
        />
      )}

      {canEdit && pendingReset && (
        <ResetPendingBanner
          resetBindings={pendingResetBindings}
          isSaving={actions.saveMutation.isPending}
          onCancel={cancelPendingReset}
          onSave={() => actions.saveMutation.mutate()}
        />
      )}

      <div className="flex-1 flex relative min-h-[540px]">
        <div
          ref={flowWrapperRef}
          className="flex-1 h-[calc(100vh-8.5rem)] min-h-[500px]"
          onPointerDownCapture={(e) => {
            const handle = (e.target as HTMLElement | null)?.closest('.zone-title-handle');
            const nodeEl = handle?.closest('[data-id]') as HTMLElement | null;
            zoneTitleClickIdRef.current = nodeEl?.getAttribute('data-id') ?? null;
          }}
        >
          <ReactFlow<Node, Edge>
            nodes={rfNodes}
            onInit={(instance) => {
              flowInstanceRef.current = instance;
            }}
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
              setHistoryEnvId(null);
              if (node.type === 'componentNode') {
                selection.select('node', node.id);
                setBindingHost(null);
                setBindingServiceIds([]);
              } else if (node.type === 'noteNode' || node.type === 'zoneNode') {
                selection.select('annotation', node.id.replace(/^ann-/, ''));
              } else if (node.type === 'haPoolNode') {
                selection.select('group', node.id.replace(/^pool-/, ''));
              }
            }}
            onEdgeClick={(_ev, edge) => {
              setHistoryEnvId(null);
              selection.select('edge', edge.id);
            }}
            onPaneClick={() => selection.clear()}
            fitView
          >
            <Background />
            <Controls />
            <MiniMap />
          </ReactFlow>

          {selectedTotalCount > 1 && (
            <SelectionBar
              count={selectedTotalCount}
              onClear={() => setRfNodes((prev) => prev.map((n) => ({ ...n, selected: false })))}
            />
          )}
        </div>

        {selectedNode && (
          <ComponentInspector
            key={selectedNode.nodeKey}
            selectedNode={selectedNode}
            canEdit={canEdit}
            onClose={() => selection.clear()}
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
            onApplyBinding={(payload) => actions.bindingMutation.mutate(payload)}
            onRemoveNode={(nodeKey) => actions.removeNodeMutation.mutate(nodeKey)}
          />
        )}

        {!selectedNode && selectedAnnotation && (
          <AnnotationInspector
            annotation={selectedAnnotation}
            canEdit={canEdit}
            onClose={() => selection.clear()}
            onPatch={updateAnnotationLocal}
            onDelete={deleteAnnotationLocal}
          />
        )}

        {!selectedNode && !selectedAnnotation && selectedGroup && (
          <HaPoolInspector
            key={selectedGroup.id}
            group={selectedGroup}
            rfNodes={rfNodes}
            localModels={localModels}
            canEdit={canEdit}
            onClose={() => selection.clear()}
            onUpdateGroupField={updateGroupField}
            onUpdateGroupGeometry={updateGroupGeometry}
            onFitToMembers={fitPoolToMembers}
            onRemoveMember={removeMemberFromPool}
            onDeleteGroup={deletePoolById}
          />
        )}

        {!selectedNode && !selectedAnnotation && !selectedGroup && selectedEdge && (
          <EdgeInspector
            edge={selectedEdge}
            groups={groups}
            localModels={localModels}
            canEdit={canEdit}
            onClose={() => selection.clear()}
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

        {showHistory && envId && (
          <DiagramHistoryPanel envId={envId} onClose={() => setHistoryEnvId(null)} />
        )}
      </div>

      <CanvasModals
        thirdPartyOpen={thirdPartyOpen}
        onCloseThirdParty={() => setThirdPartyOpen(false)}
        thirdPartyQuery={thirdPartyQuery}
        onThirdPartyQueryChange={setThirdPartyQuery}
        ciResults={ciSearchQuery.data ?? []}
        onAddThirdParty={(sysId) => actions.addThirdPartyMutation.mutate(sysId)}
        externalOpen={externalOpen}
        onCloseExternal={() => setExternalOpen(false)}
        extLabel={extLabel}
        onExtLabelChange={setExtLabel}
        extSubtitle={extSubtitle}
        onExtSubtitleChange={setExtSubtitle}
        extIcon={extIcon}
        onExtIconChange={setExtIcon}
        onSubmitExternal={() => actions.addExternalMutation.mutate()}
        resetModalOpen={resetModalOpen}
        onCloseResetModal={() => setResetModalOpen(false)}
        resetIncludeBindings={resetIncludeBindings}
        onResetIncludeBindingsChange={setResetIncludeBindings}
        isResetting={actions.previewResetMutation.isPending}
        onConfirmReset={() => actions.previewResetMutation.mutate(resetIncludeBindings)}
      />
    </div>
  );
}
