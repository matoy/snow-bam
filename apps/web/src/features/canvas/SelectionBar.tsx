import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RedundancyGroup } from '@snow-bam/shared';

interface SelectionBarProps {
  count: number;
  pools: RedundancyGroup[];
  onAssignPool: (poolId: string | null) => void;
  onClear: () => void;
}

export function SelectionBar({ count, pools, onAssignPool, onClear }: SelectionBarProps) {
  const { t } = useTranslation();
  const [poolId, setPoolId] = useState('');

  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 surface-card shadow-xl px-4 py-2 flex flex-wrap items-center gap-3 text-xs">
      <span className="font-semibold">{t('canvas.multiSelected', { count: count })}</span>
      {pools.length > 0 && (
        <div className="flex items-center gap-1.5">
          <select
            value={poolId}
            onChange={(e) => setPoolId(e.target.value)}
            aria-label={t('canvas.bulkAssignPool')}
            className="input-field py-1 px-2 text-xs"
          >
            <option value="">{t('canvas.noGroup')}</option>
            {pools.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => onAssignPool(poolId || null)}
            className="btn-primary py-1 px-2.5 text-xs cursor-pointer"
          >
            {t('canvas.bulkAssignPool')}
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={onClear}
        className="btn-secondary py-1 px-2.5 text-xs cursor-pointer"
      >
        {t('common.cancel')}
      </button>
    </div>
  );
}
