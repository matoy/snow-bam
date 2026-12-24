import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { CmdbRelationDirection, CmdbRelationRole, CmdbRelationRule } from '@snow-bam/shared';
import { RELATION_DIRECTIONS, RELATION_ROLES } from './constants';
import { TagListInput } from './TagListInput';

interface RelationRulesListProps {
  relations: CmdbRelationRule[];
  onUpdate: (id: string, patch: Partial<CmdbRelationRule>) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
}

export function RelationRulesList({
  relations,
  onUpdate,
  onAdd,
  onDelete,
}: RelationRulesListProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold">{t('admin.cmdbRelationsTitle')}</h4>
        <button
          type="button"
          onClick={onAdd}
          className="btn-secondary text-[11px] py-1 px-2.5 inline-flex items-center gap-1 cursor-pointer"
        >
          <Plus size={12} />
          {t('admin.cmdbAddRelation')}
        </button>
      </div>
      <div className="border border-[var(--border-color)] rounded-lg divide-y divide-[var(--border-color)]">
        {relations.map((rel) => (
          <div key={rel.id} className="p-2.5 space-y-2 text-[11px]">
            {/* Row 1: Enable toggle, core rule definition, delete */}
            <div className="flex items-end gap-2">
              <div className="pb-1.5 shrink-0">
                <input
                  type="checkbox"
                  checked={rel.enabled}
                  onChange={(e) => onUpdate(rel.id, { enabled: e.target.checked })}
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
                    onChange={(e) => onUpdate(rel.id, { label: e.target.value })}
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
                    onChange={(e) => onUpdate(rel.id, { role: e.target.value as CmdbRelationRole })}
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
                    onChange={(e) => onUpdate(rel.id, { relationType: e.target.value })}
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
                      onUpdate(rel.id, {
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
                  onClick={() => onDelete(rel.id)}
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
                  onChange={(next) => onUpdate(rel.id, { fromClasses: next })}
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
                  onChange={(next) => onUpdate(rel.id, { toClasses: next })}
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
                    onChange={(e) => onUpdate(rel.id, { edgeLabel: e.target.value })}
                    placeholder={t('cmdbSchema.edgeLabel')}
                    className="input-field py-1 px-1.5 text-[11px] min-w-0 flex-1"
                  />
                  <select
                    aria-label={t('canvas.edgeStyle')}
                    value={rel.edgeStyle}
                    onChange={(e) =>
                      onUpdate(rel.id, {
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
  );
}
