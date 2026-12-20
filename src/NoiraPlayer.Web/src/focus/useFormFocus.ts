import { useCallback, useState, type RefObject } from 'react';
import { createFocusRestoreRequest, type FocusRestoreRequest } from '../navigation/focusRequests';
import { useGlobalInputHandler } from './FocusProvider';
import { restoreProps } from './usePageFocus';
import { formInput } from './entryPolicy';
import { spatialOwner } from './spatialOwner';

// Editor completion, validation and host re-entry all use the same one-shot
// handoff. The scope resolves availability after its controls have committed.
export function useFormFocus({
  root, scopeKey, defaultFocusKey, editing, blocked, cancel, next,
}: {
  root: RefObject<HTMLFormElement | null>;
  scopeKey: string;
  defaultFocusKey: string;
  editing: boolean;
  blocked: () => boolean;
  cancel: () => void;
  next: Readonly<Partial<Record<string, string>>>;
}) {
  const [request, setRequest] = useState<FocusRestoreRequest | null>(null);
  const recover = useCallback((focusKey: string) => {
    setRequest(createFocusRestoreRequest({ scopeKey, focusKey }));
  }, [scopeKey]);
  useGlobalInputHandler(input => {
    const decision = formInput(input, {
      blocked: blocked(), editing, inside: !!root.current?.contains(spatialOwner()),
    });
    if (decision === 'cancel') cancel();
    if (decision === 'enter') recover(defaultFocusKey);
    return decision !== 'spatial';
  });
  return {
    scopeProps: { defaultFocusKey, ...restoreProps(scopeKey, request) },
    recover,
    finishEditor(key: string, accepted: boolean) {
      recover(accepted ? next[key] ?? key : key);
    },
  };
}
