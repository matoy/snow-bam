import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import type { CmdbClassRule, CmdbItemKind } from '@snow-bam/shared';
import { ITEM_KINDS } from './constants';
import { TagListInput } from './TagListInput';

interface ClassRulesTableProps {
  classes: CmdbClassRule[];
  onUpdate: (id: string, patch: Partial<CmdbClassRule>) => void;
  onAdd: () => void;
  onDelete: (id: string) => void;
}

export function ClassRulesTable({ classes, onUpdate, onAdd, onDelete }: ClassRulesTableProps) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-xs font-semibold">{t('admin.cmdbClassesTitle')}</h4>
        <button
          type="button"
          onClick={onAdd}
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
            {classes.map((cls) => (
              <tr key={cls.id}>
                <td className="px-2 py-1.5">
                  <input
                    type="checkbox"
                    checked={cls.enabled}
                    onChange={(e) => onUpdate(cls.id, { enabled: e.target.checked })}
                    aria-label={t('cmdbSchema.enableItem', { name: cls.label })}
                  />
                </td>
                <td className="px-2 py-1.5">
                  <input
                    type="text"
                    aria-label={`${t('cmdbSchema.label')} ${cls.label}`}
                    value={cls.label}
                    onChange={(e) => onUpdate(cls.id, { label: e.target.value })}
                    className="input-field py-1 px-1.5 text-[11px] w-36"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <input
                    type="text"
                    aria-label={`${t('cmdbSchema.classTable')} ${cls.label}`}
                    value={cls.sysClassName}
                    onChange={(e) => onUpdate(cls.id, { sysClassName: e.target.value })}
                    className="input-field py-1 px-1.5 text-[11px] font-mono w-40"
                  />
                </td>
                <td className="px-2 py-1.5">
                  <select
                    aria-label={`${t('cmdbSchema.match')} ${cls.label}`}
                    value={cls.matchMode}
                    onChange={(e) =>
                      onUpdate(cls.id, {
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
                    onChange={(e) => onUpdate(cls.id, { kind: e.target.value as CmdbItemKind })}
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
                    onChange={(next) => onUpdate(cls.id, { categoryFilter: next })}
                    placeholder={t('admin.cmdbTagPlaceholder')}
                  />
                </td>
                <td className="px-2 py-1.5 text-center">
                  <input
                    type="checkbox"
                    checked={cls.showOnDiagram}
                    onChange={(e) => onUpdate(cls.id, { showOnDiagram: e.target.checked })}
                    aria-label={t('cmdbSchema.showItemOnDiagram', { name: cls.label })}
                  />
                </td>
                <td className="px-2 py-1.5 text-right">
                  <button
                    type="button"
                    onClick={() => onDelete(cls.id)}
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
  );
}
