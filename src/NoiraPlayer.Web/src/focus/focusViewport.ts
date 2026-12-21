import type { FocusNavigationPolicy } from './focusPolicy';
import { railSlotWidth, verticalBounds, visibleGuide } from './domLayout';
import { regionFor } from './regionNavigation';
import { observeOwner, spatialOwner } from './spatialOwner';

function tracks() {
  return [...document.querySelectorAll<HTMLElement>('[data-focus-shell] main [data-focus-track]')];
}

export function captureViewport() {
  return {
    width: innerWidth, height: innerHeight, top: window.scrollY,
    rails: new Map(tracks().map(track => [
      track.closest<HTMLElement>('[data-focus-scope]')!.dataset.focusScope!, track.scrollLeft,
    ])),
  };
}

// Scope children mount in nested layout commits. Apply the snapshot before
// paint, then let the normal owner visibility check handle changed layouts.
export function restoreViewport(saved?: ReturnType<typeof captureViewport>) {
  if (!saved || typeof requestAnimationFrame === 'undefined') return;
  const root = document.querySelector<HTMLElement>('[data-focus-shell] main');
  if (!root) return;
  root.dataset.restoringViewport = 'true';
  let cancelled = false;
  queueMicrotask(() => {
    if (cancelled || saved.width !== innerWidth || saved.height !== innerHeight) return;
    for (const track of tracks()) {
      const scope = track.closest<HTMLElement>('[data-focus-scope]')!.dataset.focusScope!;
      track.scrollLeft = saved.rails.get(scope) ?? 0;
    }
    if (window.scrollY !== saved.top) window.scrollTo(0, saved.top);
  });
  // A return is not a directional move. Commit the final focus transform
  // before re-enabling transitions for the next user input.
  const frame = requestAnimationFrame(() => {
    root.getBoundingClientRect();
    delete root.dataset.restoringViewport;
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
    delete root.dataset.restoringViewport;
  };
}

// Coordinates are relative to the current frame, not the scroll origin.
// Prefer the whole context, then the visual, then a stable leading edge.
export function reveal(start: number, end: number, low: number, high: number, context = start) {
  if (high <= low || end <= start) return 0;
  if (end - context <= high - low) start = Math.min(start, context);
  if (start < low || end - start > high - low) return start - low;
  return Math.max(0, end - high);
}

export function pageDialog(panel: HTMLElement | null, direction: number) {
  if (panel) panel.scrollBy({ top: direction * panel.clientHeight * .65 });
}

function alignRail(card: HTMLElement, scope: HTMLElement, policy: FocusNavigationPolicy) {
  const track = card.closest<HTMLElement>('[data-focus-track]');
  if (!track) return;
  const id = scope.dataset.focusScope!;
  const region = regionFor(id);
  const styles = getComputedStyle(track);
  const bounds = card.getBoundingClientRect();
  if (region?.slots && track.closest('[data-device="xbox"]')) {
    const index = Array.prototype.indexOf.call(track.children, card);
    const first = policy.visibleStart(id, index, track.childElementCount, region.slots);
    const pitch = railSlotWidth(track, bounds) + (parseFloat(styles.columnGap) || 0);
    track.scrollLeft = first * pitch;
  } else {
    const frame = track.getBoundingClientRect();
    track.scrollLeft += reveal(bounds.left, bounds.right,
      frame.left + parseFloat(styles.paddingLeft), frame.right - parseFloat(styles.paddingRight));
  }
}

function ensureVisible(el: HTMLElement, policy: FocusNavigationPolicy) {
  const scope = el.closest<HTMLElement>('[data-focus-viewport]');
  const mode = scope?.dataset.focusViewport;
  if (!scope || !mode || mode === 'fixed' || !el.getClientRects().length) return;
  // A responsive action scope may contain a horizontally scrolling row.
  const inRail = mode === 'rail' || (mode === 'control' && !!el.closest('[data-focus-track]'));
  if (inRail) alignRail(el, scope, policy);
  const box = verticalBounds(el);
  if (mode === 'dialog') {
    const panel = el.closest<HTMLElement>('[role=dialog]');
    if (!panel || el.closest('header')) return;
    const frame = panel.getBoundingClientRect();
    const edge = panel.querySelector('header')?.getBoundingClientRect().bottom ?? frame.top;
    // Match the control's CSS scroll margin, yielding glow before clipping the control.
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const bleed = Math.min(margin, Math.max(0, (frame.bottom - edge - (box.bottom - box.top)) / 2));
    const delta = reveal(box.top, box.bottom, edge + bleed, frame.bottom - bleed);
    if (Math.abs(delta) >= .5) panel.scrollTop += delta;
    return;
  }
  const guide = visibleGuide(el);
  const heading = inRail ? scope.querySelector('[data-focus-heading]') : null;
  const style = getComputedStyle(document.documentElement);
  const top = Math.max(guide?.getBoundingClientRect().bottom ?? 0, parseFloat(style.scrollPaddingTop) || 0);
  const bottom = innerHeight - (parseFloat(style.scrollPaddingBottom) || 0);
  const delta = reveal(box.top, box.bottom, top, bottom, heading?.getBoundingClientRect().top);
  if (Math.abs(delta) >= .5) window.scrollBy(0, delta);
}

export function installFocusViewport(policy: FocusNavigationPolicy) {
  if (typeof requestAnimationFrame === 'undefined') return;
  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      // A queued restore or transition may belong to a previous route.
      const current = spatialOwner();
      if (current instanceof HTMLElement && current.dataset.focusKey) ensureVisible(current, policy);
    });
  };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
  const watch = () => {
    observer?.disconnect();
    const el = spatialOwner();
    if (!el?.matches('[data-focus-key]')) return;
    for (let node: Element | null = el; node; node = node.parentElement) observer?.observe(node);
    const guide = visibleGuide(el);
    if (guide) observer?.observe(guide);
    const header = el.closest('[role=dialog]')?.querySelector('header');
    if (header) observer?.observe(header);
    schedule();
  };
  const settled = (event: Event) => {
    const el = spatialOwner();
    if (event.target instanceof Element && el &&
        (el.contains(event.target) || event.target.contains(el))) schedule();
  };
  watch();
  const unsubscribe = observeOwner(watch);
  document.addEventListener('transitionend', settled);
  document.addEventListener('animationend', settled);
  window.addEventListener('resize', schedule);
  return () => {
    observer?.disconnect();
    cancelAnimationFrame(frame);
    unsubscribe();
    document.removeEventListener('transitionend', settled);
    document.removeEventListener('animationend', settled);
    window.removeEventListener('resize', schedule);
  };
}
