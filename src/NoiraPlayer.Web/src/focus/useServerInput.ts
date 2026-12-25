import { useGlobalInputHandler, useNoiraFocusRegistry } from './FocusProvider';

export function useRoutePanelInput(enabled: boolean, busy: boolean, back: () => void) {
  useGlobalInputHandler(input => {
    if (busy) return true;
    if (input.command !== 'back') return false;
    if (input.phase === 'pressed') back();
    return true;
  }, enabled);
}

interface ServerInput {
  enabled: boolean;
  index: number;
  count: number;
  pending: boolean;
  dialog: boolean;
  retrySync: boolean;
  move: (direction: number) => void;
  back: () => void;
  manage: () => void;
  add: () => void;
}

export function useServerInput({ enabled, index, count, pending, dialog, retrySync, move, back, manage, add }: ServerInput) {
  const registry = useNoiraFocusRegistry();
  useGlobalInputHandler(
    (input) => {
      if (input.command === 'back') {
        back();
        return true;
      }
      if (pending) return true;
      if (dialog) return false;
      if (retrySync) return input.command !== 'accept';
      if (input.shortcut === 'Y' && !pending) {
        add();
        return true;
      }
      if (input.command === 'details') {
        manage();
        return true;
      }
      const key = registry.ownerNode()?.dataset.focusKey;
      if ((key === 'server:select' || key === 'server:add') &&
          (input.command === 'moveLeft' || input.command === 'moveRight')) {
        const step = input.command === 'moveRight' ? 1 : -1;
        if (key === 'server:add') {
          move((step === 1 ? 0 : count - 1) - index);
          registry.requestMoveFocus('server:select');
        } else if (index + step < 0 || index + step >= count) {
          registry.requestMoveFocus('server:add');
        } else {
          move(step);
        }
        return true;
      }
      return false;
    },
    enabled,
  );
}
