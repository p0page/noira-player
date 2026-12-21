import { useOwnerChange } from './spatialOwner';
import { currentGuideKey, gridColumns } from './domLayout';
import { resolveMember } from './entryPolicy';
import { actionLanes, exitTarget, gridLanes, isDirection, move, panelLanes, regionFor, type Crossing, type Lane } from './regionNavigation';
import { FocusContext, getCurrentFocusKey, setFocus } from '@noriginmedia/norigin-spatial-navigation';
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ReactNode } from 'react';
import {
  NoiraFocusScopeContext,
  createNoiraFocusScopeController,
  useFocusNavigationPolicy,
  useNoiraFocusRegistry,
} from './FocusProvider';
import type {
  NoiraFocusScopeController,
  NoiraFocusScopeState,
} from './FocusProvider';
import {
  useNoiraFocusable,
  type NoiraFocusDirection,
} from './Focusable';
import type { FocusNavigationPolicy } from './focusPolicy';

export type FocusDirection = NoiraFocusDirection;
export type FocusRestoreRequestId = number | string;

export interface FocusScopeProps {
  boundaryDirections?: readonly FocusDirection[];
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
  boundaryDirections,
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
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const mountedScopeKeyRef = useRef(scopeKey);
  const ownerRef = useRef<object | null>(null);
  if (ownerRef.current === null) {
    ownerRef.current = {};
  }
  const owner = ownerRef.current;
  const controllerRef = useRef<NoiraFocusScopeController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createNoiraFocusScopeController(scopeKey, orderedKeys);
  }
  const controller = controllerRef.current;
  const [ownershipReady, setOwnershipReady] = useState(false);

  useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const enabledKeys = controller.getEnabledKeys(orderedKeys);
  const preferredEntryKey = resolvePreferredEntryKey(
    policy,
    mountedScopeKeyRef.current,
    enabledKeys,
    restoreFocusKey,
    preferredFocusKey,
    defaultFocusKey,
  );
  const scopeState = useMemo(
    () => ({ controller, orderedKeys, scopeKey: mountedScopeKeyRef.current }),
    [controller, orderedKeys],
  );
  useOwnerChange(node => {
    if (onMemberFocus && node.closest<HTMLElement>('[data-focus-scope]')?.dataset.focusScope === scopeKey) {
      onMemberFocus(node.dataset.focusKey!);
    }
  });
  const initialRequestConsumedRef = useRef(false);

  useLayoutEffect(() => {
    controller.setOrderedKeys(orderedKeys);
  }, [controller, orderedKeys]);

  useLayoutEffect(() => {
    const release = registry.claimFocusKey(mountedScopeKeyRef.current, owner);
    let unregisterScope: (() => void) | null = null;
    try {
      unregisterScope = registry.registerScope(controller);
    } catch (error) {
      release();
      throw error;
    }

    setOwnershipReady(true);
    return () => {
      unregisterScope?.();
      release();
    };
  }, [controller, owner, registry]);

  useEffect(() => {
    // Children register in layout effects. A render can see the old subset of
    // keys while a newly loaded row is committing. Never consume a one-shot
    // request against that subset; the controller subscription will re-render.
    const committed = controller.getEnabledKeys(orderedKeys);
    if (!enabledKeys.length || enabledKeys.length !== committed.length ||
        enabledKeys.some((key, index) => key !== committed[index])) {
      return;
    }

    if (restoreFocusKey !== undefined) {
      const target = resolveMember(policy, {
        scopeKey: mountedScopeKeyRef.current, focusKey: restoreFocusKey,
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

    if (
      initialRequestConsumedRef.current ||
      (preferredFocusKey === undefined && defaultFocusKey === undefined)
    ) {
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
    controller,
    orderedKeys,
    defaultFocusKey,
    enabledKeys,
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

  return ownershipReady ? (
    <FocusScopeRegistration
      boundaryDirections={boundaryDirections}
      className={className}
      lanes={lanes}
      onNavigate={onNavigate}
      enabledKeys={enabledKeys}
      preferredEntryKey={preferredEntryKey}
      scopeKey={mountedScopeKeyRef.current}
      scopeState={scopeState}
    >
      {children}
    </FocusScopeRegistration>
  ) : null;
}

function FocusScopeRegistration({
  onNavigate,
  boundaryDirections,
  children,
  className,
  lanes,
  enabledKeys,
  preferredEntryKey,
  scopeKey,
  scopeState,
}: {
  boundaryDirections?: readonly FocusDirection[];
  children: ReactNode;
  className?: string;
  lanes?: readonly Lane[];
  enabledKeys: readonly string[];
  preferredEntryKey: string | null;
  scopeKey: string;
  scopeState: NoiraFocusScopeState;
  onNavigate?: FocusScopeProps['onNavigate'];
}) {
  const region = regionFor(scopeKey);
  const previous = useRef<Crossing | undefined>(undefined);
  const registry = useNoiraFocusRegistry();
  const policy = useFocusNavigationPolicy();
  const registration = useNoiraFocusable<HTMLDivElement>({
    boundaryDirections,
    focusKey: scopeKey,
    focusable: enabledKeys.length > 0,
    preferredFocusKey: preferredEntryKey ?? undefined,
  });

  return (
    <NoiraFocusScopeContext.Provider value={scopeState}>
      <FocusContext.Provider value={registration.focusKey}>
        <div
          ref={registration.ref}
          className={className}
          data-focus-region={region?.type}
          data-focus-viewport={region?.viewport}
          onPointerMove={region?.focusOnHover ? event => {
            // A real first move can have zero deltas. Don't use pointerenter:
            // a rail scrolling under a stationary cursor also generates it.
            if (event.pointerType !== 'mouse' || event.buttons || event.defaultPrevented ||
                !(event.target instanceof Element) || !event.currentTarget.closest('[data-device="desktop"]')) return;
            const member = event.target.closest<HTMLElement>('[data-focus-key]');
            const key = member?.dataset.focusKey;
            if (member && key && member.closest('[data-focus-scope]') === event.currentTarget &&
                !member.closest('[inert],[hidden],:disabled,[aria-disabled=true]') &&
                enabledKeys.includes(key) && key !== getCurrentFocusKey()) {
              registry.requestMoveFocus(key);
            }
          } : undefined}
          onKeyDown={event => {
            const edge = previous.current;
            previous.current = undefined;
            if (!region || region.type === 'rail' ||
                !isDirection(event.key) || event.defaultPrevented || policy.isPaused() ||
                event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing ||
                !(event.target instanceof HTMLElement)) return;
            const key = event.target.dataset.focusKey;
            if (!key || !enabledKeys.includes(key)) return;
            const root = event.currentTarget;
            const keys = scopeState.orderedKeys;
            const layout = lanes?.map(lane => ({
              ...lane, cells: lane.cells.filter(cell => enabledKeys.includes(cell.key)),
            })) ?? scopeLanes(region.type, root, scopeKey, keys, enabledKeys);
            if (!layout.length) return;
            const result = move(layout, key, event.key, { previous: region.type === 'form' ? undefined : edge });
            const target = result.target !== key ? result.target : exitTarget(scopeKey, event.key, id =>
              id === '$guide'
                ? currentGuideKey(root) ?? registry.resolveScope('home-guide')
                : registry.resolveScope(id));
            if (!target && region.type === 'guide' && event.key === 'ArrowDown') return;
            event.preventDefault();
            event.stopPropagation();
            if (target) {
              previous.current = result.crossing;
              registry.requestMoveFocus(target);
              if (result.target !== key) onNavigate?.(target);
            }
          }}
          onBlurCapture={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) previous.current = undefined;
          }}
          data-focus-scope={registration.focusKey}
          onFocusCapture={event => {
            // Tab, pointer and native text-entry returns bypass directional navigation.
            // Only the nearest owning scope may hand off to the spatial engine.
            const node = event.target;
            const key = node.dataset.focusKey;
            if (previous.current?.to !== key) previous.current = undefined;
            if (key && key !== getCurrentFocusKey() &&
                node.closest('[data-focus-scope]') === event.currentTarget &&
                !node.closest('[inert], [hidden]') && scopeState.controller.hasFocusKey(key)) {
              void setFocus(key);
            }
          }}
        >
          {children}
        </div>
      </FocusContext.Provider>
    </NoiraFocusScopeContext.Provider>
  );
}

function resolvePreferredEntryKey(
  policy: FocusNavigationPolicy,
  scopeKey: string,
  enabledKeys: readonly string[],
  restoreFocusKey?: string,
  preferredFocusKey?: string,
  defaultFocusKey?: string,
): string | null {
  if (restoreFocusKey && enabledKeys.includes(restoreFocusKey)) {
    return restoreFocusKey;
  }
  if (preferredFocusKey && enabledKeys.includes(preferredFocusKey)) {
    return preferredFocusKey;
  }
  if (defaultFocusKey && enabledKeys.includes(defaultFocusKey)) {
    return defaultFocusKey;
  }
  return enabledKeys.length > 0 ? policy.resolve(scopeKey, enabledKeys) : null;
}

function scopeLanes(type: string, root: HTMLElement, id: string, keys: readonly string[], enabled: readonly string[]) {
  if (type === 'modal') return panelLanes(enabled);
  if (type === 'actions') {
    const controls = Array.from(root.querySelectorAll<HTMLElement>('[data-focus-key]'))
      .filter(node => enabled.includes(node.dataset.focusKey!))
      .map(node => {
        const rect = node.getBoundingClientRect();
        return { key: node.dataset.focusKey!, x: rect.left + rect.width/2, y: rect.top + rect.height/2, height: rect.height };
      });
    return actionLanes(controls.filter(c => c.height > 0));
  }
  if (type === 'grid') {
    return gridLanes(id, keys, gridColumns(root), enabled);
  }
  return gridLanes(id, keys, keys.length, enabled);
}
