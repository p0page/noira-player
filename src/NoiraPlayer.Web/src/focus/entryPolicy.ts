import type { FocusTarget } from '../navigation/routes';
import type { HostInputEvent } from '../bridge';
import type { FocusNavigationPolicy } from './focusPolicy';

export interface EntryState {
  requested?: FocusTarget | null;
  first?: FocusTarget | null;
  recovery?: FocusTarget | null;
  pending?: boolean;
  superseded?: boolean;
}

// Pages supply facts, never decide whether an async load may take focus.
// An unfinished page cannot conclude that a missing item was removed.
export function resolveEntry({ requested, first, recovery, pending, superseded }: EntryState) {
  if (superseded || pending) return null;
  if (!first) return recovery ?? null;
  return requested?.scopeKey === first.scopeKey ? requested : first;
}

export function resolveMember(
  policy: Pick<FocusNavigationPolicy, 'resolve'>, requested: FocusTarget, enabled: readonly string[],
) {
  return enabled.includes(requested.focusKey) ? requested.focusKey : policy.resolve(requested.scopeKey, enabled);
}

// Preserve a surviving row. If the entire row vanished, prefer the next
// surviving neighbour, then the preceding one at the same distance.
export function resolveSection(
  origin: FocusTarget | null, previous: readonly string[], available: readonly FocusTarget[],
): FocusTarget | null {
  const fallback = available[0] ?? null;
  if (!origin) return fallback;
  const sections = new Map(available.map(t => [t.scopeKey, t]));
  if (sections.has(origin.scopeKey)) return origin;
  const index = previous.indexOf(origin.scopeKey);
  if (index < 0) return fallback;
  for (let distance = 1; distance < previous.length; distance++) {
    const next = sections.get(previous[index + distance]) ?? sections.get(previous[index - distance]);
    if (next) return next;
  }
  return fallback;
}

export interface ReturnIntent {
  target: FocusTarget | null;
  current: () => boolean;
}

// Local to a mounted shell. New user input cancels outstanding transfers;
// layout, paint, focus repair and data notifications do not.
export function createInteractionClock() {
  let generation = 0;
  return {
    advance() { generation++; },
    capture(target: FocusTarget | null): ReturnIntent {
      const captured = generation;
      return { target, current: () => captured === generation };
    },
  };
}

export function pendingMember(
  request: FocusTarget | undefined, scope: string, keys: readonly string[], exhausted: boolean, superseded: boolean,
) {
  return !superseded && !exhausted && request?.scopeKey === scope && !keys.includes(request.focusKey);
}

export function isGuideReturn(key: HostInputEvent['command']) {
  return key === 'back' || key === 'moveDown';
}

export function formInput({command, phase}: Pick<HostInputEvent, 'command' | 'phase'>,
  state: {blocked: boolean; editing: boolean; inside: boolean; modal?: boolean}) {
  if (state.blocked) return 'consume';
  if (state.modal) return command === 'back' && phase === 'pressed' ? 'closeModal' : 'spatial';
  if (state.editing) return command === 'back' && phase === 'pressed' ? 'cancel' : 'consume';
  if (!state.inside && phase === 'pressed' && ['accept','moveUp','moveDown','moveLeft','moveRight'].includes(command))
    return 'enter';
  return 'spatial';
}

export function editorOwnsKey(key: string, editing: boolean, composing: boolean, reserveVertical = false) {
  return composing || (editing && (key === 'ArrowLeft' || key === 'ArrowRight' ||
    (reserveVertical && (key === 'ArrowUp' || key === 'ArrowDown'))));
}
