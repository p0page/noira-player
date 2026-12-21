import { useLayoutEffect, useRef } from 'react';
import type { BrowseRoute, FocusTarget } from '../navigation/routes';
import { resolveSection } from './entryPolicy';
import { browseTab, type BrowseTab } from './globalInputPolicy';
import { useOwnerChange } from './spatialOwner';
import { captureViewport, restoreViewport } from './focusViewport';

interface Visit {
  stack: readonly BrowseRoute[];
  target: FocusTarget;
  sections: string[];
  viewport?: ReturnType<typeof captureViewport>;
}

// Only the mounted tab owns controls. Remember stable identities and geometry,
// never DOM nodes, transient layers, or a second copy of the catalog.
export function useTabHistory(stack: readonly BrowseRoute[]) {
  const visits = useRef(new Map<BrowseTab, Visit>()).current;
  const tab = browseTab(stack.at(-1)?.kind);
  useOwnerChange(node => {
    if (!tab || !node.closest('[data-focus-shell] main') || node.closest('[role=dialog]')) return;
    const scopeKey = node.closest<HTMLElement>('[data-focus-scope]')?.dataset.focusScope;
    const focusKey = node.dataset.focusKey;
    if (!scopeKey || !focusKey) return;
    visits.set(tab, { stack, target: { scopeKey, focusKey }, sections: [] });
  });

  useLayoutEffect(() => {
    if (!tab) return;
    const visit = visits.get(tab);
    const route = stack.at(-1);
    const previous = visit?.stack.at(-1);
    if (previous?.kind !== route?.kind || (route?.kind === 'library' &&
        previous?.kind === 'library' && previous.libraryId !== route.libraryId)) {
      visits.delete(tab);
      return;
    }
    return restoreViewport(visit?.viewport);
  }, [stack, tab, visits]);

  function leave(sections: readonly FocusTarget[]) {
    const visit = tab && visits.get(tab);
    if (!visit) return;
    visit.sections = sections.map(section => section.scopeKey);
    visit.viewport = captureViewport();
  }

  function destination(next: BrowseTab, available: readonly FocusTarget[]) {
    const visit = visits.get(next);
    const route = visit?.stack.at(-1);
    if (route?.kind === 'library' || next === 'favorites') return visit;
    const target = resolveSection(visit?.target ?? null, visit?.sections ?? [], available);
    return target ? { target, stack: undefined } : undefined;
  }

  return { leave, destination, clear: () => visits.clear() };
}
