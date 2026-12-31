import type { RefObject } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Edge, Node } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import type {
  CentreonBinding,
  DiagramAnnotation,
  DiagramMonitoringOverrides,
  DiagramNode,
  EnvironmentDiagramResponse,
  IconKey,
  RedundancyGroup,
} from '@snow-bam/shared';
import { apiFetch } from '../../lib/api';
import { useToast } from '../../lib/toast-context';
import { buildDiagramSavePayload } from './buildFlowElements';

interface UseCanvasActionsParams {
  envId: string | undefined;
  diagramSysId: string | undefined;
  flowWrapperRef: RefObject<HTMLDivElement | null>;
  localModels: DiagramNode[];
  rfNodes: Node[];
  rfEdges: Edge[];
  suppressedCmdbEdges: Array<{
    sourceNodeKey: string;
    targetNodeKey: string;
    relationType: string | null;
  }>;
  suppressedCmdbPoolSysIds: string[];
  annotations: DiagramAnnotation[];
  groups: RedundancyGroup[];
  extLabel: string;
  extSubtitle: string;
  extIcon: IconKey;
  pendingReset: boolean;
  pendingResetBindings: boolean;
  monitoringOverrides?: DiagramMonitoringOverrides;
  onAfterSave: () => void;
  onAfterPreviewReset: (fresh: EnvironmentDiagramResponse, resetBindings: boolean) => void;
  onAfterAddThirdParty: (updated: EnvironmentDiagramResponse, sysId: string) => void;
  onAfterAddExternal: () => void;
  onAfterRemoveNode: () => void;
}

export function useCanvasActions(params: UseCanvasActionsParams) {
  const { envId, diagramSysId, flowWrapperRef } = params;
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const invalidateHistory = () =>
    void queryClient.invalidateQueries({ queryKey: ['diagram-history', envId] });

  const refreshLiveMutation = useMutation({
    mutationFn: () =>
      apiFetch<EnvironmentDiagramResponse>(
        `/api/v1/environments/${envId}/diagram/refresh-centreon`,
        { method: 'POST' },
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      showToast('success', t('canvas.centreonRefreshed'));
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = buildDiagramSavePayload({
        localModels: params.localModels,
        rfNodes: params.rfNodes,
        rfEdges: params.rfEdges,
        suppressedCmdbEdges: params.suppressedCmdbEdges,
        suppressedCmdbPoolSysIds: params.suppressedCmdbPoolSysIds,
        annotations: params.annotations,
        groups: params.groups,
        wasReset: params.pendingReset,
        resetCentreonBindings: params.pendingResetBindings,
      });
      return apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram`, {
        method: 'PUT',
        body: JSON.stringify({ ...payload, monitoringOverrides: params.monitoringOverrides }),
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      invalidateHistory();
      params.onAfterSave();
      showToast('success', t('canvas.saved'));
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const previewResetMutation = useMutation({
    mutationFn: (resetCentreonBindings: boolean) =>
      apiFetch<EnvironmentDiagramResponse>(
        `/api/v1/environments/${envId}/diagram?previewReset=true&resetCentreonBindings=${resetCentreonBindings ? 'true' : 'false'}`,
      ),
    onSuccess: (fresh, resetBindings) => {
      params.onAfterPreviewReset(fresh, resetBindings);
      showToast('info', t('canvas.resetLocalToast'));
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const addThirdPartyMutation = useMutation({
    mutationFn: (sysId: string) =>
      apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram/third-party-ci`, {
        method: 'POST',
        body: JSON.stringify({ sysId }),
      }),
    onSuccess: (updated, sysId) => {
      queryClient.setQueryData(['diagram', envId], updated);
      invalidateHistory();
      params.onAfterAddThirdParty(updated, sysId);
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const addExternalMutation = useMutation({
    mutationFn: () =>
      apiFetch<EnvironmentDiagramResponse>(`/api/v1/environments/${envId}/diagram/external`, {
        method: 'POST',
        body: JSON.stringify({
          label: params.extLabel,
          subtitle: params.extSubtitle,
          customIconKey: params.extIcon,
        }),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      invalidateHistory();
      params.onAfterAddExternal();
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const bindingMutation = useMutation({
    mutationFn: (payload: CentreonBinding & { nodeKey: string }) =>
      apiFetch<EnvironmentDiagramResponse>(
        `/api/v1/environments/${envId}/diagram/nodes/${encodeURIComponent(payload.nodeKey)}/binding`,
        { method: 'PUT', body: JSON.stringify(payload) },
      ),
    onSuccess: (updated) => {
      queryClient.setQueryData(['diagram', envId], updated);
      invalidateHistory();
      showToast('success', t('canvas.bindingUpdated'));
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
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
      invalidateHistory();
      params.onAfterRemoveNode();
    },
    onError: (err) => {
      showToast('error', err instanceof Error ? err.message : t('common.error'));
    },
  });

  const exportImage = async (format: 'png' | 'svg') => {
    const el = flowWrapperRef.current;
    if (!el) return;
    const { toPng, toSvg } = await import('html-to-image');
    const dataUrl = format === 'png' ? await toPng(el, { cacheBust: true }) : await toSvg(el);
    const link = document.createElement('a');
    link.download = `snow-bam-${diagramSysId ?? 'diagram'}.${format}`;
    link.href = dataUrl;
    link.click();
  };

  return {
    refreshLiveMutation,
    saveMutation,
    previewResetMutation,
    addThirdPartyMutation,
    addExternalMutation,
    bindingMutation,
    removeNodeMutation,
    exportImage,
  };
}
