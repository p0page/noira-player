import { useSyncExternalStore, type ReactNode } from 'react';
import { useFocusNavigationPolicy, useNoiraFocusRegistry, useNoiraFocusScope } from './FocusProvider';
import { gridLanes, move } from './regionNavigation';

type Shortcut = {
  ownerKey: string;
  label: string;
  children: ReactNode;
  action: 'previous' | 'next';
};

// A mouse equivalent of an existing command, never another stop on the rail.
export function PointerShortcut(props: Shortcut) {
  const { scopeKey, controller, orderedKeys } = useNoiraFocusScope();
  const registry = useNoiraFocusRegistry();
  const policy = useFocusNavigationPolicy();
  useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const enabled = controller.getEnabledKeys(orderedKeys);
  const { ownerKey, action } = props;
  const target = move(
    gridLanes(scopeKey, orderedKeys, orderedKeys.length, enabled),
    ownerKey, action === 'previous' ? 'ArrowLeft' : 'ArrowRight',
  ).target;
  const disabled = !enabled.includes(ownerKey) || target === ownerKey;
  return (
    <button type="button" tabIndex={-1} disabled={disabled} aria-label={props.label}
      data-pointer-command={action} data-pointer-owner={ownerKey}
      data-focus-surface="action"
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (disabled || policy.isPaused()) return;
        registry.requestMoveFocus(target);
      }}>
      {props.children}
    </button>
  );
}
