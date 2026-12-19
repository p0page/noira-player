import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type {
  FormEvent,
  InputHTMLAttributes,
  KeyboardEvent,
} from 'react';
import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import { ArrowRight, LockKeyhole, Server, UserRound, type LucideIcon } from 'lucide-react';
import type { HostInputEvent } from '../bridge';
import { requestBridge } from '../bridge';
import { resolveServerAddress, type ServerAddress, type ServerProtocol } from '../serverAddress';
import { Focusable, useNoiraFocusable } from '../focus/Focusable';
import {
  useFocusNavigationPolicy,
  useGlobalInputHandler,
  useNoiraFocusRegistry,
  useNoiraFocusScope,
} from '../focus/FocusProvider';
import { FocusScope } from '../focus/FocusScope';

const retryScopeKey = 'auth-status';
const retryFocusKey = 'auth:retry';
const loginScopeKey = 'auth-login';
const serverUrlFocusKey = 'auth:server-url';
const usernameFocusKey = 'auth:username';
const passwordFocusKey = 'auth:password';
const submitFocusKey = 'auth:submit';
const loginFocusOrder = [
  serverUrlFocusKey,
  usernameFocusKey,
  passwordFocusKey,
  submitFocusKey,
] as const;
const fieldByFocusKey = {
  [serverUrlFocusKey]: 'serverUrl',
  [usernameFocusKey]: 'username',
  [passwordFocusKey]: 'password',
} as const;
type LoginField = keyof typeof fieldByFocusKey;

export interface LoadingSessionViewProps {
  busy: boolean;
  error: string;
  onRetry: () => void;
}

export function LoadingSessionView({
  busy,
  error,
  onRetry,
}: LoadingSessionViewProps) {
  const content = (
    <section
      className="status-view"
      aria-busy={busy || undefined}
      aria-labelledby="loading-title"
    >
      <h1 id="loading-title" className="launch-mark" aria-label="Noira" />
      {error ? (
        <p className="status-view__message" role="alert">
          {error}
        </p>
      ) : (
        <p className="status-view__message" role="status">
          正在连接媒体库…
        </p>
      )}
      {error ? (
        <Focusable
          aria-label="重新连接"
          disabled={busy}
          focusKey={retryFocusKey}
          onSelect={onRetry}
        >
          重新连接
        </Focusable>
      ) : null}
    </section>
  );

  return (
    <main className={error ? 'auth-page' : 'auth-page auth-page--launch'}>
      {error ? (
        <FocusScope
          defaultFocusKey={retryFocusKey}
          orderedKeys={[retryFocusKey]}
          scopeKey={retryScopeKey}
        >
          {content}
        </FocusScope>
      ) : (
        content
      )}
    </main>
  );
}

export interface LoginViewProps {
  busy: boolean;
  error: string;
  errorRequestId: number;
  nativeTextEntry?: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>, address: ServerAddress | null) => void;
}

