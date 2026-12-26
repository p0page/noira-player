import { t, bilingual } from '../i18n';
import { useLanguagePicker } from './LanguagePicker';
import { useFormFocus } from '../focus/useFormFocus';
import { loginLanes } from '../focus/regionNavigation';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type {
  FormEvent,
  InputHTMLAttributes,
} from 'react';
import { OrbitAction } from './OrbitAction';
import { ArrowRight, ChevronDown, Pencil, X, Globe, Hash, LockKeyhole, Server, UserRound, type LucideIcon } from 'lucide-react';
import { editWithHost } from '../editorBounds';
import { connectionFields, type ConnectionDraft, type ServerAddress, type ServerProtocol } from '../serverAddress';
import { Focusable, useFocusableInput } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { LoginBrand } from './LoginBrand';

const retryScopeKey = 'auth-status';
const retryFocusKey = 'auth:retry';
const loginScopeKey = 'auth-login';
const serverUrlFocusKey = 'auth:server-url';
const usernameFocusKey = 'auth:username';
const passwordFocusKey = 'auth:password';
const submitFocusKey = 'auth:submit';
const portFocusKey = 'auth:port';
const fieldByFocusKey = {
  [serverUrlFocusKey]: 'serverUrl',
  [portFocusKey]: 'port',
  [usernameFocusKey]: 'username',
  [passwordFocusKey]: 'password',
  'auth:alias': 'alias',
  'route:url': 'serverUrl',
  'route:port': 'port',
  'route:name': 'alias',
} as const;
type EditorField = keyof typeof fieldByFocusKey;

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
          {t('正在连接媒体库…')}
        </p>
      )}
      {error ? (
        <Focusable
          aria-label={t('重新连接')}
          disabled={busy}
          focusKey={retryFocusKey}
          onSelect={onRetry}
        >
          {t('重新连接')}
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
  serverMode?: 'add' | 'renew';
  onBack?: () => void;
  initialAccount?: { serverUrl: string; userName: string };
  busy: boolean;
  error: string;
  errorRequestId: number;
  nativeTextEntry?: boolean;
  credentialError?: boolean;
  onClearError?: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>, address: ServerAddress | null, saveOnly?: boolean) => void;
}

function isAddressField(name: string) {
  return name === 'serverUrl' || name === 'port';
}

type EditorOptions = Pick<Parameters<typeof useFormFocus>[0], 'scopeKey' | 'defaultFocusKey' | 'next' | 'closeModal' | 'onBack'> & {
  mode: 'route' | 'login';
  initialUrl?: string;
  busy: boolean;
  nativeTextEntry: boolean;
  onClearError?: () => void;
};

