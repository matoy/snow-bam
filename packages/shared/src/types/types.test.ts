import { describe, expect, it } from 'vitest';
import {
  CatalogFiltersSchema,
  DowntimeExecuteRequestSchema,
  MASK_PLACEHOLDER,
  NotificationConfigSchema,
  ServiceNowConfigSchema,
  UiBrandingConfigSchema,
  classifyCmdbItem,
  createDefaultCmdbSchema,
  extractDeviceType,
  formatMaskedSecretPreview,
  isMaskedOrEmpty,
  matchesClassFilterList,
  resolveEffectiveCmdbSchema,
  resolveNotificationOwnerFields,
  syncLegacyTablesFromSchema,
} from '../index.js';

describe('secret masking', () => {
  it('never shows more than three characters, and nothing of short secrets', () => {
    expect(formatMaskedSecretPreview('abcdefgh')).toBe('abc•••••');
    expect(formatMaskedSecretPreview('abc')).toBe(MASK_PLACEHOLDER);
    expect(formatMaskedSecretPreview('   ')).toBeNull();
  });

  it('recognises its own masks, so that saving a form does not overwrite the secret', () => {
    for (const secret of ['abcdefgh', 'abc', 'a b c d']) {
      expect(isMaskedOrEmpty(formatMaskedSecretPreview(secret))).toBe(true);
    }
    expect(isMaskedOrEmpty(undefined)).toBe(true);
    expect(isMaskedOrEmpty('real•secret')).toBe(false);
  });
});

describe('request schemas', () => {
  it('accepts one or several values for a catalog filter and rejects invalid ones', () => {
    expect(CatalogFiltersSchema.parse({ itDomain: 'Digital' }).itDomain).toEqual(['Digital']);
    expect(CatalogFiltersSchema.parse({ itDomain: ['A', ' ', 'B '] }).itDomain).toEqual(['A', 'B']);
    expect(CatalogFiltersSchema.parse({ itDomain: '' }).itDomain).toEqual([]);
    expect(CatalogFiltersSchema.safeParse({ domainId: 'nope' }).success).toBe(false);
  });

  it('requires at least one downtime target', () => {
    const request = {
      mode: 'manual',
      startTime: '2030-01-01T00:00:00Z',
      endTime: '2030-01-01T01:00:00Z',
      comment: 'Patching',
    };
    const accepts = (patch: object) =>
      DowntimeExecuteRequestSchema.safeParse({ ...request, ...patch }).success;
    expect(accepts({})).toBe(false);
    expect(accepts({ extraHostIds: [4] })).toBe(true);
    expect(accepts({ selectedNodeKeys: ['web'] })).toBe(true);
  });

  it('refuses colours that could inject CSS', () => {
    expect(UiBrandingConfigSchema.safeParse({ primaryColor: '#ffffff;}' }).success).toBe(false);
  });
});

describe('settings fallbacks', () => {
  it('builds the CMDB schema from older table settings until a schema is saved', () => {
    const legacy = resolveEffectiveCmdbSchema(
      ServiceNowConfigSchema.parse({ tables: { server: 'u_custom_server' } }),
    );
    expect(legacy.classes.map(({ sysClassName }) => sysClassName)).toContain('u_custom_server');

    const relation = {
      id: 'r',
      label: 'R',
      role: 'component_to_component',
      relationType: 'Uses::Used by',
    };
    const saved = resolveEffectiveCmdbSchema(
      ServiceNowConfigSchema.parse({ cmdbSchema: { relations: [relation] } }),
    );
    expect(saved.relations).toHaveLength(1);
    expect(saved.classes).toEqual([]);
  });

  it('uses the older owner field unless a specific one is set', () => {
    const config = NotificationConfigSchema.parse({
      ownerSnowField: 'managed_by',
      ownerSnowFieldBusinessService: 'u_owner',
    });
    expect(resolveNotificationOwnerFields(config)).toEqual({
      businessAppField: 'managed_by',
      businessServiceField: 'u_owner',
    });
  });
});

describe('CMDB classification', () => {
  const rule = {
    label: 'x',
    enabled: true,
    matchMode: 'exact',
    categoryFilter: [],
    showOnDiagram: true,
  } as const;
  const schemaOf = (...classes: object[]) =>
    resolveEffectiveCmdbSchema(ServiceNowConfigSchema.parse({ cmdbSchema: { classes } }));

  it('prefers a rule on the category or device type to a rule on the class', () => {
    const schema = schemaOf(
      { ...rule, id: 'a', sysClassName: 'cmdb_ci_netgear', kind: 'network_device' },
      {
        ...rule,
        id: 'b',
        sysClassName: 'cmdb_ci_netgear',
        kind: 'vpn',
        categoryFilter: ['Firewall'],
        showOnDiagram: false,
      },
    );
    const deviceType = extractDeviceType({
      device_type: { display_value: 'firewall', value: '3' },
    });
    expect(classifyCmdbItem('cmdb_ci_netgear', null, schema)).toMatchObject({
      kind: 'network_device',
    });
    for (const [category, device] of [
      ['Core Firewall', null],
      [null, deviceType],
    ] as const) {
      expect(classifyCmdbItem('cmdb_ci_netgear', category, schema, device)).toEqual({
        kind: 'vpn',
        showOnDiagram: false,
      });
    }
  });

  it('ignores disabled rules and falls back to a visible generic component', () => {
    const schema = schemaOf({
      ...rule,
      id: 'a',
      sysClassName: 'cmdb_ci_server',
      kind: 'server',
      enabled: false,
    });
    expect(classifyCmdbItem('cmdb_ci_server', null, schema)).toEqual({
      kind: 'generic_ci',
      showOnDiagram: true,
    });
  });

  it('extends a rule to derived classes only when it is asked to', () => {
    const schema = createDefaultCmdbSchema();
    expect(classifyCmdbItem('cmdb_ci_lb_service', null, schema).kind).toBe('load_balancer');
    expect(classifyCmdbItem('cmdb_ci_linux_server', null, schema).kind).toBe('generic_ci');
    const wider = schemaOf({
      ...rule,
      id: 'a',
      sysClassName: '_server',
      kind: 'server',
      matchMode: 'contains',
    });
    expect(classifyCmdbItem('cmdb_ci_linux_server', null, wider).kind).toBe('server');
  });

  it('keeps the older table settings aligned with the schema', () => {
    const config = ServiceNowConfigSchema.parse({
      cmdbSchema: { classes: [{ ...rule, id: 'a', sysClassName: 'u_server', kind: 'server' }] },
    });
    const synced = syncLegacyTablesFromSchema(config);
    expect(synced.tables.server).toBe('u_server');
    expect(synced.tables.relationships).toBe(config.tables.relationships);
  });

  it('filters by class or by kind, and accepts everything without a filter', () => {
    const item = { sysClassName: 'cmdb_ci_lb_service', kind: 'load_balancer' };
    expect(matchesClassFilterList(item, [])).toBe(true);
    expect(matchesClassFilterList(item, ['CMDB_CI_LB_SERVICE'])).toBe(true);
    expect(matchesClassFilterList(item, ['load_balancer'])).toBe(true);
    expect(matchesClassFilterList(item, ['server', ' '])).toBe(false);
  });
});
