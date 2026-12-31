import type { DiagramAnnotation, DiagramNode, RedundancyGroup } from '@snow-bam/shared';

export interface ComponentNodeData extends Record<string, unknown> {
  model: DiagramNode;
  groupName?: string;
}

export interface AnnotationNodeData extends Record<string, unknown> {
  annotation: DiagramAnnotation;
  canEdit: boolean;
  onPatch?: (id: string, patch: Partial<DiagramAnnotation>) => void;
  onTitlePointerDown?: (id: string) => void;
}

export interface HaPoolNodeData extends Record<string, unknown> {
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

export interface CentreonHostSearchResult {
  hostId: number;
  hostName: string;
  hostAlias: string | null;
  hostStatus: string;
  services: Array<{ serviceId: number; name: string; status: string }>;
}

export const NOTE_COLORS = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#e9d5ff', '#fed7aa'];
export const ZONE_COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#64748b'];