export function useConnectionEditor({
  mode, initialUrl, busy, nativeTextEntry, onClearError, onBack, ...options
}: EditorOptions) {
  const route = mode === 'route';
  const formRef = useRef<HTMLFormElement>(null);
  const [engagedFocusKey, setEngagedFocusKey] = useState<EditorField | null>(null);
  const nativeEditorPending = useRef(false);
  const [draft, setDraft] = useState<ConnectionDraft>(() => connectionFields({
    host: initialUrl ?? '', port: '', protocol: 'https',
  }).normalized);
  const fields = connectionFields(draft);
  const [editorError, setEditorError] = useState('');
  const beforeEdit = useRef<{ draft: ConnectionDraft; value: string } | null>(null);

  const cancelEdit = useCallback(() => {
    const snapshot = beforeEdit.current;
    if (snapshot && document.activeElement instanceof HTMLInputElement) {
      if (engagedFocusKey && isAddressField(fieldByFocusKey[engagedFocusKey])) {
        setDraft(snapshot.draft);
      } else {
        document.activeElement.value = snapshot.value;
      }
    }
    beforeEdit.current = null;
    setEngagedFocusKey(null);
  }, [engagedFocusKey]);

  const focus = useFormFocus({
    ...options, root: formRef, editing: !!engagedFocusKey && !busy, cancel: cancelEdit,
    blocked: () => busy || nativeEditorPending.current,
    onBack: onBack && (() => { if (!nativeEditorPending.current) onBack(); }),
  });

  function clearError() {
    setEditorError('');
    onClearError?.();
  }

  function chooseProtocol(protocol: ServerProtocol) {
    if (busy || nativeEditorPending.current) return;
    clearError();
    if (protocol !== fields.protocol || !fields.normalized.protocol) {
      setDraft({ ...fields.normalized, protocol, standardPort: false });
    }
  }

  function finishField(key: EditorField, value: string) {
    const name = fieldByFocusKey[key];
    if (isAddressField(name)) {
      const next = connectionFields(name === 'serverUrl'
        ? { ...draft, host: value } : { ...fields.normalized, port: value });
      setDraft(next.normalized);
      if (name === 'serverUrl' && !next.validHost) return t('请填写有效的域名、IP 或完整网址。');
      if (name === 'port' && !next.validPort) return t('端口请留空或填写 1–65535。');
    }
    if (key === usernameFocusKey && !value.trim()) return t('请填写用户名。');
    return '';
  }

  async function editNativeField(focusKey: EditorField) {
    const field = fieldByFocusKey[focusKey];
    const input = formRef.current?.elements.namedItem(field);
    if (busy || nativeEditorPending.current || !(input instanceof HTMLInputElement)) {
      return;
    }
    nativeEditorPending.current = true;
    clearError();
    let accepted = false;
    try {
      const result = await editWithHost(input, field, input.value);
      if (input.isConnected && typeof result.value === 'string') {
        if (!isAddressField(field)) input.value = field === 'alias' ? result.value.slice(0, 32) : result.value;
        const issue = finishField(focusKey, result.value);
        if (issue) setEditorError(issue);
        else accepted = true;
      }
    } catch {
      setEditorError(t('无法打开键盘，请按 A 重试。'));
    } finally {
      nativeEditorPending.current = false;
      if (input.isConnected) {
        focus.finishEditor(focusKey, accepted);
      }
    }
  }

  function binding(key: EditorField) {
    return {
      name: fieldByFocusKey[key],
      disabled: busy,
      focusKey: key,
      engaged: engagedFocusKey === key,
      onOpenNativeEditor: nativeTextEntry ? () => void editNativeField(key) : undefined,
      onEngagedChange: (engaged: boolean) => {
        if (engaged && !beforeEdit.current) {
          const input = formRef.current?.elements.namedItem(fieldByFocusKey[key]);
          if (input instanceof HTMLInputElement) beforeEdit.current = { draft, value: input.value };
        }
        if (!engaged) beforeEdit.current = null;
        setEngagedFocusKey(engaged ? key : null);
      },
      onFinish: (value: string) => setEditorError(finishField(key, value)),
    };
  }

  function validate() {
    const failed = !fields.validHost ? (route ? 'route:url' : serverUrlFocusKey)
      : !fields.validPort ? (route ? 'route:port' : portFocusKey) : null;
    if (failed) {
      setEditorError(finishField(failed, !fields.validHost ? draft.host : fields.normalized.port));
      focus.recover(failed);
      return null;
    }
    setEditorError('');
    setDraft(fields.normalized);
    return fields.address;
  }

  return { route, formRef, focus, busy, binding, nativeEditorPending, engagedFocusKey, editorError, setEditorError,
    clearError, draft, setDraft, fields, chooseProtocol, validate };
}

export function ConnectionInputs({ editor }: { editor: ReturnType<typeof useConnectionEditor> }) {
  const { route, binding, draft, setDraft, fields, chooseProtocol, busy } = editor;
  return <>
    <div className="login-server">
      <AuthTextInput {...binding(route ? 'route:url' : serverUrlFocusKey)} autoComplete="url" icon={Server}
        label={route ? bilingual('线路地址', 'Route address') : t('服务器地址')} placeholder={t('192.168.1.10 或 media.example')}
        value={draft.host} aria-describedby="address-help"
        onChange={event => setDraft({ ...draft, host: event.currentTarget.value })}
        spellCheck={false} autoCapitalize="none" required inputMode="url" />
      <p id="address-help" aria-live="polite">{fields.protocol === 'http'
        ? t('HTTP 不加密登录信息，仅建议在可信局域网使用')
        : t('只需填写 IP 或域名，也可粘贴完整网址')}</p>
    </div>
    <div className="login-connection">
      <div className="login-protocols" role="group" aria-label={t('连接协议')}>
        <span>{t('协议')}</span>
        {(['http', 'https'] as const).map(protocol => (
          <Focusable key={protocol} focusKey={(route ? 'route:' : 'auth:') + protocol}
            className="login-protocol" disabled={busy}
            aria-pressed={fields.protocol === protocol}
            onSelect={() => chooseProtocol(protocol)}>
            {protocol.toUpperCase()}
          </Focusable>
        ))}
      </div>
      <AuthTextInput {...binding(route ? 'route:port' : portFocusKey)} icon={Hash} label={t('端口')} optional
        autoComplete="off" inputMode="numeric" placeholder={String(fields.defaultPort)}
        value={fields.normalized.port}
        onChange={event => setDraft({ ...fields.normalized, port: event.currentTarget.value })} />
    </div>
  </>;
}

