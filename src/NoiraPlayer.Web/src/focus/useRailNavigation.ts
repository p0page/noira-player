import { useRef, useState, type KeyboardEvent, type FocusEvent } from 'react';
import { useFocusNavigationPolicy, useNoiraFocusRegistry } from './FocusProvider';
import { isDirection, move, nearest, type Crossing, type Lane } from './regionNavigation';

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
    if (!key || !event.target.closest('.media-card')) return;
    const above = event.currentTarget.closest('.tv-shell')
      ?.querySelector<HTMLElement>('.guide:not([hidden]) [aria-current="page"]')?.dataset.focusKey;
    const result = move(measure(event.currentTarget), key, event.key, { above, previous: edge });
    event.preventDefault();
    event.stopPropagation();
    if (result.target !== key) {
      previous.current = result.crossing;
      registry.requestMoveFocus(result.target);
    }
  }

  function onFocusCapture(event: FocusEvent<HTMLElement>) {
    const key = event.target.dataset.focusKey;
    if (previous.current?.to !== key) previous.current = undefined;
    const rows = measure(event.currentTarget);
    const cell = rows.flatMap(r => r.cells).find(c => c.key === key);
    if (!cell) return;
    const targets: Record<string, string> = {};
    for (const row of rows) {
      const target = nearest(row, cell.center);
      if (target) targets[row.id] = target;
    }
    setTargets(targets);
  }

  function onBlurCapture(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) previous.current = undefined;
  }
  return {
    rootProps: { onKeyDownCapture: onKeyDown, onFocusCapture, onBlurCapture },
    preferredRowTargets,
  };
}

function measure(root: HTMLElement): Lane[] {
  return Array.from(root.querySelectorAll<HTMLElement>('.media-row[data-focus-scope]'), scope => {
    const track = scope.querySelector<HTMLElement>('.media-row__track');
    const geometry = track && resumeGeometry(track);
    let left = geometry?.left ?? 0;
    const cells = Array.from(scope.querySelectorAll<HTMLElement>('.media-card'), card => {
      const key = card.dataset.focusKey ?? '';
      const disabled = !key || !!card.closest('[hidden],[inert],:disabled,[aria-disabled=true]');
      if (geometry) {
        const width = card.dataset.cardVariant === 'wide' ? geometry.expanded : geometry.poster;
        const center = left + width / 2;
        left += width + geometry.gap;
        return { key, center, disabled };
      }
      const bounds = card.getBoundingClientRect();
      return { key, center: bounds.left + bounds.width / 2, disabled };
    });
    return { id: scope.dataset.focusScope!, cells };
  });
}

// While the resume slot grows the previous slot is still shrinking. The
// copy already has its final width, so use it to measure the settled row.
function resumeGeometry(track: HTMLElement) {
  if (track.parentElement?.dataset.kind !== 'resume' || !track.closest('[data-device="xbox"]')) return;
  const wide = track.querySelector<HTMLElement>('[data-card-variant="wide"] .media-card__copy');
  const first = track.firstElementChild?.getBoundingClientRect();
  if (!wide || !first?.height) return;
  const poster = first.height * 2 / 3;
  const expanded = wide.getBoundingClientRect().width;
  const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
  return { left: first.left, poster, expanded, gap };
}
