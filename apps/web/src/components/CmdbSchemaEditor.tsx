import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';
import {
  createDefaultCmdbSchema,
  resolveEffectiveCmdbSchema,
  type CmdbClassRule,
  type CmdbRelationRole,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type ServiceNowConfig,
} from '@snow-bam/shared';
import { ClassRulesTable } from './cmdb-schema-editor/ClassRulesTable';
import { RELATION_ROLES } from './cmdb-schema-editor/constants';
import { RelationRulesList } from './cmdb-schema-editor/RelationRulesList';

interface Props {
  snow: ServiceNowConfig;
  onChange: (next: ServiceNowConfig) => void;
}
export function CmdbSchemaEditor({ snow, onChange }: Props) {
  const { t } = useTranslation();
  const schema = resolveEffectiveCmdbSchema(snow);

  const updateSchema = (nextSchema: CmdbSchemaConfig) => {
    onChange({ ...snow, cmdbSchema: nextSchema });
  };

  const updateClassRule = (id: string, patch: Partial<CmdbClassRule>) => {
    updateSchema({
      ...schema,
      classes: schema.classes.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const addClassRule = () => {
    const newRule: CmdbClassRule = {
      id: `cls-${crypto.randomUUID().slice(0, 8)}`,
      sysClassName: 'cmdb_ci_custom',
      label: 'New CMDB Class',
      kind: 'generic_ci',
      matchMode: 'exact',
      categoryFilter: [],
      showOnDiagram: true,
      enabled: true,
    };
    updateSchema({ ...schema, classes: [...schema.classes, newRule] });
  };

  const deleteClassRule = (id: string) => {
    updateSchema({ ...schema, classes: schema.classes.filter((c) => c.id !== id) });
  };

  const updateRelationRule = (id: string, patch: Partial<CmdbRelationRule>) => {
    updateSchema({
      ...schema,
      relations: schema.relations.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const addRelationRule = () => {
    const newRule: CmdbRelationRule = {
      id: `rel-${crypto.randomUUID().slice(0, 8)}`,
      label: 'New Relation Rule',
      role: 'component_to_component',
      relationType: 'Depends on::Used by',
      direction: 'parent_to_child',
      fromClasses: [],
      toClasses: [],
      edgeLabel: '',
      edgeStyle: 'solid',
      enabled: true,
    };
    updateSchema({ ...schema, relations: [...schema.relations, newRule] });
  };

  const deleteRelationRule = (id: string) => {
    updateSchema({ ...schema, relations: schema.relations.filter((r) => r.id !== id) });
  };

  const resetToDefaults = () => {
    const defaultTables = {
      businessApp: 'cmdb_ci_business_app',
      businessService: 'cmdb_ci_service',
      server: 'cmdb_ci_server',
      database: 'cmdb_ci_database',
      cloudResource: 'cmdb_ci_cmp_resource',
      networkDevice: 'cmdb_ci_netgear',
      dataInterface: 'u_cmdb_ci_data_interface',
      genericCi: 'cmdb_ci',
      relationships: 'cmdb_rel_ci',
      changeRequest: 'change_request',
    };
    const defaultRelations = {
      appToService: 'Instantiates::Instance of',
      serviceToInfra: 'Depends on::Used by',
      dbToServer: 'Hosted on::Hosts',
      stackToSwitch: 'Members::Member of',
      appDataInterface: 'Receives data from::Sends data to',
    };
    onChange({
      ...snow,
      tables: defaultTables,
      relations: defaultRelations,
      vpnCategories: ['VPN-P2S', 'VPN-S2S'],
      cmdbSchema: createDefaultCmdbSchema(defaultTables, defaultRelations, ['VPN-P2S', 'VPN-S2S']),
    });
  };

  const enabledByRole = (role: CmdbRelationRole) =>
    schema.relations.filter((r) => r.enabled && r.role === role);

  return (
    <div className="md:col-span-2 border-t border-[var(--border-color)] pt-5 mt-2 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{t('admin.cmdbSchemaTitle')}</h3>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            {t('admin.cmdbSchemaSubtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={resetToDefaults}
          className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw size={13} />
          {t('admin.cmdbResetDefault')}
        </button>
      </div>

      {/* Relationships, Change Request Tables & Max Traversal Depth */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-start">
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="cmdb-schema-editor-relationshipsTable"
          >
            {t('cmdbSchema.relationshipsTable')}
          </label>
          <input
            id="cmdb-schema-editor-relationshipsTable"
            type="text"
            value={snow.tables.relationships}
            onChange={(e) =>
              onChange({ ...snow, tables: { ...snow.tables, relationships: e.target.value } })
            }
            className="input-field w-full text-xs font-mono"
          />
        </div>
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="cmdb-schema-editor-changeTable"
          >
            {t('cmdbSchema.changeTable')}
          </label>
          <input
            id="cmdb-schema-editor-changeTable"
            type="text"
            value={snow.tables.changeRequest}
            onChange={(e) =>
              onChange({ ...snow, tables: { ...snow.tables, changeRequest: e.target.value } })
            }
            className="input-field w-full text-xs font-mono"
          />
        </div>
        <div>
          <label
            className="block text-[11px] text-[var(--text-secondary)] mb-1"
            htmlFor="cmdb-schema-editor-cmdbMaxDepth"
          >
            {t('admin.cmdbMaxDepth')}
          </label>
          <input
            id="cmdb-schema-editor-cmdbMaxDepth"
            type="number"
            min={1}
            max={5}
            value={schema.maxTraversalDepth}
            onChange={(e) =>
              updateSchema({
                ...schema,
                maxTraversalDepth: Math.min(5, Math.max(1, Number(e.target.value) || 5)),
              })
            }
            className="input-field w-full text-xs"
          />
          <p className="text-[10px] text-[var(--text-secondary)] mt-1 leading-snug">
            {t('admin.cmdbMaxDepthHint')}
          </p>
        </div>
      </div>

      {/* Schema Flow Summary */}
      <div className="bg-[var(--bg-subtle)] rounded-lg p-3 space-y-2 text-[11px]">
        <div className="font-semibold text-[var(--text-secondary)] uppercase tracking-wide">
          {t('admin.cmdbFlowSummary')}
        </div>
        <div className="flex flex-wrap gap-2">
          {RELATION_ROLES.map((role) => {
            const items = enabledByRole(role.value);
            return (
              <div
                key={role.value}
                className="px-2 py-1 rounded bg-[var(--bg-surface)] border border-[var(--border-color)] flex items-center gap-1.5"
              >
                <span className="font-semibold">{role.label}:</span>
                <span className="text-[var(--text-secondary)]">
                  {items.length > 0 ? items.map((r) => r.label || r.relationType).join(', ') : '—'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <ClassRulesTable
        classes={schema.classes}
        onUpdate={updateClassRule}
        onAdd={addClassRule}
        onDelete={deleteClassRule}
      />

      <RelationRulesList
        relations={schema.relations}
        onUpdate={updateRelationRule}
        onAdd={addRelationRule}
        onDelete={deleteRelationRule}
      />
    </div>
  );
}
