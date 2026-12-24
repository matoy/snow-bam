import { useCallback, useMemo, useState } from 'react';

type SelectionKind = 'node' | 'annotation' | 'group' | 'edge';

export interface CanvasSelection {
  idOf: (kind: SelectionKind) => string | null;
  select: (kind: SelectionKind, id: string) => void;
  /** Without a kind, clears any selection. */
  clear: (kind?: SelectionKind, id?: string) => void;
}

/** One element at most is inspected at a time, whatever its kind. */
export function useCanvasSelection(): CanvasSelection {
  const [selected, setSelected] = useState<{ kind: SelectionKind; id: string } | null>(null);

  const select = useCallback((kind: SelectionKind, id: string) => setSelected({ kind, id }), []);
  const clear = useCallback(
    (kind?: SelectionKind, id?: string) =>
      setSelected((current) =>
        (kind && current?.kind !== kind) || (id && current?.id !== id) ? current : null,
      ),
    [],
  );

  return useMemo(
    () => ({
      idOf: (kind) => (selected?.kind === kind ? selected.id : null),
      select,
      clear,
    }),
    [selected, select, clear],
  );
}