export function LoginView({
  busy,
  error,
  errorRequestId,
  nativeTextEntry = false,
  onSubmit,
}: LoginViewProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const recoveryFocusKeyRef = useRef<string>(serverUrlFocusKey);
  const recoveryRequestIdRef = useRef(0);
  const [engagedFocusKey, setEngagedFocusKey] = useState<string | null>(null);
  const nativeEditorPending = useRef(false);
  const [server, setServer] = useState('');
  const [protocol, setProtocol] = useState<ServerProtocol>();
  const address = resolveServerAddress(server, protocol);
  const updateServer = useCallback((value: string) => {
    setServer(value);
    setProtocol(undefined);
  }, []);

  function switchProtocol() {
    if (address && !address.explicit && !busy) {
      setProtocol(address.protocol === 'https' ? 'http' : 'https');
    }
  }
  const [editorError, setEditorError] = useState('');
  const [recoveryRequest, setRecoveryRequest] = useState<{
    focusKey: string;
    requestId: number;
  } | null>(null);

  useEffect(() => {
    if (!error) {
      setRecoveryRequest(null);
      return;
    }

    recoveryRequestIdRef.current += 1;
    setRecoveryRequest({
      focusKey: recoveryFocusKeyRef.current,
      requestId: recoveryRequestIdRef.current,
    });
  }, [error, errorRequestId]);

  const exitTextEntry = useCallback(() => {
    if (!engagedFocusKey) {
      return false;
    }

    const activeInput =
      document.activeElement instanceof HTMLInputElement
        ? document.activeElement
        : null;
    setEngagedFocusKey(null);
    activeInput?.blur();
    queueMicrotask(() => activeInput?.focus());
    return true;
  }, [engagedFocusKey]);

  const editNativeField = useCallback(async (focusKey: LoginField) => {
    const field = fieldByFocusKey[focusKey];
    const input = formRef.current?.elements.namedItem(field);
    if (busy || nativeEditorPending.current || !(input instanceof HTMLInputElement)) {
      return;
    }
    nativeEditorPending.current = true;
    setEditorError('');
    let restoreKey: string = focusKey;
    try {
      const result = await requestBridge<{ value: string | null }>(
        'auth.editField', { field, value: input.value }, { timeoutMs: 600_000 },
      );
      if (input.isConnected && typeof result.value === 'string') {
        if (field === 'serverUrl' && input.value !== result.value) updateServer(result.value);
        input.value = result.value;
        if (input.value) {
          restoreKey = loginFocusOrder[loginFocusOrder.indexOf(focusKey) + 1];
        }
      }
    } catch {
      setEditorError('无法打开键盘，请按 A 重试。');
    } finally {
      nativeEditorPending.current = false;
      if (input.isConnected) {
        await setFocus(restoreKey);
      }
    }
  }, [busy, updateServer]);

  const handleHostInput = useCallback(
    (input: HostInputEvent): boolean => {
      if (nativeEditorPending.current || busy) {
        return true;
      }
      if (!engagedFocusKey) {
        if (input.phase === 'pressed' && !formRef.current?.contains(document.activeElement)
          && ['accept', 'moveUp', 'moveDown'].includes(input.command)) {
          void setFocus(serverUrlFocusKey);
          return true;
        }
        return false;
      }

      if (input.command === 'back' && input.phase === 'pressed') {
        return exitTextEntry();
      }

      return true;
    },
    [busy, engagedFocusKey, exitTextEntry],
  );
  useGlobalInputHandler(handleHostInput);

  // Physical keys and translated controller events follow the same tab order.
  function handleNavigationKey(event: KeyboardEvent<HTMLFormElement>) {
    if (engagedFocusKey || event.nativeEvent.isComposing || !(event.target instanceof HTMLElement)) {
      return;
    }
    const key = event.target.dataset.focusKey;
    const index = loginFocusOrder.findIndex((item) => item === key);
    if (index < 0) return;
    if (key === serverUrlFocusKey && address && !address.explicit &&
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) switchProtocol();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const next = loginFocusOrder[index + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next && !busy && !nativeEditorPending.current) void setFocus(next);
    } else if (event.key === 'Enter' && key === submitFocusKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) event.currentTarget.requestSubmit();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (busy || nativeEditorPending.current) {
      event.preventDefault();
      return;
    }
    setEditorError('');
    const data = new FormData(event.currentTarget);
    recoveryFocusKeyRef.current = !String(data.get('serverUrl') || '').trim()
      ? serverUrlFocusKey
      : !String(data.get('username') || '').trim()
        ? usernameFocusKey
        : !String(data.get('password') || '')
          ? passwordFocusKey
          : serverUrlFocusKey;
    onSubmit(event, resolveServerAddress(String(data.get('serverUrl') || ''), protocol));
  }

  return (
    <main className="auth-page auth-page--login">
      <div className="login-brand" aria-hidden="true"><span className="launch-mark" />NOIRA</div>
      <FocusScope
        boundaryDirections={['left', 'right']}
        defaultFocusKey={serverUrlFocusKey}
        orderedKeys={loginFocusOrder}
        restoreFocusKey={recoveryRequest?.focusKey}
        restoreRequestId={recoveryRequest?.requestId}
        scopeKey={loginScopeKey}
      >
        <form
          ref={formRef}
          aria-busy={busy || undefined}
          className="login-form"
          noValidate
          onKeyDownCapture={handleNavigationKey}
          onSubmit={handleSubmit}
        >
          <h1>连接服务器</h1>
          <div className="login-server">
            <AuthTextInput
              autoComplete="url"
              icon={Server}
              engaged={engagedFocusKey === serverUrlFocusKey}
              focusKey={serverUrlFocusKey}
              label="服务器地址"
              placeholder="输入 IP 或域名"
              onChange={event => updateServer(event.currentTarget.value)}
              spellCheck={false}
              autoCapitalize="none"
              name="serverUrl"
              onOpenNativeEditor={nativeTextEntry ? () => void editNativeField(serverUrlFocusKey) : undefined}
              onEngagedChange={(engaged) =>
                setEngagedFocusKey(engaged ? serverUrlFocusKey : null)
              }
              required
              type="text"
              inputMode="url"
            />
            {address && (
              <button className="login-protocol" type="button"
                disabled={busy || address.explicit} tabIndex={-1}
                aria-label={`${address.protocol.toUpperCase()} 端口 ${address.port}${address.explicit ? '' : '，切换协议'}`}
                onClick={() => {
                  switchProtocol();
                  void setFocus(serverUrlFocusKey);
                }}>
                {!address.explicit && <span aria-hidden="true">↔ </span>}
                {address.protocol.toUpperCase()} · {address.port}
              </button>
            )}
          </div>
          <AuthTextInput
            autoComplete="username"
            icon={UserRound}
            engaged={engagedFocusKey === usernameFocusKey}
            focusKey={usernameFocusKey}
            label="用户名"
            name="username"
            onOpenNativeEditor={nativeTextEntry ? () => void editNativeField(usernameFocusKey) : undefined}
            onEngagedChange={(engaged) =>
              setEngagedFocusKey(engaged ? usernameFocusKey : null)
            }
            required
          />
          <AuthTextInput
            autoComplete="current-password"
            icon={LockKeyhole}
            engaged={engagedFocusKey === passwordFocusKey}
            focusKey={passwordFocusKey}
            label="密码"
            name="password"
            onOpenNativeEditor={nativeTextEntry ? () => void editNativeField(passwordFocusKey) : undefined}
            onEngagedChange={(engaged) =>
              setEngagedFocusKey(engaged ? passwordFocusKey : null)
            }
            required
            type="password"
          />
          <Focusable
            className="login-form__submit"
            disabled={busy}
            focusKey={submitFocusKey}
            onSelect={() => formRef.current?.requestSubmit()}
          >
            {busy ? '正在登录…' : '登录 Emby'}
            {!busy && <ArrowRight aria-hidden="true" />}
          </Focusable>
          <p
            className="login-form__status"
            role={editorError || error ? 'alert' : 'status'}
          >
            {editorError || error || (!busy && (
              engagedFocusKey
                ? <><kbd>Enter</kbd> 完成输入</>
                : <><kbd>↑ ↓</kbd> 切换 <kbd>{nativeTextEntry ? 'A' : 'Enter'}</kbd> 确认</>
            ))}
          </p>
        </form>
      </FocusScope>
    </main>
  );
}

