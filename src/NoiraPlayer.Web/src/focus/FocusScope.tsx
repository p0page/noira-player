import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { usePageActive, usePageKey } from '../navigation/pageBoundary';
import { useOwnerChange } from './spatialOwner';
import { resolveMember } from './entryPolicy';
import { regionFor, type Lane } from './regionNavigation';
import { NoiraFocusScopeContext, useFocusNavigationPolicy, useNoiraFocusRegistry } from './FocusProvider';
import { Scope } from './focusRuntime';

export type FocusRestoreRequestId = number | string;

export interface FocusScopeProps {
  children: ReactNode;
  className?: string;
  defaultFocusKey?: string;
  lanes?: readonly Lane[];
  onMemberFocus?: (key: string) => void;
  onNavigate?: (key: string) => void;
  orderedKeys: readonly string[];
  preferredFocusKey?: string;
  restoreFocusKey?: string;
  /** Unique event identity for the Provider lifetime; include a session nonce, never a list index. */
  restoreRequestId?: FocusRestoreRequestId;
  scopeKey: string;
}

export function FocusScope({
  children,
  className,
  defaultFocusKey,
  lanes,
  onMemberFocus,
  onNavigate,
  orderedKeys,
  preferredFocusKey,
  restoreFocusKey,
  restoreRequestId,
  scopeKey,
}: FocusScopeProps) {
  const active = usePageActive();
  const memoryKey = usePageKey(scopeKey);
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const mountedScopeKeyRef = useRef(scopeKey);
  const controller = useMemo(() => new Scope(scopeKey, orderedKeys, registry, memoryKey), [registry, scopeKey, memoryKey]);
  const root = useRef<HTMLDivElement>(null);

  const version = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const scopeState = useMemo(
    () => ({ controller, orderedKeys, scopeKey: mountedScopeKeyRef.current }),
    [controller, orderedKeys],
  );
  useOwnerChange(node => {
    if (onMemberFocus && node.closest('[data-focus-scope]') === root.current) {
      onMemberFocus(node.dataset.focusKey!);
    }
  });
  const initialRequestConsumedRef = useRef(false);

  useLayoutEffect(() => {
    controller.setOrderedKeys(orderedKeys);
    controller.lanes = lanes;
    controller.onNavigate = onNavigate;
  });
  useLayoutEffect(() => {
    if (active) return registry.registerScope(controller, root.current!);
  }, [active, controller, registry]);

  useEffect(() => {
    if (!active || (restoreFocusKey === undefined && (initialRequestConsumedRef.current ||
        (preferredFocusKey === undefined && defaultFocusKey === undefined)))) return;
    // Resolve only after the entire tree commits, including ancestor inert
    // changes, page attachment, registration and owner subscriptions.
    const enabledKeys = controller.getEnabledKeys();
    if (!enabledKeys.length || policy.isPaused()) return;

    if (restoreFocusKey !== undefined) {
      const target = resolveMember(policy, {
        scopeKey: controller.memoryKey, focusKey: restoreFocusKey,
      }, enabledKeys);
      initialRequestConsumedRef.current = true;
      if (target) {
        registry.requestRestoreFocus({
          requestId: restoreRequestId,
          requestedFocusKey: restoreFocusKey,
          scopeKey: mountedScopeKeyRef.current,
          targetFocusKey: target,
        });
      }
      return;
    }

    initialRequestConsumedRef.current = true;
    const target = enabledKeys.includes(preferredFocusKey ?? '')
      ? preferredFocusKey ?? null
      : policy.resolveInitial(enabledKeys, defaultFocusKey);
    if (target) {
      registry.requestInitialFocus(target);
    }
  }, [
    active,
    controller,
    orderedKeys,
    defaultFocusKey,
    version,
    policy,
    preferredFocusKey,
    registry,
    restoreFocusKey,
    restoreRequestId,
  ]);

  if (mountedScopeKeyRef.current !== scopeKey) {
    throw new Error(
      'FocusScope scopeKey cannot change after mount. Remount with a new React key.',
    );
  }

  const region = regionFor(scopeKey);
  return (
    <NoiraFocusScopeContext.Provider value={scopeState}>
      <div
        ref={root}
        className={className}
        data-focus-region={region?.type}
        data-focus-viewport={region?.viewport}
        data-focus-scope={scopeKey}
        data-focus-memory={memoryKey}
        onFocusCapture={event => registry.adopt(event.target)}
      >
        {children}
      </div>
    </NoiraFocusScopeContext.Provider>
  );
}
