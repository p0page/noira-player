import { usePageActive } from '../navigation/pageBoundary';
import { useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { useBrowseFocusOwner } from './browseOwner';
import { createFocusRestoreRequest, type FocusRestoreRequest } from '../navigation/focusRequests';
import { resolveEntry, type EntryState, type ReturnIntent } from './entryPolicy';

// Capture at the start of a load, not at completion. Retrying is a new
// intention; loading another page for the same destination is not.
export function useEntryIntent() {
  const active = usePageActive();
  const { clock } = useBrowseFocusOwner();
  const intent = useRef<ReturnIntent | null>(null);
  const begin = useCallback(() => { intent.current = clock.capture(null); }, [clock]);
  useLayoutEffect(() => {
    if (active) begin();
    return () => { intent.current = null; };
  }, [active, begin]);
  const superseded = useCallback(() => intent.current?.current() === false, []);
  return { begin, superseded };
}

// An entry is a one-shot event, not a permanent preference. Keep its identity
// stable across re-renders and appends. A newer explicit handoff wins.
export function usePageFocus({
  first, recovery, pending, superseded, route,
}: Omit<EntryState, 'requested'> & {
  route?: FocusRestoreRequest | null;
}) {
  const { contentRestoreRequest: shell, routeRequest: parent, holdEntry } = useBrowseFocusOwner();
  const request = route === undefined ? parent : route;
  const target = resolveEntry({
    requested: request?.target, first, recovery, pending,
    superseded,
  });
  const id = request?.requestId;
  const entry = useMemo(() => target && (target === request?.target ? request : createFocusRestoreRequest(target)),
    [target?.scopeKey, target?.focusKey, id]);
  // A handoff into a retry control expires when that region disappears.
  // It must not mask the newly available grid after a successful retry.
  if (shell && (shell.target.scopeKey === first?.scopeKey ||
      shell.target.scopeKey === recovery?.scopeKey)) return shell;
  return holdEntry ? null : entry;
}

export function restoreProps(scopeKey: string, request?: FocusRestoreRequest | null) {
  return request?.target.scopeKey === scopeKey
    ? { restoreFocusKey: request.target.focusKey, restoreRequestId: request.requestId }
    : {};
}

export function useContentFocus(route?: FocusRestoreRequest | null) {
  const { contentRestoreRequest, routeRequest, restoreFocus, clock } = useBrowseFocusOwner();
  return { request: contentRestoreRequest ?? route ?? routeRequest, restoreFocus, clock };
}
