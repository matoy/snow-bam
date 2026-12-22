import {
  classifyCmdbItem,
  extractDeviceType,
  matchesClassFilterList,
  type CmdbItemKind,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import type { RawCmdbItem, RawCmdbRelation } from './types.js';
import { getSnowRawValue, getSnowStr } from './utils.js';

export function buildSnowDeepLink(baseUrl: string, sysClassName: string, sysId: string): string {
  return `${baseUrl}/nav_to.do?uri=${encodeURIComponent(`${sysClassName}.do?sys_id=${sysId}`)}`;
}

export function classifySnowKind(
  sysClassName: string,
  category: string | null,
  schema: CmdbSchemaConfig,
  deviceType?: string | null,
): CmdbItemKind {
  return classifyCmdbItem(sysClassName, category, schema, deviceType).kind;
}

export function buildCiSysparmFields(config: ServiceNowConfig): string {
  const itField = config.fields.itDomain || 'u_it_domain';
  const critField = config.fields.businessCriticality || 'u_business_criticality';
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

export function mapSnowRecord(
  rec: Record<string, unknown>,
  fallbackTable: string,
  baseUrl: string,
  config: ServiceNowConfig,
  schema: CmdbSchemaConfig,
): RawCmdbItem {
  const sysId = getSnowRawValue(rec, 'sys_id') ?? '';
  const sysClassName = getSnowRawValue(rec, 'sys_class_name') ?? fallbackTable;
  const category = getSnowStr(rec, 'category');
  const deviceType = extractDeviceType(rec);
  const itDomainField = config.fields.itDomain || 'u_it_domain';
  const critField = config.fields.businessCriticality || 'u_business_criticality';
  const rawCrit = getSnowStr(rec, critField);
  const critNormalized =
    rawCrit && !['false', 'none', '-- none --', 'null'].includes(rawCrit.trim().toLowerCase())
      ? rawCrit.trim()
      : null;
  const ownedByEmail = getSnowStr(rec, 'owned_by.email') ?? getSnowStr(rec, 'owned_by_email');

  return {
    sysId,
    sysClassName,
    kind: classifySnowKind(sysClassName, category, schema, deviceType),
    name: getSnowStr(rec, 'name') ?? sysId,
    fqdn: getSnowStr(rec, 'fqdn'),
    ipAddress: getSnowStr(rec, 'ip_address'),
    category,
    manufacturer: getSnowStr(rec, 'manufacturer'),
    os: getSnowStr(rec, 'os'),
    itDomain: getSnowStr(rec, itDomainField),
    businessCriticality: critNormalized,
    operationalStatus: getSnowStr(rec, 'operational_status'),
    ownedBy: getSnowStr(rec, 'owned_by'),
    ownedByEmail,
    itApplicationOwner: getSnowStr(rec, 'it_application_owner'),
    managedByGroup: getSnowStr(rec, 'managed_by_group'),
    supportGroup: getSnowStr(rec, 'support_group'),
    description: getSnowStr(rec, 'short_description') ?? getSnowStr(rec, 'description'),
    environmentName: getSnowStr(rec, 'used_for') ?? getSnowStr(rec, 'environment'),
    snowDeepLink: buildSnowDeepLink(baseUrl, sysClassName, sysId),
    attributes: rec,
  };
}

export function relationMatchesClassFilters(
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

export function buildRulesByType(
  enabledRules: CmdbRelationRule[],
): Map<string, CmdbRelationRule[]> {
  const rulesByType = new Map<string, CmdbRelationRule[]>();
  for (const r of enabledRules) {
    const list = rulesByType.get(r.relationType);
    if (list) list.push(r);
    else rulesByType.set(r.relationType, [r]);
  }
  return rulesByType;
}

export function deduplicateRelations(allRels: RawCmdbRelation[]): RawCmdbRelation[] {
  return Array.from(
    new Map(allRels.map((r) => [`${r.parentSysId}|${r.childSysId}|${r.relationType}`, r])).values(),
  );
}
