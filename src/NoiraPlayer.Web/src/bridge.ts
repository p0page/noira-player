import { hostInputVersion, isHostInputCommand, isHostInputPhase, isHostInputSource } from './generated/bridge.generated';
import type { BridgeCommandType, BridgeRequest, BridgeResponse, Commands, HostInputEvent, HostLifecycleEvent, HostReadyRequest, HostNativeBackRequest } from './generated/bridge.generated';
export * from './generated/bridge.generated';

interface WebViewMessageEvent {
  data: unknown;
}

interface WebViewHost {
  postMessage(message: unknown): void;
  addEventListener?(type: 'message', handler: (event: WebViewMessageEvent) => void): void;
  removeEventListener?(type: 'message', handler: (event: WebViewMessageEvent) => void): void;
}

interface BridgeRequestOptions {
  timeoutMs?: number;
  onRequestId?: (id: string) => void;
}

interface PendingBridgeRequest {
  resolve(value: unknown): void;
  reject(reason?: unknown): void;
  timeout: ReturnType<typeof setTimeout>;
}

interface BridgeState {
  inputListeners: Set<(event: HostInputEvent) => void>;
  lastInputSequence: number | null;
  latestPlaybackId?: string;
  lifecycleListeners: Set<(event: HostLifecycleEvent) => void>;
  pending: Map<string, PendingBridgeRequest>;
}

const bridgeStates = new WeakMap<WebViewHost, BridgeState>();
const readyHosts = new WeakSet<WebViewHost>();

declare global {
  interface Window {
    chrome?: {
      webview?: WebViewHost;
    };
  }
}

export function createBridgeRequest<K extends BridgeCommandType>(
  type: K,
  payload: Commands[K]["payload"],
  id = createRequestId(),
): BridgeRequest<K> {
  return {
    id,
    type,
    payload,
  };
}

export function isWebViewBridgeAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.chrome?.webview?.postMessage === 'function';
}

export async function requestBridge<K extends BridgeCommandType>(
  type: K,
  ...args: Commands[K]['payload'] extends Commands['auth.bootstrap']['payload']
    ? [payload?: Commands[K]['payload'], options?: BridgeRequestOptions]
    : [payload: Commands[K]['payload'], options?: BridgeRequestOptions]
): Promise<Commands[K]['result']> {
  type TResult = Commands[K]['result'];
  const [payload = {}, options = {}] = args;
  if (!isWebViewBridgeAvailable()) {
    throw new Error('Noira catalog requires the WebView2 host.');
  }

  const webview = window.chrome?.webview;
  if (!webview?.addEventListener || !webview.removeEventListener) {
    throw new Error('WebView2 bridge does not support response message events.');
  }

  const request = createBridgeRequest(type, payload);
  options.onRequestId?.(request.id);
  const timeoutMs = options.timeoutMs ?? 20000;
  const state = getBridgeState(webview);
  return await new Promise<TResult>((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!state.pending.delete(request.id)) {
        return;
      }

      reject(new Error('Timed out waiting for native WebView2 response.'));
    }, timeoutMs);

    state.pending.set(request.id, {
      resolve: (value) => resolve(value as TResult),
      reject,
      timeout,
    });

    try {
      if (type === 'playback.nativePlayItem') {
        state.latestPlaybackId = 'playbackId' in payload && typeof payload.playbackId === 'string'
          ? payload.playbackId : undefined;
      }
      webview.postMessage(request);
    } catch (cause) {
      clearTimeout(timeout);
      state.pending.delete(request.id);
      reject(cause);
    }
  });
}

export function subscribeHostLifecycle(
  listener: (event: HostLifecycleEvent) => void,
): () => void {
  const webview = typeof window !== 'undefined' ? window.chrome?.webview : undefined;
  if (
    !webview ||
    typeof webview.postMessage !== 'function' ||
    !webview.addEventListener ||
    !webview.removeEventListener
  ) {
    return () => undefined;
  }

  const state = getBridgeState(webview);
  state.lifecycleListeners.add(listener);
  return () => {
    state.lifecycleListeners.delete(listener);
  };
}

export function subscribeHostInput(
  listener: (event: HostInputEvent) => void,
): () => void {
  const webview = typeof window !== 'undefined' ? window.chrome?.webview : undefined;
  if (
    !webview ||
    typeof webview.postMessage !== 'function' ||
    !webview.addEventListener ||
    !webview.removeEventListener
  ) {
    return () => undefined;
  }

  const state = getBridgeState(webview);
  state.inputListeners.add(listener);
  return () => {
    state.inputListeners.delete(listener);
  };
}