interface AuthTextInputProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    | 'children'
    | 'className'
    | 'onBlur'
    | 'onClick'
    | 'onKeyDown'
    | 'readOnly'
    | 'ref'
  > {
  engaged: boolean;
  focusKey: string;
  icon: LucideIcon;
  label: string;
  onEngagedChange: (engaged: boolean) => void;
  onOpenNativeEditor?: () => void;
}

function AuthTextInput({
  engaged,
  focusKey,
  icon: Icon,
  label,
  onEngagedChange,
  onOpenNativeEditor,
  ...inputProps
}: AuthTextInputProps) {
  const policy = useFocusNavigationPolicy();
  const registry = useNoiraFocusRegistry();
  const scope = useNoiraFocusScope();
  const ownerRef = useRef<object | null>(null);
  if (ownerRef.current === null) {
    ownerRef.current = {};
  }
  const owner = ownerRef.current;
  const [ownershipReady, setOwnershipReady] = useState(false);
  const registration = useNoiraFocusable<HTMLInputElement>({
    focusKey,
    onFocus: () => policy.remember(scope.scopeKey, focusKey, scope.orderedKeys),
  });

  useLayoutEffect(() => {
    const releaseKey = registry.claimFocusKey(focusKey, owner);
    let releaseChild: (() => void) | null = null;
    try {
      releaseChild = scope.controller.registerChild(focusKey, true);
    } catch (error) {
      releaseKey();
      throw error;
    }

    setOwnershipReady(true);
    return () => {
      releaseChild?.();
      releaseKey();
    };
  }, [focusKey, owner, registry, scope.controller]);

  useEffect(() => {
    if (!ownershipReady) {
      return;
    }

    let cancelled = false;
    queueMicrotask(() => {
      const input = registration.ref.current;
      if (
        !cancelled &&
        input &&
        document.activeElement !== input &&
        registry.canHandoffDomFocus(focusKey, owner)
      ) {
        input.focus();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [focusKey, owner, ownershipReady, registration.ref, registry]);

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) {
      event.stopPropagation();
      return;
    }
    if (event.key === 'Escape' && engaged) {
      event.preventDefault();
      event.stopPropagation();
      const input = event.currentTarget;
      onEngagedChange(false);
      input.blur();
      queueMicrotask(() => input.focus());
      return;
    }

    if (engaged && event.key.startsWith('Arrow')) {
      event.stopPropagation();
      return;
    }

    if (event.key !== 'Enter') {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (onOpenNativeEditor) {
      onOpenNativeEditor();
    } else {
      onEngagedChange(!engaged);
    }
  }

  return ownershipReady ? (
    <label className="login-field">
      <Icon aria-hidden="true" />
      <span>{label}</span>
      <input
        {...inputProps}
        ref={registration.ref}
        aria-label={label}
        aria-required={inputProps.required || undefined}
        data-focus-key={registration.focusKey}
        data-text-engaged={engaged || undefined}
        onBlur={() => {
          if (engaged) {
            onEngagedChange(false);
          }
        }}
        onClick={onOpenNativeEditor ?? (() => onEngagedChange(true))}
        onKeyDown={handleKeyDown}
        readOnly={!engaged}
      />
    </label>
  ) : null;
}
