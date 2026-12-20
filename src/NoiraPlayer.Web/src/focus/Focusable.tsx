import { getCurrentFocusKey, useFocusable } from '@noriginmedia/norigin-spatial-navigation';
import { reattachOwner } from './spatialOwner';
import type {
  ButtonHTMLAttributes,
  ReactNode,
  RefObject,
} from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  useFocusNavigationPolicy,
  useNoiraFocusRegistry,
  useNoiraFocusScope,
} from './FocusProvider';
import type { NoiraFocusRegistry } from './FocusProvider';
import { editorOwnsKey } from './entryPolicy';

export type NoiraFocusDirection = 'down' | 'left' | 'right' | 'up';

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
  children: ReactNode;
  className?: string;
  focusSurface?: 'action' | 'artwork';
  focusKey: string;
  onSelect: () => void;
  onDetails?: () => void;
}

interface NoiraFocusableOptions {
  boundaryDirections?: readonly NoiraFocusDirection[];
  focusKey: string;
  focusable?: boolean;
  onEnter?: () => void;
  onFocus?: () => void;
  preferredFocusKey?: string;
}

interface NoiraFocusableRegistration<Element extends HTMLElement> {
  focusKey: string;
  ref: RefObject<Element>;
}

export function Focusable(props: FocusableProps) {
  const { disabled, focusKey } = props;
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const scope = useNoiraFocusScope();
  const ownerRef = useRef<object | null>(null);
  if (ownerRef.current === null) {
    ownerRef.current = {};
  }
  const owner = ownerRef.current;
  const mountedIdentityRef = useRef({
    controller: scope.controller,
    focusKey,
  });
  const mountedIdentity = mountedIdentityRef.current;
  const [ownershipReady, setOwnershipReady] = useState(false);

  useLayoutEffect(() => {
    const release = registry.claimFocusKey(mountedIdentity.focusKey, owner);
    let unregisterChild: (() => void) | null = null;
    try {
      unregisterChild = mountedIdentity.controller.registerChild(
        mountedIdentity.focusKey,
        !disabled,
      );
    } catch (error) {
      release();
      throw error;
    }

    setOwnershipReady(true);
    return () => {
      unregisterChild?.();
      release();
    };
  }, [mountedIdentity.controller, mountedIdentity.focusKey, owner, registry]);

  useEffect(() => {
    mountedIdentity.controller.setChildEnabled(mountedIdentity.focusKey, !disabled);
  }, [disabled, mountedIdentity.controller, mountedIdentity.focusKey]);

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

  return ownershipReady ? (
    <FocusableButton
      {...props}
      focusKey={mountedIdentity.focusKey}
      onEngineFocus={() => policy.remember(scope.scopeKey, focusKey, scope.orderedKeys)}
      owner={owner}
      registry={registry}
    />
  ) : null;
}

function FocusableButton({
  children,
  className,
  disabled,
  focusKey,
  focusSurface = 'action',
  onEngineFocus,
  onDetails,
  onSelect,
  owner,
  registry,
  type = 'button',
  ...buttonProps
}: FocusableProps & {
  onEngineFocus: () => void;
  owner: object;
  registry: NoiraFocusRegistry;
}) {
  const policy = useFocusNavigationPolicy();
  const registration = useNoiraFocusable<HTMLButtonElement>({
    focusKey,
    focusable: !disabled,
    onEnter: onSelect,
    onFocus: onEngineFocus,
  });

  useDomFocusHandoff(registration, registry, owner, disabled);

  return (
    <button
      {...buttonProps}
      ref={registration.ref}
      className={className}
      data-focus-key={registration.focusKey}
      data-focus-surface={focusSurface}
      disabled={disabled}
      type={type}
      onClick={event => {
        if (policy.isPaused()) return;
        if (onDetails && event.target instanceof Element && event.target.closest('[data-pointer-details]')) onDetails();
        else onSelect();
      }}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing ||
            event.altKey || event.ctrlKey || event.metaKey) return;
        const action = event.key === 'Enter' ? onSelect : event.key.toLowerCase() === 'i' ? onDetails : undefined;
        if (!action) return;
        // The active DOM control owns the press. Do not also send it to the
        // spatial engine or let the browser synthesize a second click.
        event.preventDefault();
        event.stopPropagation();
        if (!disabled && !event.repeat && !policy.isPaused()) action();
      }}
    >
      {children}
    </button>
  );
}

