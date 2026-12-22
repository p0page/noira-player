import { useLayoutEffect, useRef } from 'react';
import { useNoiraFocusRegistry } from './FocusProvider';

// Views may read and observe the owner; only focus adapters may change it.
export function useOwnerReader() {
  const { ownerNode, observeOwner } = useNoiraFocusRegistry();
  return { ownerNode, observeOwner };
}

export function useOwnerChange(listener: (node: HTMLElement) => void) {
  const { observeOwner } = useNoiraFocusRegistry();
  const latest = useRef(listener);
  useLayoutEffect(() => { latest.current = listener; });
  useLayoutEffect(() => observeOwner(node => latest.current(node)), [observeOwner]);
}
