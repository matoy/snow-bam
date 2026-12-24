import { useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  CmdbItemKindSchema,
  createDefaultCmdbSchema,
  resolveEffectiveCmdbSchema,
  type CmdbClassRule,
  type CmdbItemKind,
  type CmdbRelationDirection,
  type CmdbRelationRole,
  type CmdbRelationRule,
  type CmdbSchemaConfig,
  type ServiceNowConfig,
} from '@snow-bam/shared';

interface Props {
  snow: ServiceNowConfig;
  onChange: (next: ServiceNowConfig) => void;
}

const ITEM_KINDS: CmdbItemKind[] = CmdbItemKindSchema.options.filter((k) => k !== 'external');

const RELATION_ROLES: Array<{ value: CmdbRelationRole; label: string }> = [
  { value: 'app_to_environment', label: 'App → Environment' },
  { value: 'environment_to_component', label: 'Environment → Component' },
  { value: 'component_to_component', label: 'Component ↔ Component' },
  { value: 'data_interface', label: 'App ↔ Data Interface' },
];

const RELATION_DIRECTIONS: Array<{ value: CmdbRelationDirection; label: string }> = [
  { value: 'parent_to_child', label: 'Parent → Child' },
  { value: 'child_to_parent', label: 'Child → Parent' },
  { value: 'both', label: 'Both' },
];

interface TagListInputProps {
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  mono?: boolean;
  className?: string;
  label: string;
}

/**
 * Chip-based list editor so operators can add/remove comma-separated values smoothly
 * without cursor or delimiter glitches while editing.
 */
