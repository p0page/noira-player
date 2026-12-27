import { useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { controlId } from './controlId';
import { useFocusNavigationPolicy, useNoiraFocusRegistry, useNoiraFocusScope } from './FocusProvider';
import type { Member } from './focusRuntime';

type NativeButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  | 'children'
  | 'className'
  | 'onBlur'
  | 'onClick'
  | 'onFocus'
  | 'onKeyDown'
  | 'onKeyUp'
  | 'onSelect'
  | 'ref'
>;

export interface FocusableProps extends NativeButtonProps {
  'data-source-id'?: string;
  children: ReactNode;
  className?: string;
  focusKey: string;
  onSelect: () => void;
  onAdjust?: Member['adjust'];
  onDetails?: () => void;
}

function useMember<T extends HTMLElement>(focusKey: string, disabled: boolean,
  actions: Pick<Member, 'accept' | 'details' | 'adjust' | 'reserveVertical'>) {
  const registry = useNoiraFocusRegistry();
  const scope = useNoiraFocusScope();
  const ref = useRef<T>(null);
  const member = useRef<Member | null>(null);
  const mountedIdentity = useRef({ controller: scope.controller, focusKey }).current;

  useLayoutEffect(() => {
    const registration = { key: focusKey, node: ref.current!, scope: scope.controller, disabled, ...actions };
    member.current = registration;
    return registry.register(registration);
  }, [registry, scope.controller, focusKey]);

  useLayoutEffect(() => {
    Object.assign(member.current!, actions);
    registry.setDisabled(member.current!, disabled);
  });

  if (mountedIdentity.focusKey !== focusKey) {
    throw new Error(
      'Focusable focusKey cannot change after mount. Remount with a new React key.',
    );
  }
  if (mountedIdentity.controller !== scope.controller) {
    throw new Error(
      'Focusable parent FocusScope cannot change after mount. Remount with a new React key.',
    );
  }
  if (!scope.orderedKeys.includes(focusKey)) {
    throw new Error(
      `Focusable focusKey "${focusKey}" must be present in FocusScope "${scope.scopeKey}" orderedKeys.`,
    );
  }

  return ref;
}

export function Focusable({
  children, className, disabled, focusKey, onDetails, onSelect, onAdjust, type = 'button', ...buttonProps
}: FocusableProps) {
  const policy = useFocusNavigationPolicy();
  const ref = useMember<HTMLButtonElement>(focusKey, !!disabled, { accept: onSelect, details: onDetails, adjust: onAdjust });
  const suffix = useId();
  const key = controlId(focusKey, buttonProps['data-source-id']);
  return (
    <button
      id={key ? `noira-${key}--${suffix}` : undefined}
      {...buttonProps}
      role={onAdjust ? 'slider' : buttonProps.role}
      ref={ref}
      className={className}
      data-focus-key={focusKey}
      disabled={disabled}
      type={type}
      onClick={event => {
        if (policy.isPaused() || (onAdjust && event.detail > 0)) return;
        if (onDetails && event.target instanceof Element && event.target.closest('[data-pointer-details]')) onDetails();
        else onSelect();
      }}
    >
      {children}
    </button>
  );
}

export function useFocusableInput(focusKey: string, editor: {
  engaged: boolean;
  disabled?: boolean;
  reserveVertical?: boolean;
  onBegin: () => void;
  onCommit: (value: string) => void;
}) {
  const { disabled = false, engaged, onBegin, onCommit, reserveVertical } = editor;
  const suffix = useId();
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const ref = useMember<HTMLInputElement>(focusKey, disabled, {
    reserveVertical,
    accept() {
      if (engaged) onCommit(ref.current!.value);
      else onBegin();
    },
  });
  return {
    focusKey, ref,
    inputProps: {
      id: `noira-${focusKey}--${suffix}`,
      readOnly: !engaged,
      onClick: () => {
        if (disabled || policy.isPaused()) return;
        if (ref.current) registry.adopt(ref.current);
        if (!engaged) onBegin();
      },
    },
  };
}
