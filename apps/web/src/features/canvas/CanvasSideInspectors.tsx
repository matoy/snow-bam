import { useTranslation } from 'react-i18next';
import type { Edge, Node } from '@xyflow/react';
import { Maximize2, Shield, Trash2, X } from 'lucide-react';
import type { DiagramAnnotation, DiagramNode, RedundancyGroup } from '@snow-bam/shared';
import { HealthBadge } from '../../components/HealthBadge';
import { NOTE_COLORS, ZONE_COLORS } from './types';

interface AnnotationInspectorProps {
  annotation: DiagramAnnotation;
  canEdit: boolean;
  onClose: () => void;
  onPatch: (id: string, patch: Partial<DiagramAnnotation>) => void;
  onDelete: (id: string) => void;
}

export function AnnotationInspector({
  annotation,
  canEdit,
  onClose,
  onPatch,
  onDelete,
}: AnnotationInspectorProps) {
  const { t } = useTranslation();

  return (
    <aside className="w-80 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-4 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-sm">
          {annotation.kind === 'zone' ? t('canvas.editZone') : t('canvas.editNote')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--bg-subtle)]"
          aria-label={t('common.close')}
        >
          <X size={16} />
        </button>
      </div>

      <div>
        <label
          className="block text-xs font-semibold mb-1"
          htmlFor="canvas-side-inspectors-nameLabel"
        >
          {t('governance.nameLabel')}
        </label>
        <input
          id="canvas-side-inspectors-nameLabel"
          type="text"
          disabled={!canEdit}
          value={annotation.title ?? ''}
          onChange={(e) => onPatch(annotation.id, { title: e.target.value })}
          className="input-field w-full text-xs"
        />
      </div>

      {annotation.kind === 'note' && (
        <div>
          <label
            className="block text-xs font-semibold mb-1"
            htmlFor="canvas-side-inspectors-noteText"
          >
            {t('canvas.noteText')}
          </label>
          <textarea
            id="canvas-side-inspectors-noteText"
            rows={5}
            disabled={!canEdit}
            value={annotation.content}
            onChange={(e) => onPatch(annotation.id, { content: e.target.value })}
            className="input-field w-full text-xs"
          />
        </div>
      )}

      <div>
        <span id="annotation-color" className="block text-xs font-semibold mb-1">
          {t('canvas.color')}
        </span>
        <div role="group" aria-labelledby="annotation-color" className="flex flex-wrap gap-2">
          {(annotation.kind === 'zone' ? ZONE_COLORS : NOTE_COLORS).map((hex) => (
            <button
              key={hex}
              type="button"
              disabled={!canEdit}
              onClick={() => onPatch(annotation.id, { color: hex })}
              aria-pressed={annotation.color === hex}
              className={`w-6 h-6 rounded-full border-2 cursor-pointer ${annotation.color === hex ? 'border-[var(--text-primary)] scale-110' : 'border-transparent'}`}
              style={{ backgroundColor: hex }}
              aria-label={hex}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="canvas-side-inspectors-widthPx"
          >
            {t('canvas.widthPx')}
          </label>
          <input
            id="canvas-side-inspectors-widthPx"
            type="number"
            disabled={!canEdit}
            min={140}
            max={2400}
            value={Math.round(annotation.width)}
            onChange={(e) =>
              onPatch(annotation.id, { width: Math.max(140, Number(e.target.value) || 220) })
            }
            className="input-field w-full text-xs"
          />
        </div>
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="canvas-side-inspectors-heightPx"
          >
            {t('canvas.heightPx')}
          </label>
          <input
            id="canvas-side-inspectors-heightPx"
            type="number"
            disabled={!canEdit}
            min={80}
            max={1800}
            value={Math.round(annotation.height)}
            onChange={(e) =>
              onPatch(annotation.id, { height: Math.max(80, Number(e.target.value) || 120) })
            }
            className="input-field w-full text-xs"
          />
        </div>
      </div>

      {canEdit && (
        <button
          type="button"
          onClick={() => onDelete(annotation.id)}
          className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Trash2 size={13} />
          {t('common.delete')}
        </button>
      )}
    </aside>
  );
}

interface HaPoolInspectorProps {
  group: RedundancyGroup;
  rfNodes: Node[];
  localModels: DiagramNode[];
  canEdit: boolean;
  onClose: () => void;
  onUpdateGroupField: (groupId: string, patch: Partial<RedundancyGroup>) => void;
  onUpdateGroupGeometry: (groupId: string, geom: { width?: number; height?: number }) => void;
  onFitToMembers: (groupId: string) => void;
  onDeleteGroup: (groupId: string) => void;
}

export function HaPoolInspector({
  group,
  rfNodes,
  localModels,
  canEdit,
  onClose,
  onUpdateGroupField,
  onUpdateGroupGeometry,
  onFitToMembers,
  onDeleteGroup,
}: HaPoolInspectorProps) {
  const { t } = useTranslation();

  return (
    <aside className="w-80 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-4 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-sm flex items-center gap-1.5">
          <Shield size={15} /> {t('canvas.haPoolInspector')}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--bg-subtle)]"
          aria-label={t('common.close')}
        >
          <X size={16} />
        </button>
      </div>

      <div>
        <label
          className="block text-xs font-semibold mb-1"
          htmlFor="canvas-side-inspectors-poolName"
        >
          {t('canvas.poolName')}
        </label>
        <input
          id="canvas-side-inspectors-poolName"
          type="text"
          disabled={!canEdit}
          value={group.name}
          onChange={(e) => onUpdateGroupField(group.id, { name: e.target.value })}
          className="input-field w-full text-xs"
        />
      </div>

      <div>
        <label
          className="block text-xs font-semibold mb-1"
          htmlFor="canvas-side-inspectors-minHealthy"
        >
          {t('canvas.minHealthy')}
        </label>
        <input
          id="canvas-side-inspectors-minHealthy"
          type="number"
          disabled={!canEdit}
          min={1}
          max={20}
          value={group.minHealthy}
          onChange={(e) =>
            onUpdateGroupField(group.id, { minHealthy: Math.max(1, Number(e.target.value) || 1) })
          }
          className="input-field w-24 text-xs"
        />
      </div>

      <div>
        <span id="pool-color" className="block text-xs font-semibold mb-1">
          {t('canvas.color')}
        </span>
        <div role="group" aria-labelledby="pool-color" className="flex flex-wrap gap-2">
          {ZONE_COLORS.map((hex) => (
            <button
              key={hex}
              type="button"
              disabled={!canEdit}
              onClick={() => onUpdateGroupField(group.id, { color: hex })}
              aria-pressed={group.color === hex}
              className={`w-6 h-6 rounded-full border-2 cursor-pointer ${group.color === hex ? 'border-[var(--text-primary)] scale-110' : 'border-transparent'}`}
              style={{ backgroundColor: hex }}
              aria-label={hex}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="canvas-side-inspectors-widthPx-2"
          >
            {t('canvas.widthPx')}
          </label>
          <input
            id="canvas-side-inspectors-widthPx-2"
            type="number"
            disabled={!canEdit}
            min={220}
            max={2400}
            value={Math.round(
              Number(rfNodes.find((n) => n.id === `pool-${group.id}`)?.style?.width) ||
                group.width ||
                280,
            )}
            onChange={(e) =>
              onUpdateGroupGeometry(group.id, {
                width: Math.max(220, Number(e.target.value) || 280),
              })
            }
            className="input-field w-full text-xs"
          />
        </div>
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="canvas-side-inspectors-heightPx-2"
          >
            {t('canvas.heightPx')}
          </label>
          <input
            id="canvas-side-inspectors-heightPx-2"
            type="number"
            disabled={!canEdit}
            min={100}
            max={1800}
            value={Math.round(
              Number(rfNodes.find((n) => n.id === `pool-${group.id}`)?.style?.height) ||
                group.height ||
                140,
            )}
            onChange={(e) =>
              onUpdateGroupGeometry(group.id, {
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
          onClick={() => onFitToMembers(group.id)}
          className="btn-secondary w-full text-xs inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Maximize2 size={12} />
          {t('canvas.fitToMembers')}
        </button>
      )}

      <div className="space-y-1">
        <div className="text-xs font-semibold">{t('canvas.members')}</div>
        <ul className="space-y-1 text-xs">
          {localModels
            .filter((m) => m.redundancyGroupId === group.id)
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
          onClick={() => onDeleteGroup(group.id)}
          className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Trash2 size={13} />
          {t('common.delete')}
        </button>
      )}
    </aside>
  );
}

interface EdgeInspectorProps {
  edge: Edge;
  groups: RedundancyGroup[];
  localModels: DiagramNode[];
  canEdit: boolean;
  onClose: () => void;
  onUpdateLabel: (edgeId: string, label: string) => void;
  onUpdateStyle: (edgeId: string, style: 'solid' | 'dashed') => void;
  onDelete: (edgeId: string) => void;
}

export function EdgeInspector({
  edge,
  groups,
  localModels,
  canEdit,
  onClose,
  onUpdateLabel,
  onUpdateStyle,
  onDelete,
}: EdgeInspectorProps) {
  const { t } = useTranslation();
  const sourceKind = (edge.data as { source?: string } | undefined)?.source ?? 'manual';

  const srcPool = edge.source.startsWith('pool-')
    ? groups.find((g) => `pool-${g.id}` === edge.source)?.name
    : localModels.find((m) => m.nodeKey === edge.source)?.label;
  const tgtPool = edge.target.startsWith('pool-')
    ? groups.find((g) => `pool-${g.id}` === edge.target)?.name
    : localModels.find((m) => m.nodeKey === edge.target)?.label;

  return (
    <aside className="w-80 max-w-full border-l border-[var(--border-color)] bg-[var(--bg-surface)] h-[calc(100vh-8.5rem)] overflow-y-auto p-4 space-y-4 shadow-xl">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-sm">{t('canvas.editEdge')}</h2>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--bg-subtle)]"
          aria-label={t('common.close')}
        >
          <X size={16} />
        </button>
      </div>

      <div className="text-xs bg-[var(--bg-subtle)] rounded-lg p-3 space-y-1">
        <div className="font-semibold">
          {`${srcPool ?? edge.source} → ${tgtPool ?? edge.target}`}
        </div>
        <div className="text-[10px] uppercase font-semibold text-[var(--text-secondary)]">
          {sourceKind === 'cmdb' ? 'CMDB' : t('canvas.manual')}
        </div>
      </div>

      {canEdit && sourceKind === 'manual' && (
        <>
          <div>
            <label
              className="block text-xs font-semibold mb-1"
              htmlFor="canvas-side-inspectors-edgeLabel"
            >
              {t('canvas.edgeLabel')}
            </label>
            <input
              id="canvas-side-inspectors-edgeLabel"
              type="text"
              value={typeof edge.label === 'string' ? edge.label : ''}
              onChange={(e) => onUpdateLabel(edge.id, e.target.value)}
              className="input-field w-full text-xs"
            />
          </div>
          <div>
            <label
              className="block text-xs font-semibold mb-1"
              htmlFor="canvas-side-inspectors-edgeStyle"
            >
              {t('canvas.edgeStyle')}
            </label>
            <select
              id="canvas-side-inspectors-edgeStyle"
              value={edge.style?.strokeDasharray ? 'dashed' : 'solid'}
              onChange={(e) => onUpdateStyle(edge.id, e.target.value as 'solid' | 'dashed')}
              className="input-field w-full text-xs"
            >
              <option value="solid">{t('common.solid')}</option>
              <option value="dashed">{t('common.dashed')}</option>
            </select>
          </div>
        </>
      )}

      {canEdit && (
        <button
          type="button"
          onClick={() => onDelete(edge.id)}
          className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          <Trash2 size={13} />
          {t('canvas.deleteEdge')}
        </button>
      )}
    </aside>
  );
}
