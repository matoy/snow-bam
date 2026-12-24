import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { ExternalLink, Shield } from 'lucide-react';
import { VendorIcon } from '../../components/icons/VendorIcons';
import { HealthBadge } from '../../components/HealthBadge';
import type { AnnotationNodeData, ComponentNodeData, HaPoolNodeData } from './types';

export function ComponentCardNode({ data, selected }: NodeProps<Node<ComponentNodeData>>) {
  const { t } = useTranslation();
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
              ? t('canvas.external')
              : n.source === 'cmdb_third_party'
                ? t('canvas.thirdPartyCmdb')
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
          degraded={n.health.degraded}
          inDowntime={n.health.inDowntime}
          acknowledged={n.health.acknowledged}
          compact
        />
        <div className="flex items-center gap-1">
          {n.impact === 'informational' && (
            <span className="text-[9px] px-1 rounded bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              {t('common.info')}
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

export function StickyNoteNode({ data, selected }: NodeProps<Node<AnnotationNodeData>>) {
  const { t } = useTranslation();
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
            aria-label={t('canvas.titlePlaceholder')}
            type="text"
            autoFocus
            value={a.title ?? ''}
            onChange={(e) => data.onPatch?.(a.id, { title: e.target.value })}
            placeholder={t('canvas.titlePlaceholder')}
            className="w-full bg-white/75 rounded px-1.5 py-0.5 font-bold text-xs outline-none border border-slate-400/40"
          />
          <textarea
            aria-label={t('canvas.noteText')}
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
            {a.content || (data.canEdit ? t('canvas.doubleClickToEdit') : '')}
          </div>
        </>
      )}
    </div>
  );
}

export function ZoneFrameNode({ data, selected }: NodeProps<Node<AnnotationNodeData>>) {
  const { t } = useTranslation();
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
        {a.title || t('canvas.zoneLabel')}
      </div>
    </div>
  );
}

export function HaPoolFrameNode({ data, selected }: NodeProps<Node<HaPoolNodeData>>) {
  const { t } = useTranslation();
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
        role="button"
        tabIndex={0}
        onClick={(e) => {
          e.stopPropagation();
          data.onSelect?.(group.id);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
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
            ({healthyCount}/{totalMembers}, {t('canvas.haMinLabel')} {group.minHealthy})
          </span>
        </div>
        <HealthBadge status={status} degraded={degraded} compact />
      </div>
      {totalMembers === 0 && (
        <div className="absolute inset-x-3 bottom-3 text-[11px] text-[var(--text-secondary)] italic">
          {t('canvas.assignComponentsHint')}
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
