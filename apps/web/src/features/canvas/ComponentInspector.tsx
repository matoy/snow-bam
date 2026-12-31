import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Trash2, X } from 'lucide-react';
import {
  ICON_CATALOG,
  LB_SERVICE_CLASS,
  extractDeviceType,
  type CentreonBinding,
  type CentreonCheckTarget,
  type DiagramNode,
  type RedundancyGroup,
} from '@snow-bam/shared';
import { VendorIcon } from '../../components/icons/VendorIcons';
import { HealthBadge } from '../../components/HealthBadge';
import type { CentreonHostSearchResult } from './types';

interface ComponentInspectorProps {
  selectedNode: DiagramNode;
  groups: RedundancyGroup[];
  canEdit: boolean;
  onClose: () => void;
  onUpdateNode: (nodeKey: string, patch: Partial<DiagramNode>) => void;
  centreonSearch: string;
  onCentreonSearchChange: (val: string) => void;
  centreonResults: CentreonHostSearchResult[];
  bindingHost: CentreonHostSearchResult | null;
  onSelectBindingHost: (host: CentreonHostSearchResult) => void;
  bindingServiceIds: number[];
  onBindingServiceIdsChange: (ids: number[]) => void;
  onApplyBinding: (payload: CentreonBinding & { nodeKey: string }) => void;
  onRemoveNode: (nodeKey: string) => void;
}

