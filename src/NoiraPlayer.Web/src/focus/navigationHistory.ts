import { useLayoutEffect, useRef, useState } from 'react';
import type { BrowseRoute, FocusTarget } from '../navigation/routes';
import { resolveSection } from './entryPolicy';
import { browseTab, type BrowseTab } from '../navigation/browseTabs';
import { useOwnerChange } from './spatialOwner';
import { useNoiraFocusRegistry } from './FocusProvider';
import { captureViewport, restoreViewport } from './focusViewport';

type Stack = readonly BrowseRoute[];
type Snapshot = ReturnType<typeof captureViewport>;
interface Navigation {
  stack: Stack;
  parents: readonly (Snapshot | undefined)[];
  viewport?: Snapshot;
}

interface Visit extends Navigation {
  target: FocusTarget;
  sections: string[];
}

// Only the active tab owns controls. Remember stable identities and geometry,
// never DOM nodes, transient layers, or a second copy of the catalog.
export function useNavigationHistory() {
  const [navigation, commit] = useState<Navigation>({ stack: [{ kind: 'home' }], parents: [] });
  const { stack, parents, viewport } = navigation;
  const visits = useRef(new Map<BrowseTab, Visit>()).current;
  const tab = browseTab(stack.at(-1)?.kind);
  const runtime = useNoiraFocusRegistry();
  useOwnerChange(node => {
    if (!tab || !node.closest('[data-focus-shell] main') || node.closest('[role=dialog]')) return;
    const scopeKey = node.closest<HTMLElement>('[data-focus-scope]')?.dataset.focusScope;
    const focusKey = node.dataset.focusKey;
    if (!scopeKey || !focusKey) return;
    visits.set(tab, { stack, parents, target: { scopeKey, focusKey }, sections: [] });
  });

  useLayoutEffect(() => {
    // A replaced/removed library must not be resurrected by a later shoulder press.
    if (tab) {
      const previous = visits.get(tab)?.stack.at(-1);
      const current = stack.at(-1);
      if (previous?.kind !== current?.kind || (previous?.kind === 'library' &&
          current?.kind === 'library' && previous.libraryId !== current.libraryId)) visits.delete(tab);
    }
    return restoreViewport(viewport, runtime);
  }, [stack, tab, viewport, runtime, visits]);

  // Only committed pushes add a return point. Replacing the top (episode,
  // cast work, library change) leaves its caller's snapshot intact.
  function forward(next: Stack) {
    if (next === stack) return;
    commit({ stack: next, parents: next.length > stack.length ? [...parents, captureViewport(runtime)] : parents });
  }

  function back(next: Stack) {
    if (next === stack) return;
    // Only synthetic tab roots lack a push; their Home ancestor is shared.
    const saved = parents.at(-1) ?? (next.length === 1 ? visits.get('home')?.viewport : undefined);
    commit({ stack: next, parents: parents.slice(0, -1), viewport: saved });
  }

  function leave(sections: readonly FocusTarget[]) {
    const visit = tab && visits.get(tab);
    if (!visit || visit.stack !== stack) return;
    visit.sections = sections.map(section => section.scopeKey);
    visit.viewport = captureViewport(runtime);
  }

  function destination(next: BrowseTab, available: readonly FocusTarget[]) {
    const visit = visits.get(next);
    const route = visit?.stack.at(-1);
    if (route?.kind === 'library') return visit;
    const target = next === 'favorites' ? visit?.target :
      resolveSection(visit?.target ?? null, visit?.sections ?? [], available);
    return target ? { target, stack: undefined, viewport: visit?.viewport } : undefined;
  }

  function switchTo(next: Stack, visit?: ReturnType<typeof destination>) {
    const reuse = !visit?.stack || visit.stack === next;
    // A shell destination builds a synthetic Home parent, not a push.
    commit({ stack: next, parents: visit?.stack === next ? visit.parents : next.slice(1).map(() => undefined),
      viewport: reuse ? visit?.viewport : undefined });
  }

  return { stack, forward, back, leave, destination, switchTo,
    reset: () => commit({ stack: [{ kind: 'home' }], parents: [] }),
    clear: () => visits.clear() };
}
