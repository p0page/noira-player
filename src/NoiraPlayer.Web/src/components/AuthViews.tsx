import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type {
  FormEvent,
  FormEventHandler,
  InputHTMLAttributes,
  KeyboardEvent,
} from 'react';
import type { HostInputEvent } from '../bridge';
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
      <h1 id="loading-title">Noira</h1>
      {error ? (
        <p className="status-view__message" role="alert">
          {error}
        </p>
      ) : (
        <p className="status-view__message" role="status">
          Loading your session…
        </p>
      )}
      {error ? (
        <Focusable
          aria-label="Retry loading Noira"
          disabled={busy}
          focusKey={retryFocusKey}
          onSelect={onRetry}
        >
          Retry
        </Focusable>
      ) : null}
    </section>
  );

  return (
    <main className="app-page app-page--centered">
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
  onSubmit: FormEventHandler<HTMLFormElement>;
}

export function LoginView({
  busy,
  error,
  errorRequestId,
  onSubmit,
}: LoginViewProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const recoveryFocusKeyRef = useRef<string>(serverUrlFocusKey);
  const recoveryRequestIdRef = useRef(0);
  const [engagedFocusKey, setEngagedFocusKey] = useState<string | null>(null);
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

  const handleHostInput = useCallback(
    (input: HostInputEvent): boolean => {
      if (!engagedFocusKey) {
        return false;
      }

      if (input.command === 'back' && input.phase === 'pressed') {
        return exitTextEntry();
      }

      return true;
    },
    [engagedFocusKey, exitTextEntry],
  );
  useGlobalInputHandler(handleHostInput);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    recoveryFocusKeyRef.current = !String(data.get('serverUrl') || '').trim()
      ? serverUrlFocusKey
      : !String(data.get('username') || '').trim()
        ? usernameFocusKey
        : !String(data.get('password') || '')
          ? passwordFocusKey
          : serverUrlFocusKey;
    onSubmit(event);
  }

  return (
    <main className="app-page app-page--centered">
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
          onSubmit={handleSubmit}
        >
          <h1>Noira</h1>
          <AuthTextInput
            autoComplete="url"
            engaged={engagedFocusKey === serverUrlFocusKey}
            focusKey={serverUrlFocusKey}
            label="Server URL"
            name="serverUrl"
            onEngagedChange={(engaged) =>
              setEngagedFocusKey(engaged ? serverUrlFocusKey : null)
            }
            required
            type="url"
          />
          <AuthTextInput
            autoComplete="username"
            engaged={engagedFocusKey === usernameFocusKey}
            focusKey={usernameFocusKey}
            label="Username"
            name="username"
            onEngagedChange={(engaged) =>
              setEngagedFocusKey(engaged ? usernameFocusKey : null)
            }
            required
          />
          <AuthTextInput
            autoComplete="current-password"
            engaged={engagedFocusKey === passwordFocusKey}
            focusKey={passwordFocusKey}
            label="Password"
            name="password"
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
            Log in
          </Focusable>
          <p
            className="login-form__status"
            role={error ? 'alert' : 'status'}
          >
            {error ||
              (busy
                ? 'Signing in…'
                : engagedFocusKey
                  ? 'Editing field. Press B to return to navigation.'
                  : 'Press A to edit a field.')}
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
  label: string;
  onEngagedChange: (engaged: boolean) => void;
}

function AuthTextInput({
  engaged,
  focusKey,
  label,
  onEngagedChange,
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
    onEngagedChange(!engaged);
  }

  return ownershipReady ? (
    <label>
      {label}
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
        onClick={() => onEngagedChange(true)}
        onKeyDown={handleKeyDown}
        readOnly={!engaged}
      />
    </label>
  ) : null;
}
