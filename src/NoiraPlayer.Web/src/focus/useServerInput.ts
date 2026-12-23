import { useGlobalInputHandler, useNoiraFocusRegistry } from './FocusProvider';

interface ServerInput {
  enabled: boolean;
  active: boolean;
  single: boolean;
  pending: boolean;
  dialog: boolean;
  retrySync: boolean;
  move: (direction: number) => void;
  back: () => void;
  manage: () => void;
  add: () => void;
}

export function useServerInput({ enabled, active, single, pending, dialog, retrySync, move, back, manage, add }: ServerInput) {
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
      if (input.command === 'moveLeft' && registry.ownerNode()?.dataset.focusKey === 'server:manage') {
        registry.requestMoveFocus('server:select');
        return true;
      }
      if (input.command === 'details') {
        manage();
        return true;
      }
      if (registry.ownerNode()?.dataset.focusKey === 'server:select') {
        if (!single && (input.command === 'moveUp' || input.command === 'moveDown')) {
          move(input.command === 'moveDown' ? 1 : -1);
          return true;
        }
        if (input.command === 'moveLeft') {
          registry.requestMoveFocus(active ? 'server:close' : 'server:add');
          return true;
        }
      }
      return false;
    },
    enabled,
  );
}