export function ComponentInspector({
  selectedNode,
  groups,
  canEdit,
  onClose,
  onUpdateNode,
  centreonSearch,
  onCentreonSearchChange,
  centreonResults,
  bindingHost,
  onSelectBindingHost,
  bindingServiceIds,
  onBindingServiceIdsChange,
  onApplyBinding,
  onRemoveNode,
}: ComponentInspectorProps) {
  const { t } = useTranslation();
  const isLbService = selectedNode.sysClassName === LB_SERVICE_CLASS;
  const { lbMatch } = selectedNode.health;
  const automaticPool = groups.find((group) => group.id === selectedNode.autoRedundancyGroupId);
  const [checkTargets, setCheckTargets] = useState<CentreonCheckTarget[]>(() =>
    selectedNode.binding.checkTargets?.length
      ? selectedNode.binding.checkTargets
      : isLbService &&
          (selectedNode.health.matchedBy === 'auto_lb_services' ||
            selectedNode.binding.mode === 'services')
        ? selectedNode.health.services.map(({ hostId, hostName, serviceId, name }) => ({
            hostId,
            hostName,
            serviceId,
            name,
          }))
        : [],
  );
  const saveChecks = (mode: 'auto' | 'services' | 'none') =>
    onApplyBinding({
      nodeKey: selectedNode.nodeKey,
      mode,
      hostId: null,
      hostName: null,
      serviceIds: [],
      serviceNames: [],
      checkTargets: mode === 'services' ? checkTargets : [],
    });

  return (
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
          onClick={onClose}
          className="p-1 rounded hover:bg-[var(--bg-subtle)]"
          aria-label={t('common.close')}
        >
          <X size={16} />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <HealthBadge
          status={selectedNode.health.status}
          degraded={selectedNode.health.degraded}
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
            <dt className="text-[var(--text-secondary)]">{t('common.category')}</dt>
            <dd>{selectedNode.category}</dd>
          </>
        )}
        {(() => {
          const dt = extractDeviceType(selectedNode.attributes);
          if (!dt) return null;
          return (
            <>
              <dt className="text-[var(--text-secondary)]">{t('canvas.deviceType')}</dt>
              <dd>{dt}</dd>
            </>
          );
        })()}
        {selectedNode.manufacturer && (
          <>
            <dt className="text-[var(--text-secondary)]">{t('canvas.vendor')}</dt>
            <dd>{selectedNode.manufacturer}</dd>
          </>
        )}
        {selectedNode.supportGroup && (
          <>
            <dt className="text-[var(--text-secondary)]">{t('canvas.support')}</dt>
            <dd>{selectedNode.supportGroup}</dd>
          </>
        )}
      </dl>

      {canEdit && (
        <div className="space-y-3 border-t border-[var(--border-color)] pt-3">
          <div>
            <label
              className="block text-xs font-semibold mb-1"
              htmlFor="component-inspector-impact"
            >
              {t('canvas.impact')}
            </label>
            <select
              id="component-inspector-impact"
              value={selectedNode.impact}
              onChange={(e) =>
                onUpdateNode(selectedNode.nodeKey, {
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
            <label
              className="block text-xs font-semibold mb-1"
              htmlFor="component-inspector-redundancyGroup"
            >
              {t('canvas.redundancyGroup')}
            </label>
            <select
              id="component-inspector-redundancyGroup"
              value={
                selectedNode.poolMembershipOverride === false
                  ? 'auto'
                  : (selectedNode.redundancyGroupId ?? '')
              }
              onChange={(e) => {
                const inherit = e.target.value === 'auto';
                onUpdateNode(selectedNode.nodeKey, {
                  redundancyGroupId: inherit
                    ? (selectedNode.autoRedundancyGroupId ?? null)
                    : e.target.value || null,
                  poolMembershipOverride: !inherit,
                });
              }}
              className="input-field w-full text-xs"
            >
              <option value="auto">
                {t('monitoring.autoPool')}
                {automaticPool ? `: ${automaticPool.name}` : ''}
              </option>
              <option value="">{t('canvas.noGroup')}</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({t('canvas.haMinLabel')} {g.minHealthy})
                </option>
              ))}
            </select>
          </div>

          <div>
            <span id="component-icon" className="block text-xs font-semibold mb-1">
              {t('canvas.icon')}
            </span>
            <div
              role="group"
              aria-labelledby="component-icon"
              className="grid grid-cols-5 gap-1.5 max-h-40 overflow-y-auto p-1 border border-[var(--border-color)] rounded-lg"
            >
              {ICON_CATALOG.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() =>
                    onUpdateNode(selectedNode.nodeKey, {
                      iconKey: entry.key,
                      customIconKey: entry.key,
                    })
                  }
                  aria-pressed={selectedNode.iconKey === entry.key}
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

      <div className="border-t border-[var(--border-color)] pt-3 space-y-2">
        <h3 className="text-xs font-semibold">{t('canvas.services')}</h3>
        {lbMatch && (
          <div className="space-y-1 text-xs">
            {lbMatch.profile && (
              <p>
                {t(`monitoring.${lbMatch.profile}`)}{' '}
                {lbMatch.ownerClass && <code>({lbMatch.ownerClass})</code>}
              </p>
            )}
            {selectedNode.health.matchedBy === 'auto_shared_host' && (
              <p>{t('monitoring.sharedHost', { host: selectedNode.health.hostName })}</p>
            )}
            {lbMatch.issue && <p role="status">{t(`monitoring.issue.${lbMatch.issue}`)}</p>}
          </div>
        )}
        {Boolean(selectedNode.health.ambiguousServicePaths?.length) && (
          <div className="text-xs text-[var(--status-warning)]">
            <ul className="list-disc pl-4 break-all">
              {selectedNode.health.ambiguousServicePaths?.map((path) => (
                <li key={path}>{path}</li>
              ))}
            </ul>
          </div>
        )}
        {selectedNode.health.services.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary)]">{t('canvas.noServices')}</p>
        ) : (
          <ul className="space-y-1.5">
            {selectedNode.health.services.map((s) => (
              <li
                key={`${s.hostId}:${s.serviceId}`}
                className="text-xs p-2 rounded-lg border border-[var(--border-color)] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  {isLbService && s.deepLink ? (
                    <a
                      href={s.deepLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium truncate hover:underline"
                      title={s.name}
                    >
                      {s.name}
                    </a>
                  ) : (
                    <span className="font-medium truncate" title={s.name}>
                      {s.name}
                    </span>
                  )}
                  <HealthBadge
                    status={s.status}
                    inDowntime={s.inDowntime}
                    acknowledged={s.acknowledged}
                    compact
                  />
                </div>
                {isLbService && (
                  <div className="text-[11px] text-[var(--text-secondary)]">{s.hostName}</div>
                )}
                <div className="text-[11px] text-[var(--text-secondary)]">{s.output}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canEdit && (
        <div className="border-t border-[var(--border-color)] pt-3 space-y-2">
          <h3 className="text-xs font-semibold">{t('canvas.centreonBinding')}</h3>
          <div className="text-[11px] text-[var(--text-secondary)]">
            <strong>{t(`monitoring.mode.${selectedNode.binding.mode}`)}</strong>{' '}
            {selectedNode.health.hostName ? `(${selectedNode.health.hostName})` : ''}
          </div>
          <input
            aria-label={t('canvas.searchHost')}
            type="search"
            value={centreonSearch}
            onChange={(e) => onCentreonSearchChange(e.target.value)}
            placeholder={t('canvas.searchHost')}
            className="input-field w-full text-xs"
          />
          <div className="max-h-32 overflow-y-auto space-y-1">
            {centreonResults.slice(0, 6).map((h) => (
              <button
                key={h.hostId}
                type="button"
                onClick={() => onSelectBindingHost(h)}
                className={`w-full text-left px-2 py-1 rounded text-xs border ${bindingHost?.hostId === h.hostId ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'}`}
              >
                <div className="font-medium truncate">{h.hostName}</div>
                <div className="text-[10px] text-[var(--text-secondary)]">
                  {t('canvas.serviceCount', { count: h.services.length })}
                </div>
              </button>
            ))}
          </div>
          {bindingHost && isLbService && (
            <>
              <button
                type="button"
                className="btn-secondary w-full text-xs"
                onClick={() =>
                  onApplyBinding({
                    nodeKey: selectedNode.nodeKey,
                    mode: 'host',
                    hostId: bindingHost.hostId,
                    hostName: bindingHost.hostName,
                    serviceIds: [],
                    serviceNames: [],
                  })
                }
              >
                {t('monitoring.useHost', { host: bindingHost.hostName })}
              </button>
              <div className="max-h-40 overflow-y-auto space-y-1">
                {bindingHost.services.map((service) => {
                  const { hostId, hostName } = bindingHost;
                  const matches = (target: CentreonCheckTarget) =>
                    target.hostId === hostId && target.serviceId === service.serviceId;
                  return (
                    <label key={service.serviceId} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={checkTargets.some(matches)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setCheckTargets((prev) =>
                            checked
                              ? [
                                  ...prev.filter((target) => !matches(target)),
                                  {
                                    hostId,
                                    hostName,
                                    serviceId: service.serviceId,
                                    name: service.name,
                                  },
                                ]
                              : prev.filter((target) => !matches(target)),
                          );
                        }}
                      />
                      <span className="break-all">{service.name}</span>
                    </label>
                  );
                })}
              </div>
            </>
          )}
          {isLbService && (
            <>
              <p className="text-xs">{t('monitoring.manualHint')}</p>
              <ul className="space-y-1 text-xs">
                {checkTargets.map((check) => (
                  <li key={`${check.hostId}:${check.serviceId}`}>
                    <button
                      type="button"
                      className="btn-secondary text-left break-all"
                      aria-label={t('monitoring.removeCheck', {
                        host: check.hostName,
                        check: check.name,
                      })}
                      onClick={() =>
                        setCheckTargets((prev) =>
                          prev.filter(
                            (target) =>
                              target.hostId !== check.hostId ||
                              target.serviceId !== check.serviceId,
                          ),
                        )
                      }
                    >
                      {check.hostName}: {check.name}{' '}
                      <X size={12} className="inline" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="btn-primary w-full text-xs"
                disabled={checkTargets.length === 0 || checkTargets.length > 100}
                onClick={() => saveChecks('services')}
              >
                {t('monitoring.applyChecks')}
              </button>
            </>
          )}
          {bindingHost && !isLbService && (
            <div className="space-y-2 p-2 rounded-lg bg-[var(--bg-subtle)]">
              <div className="text-[11px] font-semibold">{t('canvas.optionalServices')}</div>
              {bindingHost.services.map((s) => (
                <label key={s.serviceId} className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={bindingServiceIds.includes(s.serviceId)}
                    onChange={(e) =>
                      onBindingServiceIdsChange(
                        e.target.checked
                          ? [...bindingServiceIds, s.serviceId]
                          : bindingServiceIds.filter((id) => id !== s.serviceId),
                      )
                    }
                  />
                  <span>{s.name}</span>
                </label>
              ))}
              <button
                type="button"
                onClick={() =>
                  onApplyBinding({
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
                {t('canvas.applyBinding')}
              </button>
            </div>
          )}
          {selectedNode.binding.mode !== 'auto' && (
            <button
              type="button"
              className="btn-secondary w-full text-xs"
              onClick={() => saveChecks('auto')}
            >
              {t('monitoring.restoreAuto')}
            </button>
          )}
          {selectedNode.binding.mode !== 'none' && (
            <button
              type="button"
              className="btn-secondary w-full text-xs"
              onClick={() => saveChecks('none')}
            >
              {t('monitoring.disable')}
            </button>
          )}
          {selectedNode.source !== 'cmdb' && (
            <button
              type="button"
              onClick={() => onRemoveNode(selectedNode.nodeKey)}
              className="btn-secondary w-full text-xs text-red-600 inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Trash2 size={13} />
              {t('canvas.removeNode')}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