export function LoginView({
  initialAccount, serverMode, onBack,
  busy,
  error,
  errorRequestId,
  nativeTextEntry = false,
  credentialError,
  onClearError,
  onSubmit,
}: LoginViewProps) {
  const language = useLanguagePicker(() => recover('auth:language'));
  const editor = useConnectionEditor({
    mode: 'login', initialUrl: initialAccount?.serverUrl, busy, nativeTextEntry, onClearError: error ? onClearError : undefined,
    scopeKey: loginScopeKey, defaultFocusKey: serverMode === 'renew' ? passwordFocusKey : serverUrlFocusKey,
    onBack, closeModal: language.open ? language.close : undefined,
    next: {
      [serverUrlFocusKey]: usernameFocusKey, [portFocusKey]: usernameFocusKey,
      [usernameFocusKey]: passwordFocusKey, [passwordFocusKey]: serverMode === 'add' ? 'auth:alias' : submitFocusKey, 'auth:alias': submitFocusKey,
    },
  });
  const { formRef, focus, fields, editorError, setEditorError, engagedFocusKey, binding, nativeEditorPending, clearError } = editor;
  const { recover } = focus;
  const lanes = loginLanes(fields.protocol);
  const only = useRef(false);
  if (serverMode) {
    lanes[0] = {id:'heading', cells:[{key:'auth:language',center:0},{key:'auth:close',center:1}]};
    if (serverMode === 'renew') lanes.splice(1, 2);
    if (serverMode === 'add') {
      lanes.splice(-1,1, {id:'alias', cells:[{key:'auth:alias',center:0}]},
        {id:'submit',cells:[{key:submitFocusKey,center:0},{key:'auth:only',center:1}]});
    }
  }
  useEffect(() => {
    if(serverMode) recover(serverMode === 'renew' ? passwordFocusKey : serverUrlFocusKey);
  }, [serverMode,recover]);

  useEffect(() => {
    if (error) recover(credentialError || serverMode === 'renew' ? passwordFocusKey : serverUrlFocusKey);
  }, [error, errorRequestId, credentialError, recover, serverMode]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || language.open || nativeEditorPending.current) return;
    const address = editor.validate();
    if (!address) return;
    if (!String(new FormData(event.currentTarget).get('username') ?? '').trim()) {
      setEditorError(t('请填写用户名。'));
      recover(usernameFocusKey);
      return;
    }
    onSubmit(event, address, only.current);
  }

  return (
    <>
    <main className="auth-page auth-page--login" inert={language.open}>
      {serverMode ? <div className="sky-space"/> : <LoginBrand />}
      <FocusScope
        {...focus.scopeProps}
        scopeKey={loginScopeKey}
        lanes={lanes}
        orderedKeys={lanes.flatMap(row => row.cells.map(cell => cell.key))}
      >
        <form
          ref={formRef}
          aria-busy={busy || undefined}
          className="login-form"
          noValidate
          onChange={clearError}
          onSubmit={handleSubmit}
        >
          <div className="login-heading">
            <h1>{serverMode === 'add' ? bilingual('添加服务器','Add server') : serverMode === 'renew' ? bilingual('重新登录','Sign in again') : t('连接服务器')}</h1>
            <Focusable className="login-language" focusKey="auth:language" type="button"
              disabled={busy} aria-haspopup="dialog" aria-expanded={language.open}
              aria-label={t('语言') + ' · ' + language.current.name}
              onSelect={() => {
                if (nativeEditorPending.current) return;
                clearError();
                language.show();
              }}>
              <Globe aria-hidden="true" /><span>{language.current.name}</span><ChevronDown aria-hidden="true" />
            </Focusable>
            {onBack && <Focusable focusKey="auth:close" className="server-close" onSelect={onBack} aria-label={t('关闭')}><X/></Focusable>}
          </div>
          {serverMode === 'renew' ? <div className="login-server renewal-address">
            <div className="login-field">
              <span id="renewal-label">{t('服务器地址')}</span>
              <div role="textbox" aria-readonly="true" aria-disabled="true" aria-labelledby="renewal-label"
                aria-describedby="address-help">{initialAccount?.serverUrl}</div>
            </div>
            <p id="address-help">{bilingual('如需更换地址，请在「切换服务器」中选择「添加服务器」。',
              'To change this address, choose Add server in Switch server.')}</p>
          </div> : <ConnectionInputs editor={editor} />}
          <AuthTextInput {...binding(usernameFocusKey)} autoComplete="username" defaultValue={initialAccount?.userName}
            icon={UserRound} label={t('用户名')} placeholder={t('输入用户名')} required />
          <AuthTextInput {...binding(passwordFocusKey)} autoComplete="current-password"
            icon={LockKeyhole} label={t('密码')} placeholder={t('无密码可留空')} type="password" />
          {serverMode === 'add' && <AuthTextInput {...binding('auth:alias')} icon={Pencil} optional maxLength={32}
            label={bilingual('显示名称','Display name')} placeholder={bilingual('默认使用服务器名称','Defaults to server name')} />}
          {serverMode === 'add' && <small className="shared-login">{bilingual('此设备上的使用者可直接进入已保存的账号。','Anyone on this device can use saved accounts.')}</small>}
          <div className="login-choices">
          <OrbitAction
            icon={ArrowRight}
            className="login-form__submit"
            disabled={busy}
            focusKey={submitFocusKey}
            onSelect={() => { only.current=false; formRef.current?.requestSubmit(); }}
          >
            {busy ? t('正在登录…') : serverMode === 'add' ? bilingual('添加并切换','Add and switch') : t('登录 Emby')}
          </OrbitAction>
          {serverMode === 'add' && <Focusable focusKey="auth:only" disabled={busy}
            onSelect={() => { only.current=true; formRef.current?.requestSubmit(); only.current=false; }}>{bilingual('仅保存','Save only')}</Focusable>}
          </div>
          <p
            className="login-form__status"
            role={editorError || error ? 'alert' : 'status'}
          >
            {editorError || error || (!busy && (
              engagedFocusKey
                ? <><kbd>Enter</kbd> {t('完成输入')}</>
                : <><kbd>↑ ↓ ← →</kbd> {t('移动')} <kbd>{nativeTextEntry ? 'A' : 'Enter'}</kbd> {t('确认')}</>
            ))}
          </p>
        </form>
      </FocusScope>
    </main>
    {language.open && language.panel}
    </>
  );
}

