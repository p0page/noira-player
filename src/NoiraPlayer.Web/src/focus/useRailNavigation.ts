import { useOwnerChange } from './spatialOwner';
import { currentGuideKey, measureRails } from './domLayout';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useFocusNavigationPolicy, useNoiraFocusRegistry } from './FocusProvider';
import { isDirection, move, nearest, type Crossing } from './regionNavigation';

export function useRailNavigation() {
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const previous = useRef<Crossing | undefined>(undefined);
  const [preferredRowTargets, setTargets] = useState<Record<string, string>>({});

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const edge = previous.current;
    previous.current = undefined;
    if (!isDirection(event.key) || !(event.target instanceof HTMLElement) || event.defaultPrevented ||
        event.altKey || event.ctrlKey || event.metaKey || policy.isPaused()) return;
    const key = event.target.dataset.focusKey;
    if (!key || !event.target.closest('[data-focus-track]')) return;
    const above = currentGuideKey(event.currentTarget);
    const result = move(measureRails(event.currentTarget), key, event.key, { above, previous: edge });
    event.preventDefault();
    event.stopPropagation();
    if (result.target !== key) {
      previous.current = result.crossing;
      registry.requestMoveFocus(result.target);
    }
  }

  const root = useRef<HTMLElement>(null);
  useOwnerChange(node => {
    const key = node.dataset.focusKey;
    if (previous.current?.to !== key) previous.current = undefined;
    if (!root.current?.contains(node)) return;
    const rows = measureRails(root.current);
    const cell = rows.flatMap(r => r.cells).find(c => c.key === key);
    if (!cell) return;
    const targets: Record<string, string> = {};
    for (const row of rows) {
      const target = nearest(row, cell.center);
      if (target) targets[row.id] = target;
    }
    setTargets(targets);
  });
  return {
    rootProps: { onKeyDownCapture: onKeyDown, ref: root },
    preferredRowTargets,
  };
}