export function postHostReady(force = false, returnId?: number): boolean {
  const webview = typeof window !== 'undefined' ? window.chrome?.webview : undefined;
  if (!webview || typeof webview.postMessage !== 'function') {
    return false;
  }
  if (!force && readyHosts.has(webview)) {
    return true;
  }

  const request: HostReadyRequest = {
    type: 'host.ready',
    ...(Number.isSafeInteger(returnId) ? { returnId } : {}),
    inputVersion: hostInputVersion,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  };
  try {
    webview.postMessage(request);
    readyHosts.add(webview);
    return true;
  } catch {
    return false;
  }
}

export function postNativeBack(): boolean {
  const webview = typeof window !== 'undefined' ? window.chrome?.webview : undefined;
  if (!webview || typeof webview.postMessage !== 'function') {
    return false;
  }

  const request: HostNativeBackRequest = {
    type: 'host.nativeBack',
  };
  try {
    webview.postMessage(request);
    return true;
  } catch {
    return false;
  }
}

function getBridgeState(webview: WebViewHost): BridgeState {
  const existing = bridgeStates.get(webview);
  if (existing) {
    return existing;
  }

  const state: BridgeState = {
    inputListeners: new Set(),
    lastInputSequence: null,
    lifecycleListeners: new Set(),
    pending: new Map(),
  };
  webview.addEventListener?.('message', (event) => {
    if (isHostLifecycleEvent(event.data)) {
      // Filter before *all* subscribers, including focus recovery. Repeated
      // current returns must still be acknowledged if host.ready was lost.
      if (event.data.event === 'playback-returned' && event.data.playbackId &&
          state.latestPlaybackId && event.data.playbackId !== state.latestPlaybackId) return;
      for (const listener of [...state.lifecycleListeners]) {
        listener(event.data);
      }
      return;
    }

    if (isHostInputEvent(event.data)) {
      if (
        state.lastInputSequence !== null &&
        event.data.sequence <= state.lastInputSequence
      ) {
        return;
      }

      state.lastInputSequence = event.data.sequence;
      for (const listener of [...state.inputListeners]) {
        listener(event.data);
      }
      return;
    }

    if (!isBridgeResponse(event.data)) {
      return;
    }

    const response = event.data;
    const pending = state.pending.get(response.id);
    if (!pending) {
      return;
    }

    state.pending.delete(response.id);
    clearTimeout(pending.timeout);
    if (response.ok) {
      pending.resolve(response.result);
    } else {
      pending.reject(Object.assign(new Error(response.error.message), { code: response.error.code }));
    }
  });
  bridgeStates.set(webview, state);
  return state;
}

function isHostLifecycleEvent(value: unknown): value is HostLifecycleEvent {
  return (
    isRecord(value) &&
    value.type === 'host.lifecycle' &&
    ((value.event === 'session-expired' && typeof value.serverId === 'string' && typeof value.scope === 'string') ||
      value.event === 'activated-home' || value.event === 'memory-pressure' || value.event === 'playback-returned' ||
      (value.event === 'playback-report-result' && typeof value.playbackId === 'string' &&
        typeof value.outcome === 'string' && ['accepted','denied','rejected','unknown'].includes(value.outcome)) ||
      (value.event === 'gamepad-presence' && typeof value.connected === 'boolean'))
  );
}

function isHostInputEvent(value: unknown): value is HostInputEvent {
  return (
    isRecord(value) &&
    value.type === 'host.input' &&
    value.version === hostInputVersion &&
    Number.isSafeInteger(value.sequence) &&
    (value.sequence as number) >= 0 &&
    isHostInputCommand(value.command) &&
    isHostInputPhase(value.phase) &&
    isHostInputSource(value.source) &&
    Number.isSafeInteger(value.timestamp) &&
    (value.timestamp as number) >= 0
  );
}

function isBridgeResponse(value: unknown): value is BridgeResponse {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.ok !== 'boolean') {
    return false;
  }

  if (value.ok) {
    return 'result' in value;
  }

  return (
    isRecord(value.error) &&
    typeof value.error.code === 'string' &&
    typeof value.error.message === 'string'
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }

  return 'request-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}
