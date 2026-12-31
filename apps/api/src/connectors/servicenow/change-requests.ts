import type { ChangeRequestInfo, OwnerLookupLevel } from '@snow-bam/shared';
import type { SnowHttpClient } from './client.js';
import { buildSnowDeepLink } from './mapper.js';
import type { ResolvedOwner } from './types.js';
import { formatUtcForSnow, getSnowRawValue, getSnowStr, parseSnowDateToIso } from './utils.js';

function sanitizeSnowField(raw: string | undefined, fallback: string): string {
  const f = (raw ?? '').trim();
  if (!f || !/^[a-z0-9_.]+$/i.test(f) || f.includes('..') || f.startsWith('.') || f.endsWith('.')) {
    return fallback;
  }
  return f;
}

export function mapChangeRecord(
  rec: Record<string, unknown>,
  client: SnowHttpClient,
  fallbackNum = '',
): ChangeRequestInfo {
  const sysId = getSnowRawValue(rec, 'sys_id') ?? '';
  const approvalRaw = (getSnowRawValue(rec, 'approval') ?? '').toLowerCase();
  const approvalDisplay = (getSnowStr(rec, 'approval') ?? '').toLowerCase();
  const stateRaw = (getSnowRawValue(rec, 'state') ?? '').toLowerCase();
  const stateDisplay = (getSnowStr(rec, 'state') ?? '').toLowerCase();
  const allowedStates = new Set(client.config.allowedChangeStates.map((s) => s.toLowerCase()));
  const isApprovedState =
    allowedStates.size === 0 || allowedStates.has(stateRaw) || allowedStates.has(stateDisplay);
  const isApproved =
    (approvalRaw === 'approved' || approvalDisplay === 'approved') && isApprovedState;

  return {
    number: getSnowStr(rec, 'number') ?? fallbackNum,
    sysId,
    shortDescription: getSnowStr(rec, 'short_description') ?? '',
    state: getSnowStr(rec, 'state') ?? stateRaw,
    approval: getSnowStr(rec, 'approval') ?? approvalRaw,
    isApproved,
    startDate: parseSnowDateToIso(getSnowRawValue(rec, 'start_date')),
    endDate: parseSnowDateToIso(getSnowRawValue(rec, 'end_date')),
    cmdbCiSysId: getSnowRawValue(rec, 'cmdb_ci'),
    cmdbCiName: getSnowStr(rec, 'cmdb_ci'),
    cmdbCiClass: getSnowRawValue(rec, 'cmdb_ci.sys_class_name'),
    snowDeepLink: buildSnowDeepLink(client.baseUrl, client.config.tables.changeRequest, sysId),
    rejectionReason: isApproved
      ? null
      : `Change request is not approved/eligible (approval: ${approvalDisplay || approvalRaw}, state: ${stateDisplay || stateRaw})`,
  };
}

export async function listUpcomingChangeRequests(
  client: SnowHttpClient,
  limit = 100,
): Promise<ChangeRequestInfo[]> {
  const nowSnow = formatUtcForSnow(new Date());
  const rows = await client.tableGet(client.config.tables.changeRequest, {
    sysparm_query: `approval=approved^end_date>=${nowSnow}^ORDERBYstart_date`,
    sysparm_fields:
      'sys_id,number,short_description,state,approval,start_date,end_date,cmdb_ci,cmdb_ci.sys_class_name',
    sysparm_limit: String(limit),
  });
  return rows.map((rec) => mapChangeRecord(rec, client)).filter((c) => c.isApproved);
}

export async function lookupChangeRequest(
  client: SnowHttpClient,
  chgNumber: string,
): Promise<ChangeRequestInfo | null> {
  const num = chgNumber.trim().toUpperCase();
  const rows = await client.tableGet(client.config.tables.changeRequest, {
    sysparm_query: `number=${num}`,
    sysparm_fields:
      'sys_id,number,short_description,state,approval,start_date,end_date,cmdb_ci,cmdb_ci.sys_class_name',
    sysparm_limit: '1',
  });
  const rec = rows[0];
  if (!rec) return null;
  return mapChangeRecord(rec, client, num);
}

export async function resolveItOwner(
  client: SnowHttpClient,
  appSysId: string | null,
  envSysId: string | null,
  level: OwnerLookupLevel,
  fields: string | { businessAppField: string; businessServiceField: string },
): Promise<ResolvedOwner> {
  const businessAppField = sanitizeSnowField(
    typeof fields === 'string' ? fields : fields.businessAppField,
    'owned_by',
  );
  const businessServiceField = sanitizeSnowField(
    typeof fields === 'string' ? fields : fields.businessServiceField,
    'owned_by',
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
        ? client.config.tables.businessApp
        : client.config.tables.businessService;
    const queryFields = safeField.endsWith('.email')
      ? `${safeField},${safeField.replace(/\.email$/, '.name')}`
      : `${safeField},${safeField}.email,${safeField}.name`;

    const rows = await client.tableGet(table, {
      sysparm_query: `sys_id=${id}`,
      sysparm_fields: queryFields,
      sysparm_limit: '1',
    });
    const rec = rows[0];
    if (!rec) continue;
    const raw = getSnowStr(rec, safeField);
    const email = safeField.endsWith('.email')
      ? raw && raw.includes('@')
        ? raw
        : null
      : (getSnowStr(rec, `${safeField}.email`) ?? (raw && raw.includes('@') ? raw : null));
    const name = safeField.endsWith('.email')
      ? (getSnowStr(rec, safeField.replace(/\.email$/, '.name')) ?? raw)
      : (getSnowStr(rec, `${safeField}.name`) ?? raw);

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

export async function resolveBusinessServiceStakeholders(
  client: SnowHttpClient,
  envSysId: string | null,
  fieldName: string,
): Promise<string[]> {
  if (!envSysId) return [];
  const safeField = sanitizeSnowField(fieldName || 'stakeholders', 'stakeholders');
  const rows = await client.tableGet(client.config.tables.businessService, {
    sysparm_query: `sys_id=${envSysId}`,
    sysparm_fields: safeField,
    sysparm_limit: '1',
  });
  const rec = rows[0];
  if (!rec) return [];

  const combined = getSnowStr(rec, safeField) ?? getSnowRawValue(rec, safeField) ?? '';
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
