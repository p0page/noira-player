import type { Lane } from './regionNavigation';

// Browser adapter. Only measure declared navigation landmarks; the policies
// receive keys, column counts and geometry, never elements or CSS classes.
export function gridColumns(root: HTMLElement) {
  const tracks = getComputedStyle(root).gridTemplateColumns;
  return !tracks || tracks === 'none' ? 0 : tracks.trim().split(/\s+/).length;
}

export function visibleGuide(node: Element) {
  return node.closest('[data-focus-shell]')?.querySelector('[data-focus-guide]:not([hidden])');
}

export function currentGuideKey(node: Element) {
  return visibleGuide(node)?.querySelector<HTMLElement>('[aria-current="page"]')?.dataset.focusKey;
}

// A target can have transformed descendants extending beyond its hit box.
export function verticalBounds(target: HTMLElement) {
  let { top, bottom } = target.getBoundingClientRect();
  for (const part of target.querySelectorAll('[data-focus-bounds]')) {
    const rect = part.getBoundingClientRect();
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  return { top, bottom };
}

// Scrolling and column matching use the same settled slot during expansion.
export function railSlotWidth(track: HTMLElement, bounds: DOMRect) {
  const ratio = Number(track.dataset.focusCollapsedRatio);
  return ratio > 0 ? bounds.height * ratio : bounds.width;
}

export function measureRails(root: HTMLElement): Lane[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-focus-track]'), track => {
    const scope = track.closest<HTMLElement>('[data-focus-scope]')!;
    const geometry = expandedGeometry(track);
    let left = geometry?.left ?? 0;
    const cells = Array.from(track.querySelectorAll<HTMLElement>('[data-focus-key]'), card => {
      const key = card.dataset.focusKey ?? '';
      const disabled = !key || !!card.closest('[hidden],[inert],:disabled,[aria-disabled=true]');
      if (geometry) {
        const width = card === geometry.owner ? geometry.expanded : geometry.poster;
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

// Measure the declared final width while adjacent items are still animating.
function expandedGeometry(track: HTMLElement) {
  if (!track.dataset.focusCollapsedRatio || !track.closest('[data-device="xbox"]')) return;
  const wide = track.querySelector<HTMLElement>('[data-focus-expanded-width]');
  const first = track.firstElementChild?.getBoundingClientRect();
  if (!wide || !first?.height) return;
  const poster = railSlotWidth(track, first);
  const expanded = wide.getBoundingClientRect().width;
  const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
  return { left: first.left, poster, expanded, gap, owner: wide.closest('[data-focus-key]') };
}