interface AuthTextInputProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    | 'children'
    | 'className'
    | 'onBlur'
    | 'onCancel'
    | 'onClick'
    | 'onKeyDown'
    | 'readOnly'
    | 'ref'
  > {
  engaged: boolean;
  focusKey: string;
  icon: LucideIcon;
  optional?: boolean;
  onFinish: (value: string) => void;
  label: string;
  onEngagedChange: (engaged: boolean) => void;
  onOpenNativeEditor?: () => void;
}

export function AuthTextInput({
  engaged,
  focusKey,
  icon: Icon,
  optional,
  onFinish,
  label,
  onEngagedChange,
  onOpenNativeEditor,
  ...inputProps
}: AuthTextInputProps) {
  const registration = useFocusableInput(focusKey, {
    engaged, disabled: inputProps.disabled, reserveVertical: true,
    onBegin: onOpenNativeEditor ?? (() => onEngagedChange(true)),
    onCommit(value) {
      onFinish(value);
      onEngagedChange(false);
    },
  });

  return (
    <label className="login-field">
      <Icon aria-hidden="true" />
      <span>{label}{optional && <small>{t('（可选）')}</small>}</span>
      <input
        {...inputProps}
        ref={registration.ref}
        aria-label={label}
        aria-required={inputProps.required || undefined}
        data-focus-key={registration.focusKey}
        data-text-engaged={engaged || undefined}
        onBlur={event => {
          if (engaged) {
            onFinish(event.currentTarget.value);
            onEngagedChange(false);
          }
        }}
        {...registration.inputProps}
      />
    </label>
  );
}
