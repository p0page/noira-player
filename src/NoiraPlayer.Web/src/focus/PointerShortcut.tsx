import { useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useFocusNavigationPolicy, useNoiraFocusRegistry, useNoiraFocusScope } from './FocusProvider';
import { gridLanes, move } from './regionNavigation';

type Shortcut = {
  ownerKey: string;
  label: string;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  /** Invoke a command on the owner itself when the visible items share one focus stop. */
  onInvoke?: () => void;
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
  const target = props.onInvoke ? ownerKey : move(
    gridLanes(scopeKey, orderedKeys, orderedKeys.length, enabled),
    ownerKey, action === 'previous' ? 'ArrowLeft' : 'ArrowRight',
  ).target;
  const disabled = !enabled.includes(ownerKey) || !!props.disabled || (!props.onInvoke && target === ownerKey);
  return (
    <button className={props.className} style={props.style} type="button" tabIndex={-1} disabled={disabled} aria-label={props.label}
      data-pointer-command={action} data-pointer-owner={ownerKey}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (disabled || policy.isPaused()) return;
        registry.requestMoveFocus(target);
        props.onInvoke?.();
      }}>
      {props.children}
    </button>
  );
}
