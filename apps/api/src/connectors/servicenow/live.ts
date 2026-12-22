import {
  classifyCmdbItem,
  extractDeviceType,
  matchesClassFilterList,
  resolveEffectiveCmdbSchema,
  type ChangeRequestInfo,
  type CmdbItemKind,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type OwnerLookupLevel,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import { sanitizeExternalUrl, stripTrailingSlash } from '../../security/url.js';
import { formatHttpError, requestWithTls } from '../../security/http-client.js';
import type {
  RawAppGraph,
  RawCatalogGraph,
  RawCmdbItem,
  RawCmdbRelation,
  ResolvedOwner,
  SnowCatalogSyncProgress,
  SnowConnector,
} from './types.js';

interface SnowCredentials {
  password: string | null;
  clientSecret: string | null;
}

interface SnowFieldValue {
  display_value?: string;
  value?: string;
}

function getStr(record: Record<string, unknown>, key: string): string | null {
  const v = record[key];
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    const obj = v as SnowFieldValue;
    const candidate = obj.display_value ?? obj.value ?? '';
    return candidate.trim() || null;
  }
  const s = String(v).trim();
  return s || null;
}

function getRawValue(record: Record<string, unknown>, key: string): string | null {
  const v = record[key];
  if (v === null || v === undefined) return null;
  if (typeof v === 'object') {
    const obj = v as SnowFieldValue;
    const candidate = obj.value ?? obj.display_value ?? '';
    return candidate.trim() || null;
  }
  const s = String(v).trim();
  return s || null;
}

/**
 * Normalizes ServiceNow UTC timestamp strings ("YYYY-MM-DD HH:MM:SS") to ISO-8601 UTC
 * so browsers do not misinterpret them as local wall-clock time.
 */
export function parseSnowDateToIso(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function formatUtcForSnow(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/**
 * Returns true when a ServiceNow CI operational_status represents a Retired CI
 * (display value "Retired" or standard ServiceNow code "6").
 */
export function isRetiredOperationalStatus(
  displayOrRaw: string | null | undefined,
  rawValue?: string | null,
): boolean {
  const d = (displayOrRaw ?? '').trim().toLowerCase();
  const r = (rawValue ?? '').trim().toLowerCase();
  return d === 'retired' || r === '6' || d === '6';
}

export class HttpStatusError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpStatusError';
  }
}

function isUriTooLongError(err: unknown): boolean {
  if (err instanceof HttpStatusError && err.status === 414) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /\bHTTP\s*414\b/i.test(msg);
}

/**
 * Runs an async mapper over items with bounded concurrency while preserving output order.
 */
export async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(items.length, Math.floor(concurrency)));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= items.length) break;
      results[idx] = await fn(items[idx]!);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

/**
 * Splits items into chunks and recursively halves any chunk that triggers HTTP 414 URI Too Long
 * down to minChunkSize, preventing failures on very large CMDB Business Services.
 */
export async function runAdaptiveChunks<T, R>(
  items: T[],
  initialChunkSize: number,
  minChunkSize: number,
  fn: (chunk: T[]) => Promise<R[]>,
  concurrency = 1,
): Promise<R[]> {
  if (items.length === 0) return [];
  const step = Math.max(1, initialChunkSize);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }

  const runOne = async (chunk: T[]): Promise<R[]> => {
    try {
      return await fn(chunk);
    } catch (err) {
      if (isUriTooLongError(err) && chunk.length > minChunkSize) {
        const half = Math.max(minChunkSize, Math.floor(chunk.length / 2));
        if (half < chunk.length) {
          const left = await runOne(chunk.slice(0, half));
          const right = await runOne(chunk.slice(half));
          return [...left, ...right];
        }
      }
      throw err;
    }
  };

  const parts = await runWithConcurrency(chunks, concurrency, runOne);
  const results: R[] = [];
  for (const part of parts) {
    for (const row of part) results.push(row);
  }
  return results;
}