// A remounted node can own the same key as its predecessor. In that case
// the engine may not emit a second focus event. Respect pending restores.
function useDomFocusHandoff(
  { focusKey, ref }: NoiraFocusableRegistration<HTMLElement>,
  registry: NoiraFocusRegistry,
  owner: object,
  disabled?: boolean,
) {
  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    queueMicrotask(() => {
      const node = ref.current;
      if (!cancelled && node && node.dataset.focused !== 'true' &&
          registry.canHandoffDomFocus(focusKey, owner)) {
        reattachOwner(node);
      }
    });
    return () => { cancelled = true; };
  }, [disabled, focusKey, owner, ref, registry]);
}

// Render the input on the same commit as useFocusable. Registering a null ref
// first leaves the navigation engine without a node when an editor opens early.
export function useFocusableInput(focusKey: string, editor: {
  engaged: boolean;
  disabled?: boolean;
  reserveVertical?: boolean;
  onBegin: () => void;
  onCommit: (value: string) => void;
  onCancel?: () => void;
}) {
  const { disabled = false, engaged, onBegin, onCommit, onCancel, reserveVertical } = editor;
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const scope = useNoiraFocusScope();
  const owner = useRef({}).current;
  const registration = useNoiraFocusable<HTMLInputElement>({
    focusKey,
    focusable: !disabled,
    onFocus: () => policy.remember(scope.scopeKey, focusKey, scope.orderedKeys),
  });

  useLayoutEffect(() => {
    const release = registry.claimFocusKey(focusKey, owner);
    let unregister: () => void;
    try {
      unregister = scope.controller.registerChild(focusKey, !disabled);
    } catch (error) {
      release();
      throw error;
    }
    return () => {
      unregister();
      release();
    };
  }, [focusKey, owner, registry, scope.controller]);

  useLayoutEffect(() => {
    scope.controller.setChildEnabled(focusKey, !disabled);
  }, [disabled, focusKey, scope.controller]);

  useDomFocusHandoff(registration, registry, owner, disabled);
  return {
    ...registration,
    inputProps: {
      readOnly: !engaged,
      onClick: () => {
        if (!disabled && !engaged && !policy.isPaused()) onBegin();
      },
      onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
        if (editorOwnsKey(event.key, engaged, event.nativeEvent.isComposing, reserveVertical)) {
          event.stopPropagation();
          return;
        }
        const cancel = event.key === 'Escape' && engaged && onCancel;
        if (!cancel && event.key !== 'Enter') return;
        event.preventDefault();
        event.stopPropagation();
        if (disabled || event.repeat || policy.isPaused()) return;
        if (cancel) cancel();
        else if (engaged) onCommit(event.currentTarget.value);
        else onBegin();
      },
    },
  };
}

export function useNoiraFocusable<Element extends HTMLElement>({
  boundaryDirections,
  focusKey,
  focusable = true,
  onEnter,
  onFocus,
  preferredFocusKey,
}: NoiraFocusableOptions): NoiraFocusableRegistration<Element> {
  const registration = useFocusable<object, Element>({
    autoRestoreFocus: false,
    focusBoundaryDirections: boundaryDirections
      ? [...boundaryDirections]
      : undefined,
    focusKey,
    focusable,
    isFocusBoundary: boundaryDirections !== undefined,
    onEnterPress: onEnter,
    onFocus: () => {
      if (getCurrentFocusKey() !== focusKey) return;
      onFocus?.();
    },
    preferredChildFocusKey: preferredFocusKey,
    saveLastFocusedChild: false,
  });

  return {
    focusKey: registration.focusKey,
    ref: registration.ref,
  };
}
