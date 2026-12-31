import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  CalendarClock,
  Download,
  ExternalLink,
  Hand,
  History,
  Layers,
  MousePointer2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  Shield,
  StickyNote,
  Square,
} from 'lucide-react';
import type { EnvironmentDiagramResponse } from '@snow-bam/shared';
import { HealthBadge } from '../../components/HealthBadge';
import { AUTO_LAYOUT_MODES, type AutoLayoutMode } from './layout';

interface CanvasToolbarProps {
  envId: string | undefined;
  downtimeUrl?: string;
  data: EnvironmentDiagramResponse | undefined;
  canEdit: boolean;
  interactionMode: 'select' | 'pan';
  onInteractionModeChange: (mode: 'select' | 'pan') => void;
  isRefreshing: boolean;
  isSaving: boolean;
  isResetting: boolean;
  onRefreshLive: () => void;
  onAutoLayout: (mode: AutoLayoutMode) => void;
  onOpenThirdParty: () => void;
  onOpenExternal: () => void;
  onAddNote: () => void;
  onAddZone: () => void;
  onOpenMonitoring?: () => void;
  onOpenResetModal: () => void;
  onSave: () => void;
  onExportImage: (format: 'png' | 'svg') => void;
  historyOpen?: boolean;
  onToggleHistory?: () => void;
}

export function CanvasToolbar({
  envId,
  downtimeUrl,
  data,
  canEdit,
  interactionMode,
  onInteractionModeChange,
  isRefreshing,
  isSaving,
  isResetting,
  onRefreshLive,
  onAutoLayout,
  onOpenThirdParty,
  onOpenExternal,
  onAddNote,
  onAddZone,
  onOpenMonitoring,
  onOpenResetModal,
  onSave,
  onExportImage,
  historyOpen,
  onToggleHistory,
}: CanvasToolbarProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="border-b border-[var(--border-color)] bg-[var(--bg-surface)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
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
            onClick={onRefreshLive}
            disabled={isRefreshing}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
          >
            <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
            {t('canvas.refreshCentreon')}
          </button>

          <Link
            to={downtimeUrl ?? `/downtime?envId=${envId}`}
            className="btn-secondary inline-flex items-center gap-1 text-xs"
          >
            <CalendarClock size={13} />
            {t('appDetail.scheduleDowntime')}
          </Link>

          <div className="inline-flex rounded-lg border border-[var(--border-color)] overflow-hidden">
            <button
              type="button"
              onClick={() => onInteractionModeChange('select')}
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
              onClick={() => onInteractionModeChange('pan')}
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

          <select
            aria-label={t('canvas.autoLayout')}
            className="btn-secondary text-xs cursor-pointer"
            value=""
            onChange={(event) => {
              const mode = AUTO_LAYOUT_MODES.find((option) => option === event.target.value);
              if (mode) onAutoLayout(mode);
            }}
          >
            <option value="" disabled>
              {t('canvas.autoLayout')}
            </option>
            {AUTO_LAYOUT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {t(`canvas.layoutModes.${mode}`)}
              </option>
            ))}
          </select>

          {canEdit && (
            <>
              {onOpenMonitoring && (
                <button
                  type="button"
                  onClick={onOpenMonitoring}
                  className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
                >
                  <Settings2 size={13} />
                  {t('monitoring.title')}
                </button>
              )}
              <button
                type="button"
                onClick={onOpenThirdParty}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Plus size={13} />
                {t('canvas.addThirdParty')}
              </button>
              <button
                type="button"
                onClick={onOpenExternal}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Plus size={13} />
                {t('canvas.addExternal')}
              </button>
              <button
                type="button"
                onClick={onAddNote}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <StickyNote size={13} />
                {t('canvas.addNote')}
              </button>
              <button
                type="button"
                onClick={onAddZone}
                className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Square size={13} />
                {t('canvas.addZone')}
              </button>
              <button
                type="button"
                onClick={onOpenResetModal}
                disabled={isResetting || isSaving}
                className="btn-secondary inline-flex items-center gap-1 text-xs text-red-700 dark:text-red-400 hover:border-red-300 dark:hover:border-red-700 cursor-pointer"
              >
                <RotateCcw size={13} />
                {t('canvas.resetDiagram')}
              </button>
              <button
                type="button"
                onClick={onSave}
                disabled={isSaving}
                className="btn-primary inline-flex items-center gap-1 text-xs cursor-pointer"
              >
                <Save size={13} />
                {t('canvas.saveLayout')}
              </button>
              {onToggleHistory && (
                <button
                  type="button"
                  onClick={onToggleHistory}
                  aria-pressed={Boolean(historyOpen)}
                  className={`btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer ${
                    historyOpen
                      ? 'border-[var(--accent)] text-[var(--accent)] bg-[var(--bg-subtle)]'
                      : ''
                  }`}
                >
                  <History size={13} />
                  {t('canvas.historyButton')}
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => onExportImage('png')}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
            title={t('canvas.exportPng')}
          >
            <Download size={13} />
            PNG
          </button>
          <button
            type="button"
            onClick={() => onExportImage('svg')}
            className="btn-secondary inline-flex items-center gap-1 text-xs cursor-pointer"
            title={t('canvas.exportSvg')}
          >
            SVG
          </button>
        </div>
      </div>

      {(data?.health.groups ?? []).length > 0 && (
        <div className="bg-[var(--bg-subtle)] border-b border-[var(--border-color)] px-4 py-1.5 flex flex-wrap items-center gap-3 text-xs">
          {data?.health.groups.map((g) => (
            <div key={g.id} className="inline-flex items-center gap-2">
              <Shield size={12} className="text-blue-600 dark:text-blue-400" />
              <span className="font-semibold">{g.name}:</span>
              <span className="text-[var(--text-secondary)]">
                {t('canvas.poolSummary', {
                  healthy: g.healthyCount,
                  total: g.totalCriticalMembers,
                  min: g.minHealthy,
                })}
              </span>
              <HealthBadge status={g.status} degraded={g.degraded} compact />
            </div>
          ))}
        </div>
      )}
    </>
  );
}
