import { useCallback, useMemo, useRef } from 'react';
import { useBrowseFocusOwner } from './browseOwner';
import { createFocusRestoreRequest, type FocusRestoreRequest } from '../navigation/focusRequests';
import { resolveEntry, type EntryState, type ReturnIntent } from './entryPolicy';

// Capture at the start of a load, not at completion. Retrying is a new
// intention; loading another page for the same destination is not.
export function useEntryIntent() {
  const { clock } = useBrowseFocusOwner();
  const intent = useRef<ReturnIntent | null>(null);
  const begin = useCallback(() => { intent.current = clock.capture(null); }, [clock]);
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
  const { contentRestoreRequest: shell, routeRequest: parent } = useBrowseFocusOwner();
  const request = route === undefined ? parent : route;
  const target = resolveEntry({
    requested: request?.target, first, recovery, pending,
    superseded,
  });
  const id = request?.requestId;
  const entry = useMemo(() => target && (target === request?.target ? request : createFocusRestoreRequest(target)),
    [target?.scopeKey, target?.focusKey, id]);
  return shell ?? entry;
}

export function restoreProps(scopeKey: string, request?: FocusRestoreRequest | null) {
  return request?.target.scopeKey === scopeKey
    ? { restoreFocusKey: request.target.focusKey, restoreRequestId: request.requestId }
    : {};
}

export function useContentFocus(route?: FocusRestoreRequest | null) {
  const { contentRestoreRequest, routeRequest, restoreFocus } = useBrowseFocusOwner();
  return { request: contentRestoreRequest ?? route ?? routeRequest, restoreFocus };
}
