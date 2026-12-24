import { useCallback, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { addEdge, type Connection, type Edge } from '@xyflow/react';
import type { DiagramNode, RedundancyGroup } from '@snow-bam/shared';
import type { CanvasSelection } from './useCanvasSelection';
import type { SuppressedEdge } from './useDiagramEditor';

interface UseDiagramEdgesOptions {
  canEdit: boolean;
  rfEdges: Edge[];
  setRfEdges: Dispatch<SetStateAction<Edge[]>>;
  setSuppressedCmdbEdges: Dispatch<SetStateAction<SuppressedEdge[]>>;
  localModels: DiagramNode[];
  groups: RedundancyGroup[];
  updateLocalNode: (nodeKey: string, patch: Partial<DiagramNode>) => void;
  selection: CanvasSelection;
}

/** Link creation and removal; a link to an HA pool changes the pool membership. */
export function useDiagramEdges({
  canEdit,
  rfEdges,
  setRfEdges,
  setSuppressedCmdbEdges,
  localModels,
  groups,
  updateLocalNode,
  selection,
}: UseDiagramEdgesOptions) {
  const { t } = useTranslation();
  const { clear } = selection;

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

  const deleteEdgesByIds = useCallback(
    (edgeIds: string[]) => {
      if (!canEdit || edgeIds.length === 0) return;
      const idSet = new Set(edgeIds);
      const toDelete = rfEdges.filter((e) => idSet.has(e.id));
      if (toDelete.length === 0) return;
      const newlySuppressed: SuppressedEdge[] = [];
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
            updateLocalNode(poolConn.componentKey, {
              redundancyGroupId: null,
              poolMembershipOverride: true,
            });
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
      for (const id of edgeIds) clear('edge', id);
    },
    [
      canEdit,
      rfEdges,
      resolvePoolConnection,
      localModels,
      updateLocalNode,
      setRfEdges,
      setSuppressedCmdbEdges,
      clear,
    ],
  );

  const onConnect = useCallback(
    (conn: Connection) => {
      if (!canEdit || !conn.source || !conn.target) return;
      const poolConn = resolvePoolConnection(conn.source, conn.target);
      if (poolConn) {
        const pool = groups.find((g) => g.id === poolConn.poolId);
        updateLocalNode(poolConn.componentKey, {
          redundancyGroupId: poolConn.poolId,
          poolMembershipOverride: true,
        });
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
            label: t('canvas.defaultLinkLabel'),
            interactionWidth: 20,
            animated: true,
            data: { source: 'manual' },
          },
          eds,
        ),
      );
    },
    [canEdit, resolvePoolConnection, groups, updateLocalNode, setRfEdges, t],
  );

  return { deleteEdgesByIds, onConnect };
}