function TagListInput({
  value,
  onChange,
  placeholder,
  mono = false,
  className = '',
  label,
}: TagListInputProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState('');

  const commitDraft = (raw: string) => {
    const tokens = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const existingLower = new Set(value.map((v) => v.toLowerCase()));
    const next = [...value];
    for (const tok of tokens) {
      if (!existingLower.has(tok.toLowerCase())) {
        existingLower.add(tok.toLowerCase());
        next.push(tok);
      }
    }
    if (next.length !== value.length) onChange(next);
    setDraft('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      commitDraft(draft);
    } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-1 min-h-[28px] px-1.5 py-1 rounded border border-[var(--border-color)] bg-[var(--bg-surface)] focus-within:ring-1 focus-within:ring-[var(--accent)] ${className}`}
    >
      {value.map((tag, idx) => (
        <span
          key={`${tag}-${idx}`}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] text-[10px] leading-tight max-w-full ${mono ? 'font-mono' : 'font-medium'}`}
        >
          <span className="truncate max-w-[140px]" title={tag}>
            {tag}
          </span>
          <button
            type="button"
            onClick={() => onChange(value.filter((_, i) => i !== idx))}
            className="hover:text-red-600 cursor-pointer shrink-0"
            aria-label={t('common.removeItem', { name: tag })}
          >
            <X size={10} />
          </button>
        </span>
      ))}
      <input
        type="text"
        aria-label={label}
        value={draft}
        onChange={(e) => {
          const val = e.target.value;
          if (val.includes(',')) {
            commitDraft(val);
          } else {
            setDraft(val);
          }
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => commitDraft(draft)}
        placeholder={value.length === 0 ? placeholder : ''}
        className={`flex-1 min-w-[70px] bg-transparent outline-none text-[11px] px-0.5 ${mono ? 'font-mono' : ''}`}
      />
    </div>
  );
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

      {/* CMDB Classes Table */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold">{t('admin.cmdbClassesTitle')}</h4>
          <button
            type="button"
            onClick={addClassRule}
            className="btn-secondary text-[11px] py-1 px-2.5 inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus size={12} />
            {t('admin.cmdbAddClass')}
          </button>
        </div>
        <p className="text-[11px] text-[var(--text-secondary)]">{t('admin.cmdbHaPoolKindHint')}</p>
        <div className="overflow-x-auto border border-[var(--border-color)] rounded-lg">
          <table className="w-full text-[11px] text-left">
            <thead className="bg-[var(--bg-subtle)] text-[var(--text-secondary)] uppercase">
              <tr>
                <th className="px-2 py-1.5">{t('cmdbSchema.colOn')}</th>
                <th className="px-2 py-1.5">{t('cmdbSchema.label')}</th>
                <th className="px-2 py-1.5">{t('cmdbSchema.classTable')}</th>
                <th className="px-2 py-1.5">{t('cmdbSchema.match')}</th>
                <th className="px-2 py-1.5">{t('cmdbSchema.kind')}</th>
                <th className="px-2 py-1.5">{t('cmdbSchema.categoryDeviceType')}</th>
                <th className="px-2 py-1.5">{t('cmdbSchema.diagram')}</th>
                <th className="px-2 py-1.5 text-right" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-color)]">
              {schema.classes.map((cls) => (
                <tr key={cls.id}>
                  <td className="px-2 py-1.5">
                    <input
                      type="checkbox"
                      checked={cls.enabled}
                      onChange={(e) => updateClassRule(cls.id, { enabled: e.target.checked })}
                      aria-label={t('cmdbSchema.enableItem', { name: cls.label })}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      aria-label={`${t('cmdbSchema.label')} ${cls.label}`}
                      value={cls.label}
                      onChange={(e) => updateClassRule(cls.id, { label: e.target.value })}
                      className="input-field py-1 px-1.5 text-[11px] w-36"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      type="text"
                      aria-label={`${t('cmdbSchema.classTable')} ${cls.label}`}
                      value={cls.sysClassName}
                      onChange={(e) => updateClassRule(cls.id, { sysClassName: e.target.value })}
                      className="input-field py-1 px-1.5 text-[11px] font-mono w-40"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      aria-label={`${t('cmdbSchema.match')} ${cls.label}`}
                      value={cls.matchMode}
                      onChange={(e) =>
                        updateClassRule(cls.id, {
                          matchMode: e.target.value as 'exact' | 'contains',
                        })
                      }
                      className="input-field py-1 px-1.5 text-[11px]"
                    >
                      <option value="exact">{t('cmdbSchema.exact')}</option>
                      <option value="contains">{t('cmdbSchema.contains')}</option>
                    </select>
                  </td>
                  <td className="px-2 py-1.5">
                    <select
                      aria-label={`${t('cmdbSchema.kind')} ${cls.label}`}
                      value={cls.kind}
                      onChange={(e) =>
                        updateClassRule(cls.id, { kind: e.target.value as CmdbItemKind })
                      }
                      className="input-field py-1 px-1.5 text-[11px]"
                    >
                      {ITEM_KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-1.5 min-w-[200px]">
                    <TagListInput
                      label={`${t('cmdbSchema.categoryDeviceType')} ${cls.label}`}
                      value={cls.categoryFilter}
                      onChange={(next) => updateClassRule(cls.id, { categoryFilter: next })}
                      placeholder={t('admin.cmdbTagPlaceholder')}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-center">
                    <input
                      type="checkbox"
                      checked={cls.showOnDiagram}
                      onChange={(e) => updateClassRule(cls.id, { showOnDiagram: e.target.checked })}
                      aria-label={t('cmdbSchema.showItemOnDiagram', { name: cls.label })}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      onClick={() => deleteClassRule(cls.id)}
                      className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                      aria-label={t('common.delete')}
                    >
                      <Trash2 size={12} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* CMDB Relations Table */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold">{t('admin.cmdbRelationsTitle')}</h4>
          <button
            type="button"
            onClick={addRelationRule}
            className="btn-secondary text-[11px] py-1 px-2.5 inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus size={12} />
            {t('admin.cmdbAddRelation')}
          </button>
        </div>
        <div className="border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)]">
          {schema.relations.map((rel) => (
            <div key={rel.id} className="p-2.5 space-y-2 text-[11px]">
              {/* Row 1: Enable toggle, core rule definition, delete */}
              <div className="flex items-end gap-2">
                <div className="pb-1.5 shrink-0">
                  <input
                    type="checkbox"
                    checked={rel.enabled}
                    onChange={(e) => updateRelationRule(rel.id, { enabled: e.target.checked })}
                    aria-label={t('cmdbSchema.enableItem', { name: rel.label })}
                  />
                </div>
                <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2 items-end">
                  <div className="lg:col-span-3 min-w-0">
                    <label
                      className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5"
                      htmlFor={`cmdb-schema-editor-label-${rel.id}`}
                    >
                      {t('cmdbSchema.label')}
                    </label>
                    <input
                      id={`cmdb-schema-editor-label-${rel.id}`}
                      type="text"
                      value={rel.label}
                      onChange={(e) => updateRelationRule(rel.id, { label: e.target.value })}
                      className="input-field py-1 px-1.5 text-[11px] w-full"
                    />
                  </div>
                  <div className="lg:col-span-3 min-w-0">
                    <label
                      className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5"
                      htmlFor={`cmdb-schema-editor-role-${rel.id}`}
                    >
                      {t('cmdbSchema.role')}
                    </label>
                    <select
                      id={`cmdb-schema-editor-role-${rel.id}`}
                      value={rel.role}
                      onChange={(e) =>
                        updateRelationRule(rel.id, { role: e.target.value as CmdbRelationRole })
                      }
                      className="input-field py-1 px-1.5 text-[11px] w-full"
                    >
                      {RELATION_ROLES.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="lg:col-span-4 min-w-0">
                    <label
                      className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5"
                      htmlFor={`cmdb-schema-editor-relationType-${rel.id}`}
                    >
                      {t('cmdbSchema.relationType')}
                    </label>
                    <input
                      id={`cmdb-schema-editor-relationType-${rel.id}`}
                      type="text"
                      value={rel.relationType}
                      onChange={(e) => updateRelationRule(rel.id, { relationType: e.target.value })}
                      className="input-field py-1 px-1.5 text-[11px] font-mono w-full"
                    />
                  </div>
                  <div className="lg:col-span-2 min-w-0">
                    <label
                      className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5"
                      htmlFor={`cmdb-schema-editor-direction-${rel.id}`}
                    >
                      {t('common.direction')}
                    </label>
                    <select
                      id={`cmdb-schema-editor-direction-${rel.id}`}
                      value={rel.direction}
                      onChange={(e) =>
                        updateRelationRule(rel.id, {
                          direction: e.target.value as CmdbRelationDirection,
                        })
                      }
                      className="input-field py-1 px-1.5 text-[11px] w-full"
                    >
                      {RELATION_DIRECTIONS.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="pb-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => deleteRelationRule(rel.id)}
                    className="p-1 rounded text-[var(--text-secondary)] hover:bg-[var(--status-critical-bg)] hover:text-[var(--status-critical)] cursor-pointer"
                    aria-label={t('common.delete')}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              {/* Row 2: Class filters & edge display */}
              <div className="pl-5 grid grid-cols-1 md:grid-cols-12 gap-2 items-start">
                <div className="md:col-span-4 min-w-0">
                  <span className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5">
                    {t('cmdbSchema.fromClasses')}
                  </span>
                  <TagListInput
                    label={t('cmdbSchema.fromClasses')}
                    value={rel.fromClasses}
                    onChange={(next) => updateRelationRule(rel.id, { fromClasses: next })}
                    placeholder={t('common.any')}
                    mono
                  />
                </div>
                <div className="md:col-span-5 min-w-0">
                  <span className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5">
                    {t('cmdbSchema.toClasses')}
                  </span>
                  <TagListInput
                    label={t('cmdbSchema.toClasses')}
                    value={rel.toClasses}
                    onChange={(next) => updateRelationRule(rel.id, { toClasses: next })}
                    placeholder={t('common.any')}
                    mono
                  />
                </div>
                <div className="md:col-span-3 min-w-0">
                  <label
                    className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-0.5"
                    htmlFor={`cmdb-schema-editor-edge-${rel.id}`}
                  >
                    {t('cmdbSchema.edge')}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      id={`cmdb-schema-editor-edge-${rel.id}`}
                      type="text"
                      value={rel.edgeLabel}
                      onChange={(e) => updateRelationRule(rel.id, { edgeLabel: e.target.value })}
                      placeholder={t('cmdbSchema.edgeLabel')}
                      className="input-field py-1 px-1.5 text-[11px] min-w-0 flex-1"
                    />
                    <select
                      aria-label={t('canvas.edgeStyle')}
                      value={rel.edgeStyle}
                      onChange={(e) =>
                        updateRelationRule(rel.id, {
                          edgeStyle: e.target.value as 'solid' | 'dashed',
                        })
                      }
                      className="input-field py-1 px-1.5 text-[11px] shrink-0"
                    >
                      <option value="solid">{t('common.solid')}</option>
                      <option value="dashed">{t('common.dashed')}</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
