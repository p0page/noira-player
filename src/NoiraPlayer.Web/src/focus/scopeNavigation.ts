import { currentGuideKey, gridColumns, measureRails } from './domLayout';
import { actionLanes, exitTarget, gridLanes, move, panelLanes, regionFor, type Crossing } from './regionNavigation';
import type { Scope } from './focusRuntime';

export function navigate(scope: Scope, key: string, direction: Crossing['direction'],
  previous: Crossing | undefined, resolveScope: (id: string) => string | null) {
  const { root, scopeKey, lanes, orderedKeys } = scope;
  const type = regionFor(scopeKey)?.type;
  if (!root) return { target: key };
  if (type === 'rail') {
    return move(measureRails(root.closest('main') ?? root), key, direction,
      { previous, above: currentGuideKey(root) });
  }

  const enabled = scope.getEnabledKeys();
  const layout = lanes?.map(lane => ({
    ...lane, cells: lane.cells.filter(cell => enabled.includes(cell.key)),
  })) ?? scopeLanes(type ?? 'single', root, scopeKey, orderedKeys, enabled);
  // No geometry is not evidence that we reached an edge.
  if (!layout.length) return { target: key };
  const result = move(layout, key, direction, { previous: type === 'form' ? undefined : previous });
  if (result.target !== key) return result;
  const exit = exitTarget(scopeKey, direction, id => id === '$guide'
    ? currentGuideKey(root) ?? resolveScope('home-guide') : resolveScope(id));
  return { target: exit ?? key };
}

function scopeLanes(type: string, root: HTMLElement, id: string, keys: readonly string[], enabled: readonly string[]) {
  if (type === 'modal') return panelLanes(enabled, gridColumns(root) || 1);
  if (type === 'actions') {
    const controls = Array.from(root.querySelectorAll<HTMLElement>('[data-focus-key]'))
      .filter(node => enabled.includes(node.dataset.focusKey!))
      .map(node => {
        const rect = node.getBoundingClientRect();
        return { key: node.dataset.focusKey!, x: rect.left + rect.width/2, y: rect.top + rect.height/2, height: rect.height };
      });
    return actionLanes(controls.filter(c => c.height > 0));
  }
  if (type === 'grid') {
    return gridLanes(id, keys, gridColumns(root), enabled);
  }
  return gridLanes(id, keys, keys.length, enabled);
}
