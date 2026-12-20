import { useEffect, useRef, type KeyboardEvent as ReactKey } from 'react';
import type { HostInputEvent } from '../bridge';
import { useGlobalInputHandler, useNoiraFocusRegistry } from './FocusProvider';
import { isGuideReturn } from './entryPolicy';
import { createGlobalInputPolicy, type GlobalInputDecision, type GlobalInputState } from './globalInputPolicy';

export function isTextInput(target: Element | null): target is HTMLElement {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable);
}

function keyboardInput(command: HostInputEvent['command']): HostInputEvent {
  return { type: 'host.input', version: 1, sequence: 0, source: 'keyboard', timestamp: 0,
    command, phase: 'pressed' };
}

// Hardware and keyboard equivalents share a single policy. Physical Page
// keys retain their browser behaviour where tab switching isn't available.
export function useBrowseInput({
  state, apply, interact,
}: {
  state: () => GlobalInputState;
  apply: (decision: Exclude<GlobalInputDecision, {kind: 'consume' | 'spatial'}>) => void;
  interact: () => void;
}) {
  const policy = useRef(createGlobalInputPolicy()).current;
  const registry = useNoiraFocusRegistry();
  function currentState() {
    const snapshot = state();
    const origin = snapshot.layers.guide?.returnTarget;
    if (origin && !registry.resolveScope(origin.scopeKey)) {
      return { ...snapshot, layers: { ...snapshot.layers, guide: undefined } };
    }
    return snapshot;
  }
  useGlobalInputHandler(input => {
    const decision = policy.decide(input, currentState());
    if (decision.kind === 'spatial') return false;
    if (decision.kind !== 'consume') {
      interact();
      apply(decision);
    }
    return true;
  });

  // Empty/loading grids can leave focus on body, outside the shell.
  useEffect(() => {
    function pageKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
          event.metaKey || event.shiftKey || (event.key !== 'PageUp' && event.key !== 'PageDown')) return;
      const command = event.key === 'PageUp' ? 'leftShoulder' : 'rightShoulder';
      const decision = policy.decide(keyboardInput(command), state());
      if (decision.kind !== 'switchTab') return;
      event.preventDefault();
      if (event.repeat) return;
      interact();
      apply(decision);
    }
    window.addEventListener('keydown', pageKey);
    return () => window.removeEventListener('keydown', pageKey);
  }, [policy, state, apply, interact]);

  return {
    onPointerDownCapture: interact,
    onKeyDownCapture(event: ReactKey<HTMLElement>) {
      if (event.defaultPrevented || event.nativeEvent.isComposing) return;
      if (event.key === 'PageUp' || event.key === 'PageDown') return;
      interact();
      if (!isGuideReturn(event.key)) return;
      const guide = event.target instanceof HTMLElement && event.target.closest('[data-focus-region="guide"]');
      if (!guide && event.key !== 'Escape') return;
      const snapshot = currentState();
      if (guide && event.key !== 'Escape' && !snapshot.layers.guide) return;
      if (!event.repeat || event.key !== 'Escape') {
        const decision = policy.decide(keyboardInput('back'), snapshot);
        if (decision.kind !== 'consume' && decision.kind !== 'spatial') apply(decision);
      }
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
