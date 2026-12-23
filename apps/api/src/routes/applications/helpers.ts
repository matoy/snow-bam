import type { EnvironmentCard } from '@snow-bam/shared';
import type { cmdbItems } from '../../db/schema.js';
import type { EnvironmentHealthSummary } from '../../services/diagram.service.js';
import { resolveEnvUsedFor } from '../domains.routes.js';

const IGNORED_CRITICALITY_VALUES = new Set(['false', 'none', '-- none --', 'null']);

export const EMPTY_ENVIRONMENT_HEALTH: EnvironmentHealthSummary = {
  status: 'UNMONITORED',
  inDowntime: false,
  acknowledged: false,
  degraded: false,
  componentCount: 0,
  monitoredComponentCount: 0,
};

export function normalizeCriticalityValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || IGNORED_CRITICALITY_VALUES.has(trimmed.toLowerCase())) {
    return null;
  }
  return trimmed;
}

export function buildEnvironmentCards(
  evalItems: Array<typeof cmdbItems.$inferSelect>,
  healthByEnvId: Map<string, EnvironmentHealthSummary>,
  isFallback: boolean,
): EnvironmentCard[] {
  return evalItems.map((envRow) => {
    const h = healthByEnvId.get(envRow.id) ?? EMPTY_ENVIRONMENT_HEALTH;
    const usedFor = isFallback ? null : resolveEnvUsedFor(envRow);
    return {
      id: envRow.id,
      sysId: envRow.sysId,
      name: envRow.name,
      environmentType: isFallback ? 'Business App' : (usedFor ?? envRow.environmentName),
      usedFor,
      operationalStatus: envRow.operationalStatus,
      ownedBy: envRow.ownedBy,
      supportGroup: envRow.supportGroup,
      healthStatus: h.status,
      inDowntime: h.inDowntime,
      acknowledged: h.acknowledged,
      degraded: h.degraded,
      componentCount: h.componentCount,
      lastSyncedAt: envRow.lastSyncedAt.toISOString(),
      snowDeepLink: envRow.snowDeepLink,
    };
  });
}
