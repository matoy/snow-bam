import {
  resolveEffectiveCmdbSchema,
  type ChangeRequestInfo,
  type CmdbSchemaConfig,
  type OwnerLookupLevel,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import { sanitizeExternalUrl, stripTrailingSlash } from '../../security/url.js';
import { formatHttpError } from '../../security/http-client.js';
import { SnowHttpClient, type SnowCredentials } from './client.js';
import { enrichCmdbItems } from './enrichment.js';
import { expandComponentFrontier, fetchRelationsForRules } from './relations.js';
import {
  buildCiSysparmFields,
  buildRulesByType,
  buildSnowDeepLink,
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

  private get context() {
    return { client: this.client, config: this.config, schema: this.schema };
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
    return enrichCmdbItems(this.context, mapped);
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
      fetchRelationsForRules(
        this.context,
        appSysIds,
        enabledRules.filter((r) => r.role === 'app_to_environment'),
        4,
      ),
      fetchRelationsForRules(
        this.context,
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

    const level1Res = await fetchRelationsForRules(
      this.context,
      [...envSysIds, ...appsWithoutEnv],
      enabledRules.filter((r) => r.role === 'environment_to_component'),
      4,
    );
    allRels.push(...level1Res.relations);
    const expanded = await expandComponentFrontier(
      this.context,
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
      fetchRelationsForRules(
        this.context,
        [appSysId],
        enabledRules.filter((r) => r.role === 'app_to_environment'),
        2,
      ),
      fetchRelationsForRules(
        this.context,
        [appSysId],
        enabledRules.filter((r) => r.role === 'data_interface'),
        2,
      ),
    ]);
    const envIds = Array.from(envRes.discoveredIds);
    const diIds = Array.from(diRes.discoveredIds);
    const level1Res = await fetchRelationsForRules(
      this.context,
      envIds.length > 0 ? envIds : [appSysId],
      enabledRules.filter((r) => r.role === 'environment_to_component'),
      2,
    );
    const expanded = await expandComponentFrontier(
      this.context,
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
    return enrichCmdbItems(this.context, mapped);
  }

  async getCIBySysId(sysId: string): Promise<RawCmdbItem | null> {
    if (!/^[0-9a-f]{32}$/i.test(sysId)) return null;
    const [item] = await this.fetchItemsBySysIds([sysId]);
    return item ?? null;
  }

  async fetchDirectChildren(
    parentSysId: string,
    limit = 50,
  ): Promise<{ children: RawCmdbItem[]; relations: RawCmdbRelation[] }> {
    if (!/^[0-9a-f]{32}$/i.test(parentSysId)) return { children: [], relations: [] };
    const [parent] = await this.fetchItemsBySysIds([parentSysId]);
    if (!parent) return { children: [], relations: [] };

    const compRules = this.schema.relations.filter(
      (r) => r.enabled && r.role === 'component_to_component',
    );
    if (compRules.length === 0) return { children: [], relations: [] };

    const relRes = await fetchRelationsForRules(this.context, [parentSysId], compRules, 2);
    const childIds = Array.from(relRes.discoveredIds)
      .filter((id) => id !== parentSysId)
      .slice(0, limit);
    if (childIds.length === 0) return { children: [], relations: [] };

    const fetchedChildren = await this.fetchItemsBySysIds(childIds);
    const itemBySysId = new Map<string, RawCmdbItem>([[parent.sysId, parent]]);
    for (const child of fetchedChildren) itemBySysId.set(child.sysId, child);

    const rulesByType = buildRulesByType(compRules);
    const relations = deduplicateRelations(relRes.relations).filter((r) =>
      relationMatchesClassFilters(r, itemBySysId, rulesByType.get(r.relationType) ?? []),
    );
    const referencedChildIds = new Set<string>();
    for (const r of relations) {
      if (r.parentSysId === parentSysId && r.childSysId !== parentSysId) {
        referencedChildIds.add(r.childSysId);
      } else if (r.childSysId === parentSysId && r.parentSysId !== parentSysId) {
        referencedChildIds.add(r.parentSysId);
      }
    }
    const children = fetchedChildren.filter((child) => referencedChildIds.has(child.sysId));
    return { children, relations };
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
