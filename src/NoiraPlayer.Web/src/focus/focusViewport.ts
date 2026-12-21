import type { FocusNavigationPolicy } from './focusPolicy';
import { railSlotWidth, verticalBounds, visibleGuide } from './domLayout';
import { regionFor } from './regionNavigation';
import { observeOwner, spatialOwner } from './spatialOwner';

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
    // The focused member may occupy several regular slots, but is one stop.
    const span = Math.min(region.slots, Number(card.dataset.focusSpan) || 1);
    const capacity = region.slots - span + 1;
    const first = policy.visibleStart(id, index, track.childElementCount, capacity);
    const pitch = (railSlotWidth(track, bounds) + (parseFloat(styles.columnGap) || 0)) / span;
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
  if (mode === 'rail') alignRail(el, scope, policy);
  const box = verticalBounds(el);
  if (mode === 'dialog') {
    const panel = el.closest<HTMLElement>('[role=dialog]');
    if (!panel || el.closest('header')) return;
    const frame = panel.getBoundingClientRect();
    const edge = panel.querySelector('header')?.getBoundingClientRect().bottom ?? frame.top;
    panel.scrollTop += reveal(box.top, box.bottom, edge, frame.bottom);
    return;
  }
  const guide = visibleGuide(el);
  const heading = mode === 'rail' ? scope.querySelector('[data-focus-heading]') : null;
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
