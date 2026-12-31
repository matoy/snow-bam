import {
  LB_REFERENCE_CLASS_FIELD,
  LB_SERVICE_CLASS,
  extractDeviceType,
  type CmdbSchemaConfig,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import type { SnowHttpClient } from './client.js';
import { classifySnowKind } from './mapper.js';
import type { RawCmdbItem } from './types.js';
import { getSnowRawValue, getSnowStr, runAdaptiveChunks } from './utils.js';

interface EnrichmentContext {
  client: SnowHttpClient;
  config: ServiceNowConfig;
  schema: CmdbSchemaConfig;
}

function fetchRowsByIds(client: SnowHttpClient, table: string, ids: string[], fields: string) {
  return runAdaptiveChunks(
    Array.from(new Set(ids)),
    80,
    10,
    (chunk) =>
      client.tableGetAll(
        table,
        { sysparm_query: `sys_idIN${chunk.join(',')}`, sysparm_fields: fields },
        250,
        200,
      ),
    4,
  );
}

async function enrichNetgearItems(
  { client, config, schema }: EnrichmentContext,
  items: RawCmdbItem[],
): Promise<RawCmdbItem[]> {
  const netTable = config.tables.networkDevice || 'cmdb_ci_netgear';
  const targetIds = items
    .filter((i) => i.sysClassName.toLowerCase() === netTable.toLowerCase())
    .map((i) => i.sysId);
  if (targetIds.length === 0) return items;

  const extraRows = await fetchRowsByIds(
    client,
    netTable,
    targetIds,
    'sys_id,device_type,is_stack',
  );

  const extraBySysId = new Map<string, Record<string, unknown>>();
  for (const row of extraRows) {
    const sid = getSnowRawValue(row, 'sys_id');
    if (sid) extraBySysId.set(sid, row);
  }

  return items.map((item) => {
    const extra = extraBySysId.get(item.sysId);
    if (!extra) return item;
    const mergedAttrs: Record<string, unknown> = {
      ...item.attributes,
      ...(extra.device_type !== undefined ? { device_type: extra.device_type } : {}),
      ...(extra.is_stack !== undefined ? { is_stack: extra.is_stack } : {}),
    };
    const deviceType = extractDeviceType(mergedAttrs);
    return {
      ...item,
      attributes: mergedAttrs,
      kind: classifySnowKind(item.sysClassName, item.category, schema, deviceType),
    };
  });
}

async function enrichBusinessServiceItems(
  { client, config }: EnrichmentContext,
  items: RawCmdbItem[],
): Promise<RawCmdbItem[]> {
  const bsTable = config.tables.businessService || 'cmdb_ci_service';
  const targetIds = items
    .filter(
      (i) =>
        i.sysClassName.toLowerCase() === bsTable.toLowerCase() || i.kind === 'business_service',
    )
    .map((i) => i.sysId);
  if (targetIds.length === 0) return items;

  const extraRows = await fetchRowsByIds(client, bsTable, targetIds, 'sys_id,used_for,environment');

  const extraBySysId = new Map<string, Record<string, unknown>>();
  for (const row of extraRows) {
    const sid = getSnowRawValue(row, 'sys_id');
    if (sid) extraBySysId.set(sid, row);
  }

  return items.map((item) => {
    const extra = extraBySysId.get(item.sysId);
    if (!extra) return item;
    const mergedAttrs: Record<string, unknown> = {
      ...item.attributes,
      ...(extra.used_for !== undefined ? { used_for: extra.used_for } : {}),
      ...(extra.environment !== undefined ? { environment: extra.environment } : {}),
    };
    return {
      ...item,
      attributes: mergedAttrs,
      environmentName:
        getSnowStr(extra, 'used_for') ?? getSnowStr(extra, 'environment') ?? item.environmentName,
    };
  });
}

async function enrichLoadBalancerServices(
  { client, config }: EnrichmentContext,
  items: RawCmdbItem[],
): Promise<RawCmdbItem[]> {
  const ids = [
    ...new Set(
      items.filter((item) => item.sysClassName === LB_SERVICE_CLASS).map((item) => item.sysId),
    ),
  ];
  if (ids.length === 0) return items;
  const rows = await fetchRowsByIds(
    client,
    LB_SERVICE_CLASS,
    ids,
    `sys_id,load_balancer,${LB_REFERENCE_CLASS_FIELD}`,
  );
  const rowsById = new Map(rows.map((row) => [getSnowRawValue(row, 'sys_id'), row]));
  const unresolvedIds = [
    ...new Set(
      rows.flatMap((row) => {
        const ref = getSnowRawValue(row, 'load_balancer');
        return ref && /^[a-f0-9]{32}$/i.test(ref) && !getSnowRawValue(row, LB_REFERENCE_CLASS_FIELD)
          ? [ref]
          : [];
      }),
    ),
  ];
  const owners = await fetchRowsByIds(
    client,
    config.tables.genericCi,
    unresolvedIds,
    'sys_id,sys_class_name',
  );
  const ownersById = new Map(
    owners.map((row) => [getSnowRawValue(row, 'sys_id'), getSnowRawValue(row, 'sys_class_name')]),
  );
  return items.map((item) => {
    const row = rowsById.get(item.sysId);
    if (!row) return item;
    const ref = getSnowRawValue(row, 'load_balancer');
    return {
      ...item,
      attributes: {
        ...item.attributes,
        load_balancer: ref,
        [LB_REFERENCE_CLASS_FIELD]:
          getSnowRawValue(row, LB_REFERENCE_CLASS_FIELD) ?? ownersById.get(ref) ?? null,
      },
    };
  });
}

/** Adds the class-specific fields that the generic CI table does not expose. */
export async function enrichCmdbItems(
  context: EnrichmentContext,
  items: RawCmdbItem[],
): Promise<RawCmdbItem[]> {
  const withNetgear = await enrichNetgearItems(context, items);
  const withServices = await enrichBusinessServiceItems(context, withNetgear);
  return enrichLoadBalancerServices(context, withServices);
}
