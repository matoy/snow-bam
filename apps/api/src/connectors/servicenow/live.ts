import {
  LB_REFERENCE_CLASS_FIELD,
  LB_SERVICE_CLASS,
  extractDeviceType,
  resolveEffectiveCmdbSchema,
  type ChangeRequestInfo,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type OwnerLookupLevel,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import { sanitizeExternalUrl, stripTrailingSlash } from '../../security/url.js';
import { formatHttpError } from '../../security/http-client.js';
import { SnowHttpClient, type SnowCredentials } from './client.js';
import {
  buildCiSysparmFields,
  buildRulesByType,
  buildSnowDeepLink,
  classifySnowKind,
  deduplicateRelations,
  mapSnowRecord,
  relationMatchesClassFilters,
} from './mapper.js';
import {
  listUpcomingChangeRequests as fetchUpcomingChanges,
  lookupChangeRequest as fetchChangeRequest,
  resolveBusinessServiceStakeholders as fetchStakeholders,
  resolveItOwner as fetchItOwner,
} from './change-requests.js';
import type {
  RawAppGraph,
  RawCatalogGraph,
  RawCmdbItem,
  RawCmdbRelation,
  ResolvedOwner,
  SnowCatalogSyncProgress,
  SnowConnector,
} from './types.js';
import {
  formatUtcForSnow,
  getSnowRawValue,
  getSnowStr,
  HttpStatusError,
  isRetiredOperationalStatus,
  parseSnowDateToIso,
  runAdaptiveChunks,
  runWithConcurrency,
} from './utils.js';

export {
  formatUtcForSnow,
  HttpStatusError,
  isRetiredOperationalStatus,
  parseSnowDateToIso,
  runAdaptiveChunks,
  runWithConcurrency,
};

export class LiveSnowConnector implements SnowConnector {
  private readonly baseUrl: string;
  private readonly schema: CmdbSchemaConfig;
  private readonly client: SnowHttpClient;

  constructor(
    private readonly config: ServiceNowConfig,
    credentials: SnowCredentials,
  ) {
    const cleaned = sanitizeExternalUrl(config.instanceUrl);
    if (!cleaned) {
      throw new Error('Invalid or missing ServiceNow instance URL');
    }
    this.baseUrl = stripTrailingSlash(cleaned);
    this.schema = resolveEffectiveCmdbSchema(config);
    this.client = new SnowHttpClient(this.baseUrl, config, credentials);
  }

  private tableGet(table: string, params: Record<string, string>) {
    return this.client.tableGet(table, params);
  }

  private tableGetAll(
    table: string,
    params: Record<string, string>,
    pageSize = 500,
    maxPages = 200,
  ) {
    return this.client.tableGetAll(table, params, pageSize, maxPages);
  }

  buildDeepLink(sysClassName: string, sysId: string): string {
    return buildSnowDeepLink(this.baseUrl, sysClassName, sysId);
  }

  async testConnection() {
    try {
      const rows = await this.tableGet(this.config.tables.businessApp, {
        sysparm_limit: '5',
        sysparm_fields: 'sys_id,name',
      });
      return {
        ok: true,
        message: 'Successfully connected to ServiceNow Table API',
        sampleCount: rows.length,
      };
    } catch (err) {
      return {
        ok: false,
        message: formatHttpError(err) || 'ServiceNow connection failed',
      };
    }
  }

  async listBusinessApps(): Promise<RawCmdbItem[]> {
    const itField = this.config.fields.itDomain || 'u_it_domain';
    const critField = this.config.fields.businessCriticality || 'u_business_criticality';
    const fields = [
      'sys_id',
      'sys_class_name',
      'name',
      'short_description',
      'operational_status',
      'owned_by',
      'owned_by.email',
      'it_application_owner',
      'managed_by_group',
      'support_group',
      itField,
      critField,
    ].join(',');
    const rows = await this.tableGetAll(
      this.config.tables.businessApp,
      { sysparm_query: 'operational_status!=6', sysparm_fields: fields },
      500,
    );
    return rows
      .filter(
        (r) =>
          !isRetiredOperationalStatus(
            getSnowStr(r, 'operational_status'),
            getSnowRawValue(r, 'operational_status'),
          ),
      )
      .map((r) =>
        mapSnowRecord(r, this.config.tables.businessApp, this.baseUrl, this.config, this.schema),
      );
  }

  private async enrichNetgearItems(items: RawCmdbItem[]): Promise<RawCmdbItem[]> {
    const netTable = this.config.tables.networkDevice || 'cmdb_ci_netgear';
    const targetIds = items
      .filter((i) => i.sysClassName.toLowerCase() === netTable.toLowerCase())
      .map((i) => i.sysId);
    if (targetIds.length === 0) return items;

    const extraRows = await runAdaptiveChunks(
      Array.from(new Set(targetIds)),
      80,
      10,
      (chunk) =>
        this.tableGetAll(
          netTable,
          {
            sysparm_query: `sys_idIN${chunk.join(',')}`,
            sysparm_fields: 'sys_id,device_type,is_stack',
          },
          250,
        ),
      4,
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
        kind: classifySnowKind(item.sysClassName, item.category, this.schema, deviceType),
      };
    });
  }

  private async enrichBusinessServiceItems(items: RawCmdbItem[]): Promise<RawCmdbItem[]> {
    const bsTable = this.config.tables.businessService || 'cmdb_ci_service';
    const targetIds = items
      .filter(
        (i) =>
          i.sysClassName.toLowerCase() === bsTable.toLowerCase() || i.kind === 'business_service',
      )
      .map((i) => i.sysId);
    if (targetIds.length === 0) return items;

    const extraRows = await runAdaptiveChunks(
      Array.from(new Set(targetIds)),
      80,
      10,
      (chunk) =>
        this.tableGetAll(
          bsTable,
          {
            sysparm_query: `sys_idIN${chunk.join(',')}`,
            sysparm_fields: 'sys_id,used_for,environment',
          },
          250,
        ),
      4,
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

  private async enrichLoadBalancerServices(items: RawCmdbItem[]): Promise<RawCmdbItem[]> {
    const ids = [
      ...new Set(
        items.filter((item) => item.sysClassName === LB_SERVICE_CLASS).map((item) => item.sysId),
      ),
    ];
    if (ids.length === 0) return items;
    const rows = await runAdaptiveChunks(
      ids,
      80,
      10,
      (chunk) =>
        this.tableGetAll(
          LB_SERVICE_CLASS,
          {
            sysparm_query: `sys_idIN${chunk.join(',')}`,
            sysparm_fields: `sys_id,load_balancer,${LB_REFERENCE_CLASS_FIELD}`,
          },
          250,
        ),
      4,
    );
    const rowsById = new Map(rows.map((row) => [getSnowRawValue(row, 'sys_id'), row]));
    const unresolvedIds = [
      ...new Set(
        rows.flatMap((row) => {
          const ref = getSnowRawValue(row, 'load_balancer');
          return ref &&
            /^[a-f0-9]{32}$/i.test(ref) &&
            !getSnowRawValue(row, LB_REFERENCE_CLASS_FIELD)
            ? [ref]
            : [];
        }),
      ),
    ];
    const owners = await runAdaptiveChunks(
      unresolvedIds,
      80,
      10,
      (chunk) =>
        this.tableGetAll(
          this.config.tables.genericCi,
          {
            sysparm_query: `sys_idIN${chunk.join(',')}`,
            sysparm_fields: 'sys_id,sys_class_name',
          },
          250,
        ),
      4,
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

  private async fetchItemsBySysIds(sysIds: string[]): Promise<RawCmdbItem[]> {
    const unique = Array.from(new Set(sysIds.filter(Boolean)));
    if (unique.length === 0) return [];
    const fields = buildCiSysparmFields(this.config);
    const rows = await runAdaptiveChunks(
      unique,
      80,
      10,
      (chunk) =>
        this.tableGetAll(
          this.config.tables.genericCi,
          {
            sysparm_query: `sys_idIN${chunk.join(',')}^operational_status!=6`,
            sysparm_fields: fields,
          },
          250,
        ),
      4,
    );
    const mapped = rows
      .filter(
        (r) =>
          !isRetiredOperationalStatus(
            getSnowStr(r, 'operational_status'),
            getSnowRawValue(r, 'operational_status'),
          ),
      )
      .map((r) =>
        mapSnowRecord(r, this.config.tables.genericCi, this.baseUrl, this.config, this.schema),
      );
    const withNetgear = await this.enrichNetgearItems(mapped);
    return this.enrichLoadBalancerServices(await this.enrichBusinessServiceItems(withNetgear));
  }

  private async fetchRelationsByIds(
    field: 'parent' | 'child',
    sysIds: string[],
    relationTypeName: string,
    concurrency = 4,
  ): Promise<RawCmdbRelation[]> {
    const unique = Array.from(new Set(sysIds.filter(Boolean)));
    if (unique.length === 0) return [];
    return runAdaptiveChunks(
      unique,
      80,
      10,
      async (chunk) => {
        const rows = await this.tableGetAll(
          this.config.tables.relationships,
          {
            sysparm_query: `${field}IN${chunk.join(',')}^type.name=${relationTypeName}`,
            sysparm_fields: 'parent,child,type',
          },
          1000,
        );
        const rels: RawCmdbRelation[] = [];
        for (const r of rows) {
          const parentSysId = getSnowRawValue(r, 'parent');
          const childSysId = getSnowRawValue(r, 'child');
          const relationType = getSnowStr(r, 'type');
          if (parentSysId && childSysId && relationType) {
            rels.push({ parentSysId, childSysId, relationType });
          }
        }
        return rels;
      },
      concurrency,
    );
  }

  private async fetchRelationsForRules(
    seedIds: string[],
    rules: CmdbRelationRule[],
    concurrency = 4,
  ): Promise<{ relations: RawCmdbRelation[]; discoveredIds: Set<string> }> {
    const uniqueSeeds = Array.from(new Set(seedIds.filter(Boolean)));
    const seedSet = new Set(uniqueSeeds);
    const relations: RawCmdbRelation[] = [];
    const discoveredIds = new Set<string>();
    if (uniqueSeeds.length === 0 || rules.length === 0) return { relations, discoveredIds };

    const tasks: Array<Promise<{ dir: 'parent' | 'child'; rels: RawCmdbRelation[] }>> = [];
    for (const rule of rules) {
      if (!rule.enabled || !rule.relationType.trim()) continue;
      if (rule.direction === 'parent_to_child' || rule.direction === 'both') {
        tasks.push(
          this.fetchRelationsByIds('parent', uniqueSeeds, rule.relationType, concurrency).then(
            (rels) => ({ dir: 'parent' as const, rels }),
          ),
        );
      }
      if (rule.direction === 'child_to_parent' || rule.direction === 'both') {
        tasks.push(
          this.fetchRelationsByIds('child', uniqueSeeds, rule.relationType, concurrency).then(
            (rels) => ({ dir: 'child' as const, rels }),
          ),
        );
      }
    }

    const results = await Promise.all(tasks);
    for (const { dir, rels } of results) {
      for (const rel of rels) {
        relations.push(rel);
        if (dir === 'parent' && seedSet.has(rel.parentSysId)) discoveredIds.add(rel.childSysId);
        else if (dir === 'child' && seedSet.has(rel.childSysId)) discoveredIds.add(rel.parentSysId);
      }
    }
    return { relations, discoveredIds };
  }

  private async expandComponentFrontier(
    initialIds: Set<string>,
    rules: CmdbRelationRule[],
    excludedIds: Set<string>,
    concurrency: number,
  ): Promise<{ relations: RawCmdbRelation[]; componentIds: Set<string> }> {
    const relations: RawCmdbRelation[] = [];
    const componentIds = new Set<string>(initialIds);
    let frontier = Array.from(initialIds);
    const visited = new Set<string>(frontier);
    for (let depth = 0; depth < this.schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
      const stepRes = await this.fetchRelationsForRules(frontier, rules, concurrency);
      for (const rel of stepRes.relations) relations.push(rel);
      const nextFrontier: string[] = [];
      for (const id of stepRes.discoveredIds) {
        componentIds.add(id);
        if (!visited.has(id) && !excludedIds.has(id)) {
          visited.add(id);
          nextFrontier.push(id);
        }
      }
      frontier = nextFrontier;
    }
    return { relations, componentIds };
  }

  async fetchFullCatalogGraph(
    onProgress?: (p: SnowCatalogSyncProgress) => void | Promise<void>,
  ): Promise<RawCatalogGraph> {
    await onProgress?.({
      stage: 'apps',
      step: 'Listing Business Applications from ServiceNow',
      appsTotal: 0,
      itemsFetched: 0,
      relationsFetched: 0,
      percent: 5,
    });
    const apps = await this.listBusinessApps();
    const appSysIds = apps.map((a) => a.sysId).filter(Boolean);
    const appSysIdSet = new Set(appSysIds);
    const enabledRules = this.schema.relations.filter((r) => r.enabled);
    const rulesByType = buildRulesByType(enabledRules);

    await onProgress?.({
      stage: 'relations',
      step: `Found ${apps.length} Business Applications. Fetching CMDB relationships in bulk`,
      appsTotal: apps.length,
      itemsFetched: apps.length,
      relationsFetched: 0,
      percent: 20,
    });
    const [envResult, diResult] = await Promise.all([
      this.fetchRelationsForRules(
        appSysIds,
        enabledRules.filter((r) => r.role === 'app_to_environment'),
        4,
      ),
      this.fetchRelationsForRules(
        appSysIds,
        enabledRules.filter((r) => r.role === 'data_interface'),
        4,
      ),
    ]);

    const envSysIdSet = new Set<string>();
    const appsWithEnv = new Set<string>();
    const allRels: RawCmdbRelation[] = [...envResult.relations, ...diResult.relations];
    for (const rel of envResult.relations) {
      if (envResult.discoveredIds.has(rel.childSysId) && appSysIdSet.has(rel.parentSysId)) {
        envSysIdSet.add(rel.childSysId);
        appsWithEnv.add(rel.parentSysId);
      } else if (envResult.discoveredIds.has(rel.parentSysId) && appSysIdSet.has(rel.childSysId)) {
        envSysIdSet.add(rel.parentSysId);
        appsWithEnv.add(rel.childSysId);
      }
    }

    const envSysIds = Array.from(envSysIdSet);
    const appsWithoutEnv = appSysIds.filter((id) => !appsWithEnv.has(id));
    await onProgress?.({
      stage: 'relations',
      step: `Fetching infrastructure dependencies for ${envSysIds.length} environments (${appsWithoutEnv.length} direct apps)`,
      appsTotal: apps.length,
      itemsFetched: apps.length,
      relationsFetched: allRels.length,
      percent: 40,
    });

    const level1Res = await this.fetchRelationsForRules(
      [...envSysIds, ...appsWithoutEnv],
      enabledRules.filter((r) => r.role === 'environment_to_component'),
      4,
    );
    allRels.push(...level1Res.relations);
    const expanded = await this.expandComponentFrontier(
      level1Res.discoveredIds,
      enabledRules.filter((r) => r.role === 'component_to_component'),
      appSysIdSet,
      4,
    );
    allRels.push(...expanded.relations);

    const dedupedRels = deduplicateRelations(allRels);
    const uniqueItemSysIds = Array.from(
      new Set([...envSysIdSet, ...diResult.discoveredIds, ...expanded.componentIds]),
    ).filter((id) => !appSysIdSet.has(id));

    await onProgress?.({
      stage: 'items',
      step: `Fetching ${uniqueItemSysIds.length} deduplicated CMDB CIs (${dedupedRels.length} relations)`,
      appsTotal: apps.length,
      itemsFetched: apps.length,
      relationsFetched: dedupedRels.length,
      percent: 62,
    });

    const items = await this.fetchItemsBySysIds(uniqueItemSysIds);
    const itemBySysId = new Map<string, RawCmdbItem>();
    for (const a of apps) itemBySysId.set(a.sysId, a);
    for (const i of items) itemBySysId.set(i.sysId, i);
    const activeRelations = dedupedRels.filter((r) =>
      relationMatchesClassFilters(r, itemBySysId, rulesByType.get(r.relationType) ?? []),
    );
    const activeEnvSysIds = envSysIds.filter((id) => itemBySysId.has(id));

    await onProgress?.({
      stage: 'items',
      step: `Fetched ${items.length} active CMDB CIs and ${activeRelations.length} relations`,
      appsTotal: apps.length,
      itemsFetched: apps.length + items.length,
      relationsFetched: activeRelations.length,
      percent: 80,
    });
    return { apps, items, relations: activeRelations, envSysIds: activeEnvSysIds };
  }

  async fetchAppGraph(appSysId: string): Promise<RawAppGraph | null> {
    const appRows = await this.tableGet(this.config.tables.businessApp, {
      sysparm_query: `sys_id=${appSysId}^operational_status!=6`,
      sysparm_fields: buildCiSysparmFields(this.config),
      sysparm_limit: '1',
    });
    if (
      !appRows[0] ||
      isRetiredOperationalStatus(
        getSnowStr(appRows[0], 'operational_status'),
        getSnowRawValue(appRows[0], 'operational_status'),
      )
    ) {
      return null;
    }
    const businessApp = mapSnowRecord(
      appRows[0],
      this.config.tables.businessApp,
      this.baseUrl,
      this.config,
      this.schema,
    );
    const enabledRules = this.schema.relations.filter((r) => r.enabled);
    const [envRes, diRes] = await Promise.all([
      this.fetchRelationsForRules(
        [appSysId],
        enabledRules.filter((r) => r.role === 'app_to_environment'),
        2,
      ),
      this.fetchRelationsForRules(
        [appSysId],
        enabledRules.filter((r) => r.role === 'data_interface'),
        2,
      ),
    ]);
    const envIds = Array.from(envRes.discoveredIds);
    const diIds = Array.from(diRes.discoveredIds);
    const level1Res = await this.fetchRelationsForRules(
      envIds.length > 0 ? envIds : [appSysId],
      enabledRules.filter((r) => r.role === 'environment_to_component'),
      2,
    );
    const expanded = await this.expandComponentFrontier(
      level1Res.discoveredIds,
      enabledRules.filter((r) => r.role === 'component_to_component'),
      new Set([appSysId]),
      2,
    );
    const [environments, dataInterfaces, components] = await Promise.all([
      this.fetchItemsBySysIds(envIds),
      this.fetchItemsBySysIds(diIds),
      this.fetchItemsBySysIds(Array.from(expanded.componentIds)),
    ]);
    const itemBySysId = new Map<string, RawCmdbItem>([[businessApp.sysId, businessApp]]);
    for (const i of [...environments, ...dataInterfaces, ...components])
      itemBySysId.set(i.sysId, i);
    const rulesByType = buildRulesByType(enabledRules);
    const dedupedRels = deduplicateRelations([
      ...envRes.relations,
      ...diRes.relations,
      ...level1Res.relations,
      ...expanded.relations,
    ]);
    return {
      businessApp,
      environments,
      dataInterfaces,
      counterpartApps: [],
      components,
      relations: dedupedRels.filter((r) =>
        relationMatchesClassFilters(r, itemBySysId, rulesByType.get(r.relationType) ?? []),
      ),
    };
  }

  async searchCIs(query: string, limit = 25): Promise<RawCmdbItem[]> {
    const safe = query.replace(/[\^=]/g, '').trim();
    const sysparmQuery = safe
      ? `operational_status!=6^nameLIKE${safe}^ORfqdnLIKE${safe}^ORip_addressLIKE${safe}`
      : 'operational_status=1';
    const rows = await this.tableGet(this.config.tables.genericCi, {
      sysparm_query: sysparmQuery,
      sysparm_fields: buildCiSysparmFields(this.config),
      sysparm_limit: String(limit),
    });
    const mapped = rows
      .filter(
        (r) =>
          !isRetiredOperationalStatus(
            getSnowStr(r, 'operational_status'),
            getSnowRawValue(r, 'operational_status'),
          ),
      )
      .map((r) =>
        mapSnowRecord(r, this.config.tables.genericCi, this.baseUrl, this.config, this.schema),
      );
    return this.enrichLoadBalancerServices(
      await this.enrichBusinessServiceItems(await this.enrichNetgearItems(mapped)),
    );
  }

  listUpcomingChangeRequests(limit = 100): Promise<ChangeRequestInfo[]> {
    return fetchUpcomingChanges(this.client, limit);
  }

  lookupChangeRequest(chgNumber: string): Promise<ChangeRequestInfo | null> {
    return fetchChangeRequest(this.client, chgNumber);
  }

  resolveItOwner(
    appSysId: string | null,
    envSysId: string | null,
    level: OwnerLookupLevel,
    fields: string | { businessAppField: string; businessServiceField: string },
  ): Promise<ResolvedOwner> {
    return fetchItOwner(this.client, appSysId, envSysId, level, fields);
  }

  resolveBusinessServiceStakeholders(
    envSysId: string | null,
    fieldName: string,
  ): Promise<string[]> {
    return fetchStakeholders(this.client, envSysId, fieldName);
  }
}
