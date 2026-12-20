import { GetBoundingClientRectAdapter, getCurrentFocusKey } from '@noriginmedia/norigin-spatial-navigation';
import { useLayoutEffect, useRef } from 'react';

// Norigin commits a single owner synchronously, even if a native WebView
// cannot focus its DOM node. Publish after the adapter updates data-focused,
// not after the asynchronous layout measurement or a browser focusin.
const changed = 'noira-owner-changed';

function publish(node: HTMLElement) {
  node.dispatchEvent(new Event(changed, { bubbles: true }));
}

// Same-key remount is a node replacement, not another navigation command.
export function reattachOwner(node: HTMLElement) {
  if (node.dataset.focusKey !== getCurrentFocusKey()) return;
  node.focus({ preventScroll: true });
  if (node.dataset.focusKey !== getCurrentFocusKey()) return;
  node.dataset.focused = 'true';
  publish(node);
}

export class OwnerAdapter extends GetBoundingClientRectAdapter {
  constructor(...args: ConstructorParameters<typeof GetBoundingClientRectAdapter>) {
    super(...args);
    const commit = this.focusNode;
    this.focusNode = component => {
      commit(component);
      const node = component.node;
      if (node instanceof HTMLElement && node.dataset.focusKey && node.dataset.focusKey === getCurrentFocusKey()) {
        publish(node);
      }
    };
  }
}

export function spatialOwner() {
  const node = document.querySelector<HTMLElement>('[data-focus-key][data-focused="true"]');
  return node && node.dataset.focusKey === getCurrentFocusKey() &&
    !node.closest('[hidden],[inert],:disabled') ? node : null;
}

export function observeOwner(listener: (node: HTMLElement) => void) {
  const receive = (event: Event) => {
    if (event.target instanceof HTMLElement) listener(event.target);
  };
  document.addEventListener(changed, receive);
  return () => document.removeEventListener(changed, receive);
}

export function useOwnerChange(listener: (node: HTMLElement) => void) {
  const latest = useRef(listener);
  useLayoutEffect(() => { latest.current = listener; });
  useLayoutEffect(() => observeOwner(node => latest.current(node)), []);
}
