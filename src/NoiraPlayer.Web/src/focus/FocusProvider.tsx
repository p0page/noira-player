import { installFocusViewport } from './focusViewport';
import { FocusRuntime, type Scope } from './focusRuntime';
import { isDirection } from './regionNavigation';
import { editorOwnsKey } from './entryPolicy';
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import type { HostInputEvent } from '../bridge';
import {
  postHostReady,
  subscribeHostInput,
  subscribeHostLifecycle,
} from '../bridge';
import {
  commandKey,
  HostInputKeyDeduper,
  keyboardCommand,
  installHostInputDedupeCapture,
} from './hostInput';
import {
  createFocusNavigationPolicy,
  type FocusNavigationPolicy,
} from './focusPolicy';

export interface FocusProviderProps {
  children: ReactNode;
  policy?: FocusNavigationPolicy;
}
export interface NoiraFocusScopeState {
  controller: Scope;
  orderedKeys: readonly string[];
  scopeKey: string;
}

const FocusPolicyContext = createContext<FocusNavigationPolicy | null>(null);
const FocusRegistryContext = createContext<FocusRuntime | null>(null);
const FocusScopeStateContext = createContext<NoiraFocusScopeState | null>(null);

export type GlobalInputHandler = (input: HostInputEvent) => boolean;

interface GlobalInputHandlerRegistry {
  register(handler: GlobalInputHandler): () => void;
}

const GlobalInputHandlerContext =
  createContext<GlobalInputHandlerRegistry | null>(null);

export function FocusProvider({ children, policy }: FocusProviderProps) {
  const defaultPolicyRef = useRef<FocusNavigationPolicy | null>(null);
  if (defaultPolicyRef.current === null) {
    defaultPolicyRef.current = createFocusNavigationPolicy();
  }

  const focusPolicy = policy ?? defaultPolicyRef.current;
  const registryRef = useRef<FocusRuntime | null>(null);
  if (!registryRef.current) registryRef.current = new FocusRuntime(focusPolicy);
  const registry = registryRef.current;
  useLayoutEffect(() => {
    registry.policy = focusPolicy;
    return installFocusViewport(focusPolicy, registry);
  }, [focusPolicy, registry]);
  const inputHandlerRef = useRef<GlobalInputHandler | null>(null);
  const inputDeduperRef = useRef<HostInputKeyDeduper | null>(null);
  if (inputDeduperRef.current === null) {
    inputDeduperRef.current = new HostInputKeyDeduper(undefined, undefined,
      () => !!document.querySelector('[data-device="xbox"]'));
  }
  const inputHandlerRegistryRef = useRef<GlobalInputHandlerRegistry | null>(null);
  if (inputHandlerRegistryRef.current === null) {
    inputHandlerRegistryRef.current = {
      register(handler) {
        inputHandlerRef.current = handler;
        return () => {
          if (inputHandlerRef.current === handler) {
            inputHandlerRef.current = null;
          }
        };
      },
    };
  }

  useLayoutEffect(() => {
    const deduper = inputDeduperRef.current!;
    const unsubscribePause = focusPolicy.subscribePause(paused => {
      if (!paused) registry.repairOwner();
    });

    function dispatch(input: HostInputEvent) {
      if (input.phase === 'released' || focusPolicy.isPaused()) return true;
      const key = commandKey(input.command);
      if (input.phase === 'repeated' && !isDirection(key)) return true;
      if (inputHandlerRef.current?.(input)) return true;
      if (isDirection(key)) registry.move(key);
      else if (input.command === 'accept') registry.owner?.accept();
      else if (input.command === 'details') registry.owner?.details?.();
      else return false;
      return true;
    }

    const unsubscribeCapture = installHostInputDedupeCapture(deduper, event => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const shortcut = registry.ownerNode()?.dataset.focusKey?.startsWith('server:') &&
        !(document.activeElement instanceof HTMLInputElement) ? event.key.toUpperCase() : undefined;
      const command = shortcut === 'Y' ? 'menu' : shortcut === 'X' ? 'details' : keyboardCommand(event);
      if (!command || (event.shiftKey && command.endsWith('Shoulder'))) return;
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && !active.readOnly &&
          (command === 'details' || editorOwnsKey(commandKey(command) ?? event.key, true, false, registry.owner?.reserveVertical))) return;
      if (!dispatch({
        type: 'host.input', version: 1, sequence: 0, source: 'keyboard', timestamp: event.timeStamp,
        command, ...(shortcut === 'Y' ? { shortcut } : {}), phase: event.repeat ? 'repeated' : 'pressed',
      })) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    });
    const unsubscribeInput = subscribeHostInput(input => {
      if (deduper.shouldSuppressHostInput(input)) return;
      deduper.rememberHostInput(input);
      dispatch(input);
    });
    let acknowledgedReturn: number | undefined;
    const unsubscribeLifecycle = subscribeHostLifecycle(event => {
      if (event.event === 'gamepad-presence') deduper.setGamepadConnected(event.connected);
      else if (event.event === 'playback-returned') {
        // A retry needs another ACK, not another reset of a held input.
        if (event.returnId === undefined || event.returnId !== acknowledgedReturn) {
          acknowledgedReturn = event.returnId;
          deduper.clear();
          focusPolicy.resume();
        }
        postHostReady(true, event.returnId);
      }
    });
    postHostReady();
    return () => {
      unsubscribeInput();
      unsubscribeLifecycle();
      unsubscribeCapture();
      deduper.clear();
      unsubscribePause();
    };
  }, [focusPolicy, registry]);

  return (
    <FocusPolicyContext.Provider value={focusPolicy}>
      <FocusRegistryContext.Provider value={registryRef.current}>
        <GlobalInputHandlerContext.Provider
          value={inputHandlerRegistryRef.current}
        >
          {children}
        </GlobalInputHandlerContext.Provider>
      </FocusRegistryContext.Provider>
    </FocusPolicyContext.Provider>
  );
}

export function useGlobalInputHandler(handler: GlobalInputHandler, enabled = true): void {
  const registry = useContext(GlobalInputHandlerContext);
  if (!registry) {
    throw new Error('Global input handlers must be rendered inside FocusProvider.');
  }

  useLayoutEffect(() => enabled ? registry.register(handler) : undefined, [handler, registry, enabled]);
}

export function useFocusNavigationPolicy(): FocusNavigationPolicy {
  const policy = useContext(FocusPolicyContext);
  if (!policy) {
    throw new Error('Noira focus components must be rendered inside FocusProvider.');
  }

  return policy;
}

export function useNoiraFocusRegistry(): FocusRuntime {
  const registry = useContext(FocusRegistryContext);
  if (!registry) {
    throw new Error('Noira focus components must be rendered inside FocusProvider.');
  }

  return registry;
}

export function useNoiraFocusScope(): NoiraFocusScopeState {
  const scope = useContext(FocusScopeStateContext);
  if (!scope) {
    throw new Error('Focusable must be rendered inside FocusScope.');
  }

  return scope;
}

export const NoiraFocusScopeContext = FocusScopeStateContext;
