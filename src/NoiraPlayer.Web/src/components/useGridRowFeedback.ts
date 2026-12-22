import { useLayoutEffect, type RefObject } from 'react';
import { gridColumns } from '../focus/domLayout';
import { gridLaneRange } from '../focus/regionNavigation';
import { useOwnerReader } from '../focus/spatialOwner';

// Presentation only. A rail already groups its children for CSS. Flat poster
// grids need a marker on each sibling sharing the current owner's line.
export function useGridRowFeedback(shell: RefObject<HTMLElement | null>) {
  const { ownerNode: spatialOwner, observeOwner } = useOwnerReader();
  useLayoutEffect(() => {
    const root = shell.current;
    if (!root?.closest('[data-device="xbox"]')) return;

    let grid: HTMLElement | null = null;
    let marked = new Set<Element>();
    const refresh = () => update(spatialOwner());
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refresh);
    const membership = new MutationObserver(refresh);

    function update(owner: HTMLElement | null) {
      const item = owner && root?.contains(owner) ? owner.closest('.library-page__item') : null;
      const next = item?.parentElement ?? null;
      if (grid !== next) {
        resize?.disconnect();
        membership.disconnect();
        grid = next;
        if (grid) {
          resize?.observe(grid);
          membership.observe(grid, { childList: true });
        }
      }
      if (!grid && !marked.size) return;
      const row = siblingsInRow(grid, item);
      for (const cell of marked) if (!row.has(cell)) cell.removeAttribute('data-active-row');
      for (const cell of row) if (!marked.has(cell)) cell.setAttribute('data-active-row', '');
      marked = row;
    }

    const unsubscribe = observeOwner(update);
    refresh();
    return () => {
      unsubscribe();
      update(null);
    };
  }, [shell, spatialOwner, observeOwner]);
}

function siblingsInRow(grid: HTMLElement | null, item: Element | null) {
  const cells = new Set<Element>();
  if (!grid || !item) return cells;
  const index = Array.prototype.indexOf.call(grid.children, item);
  const range = gridLaneRange(index, gridColumns(grid), grid.childElementCount);
  if (range) {
    for (let i = range.start; i < range.end; i++) cells.add(grid.children[i]);
  }
  return cells;
}
