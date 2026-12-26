import type { FocusNavigationPolicy } from './focusPolicy';
import { railSlotWidth, verticalBounds, visibleGuide } from './domLayout';
import { regionFor } from './regionNavigation';
import type { FocusRuntime } from './focusRuntime';

// Reading scrollLeft on every offscreen rail defeats content-visibility.
const scrolled = new WeakSet<HTMLElement>();

const pageSelector = '[data-focus-shell] main';
function tracks(page: HTMLElement) {
  return [...page.querySelectorAll<HTMLElement>('[data-focus-track]')];
}

export function captureViewport(runtime: FocusRuntime) {
  const page = document.querySelector<HTMLElement>(pageSelector);
  if (!page) return;
  const owner = runtime.ownerNode();
  const key = owner?.dataset.focusKey;
  const scope = owner?.closest<HTMLElement>('[data-focus-scope]')?.dataset.focusScope;
  return {
    width: innerWidth, height: innerHeight, top: page.scrollTop,
    anchor: owner && key && scope && page.contains(owner) && !owner.closest('[role=dialog]')
      ? { key, scope, top: owner.getBoundingClientRect().top } : undefined,
    rails: new Map(tracks(page).filter(track => scrolled.has(track)).map(track => [
      track.closest<HTMLElement>('[data-focus-scope]')!.dataset.focusScope!, track.scrollLeft,
    ])),
  };
}

// Scope children mount in nested layout commits. Apply the snapshot before
// paint, then let the normal owner visibility check handle changed layouts.
export function restoreViewport(saved: ReturnType<typeof captureViewport> | undefined, runtime: FocusRuntime) {
  if (!saved || typeof requestAnimationFrame === 'undefined') return;
  const root = document.querySelector<HTMLElement>(pageSelector);
  if (!root) return;
  root.dataset.restoringViewport = 'true';
  let cancelled = false;
  let unsubscribe: (() => void) | undefined;
  const fits = () => saved.width === innerWidth && saved.height === innerHeight;
  const anchor = saved.anchor;
  const place = (node: HTMLElement) => {
    if (!anchor || !fits() || node.dataset.focusKey !== anchor.key ||
        node.closest<HTMLElement>('[data-focus-scope]')?.dataset.focusScope !== anchor.scope) return;
    const delta = node.getBoundingClientRect().top - anchor.top;
    if (Math.abs(delta) >= .5) root.scrollTop += delta;
  };
  queueMicrotask(() => {
    if (cancelled || !fits() || !root.isConnected) return;
    for (const track of tracks(root)) {
      const scope = track.closest<HTMLElement>('[data-focus-scope]')!.dataset.focusScope!;
      const left = saved.rails.get(scope);
      if (left !== undefined && track.scrollLeft !== left) {
        track.scrollLeft = left;
        scrolled.add(track);
      }
    }
    if (!anchor) {
      if (root.scrollTop !== saved.top) root.scrollTop = saved.top;
      return;
    }
    const node = runtime.available(anchor.key)?.node;
    if (node && root.contains(node)) place(node);
    else if (root.getAttribute('aria-busy') === 'true') {
      // A cache miss can require pagination. Only the first handoff may
      // consume this anchor; a different owner supersedes it.
      unsubscribe = runtime.observeOwner(next => {
        unsubscribe?.();
        if (root.contains(next)) place(next);
      });
    }
  });
  // A return is not a directional move. Commit the final focus transform
  // before re-enabling transitions for the next user input.
  const frame = requestAnimationFrame(() => {
    root.getBoundingClientRect();
    delete root.dataset.restoringViewport;
  });
  return () => {
    cancelled = true;
    unsubscribe?.();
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
  scrolled.add(track);
  const id = scope.dataset.focusScope!;
  const region = regionFor(id);
  const styles = getComputedStyle(track);
  const bounds = card.getBoundingClientRect();
  if (region?.slots && track.closest('[data-device="xbox"]')) {
    const index = Array.prototype.indexOf.call(track.children, card);
    const first = policy.visibleStart(scope.dataset.focusMemory ?? id, index, track.childElementCount, region.slots);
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
  // A short viewport can make the form its own scroll container. Focus uses
  // preventScroll, so reveal the control inside that frame without moving the page.
  const form = mode === 'control' ? el.closest('form') : null;
  if (mode === 'dialog' || (form && form.scrollHeight > form.clientHeight)) {
    const panel = form ?? el.closest<HTMLElement>('[role=dialog]');
    if (!panel || (!form && el.closest('header'))) return;
    const frame = panel.getBoundingClientRect();
    const edge = form ? frame.top : panel.querySelector('header')?.getBoundingClientRect().bottom ?? frame.top;
    // Match the control's CSS scroll margin, yielding glow before clipping the control.
    const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const bleed = Math.min(margin, Math.max(0, (frame.bottom - edge - (box.bottom - box.top)) / 2));
    const delta = reveal(box.top, box.bottom, edge + bleed, frame.bottom - bleed);
    if (Math.abs(delta) >= .5) panel.scrollTop += delta;
    return;
  }
  const guide = visibleGuide(el);
  const heading = inRail ? scope.querySelector('[data-focus-heading]') : null;
  const page = el.closest<HTMLElement>(pageSelector) ?? document.documentElement;
  const style = getComputedStyle(page);
  const top = Math.max(guide?.getBoundingClientRect().bottom ?? 0, parseFloat(style.scrollPaddingTop) || 0);
  const bottom = page.clientHeight - (parseFloat(style.scrollPaddingBottom) || 0);
  const delta = reveal(box.top, box.bottom, top, bottom, heading?.getBoundingClientRect().top);
  if (Math.abs(delta) >= .5) page.scrollTop += delta;
}

export function installFocusViewport(policy: FocusNavigationPolicy, runtime: FocusRuntime) {
  const { ownerNode: spatialOwner, observeOwner } = runtime;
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
  const recordScroll = (event: Event) => {
    if (event.target instanceof HTMLElement && event.target.hasAttribute('data-focus-track'))
      scrolled.add(event.target);
  };
  document.addEventListener('scroll', recordScroll, true);
  document.addEventListener('transitionend', settled);
  document.addEventListener('animationend', settled);
  window.addEventListener('resize', schedule);
  return () => {
    observer?.disconnect();
    cancelAnimationFrame(frame);
    unsubscribe();
    document.removeEventListener('scroll', recordScroll, true);
    document.removeEventListener('transitionend', settled);
    document.removeEventListener('animationend', settled);
    window.removeEventListener('resize', schedule);
  };
}
