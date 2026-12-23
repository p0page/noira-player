import { useRef } from 'react';
import { useGlobalInputHandler, useNoiraFocusRegistry } from './FocusProvider';
import { isGuideReturn } from './entryPolicy';
import { createGlobalInputPolicy, type GlobalInputDecision, type GlobalInputState } from './globalInputPolicy';

export function isTextInput(target: Element | null): target is HTMLElement {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable);
}

// Hardware and keyboard equivalents share a single policy. Physical Page
// keys retain their browser behaviour where tab switching isn't available.
export function useBrowseInput({
  state, apply, interact, suspended,
}: {
  suspended?: boolean;
  state: () => GlobalInputState;
  apply: (decision: Exclude<GlobalInputDecision, {kind: 'consume' | 'spatial'}>) => void;
  interact: () => void;
}) {
  const policy = useRef(createGlobalInputPolicy()).current;
  const registry = useNoiraFocusRegistry();
  const spatialOwner = registry.ownerNode;
  function currentState() {
    const snapshot = state();
    const origin = snapshot.layers.guide?.returnTarget;
    if (origin && registry.resolveScope(origin.scopeKey)) return snapshot;
    const guide = spatialOwner()?.closest('[data-focus-region="guide"]');
    if (guide && snapshot.awaitingTabEntry && !snapshot.accountOpen) {
      const scopeKey = guide.closest('[data-focus-shell]')?.querySelector<HTMLElement>(
        'main [data-focus-scope]:has([data-focus-key]:enabled)',
      )?.dataset.focusScope;
      const focusKey = scopeKey && registry.resolveScope(scopeKey);
      if (scopeKey && focusKey) return { ...snapshot, layers: { ...snapshot.layers,
        guide: { returnTarget: { scopeKey, focusKey } } } };
    }
    if (origin) return { ...snapshot, layers: { ...snapshot.layers, guide: undefined } };
    return snapshot;
  }
  useGlobalInputHandler(input => {
    if (input.shortcut === "Y") return true;
    const snapshot = currentState();
    const node = spatialOwner();
    const enterTab = input.command === 'accept' && node?.matches('[data-focus-tabs] [aria-current=page]') &&
      snapshot.routeStack.at(-1)?.kind !== 'home';
    const returnToContent = snapshot.layers.guide && node?.closest('[data-focus-region="guide"]') &&
      (isGuideReturn(input.command) || enterTab);
    const decision = policy.decide(returnToContent ? { ...input, command: 'back', phase: 'pressed' } : input, snapshot);
    if (decision.kind === 'consume') return input.source !== 'keyboard';
    interact();
    if (decision.kind === 'spatial') return false;
    apply(decision);
    return true;
  }, !suspended);
  return { onPointerDownCapture: interact };
}