export class LiveSnowConnector implements SnowConnector {
  private readonly baseUrl: string;
  private readonly schema: CmdbSchemaConfig;
  private oauthToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: ServiceNowConfig,
    private readonly credentials: SnowCredentials,
  ) {
    const cleaned = sanitizeExternalUrl(config.instanceUrl);
    if (!cleaned) {
      throw new Error('Invalid or missing ServiceNow instance URL');
    }
    this.baseUrl = stripTrailingSlash(cleaned);
    this.schema = resolveEffectiveCmdbSchema(config);
  }

  private async getAuthHeader(): Promise<string> {
    if (this.config.authMode === 'basic') {
      const token = Buffer.from(
        `${this.config.username}:${this.credentials.password ?? ''}`,
      ).toString('base64');
      return `Basic ${token}`;
    }

    if (this.oauthToken && Date.now() < this.oauthToken.expiresAt - 60_000) {
      return `Bearer ${this.oauthToken.value}`;
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.config.clientId,
      client_secret: this.credentials.clientSecret ?? '',
    });

    const resp = await requestWithTls(`${this.baseUrl}/oauth_token.do`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      timeoutMs: 15_000,
      verifyTls: this.config.verifyTls,
      customCaCertPem: this.config.customCaCertPem,
    });

    if (!resp.ok) {
      throw new Error(`ServiceNow OAuth2 token request failed (${resp.status})`);
    }
    const json = await resp.json<{ access_token: string; expires_in?: number }>();
    this.oauthToken = {
      value: json.access_token,
      expiresAt: Date.now() + (json.expires_in ?? 1800) * 1000,
    };
    return `Bearer ${json.access_token}`;
  }

  private async tableGet(
    table: string,
    params: Record<string, string>,
  ): Promise<Array<Record<string, unknown>>> {
    const auth = await this.getAuthHeader();
    const qs = new URLSearchParams({
      sysparm_display_value: 'all',
      sysparm_exclude_reference_link: 'true',
      ...params,
    });
    const resp = await requestWithTls(
      `${this.baseUrl}/api/now/table/${encodeURIComponent(table)}?${qs}`,
      {
        headers: {
          Authorization: auth,
          Accept: 'application/json',
        },
        timeoutMs: 20_000,
        verifyTls: this.config.verifyTls,
        customCaCertPem: this.config.customCaCertPem,
      },
    );
    if (!resp.ok) {
      throw new HttpStatusError(
        resp.status,
        `ServiceNow Table API error on ${table}: HTTP ${resp.status}`,
      );
    }
    const data = await resp.json<{ result?: Array<Record<string, unknown>> }>();
    return data.result ?? [];
  }

  private async tableGetAll(
    table: string,
    params: Record<string, string>,
    pageSize = 500,
    maxPages = 200,
  ): Promise<Array<Record<string, unknown>>> {
    const all: Array<Record<string, unknown>> = [];
    for (let page = 0; page < maxPages; page += 1) {
      const rows = await this.tableGet(table, {
        ...params,
        sysparm_suppress_pagination_header: 'true',
        sysparm_limit: String(pageSize),
        sysparm_offset: String(page * pageSize),
      });
      for (const r of rows) all.push(r);
      if (rows.length < pageSize) break;
    }
    return all;
  }

  private classifyKind(
    sysClassName: string,
    category: string | null,
    deviceType?: string | null,
  ): CmdbItemKind {
    return classifyCmdbItem(sysClassName, category, this.schema, deviceType).kind;
  }

  private mapRecord(rec: Record<string, unknown>, fallbackTable: string): RawCmdbItem {
    const sysId = getRawValue(rec, 'sys_id') ?? '';
    const sysClassName = getRawValue(rec, 'sys_class_name') ?? fallbackTable;
    const category = getStr(rec, 'category');
    const deviceType = extractDeviceType(rec);
    const itDomainField = this.config.fields.itDomain || 'u_it_domain';
    const critField = this.config.fields.businessCriticality || 'u_business_criticality';
    const rawCrit = getStr(rec, critField);
    const critNormalized =
      rawCrit && !['false', 'none', '-- none --', 'null'].includes(rawCrit.trim().toLowerCase())
        ? rawCrit.trim()
        : null;
    const ownedByEmail = getStr(rec, 'owned_by.email') ?? getStr(rec, 'owned_by_email');

    return {
      sysId,
      sysClassName,
      kind: this.classifyKind(sysClassName, category, deviceType),
      name: getStr(rec, 'name') ?? sysId,
      fqdn: getStr(rec, 'fqdn'),
      ipAddress: getStr(rec, 'ip_address'),
      category,
      manufacturer: getStr(rec, 'manufacturer'),
      os: getStr(rec, 'os'),
      itDomain: getStr(rec, itDomainField),
      businessCriticality: critNormalized,
      operationalStatus: getStr(rec, 'operational_status'),
      ownedBy: getStr(rec, 'owned_by'),
      ownedByEmail,
      itApplicationOwner: getStr(rec, 'it_application_owner'),
      managedByGroup: getStr(rec, 'managed_by_group'),
      supportGroup: getStr(rec, 'support_group'),
      description: getStr(rec, 'short_description') ?? getStr(rec, 'description'),
      environmentName: getStr(rec, 'used_for') ?? getStr(rec, 'environment'),
      snowDeepLink: this.buildDeepLink(sysClassName, sysId),
      attributes: rec,
    };
  }

  buildDeepLink(sysClassName: string, sysId: string): string {
    return `${this.baseUrl}/nav_to.do?uri=${encodeURIComponent(`${sysClassName}.do?sys_id=${sysId}`)}`;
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
      {
        sysparm_query: 'operational_status!=6',
        sysparm_fields: fields,
      },
      500,
    );
    return rows
      .filter(
        (r) =>
          !isRetiredOperationalStatus(
            getStr(r, 'operational_status'),
            getRawValue(r, 'operational_status'),
          ),
      )
      .map((r) => this.mapRecord(r, this.config.tables.businessApp));
  }

  private ciSysparmFields(): string {
    const itField = this.config.fields.itDomain || 'u_it_domain';
    const critField = this.config.fields.businessCriticality || 'u_business_criticality';
    return Array.from(
      new Set([
        'sys_id',
        'sys_class_name',
        'name',
        'fqdn',
        'ip_address',
        'category',
        'manufacturer',
        'os',
        'operational_status',
        'owned_by',
        'owned_by.email',
        'it_application_owner',
        'managed_by_group',
        'support_group',
        'short_description',
        'description',
        'used_for',
        'environment',
        'is_stack',
        itField,
        critField,
      ]),
    ).join(',');
  }

  /**
   * ServiceNow omits subclass columns such as `device_type` when querying the parent `cmdb_ci`
   * table, so batch-enrich network gear records directly from the configured networkDevice table.
   */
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
      const sid = getRawValue(row, 'sys_id');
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
        kind: this.classifyKind(item.sysClassName, item.category, deviceType),
      };
    });
  }

  /**
   * ServiceNow omits subclass columns such as `used_for` when querying the parent `cmdb_ci`
   * table, so batch-enrich Business Service records directly from the configured businessService table.
   */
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
      const sid = getRawValue(row, 'sys_id');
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
          getStr(extra, 'used_for') ?? getStr(extra, 'environment') ?? item.environmentName,
      };
    });
  }

  private async fetchItemsBySysIds(sysIds: string[]): Promise<RawCmdbItem[]> {
    const unique = Array.from(new Set(sysIds.filter(Boolean)));
    if (unique.length === 0) return [];
    const fields = this.ciSysparmFields();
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
            getStr(r, 'operational_status'),
            getRawValue(r, 'operational_status'),
          ),
      )
      .map((r) => this.mapRecord(r, this.config.tables.genericCi));
    const withNetgear = await this.enrichNetgearItems(mapped);
    return this.enrichBusinessServiceItems(withNetgear);
  }

  private async fetchRelationsByQuery(query: string): Promise<RawCmdbRelation[]> {
    const rows = await this.tableGetAll(
      this.config.tables.relationships,
      {
        sysparm_query: query,
        sysparm_fields: 'parent,child,type',
      },
      1000,
    );
    const rels: RawCmdbRelation[] = [];
    for (const r of rows) {
      const parentSysId = getRawValue(r, 'parent');
      const childSysId = getRawValue(r, 'child');
      const relationType = getStr(r, 'type');
      if (parentSysId && childSysId && relationType) {
        rels.push({ parentSysId, childSysId, relationType });
      }
    }
    return rels;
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
      (chunk) =>
        this.fetchRelationsByQuery(`${field}IN${chunk.join(',')}^type.name=${relationTypeName}`),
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
    if (uniqueSeeds.length === 0 || rules.length === 0) {
      return { relations, discoveredIds };
    }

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
        if (dir === 'parent' && seedSet.has(rel.parentSysId)) {
          discoveredIds.add(rel.childSysId);
        } else if (dir === 'child' && seedSet.has(rel.childSysId)) {
          discoveredIds.add(rel.parentSysId);
        }
      }
    }
    return { relations, discoveredIds };
  }

  private relationMatchesClassFilters(
    rel: RawCmdbRelation,
    itemBySysId: Map<string, RawCmdbItem>,
    matchingRules: CmdbRelationRule[],
  ): boolean {
    if (matchingRules.length === 0) return true;
    const parentItem = itemBySysId.get(rel.parentSysId);
    const childItem = itemBySysId.get(rel.childSysId);
    if (!parentItem || !childItem) return false;
    return matchingRules.some((rule) => {
      if (rule.direction === 'parent_to_child') {
        return (
          matchesClassFilterList(parentItem, rule.fromClasses) &&
          matchesClassFilterList(childItem, rule.toClasses)
        );
      }
      if (rule.direction === 'child_to_parent') {
        return (
          matchesClassFilterList(childItem, rule.fromClasses) &&
          matchesClassFilterList(parentItem, rule.toClasses)
        );
      }
      return (
        (matchesClassFilterList(parentItem, rule.fromClasses) &&
          matchesClassFilterList(childItem, rule.toClasses)) ||
        (matchesClassFilterList(childItem, rule.fromClasses) &&
          matchesClassFilterList(parentItem, rule.toClasses))
      );
    });
  }

  async fetchFullCatalogGraph(
    onProgress?: (p: SnowCatalogSyncProgress) => void | Promise<void>,
  ): Promise<RawCatalogGraph> {
    if (onProgress) {
      await onProgress({
        stage: 'apps',
        step: 'Listing Business Applications from ServiceNow',
        appsTotal: 0,
        itemsFetched: 0,
        relationsFetched: 0,
        percent: 5,
      });
    }

    const apps = await this.listBusinessApps();
    const appSysIds = apps.map((a) => a.sysId).filter(Boolean);
    const appSysIdSet = new Set(appSysIds);

    const enabledRules = this.schema.relations.filter((r) => r.enabled);
    const appToEnvRules = enabledRules.filter((r) => r.role === 'app_to_environment');
    const diRules = enabledRules.filter((r) => r.role === 'data_interface');
    const envToCompRules = enabledRules.filter((r) => r.role === 'environment_to_component');
    const compToCompRules = enabledRules.filter((r) => r.role === 'component_to_component');

    if (onProgress) {
      await onProgress({
        stage: 'relations',
        step: `Found ${apps.length} Business Applications. Fetching CMDB relationships in bulk`,
        appsTotal: apps.length,
        itemsFetched: apps.length,
        relationsFetched: 0,
        percent: 20,
      });
    }

    const [envResult, diResult] = await Promise.all([
      this.fetchRelationsForRules(appSysIds, appToEnvRules, 4),
      this.fetchRelationsForRules(appSysIds, diRules, 4),
    ]);

    const envSysIdSet = new Set<string>();
    const appsWithEnv = new Set<string>();
    const diSysIdSet = new Set<string>(diResult.discoveredIds);
    const allRels: RawCmdbRelation[] = [];

    for (const rel of envResult.relations) {
      if (envResult.discoveredIds.has(rel.childSysId) && appSysIdSet.has(rel.parentSysId)) {
        envSysIdSet.add(rel.childSysId);
        appsWithEnv.add(rel.parentSysId);
      } else if (envResult.discoveredIds.has(rel.parentSysId) && appSysIdSet.has(rel.childSysId)) {
        envSysIdSet.add(rel.parentSysId);
        appsWithEnv.add(rel.childSysId);
      }
      allRels.push(rel);
    }
    for (const rel of diResult.relations) {
      allRels.push(rel);
    }

    const envSysIds = Array.from(envSysIdSet);
    const appsWithoutEnv = appSysIds.filter((id) => !appsWithEnv.has(id));
    const infraParents = [...envSysIds, ...appsWithoutEnv];

    if (onProgress) {
      await onProgress({
        stage: 'relations',
        step: `Fetching infrastructure dependencies for ${envSysIds.length} environments (${appsWithoutEnv.length} direct apps)`,
        appsTotal: apps.length,
        itemsFetched: apps.length,
        relationsFetched: allRels.length,
        percent: 40,
      });
    }

    const level1Res = await this.fetchRelationsForRules(infraParents, envToCompRules, 4);
    const componentSysIdSet = new Set<string>(level1Res.discoveredIds);
    for (const rel of level1Res.relations) allRels.push(rel);

    // Bounded BFS traversal over component-to-component relations according to schema.maxTraversalDepth
    let frontier = Array.from(level1Res.discoveredIds);
    const visited = new Set<string>(frontier);
    for (let depth = 0; depth < this.schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
      const stepRes = await this.fetchRelationsForRules(frontier, compToCompRules, 4);
      for (const rel of stepRes.relations) allRels.push(rel);
      const nextFrontier: string[] = [];
      for (const id of stepRes.discoveredIds) {
        componentSysIdSet.add(id);
        if (!visited.has(id) && !appSysIdSet.has(id)) {
          visited.add(id);
          nextFrontier.push(id);
        }
      }
      frontier = nextFrontier;
    }

    const dedupedRels = Array.from(
      new Map(
        allRels.map((r) => [`${r.parentSysId}|${r.childSysId}|${r.relationType}`, r]),
      ).values(),
    );

    const uniqueItemSysIds = Array.from(
      new Set([...envSysIdSet, ...diSysIdSet, ...componentSysIdSet]),
    ).filter((id) => !appSysIdSet.has(id));

    if (onProgress) {
      await onProgress({
        stage: 'items',
        step: `Fetching ${uniqueItemSysIds.length} deduplicated CMDB CIs (${dedupedRels.length} relations)`,
        appsTotal: apps.length,
        itemsFetched: apps.length,
        relationsFetched: dedupedRels.length,
        percent: 62,
      });
    }

    const items = await this.fetchItemsBySysIds(uniqueItemSysIds);
    const itemBySysId = new Map<string, RawCmdbItem>();
    for (const a of apps) itemBySysId.set(a.sysId, a);
    for (const i of items) itemBySysId.set(i.sysId, i);

    const rulesByType = new Map<string, CmdbRelationRule[]>();
    for (const r of enabledRules) {
      const list = rulesByType.get(r.relationType);
      if (list) list.push(r);
      else rulesByType.set(r.relationType, [r]);
    }

    const activeRelations = dedupedRels.filter((r) =>
      this.relationMatchesClassFilters(r, itemBySysId, rulesByType.get(r.relationType) ?? []),
    );
    const activeEnvSysIds = envSysIds.filter((id) => itemBySysId.has(id));

    if (onProgress) {
      await onProgress({
        stage: 'items',
        step: `Fetched ${items.length} active CMDB CIs and ${activeRelations.length} relations`,
        appsTotal: apps.length,
        itemsFetched: apps.length + items.length,
        relationsFetched: activeRelations.length,
        percent: 80,
      });
    }

    return { apps, items, relations: activeRelations, envSysIds: activeEnvSysIds };
  }

  async fetchAppGraph(appSysId: string): Promise<RawAppGraph | null> {
    const appRows = await this.tableGet(this.config.tables.businessApp, {
      sysparm_query: `sys_id=${appSysId}^operational_status!=6`,
      sysparm_fields: this.ciSysparmFields(),
      sysparm_limit: '1',
    });
    if (!appRows[0]) return null;
    if (
      isRetiredOperationalStatus(
        getStr(appRows[0], 'operational_status'),
        getRawValue(appRows[0], 'operational_status'),
      )
    ) {
      return null;
    }
    const businessApp = this.mapRecord(appRows[0], this.config.tables.businessApp);

    const enabledRules = this.schema.relations.filter((r) => r.enabled);
    const appToEnvRules = enabledRules.filter((r) => r.role === 'app_to_environment');
    const diRules = enabledRules.filter((r) => r.role === 'data_interface');
    const envToCompRules = enabledRules.filter((r) => r.role === 'environment_to_component');
    const compToCompRules = enabledRules.filter((r) => r.role === 'component_to_component');

    const [envRes, diRes] = await Promise.all([
      this.fetchRelationsForRules([appSysId], appToEnvRules, 2),
      this.fetchRelationsForRules([appSysId], diRules, 2),
    ]);

    const allRels: RawCmdbRelation[] = [...envRes.relations, ...diRes.relations];
    const envIds = Array.from(envRes.discoveredIds);
    const diIds = Array.from(diRes.discoveredIds);

    const infraSeeds = envIds.length > 0 ? envIds : [appSysId];
    const level1Res = await this.fetchRelationsForRules(infraSeeds, envToCompRules, 2);
    for (const rel of level1Res.relations) allRels.push(rel);

    const componentIds = new Set<string>(level1Res.discoveredIds);
    let frontier = Array.from(level1Res.discoveredIds);
    const visited = new Set<string>(frontier);
    for (let depth = 0; depth < this.schema.maxTraversalDepth && frontier.length > 0; depth += 1) {
      const stepRes = await this.fetchRelationsForRules(frontier, compToCompRules, 2);
      for (const rel of stepRes.relations) allRels.push(rel);
      const nextFrontier: string[] = [];
      for (const id of stepRes.discoveredIds) {
        componentIds.add(id);
        if (!visited.has(id) && id !== appSysId) {
          visited.add(id);
          nextFrontier.push(id);
        }
      }
      frontier = nextFrontier;
    }

    const [environments, dataInterfaces, components] = await Promise.all([
      this.fetchItemsBySysIds(envIds),
      this.fetchItemsBySysIds(diIds),
      this.fetchItemsBySysIds(Array.from(componentIds)),
    ]);

    const itemBySysId = new Map<string, RawCmdbItem>();
    itemBySysId.set(businessApp.sysId, businessApp);
    for (const e of environments) itemBySysId.set(e.sysId, e);
    for (const d of dataInterfaces) itemBySysId.set(d.sysId, d);
    for (const c of components) itemBySysId.set(c.sysId, c);

    const rulesByType = new Map<string, CmdbRelationRule[]>();
    for (const r of enabledRules) {
      const list = rulesByType.get(r.relationType);
      if (list) list.push(r);
      else rulesByType.set(r.relationType, [r]);
    }

    const dedupedRels = Array.from(
      new Map(
        allRels.map((r) => [`${r.parentSysId}|${r.childSysId}|${r.relationType}`, r]),
      ).values(),
    );

    return {
      businessApp,
      environments,
      dataInterfaces,
      counterpartApps: [],
      components,
      relations: dedupedRels.filter((r) =>
        this.relationMatchesClassFilters(r, itemBySysId, rulesByType.get(r.relationType) ?? []),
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
      sysparm_fields: this.ciSysparmFields(),
      sysparm_limit: String(limit),
    });
    const mapped = rows
      .filter(
        (r) =>
          !isRetiredOperationalStatus(
            getStr(r, 'operational_status'),
            getRawValue(r, 'operational_status'),
          ),
      )
      .map((r) => this.mapRecord(r, this.config.tables.genericCi));
    const withNetgear = await this.enrichNetgearItems(mapped);
    return this.enrichBusinessServiceItems(withNetgear);
  }

  private mapChangeRecord(rec: Record<string, unknown>, fallbackNum = ''): ChangeRequestInfo {
    const sysId = getRawValue(rec, 'sys_id') ?? '';
    const approvalRaw = (getRawValue(rec, 'approval') ?? '').toLowerCase();
    const approvalDisplay = (getStr(rec, 'approval') ?? '').toLowerCase();
    const stateRaw = (getRawValue(rec, 'state') ?? '').toLowerCase();
    const stateDisplay = (getStr(rec, 'state') ?? '').toLowerCase();
    const allowedStates = new Set(this.config.allowedChangeStates.map((s) => s.toLowerCase()));
    const isApprovedState =
      allowedStates.size === 0 || allowedStates.has(stateRaw) || allowedStates.has(stateDisplay);
    const isApproved =
      (approvalRaw === 'approved' || approvalDisplay === 'approved') && isApprovedState;

    return {
      number: getStr(rec, 'number') ?? fallbackNum,
      sysId,
      shortDescription: getStr(rec, 'short_description') ?? '',
      state: getStr(rec, 'state') ?? stateRaw,
      approval: getStr(rec, 'approval') ?? approvalRaw,
      isApproved,
      startDate: parseSnowDateToIso(getRawValue(rec, 'start_date')),
      endDate: parseSnowDateToIso(getRawValue(rec, 'end_date')),
      cmdbCiSysId: getRawValue(rec, 'cmdb_ci'),
      cmdbCiName: getStr(rec, 'cmdb_ci'),
      cmdbCiClass: getRawValue(rec, 'cmdb_ci.sys_class_name'),
      snowDeepLink: this.buildDeepLink(this.config.tables.changeRequest, sysId),
      rejectionReason: isApproved
        ? null
        : `Change request is not approved/eligible (approval: ${approvalDisplay || approvalRaw}, state: ${stateDisplay || stateRaw})`,
    };
  }

  async listUpcomingChangeRequests(limit = 100): Promise<ChangeRequestInfo[]> {
    const nowSnow = formatUtcForSnow(new Date());
    const rows = await this.tableGet(this.config.tables.changeRequest, {
      sysparm_query: `approval=approved^end_date>=${nowSnow}^ORDERBYstart_date`,
      sysparm_fields:
        'sys_id,number,short_description,state,approval,start_date,end_date,cmdb_ci,cmdb_ci.sys_class_name',
      sysparm_limit: String(limit),
    });
    return rows.map((rec) => this.mapChangeRecord(rec)).filter((c) => c.isApproved);
  }

  async lookupChangeRequest(chgNumber: string): Promise<ChangeRequestInfo | null> {
    const num = chgNumber.trim().toUpperCase();
    const rows = await this.tableGet(this.config.tables.changeRequest, {
      sysparm_query: `number=${num}`,
      sysparm_fields:
        'sys_id,number,short_description,state,approval,start_date,end_date,cmdb_ci,cmdb_ci.sys_class_name',
      sysparm_limit: '1',
    });
    const rec = rows[0];
    if (!rec) return null;
    return this.mapChangeRecord(rec, num);
  }

  async resolveItOwner(
    appSysId: string | null,
    envSysId: string | null,
    level: OwnerLookupLevel,
    fields: string | { businessAppField: string; businessServiceField: string },
  ): Promise<ResolvedOwner> {
    const sanitizeField = (raw: string | undefined): string => {
      const f = (raw ?? '').trim();
      if (
        !f ||
        !/^[a-z0-9_.]+$/i.test(f) ||
        f.includes('..') ||
        f.startsWith('.') ||
        f.endsWith('.')
      ) {
        return 'owned_by';
      }
      return f;
    };

    const businessAppField = sanitizeField(
      typeof fields === 'string' ? fields : fields.businessAppField,
    );
    const businessServiceField = sanitizeField(
      typeof fields === 'string' ? fields : fields.businessServiceField,
    );

    const order: Array<'business_app' | 'business_service'> =
      level === 'business_app'
        ? ['business_app']
        : level === 'business_service'
          ? ['business_service']
          : level === 'business_service_then_app'
            ? ['business_service', 'business_app']
            : ['business_app', 'business_service'];

    let partialFallback: ResolvedOwner | null = null;

    for (const target of order) {
      const id = target === 'business_app' ? appSysId : envSysId;
      const safeField = target === 'business_app' ? businessAppField : businessServiceField;
      if (!id) continue;
      const table =
        target === 'business_app'
          ? this.config.tables.businessApp
          : this.config.tables.businessService;
      const queryFields = safeField.endsWith('.email')
        ? `${safeField},${safeField.replace(/\.email$/, '.name')}`
        : `${safeField},${safeField}.email,${safeField}.name`;

      const rows = await this.tableGet(table, {
        sysparm_query: `sys_id=${id}`,
        sysparm_fields: queryFields,
        sysparm_limit: '1',
      });
      const rec = rows[0];
      if (!rec) continue;
      const raw = getStr(rec, safeField);
      const email = safeField.endsWith('.email')
        ? raw && raw.includes('@')
          ? raw
          : null
        : (getStr(rec, `${safeField}.email`) ?? (raw && raw.includes('@') ? raw : null));
      const name = safeField.endsWith('.email')
        ? (getStr(rec, safeField.replace(/\.email$/, '.name')) ?? raw)
        : (getStr(rec, `${safeField}.name`) ?? raw);

      if (email) {
        return { name, email, fromLevel: target, fromField: safeField };
      }
      if (name && !partialFallback) {
        partialFallback = { name, email: null, fromLevel: target, fromField: safeField };
      }
    }

    return (
      partialFallback ?? {
        name: null,
        email: null,
        fromLevel: 'none',
        fromField: order[0] === 'business_service' ? businessServiceField : businessAppField,
      }
    );
  }

  async resolveBusinessServiceStakeholders(
    envSysId: string | null,
    fieldName: string,
  ): Promise<string[]> {
    if (!envSysId) return [];
    const rawField = (fieldName || 'stakeholders').trim();
    const safeField =
      rawField &&
      /^[a-z0-9_.]+$/i.test(rawField) &&
      !rawField.includes('..') &&
      !rawField.startsWith('.') &&
      !rawField.endsWith('.')
        ? rawField
        : 'stakeholders';

    const rows = await this.tableGet(this.config.tables.businessService, {
      sysparm_query: `sys_id=${envSysId}`,
      sysparm_fields: safeField,
      sysparm_limit: '1',
    });
    const rec = rows[0];
    if (!rec) return [];

    const combined = getStr(rec, safeField) ?? getRawValue(rec, safeField) ?? '';
    if (!combined) return [];

    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const unique = new Set<string>();
    for (const token of combined.split(/[,;\s]+/)) {
      const cleaned = token.trim().toLowerCase();
      if (cleaned && emailRe.test(cleaned)) {
        unique.add(cleaned);
      }
    }
    return Array.from(unique);
  }
}
