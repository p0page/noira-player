import { useCallback, useState, type RefObject } from 'react';
import { createFocusRestoreRequest, type FocusRestoreRequest } from '../navigation/focusRequests';
import { useGlobalInputHandler, useNoiraFocusRegistry } from './FocusProvider';
import { restoreProps } from './usePageFocus';
import { formInput } from './entryPolicy';

// Editor completion, validation and host re-entry all use the same one-shot
// handoff. The scope resolves availability after its controls have committed.
export function useFormFocus({
  root, scopeKey, defaultFocusKey, editing, blocked, cancel, next, closeModal, onBack,
}: {
  root: RefObject<HTMLFormElement | null>;
  scopeKey: string;
  defaultFocusKey: string;
  editing: boolean;
  blocked: () => boolean;
  cancel: () => void;
  closeModal?: () => void;
  onBack?: () => void;
  next: Readonly<Partial<Record<string, string>>>;
}) {
  const [request, setRequest] = useState<FocusRestoreRequest | null>(null);
  const recover = useCallback((focusKey: string) => {
    setRequest(createFocusRestoreRequest({ scopeKey, focusKey }));
  }, [scopeKey]);
  const { ownerNode: spatialOwner } = useNoiraFocusRegistry();
  useGlobalInputHandler(input => {
    if (!editing && !closeModal && onBack && input.command === 'back' && input.phase === 'pressed') {
      onBack(); return true;
    }
    if (editing && input.source === 'keyboard' && input.command === 'accept' && !blocked()) return false;
    const decision = formInput(input, {
      blocked: blocked(), editing, inside: !!root.current?.contains(spatialOwner()), modal: !!closeModal,
    });
    if (decision === 'cancel') cancel();
    if (decision === 'closeModal') closeModal?.();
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
