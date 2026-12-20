import { createContext, useContext } from 'react';
import type { FocusRestoreRequest } from '../navigation/focusRequests';
import type { FocusTarget } from '../navigation/routes';
import type { createInteractionClock } from './entryPolicy';

interface BrowseShellState {
  holdEntry: boolean;
  contentRestoreRequest: FocusRestoreRequest | null;
  routeRequest: FocusRestoreRequest | null;
  engageTextInput: (
    inputTarget: FocusTarget,
    onExit: () => void,
  ) => void;
  clock: ReturnType<typeof createInteractionClock>;
  restoreFocus: (target: FocusTarget) => void;
  releaseTextInput: (inputTarget: FocusTarget) => void;
}

export const BrowseShellContext = createContext<BrowseShellState | null>(null);

export function useBrowseFocusOwner() {
  const state = useContext(BrowseShellContext);
  if (!state) throw new Error('Browse content must be rendered inside BrowseShell.');
  return state;
}
