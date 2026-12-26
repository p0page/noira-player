import { createFocusRestoreRequest } from '../navigation/focusRequests';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type CSSProperties } from 'react';
import { Check, Route, ChevronDown, ChevronLeft, Ellipsis, Pencil, Plus, UserRound } from 'lucide-react';
import {
  requestBridge,
  type SavedServer,
  type BootstrapResult,
  type LoginPayload,
  type ServerChange,
} from '../bridge';
import { bilingual as b, t } from '../i18n';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { useServerInput } from '../focus/useServerInput';
import { PointerShortcut } from '../focus/PointerShortcut';
import { useFormFocus } from '../focus/useFormFocus';
import { editWithHost } from '../editorBounds';
import { DetailsPanel } from '../pages/DetailsPanel';
import { AuthTextInput, LoginView } from './AuthViews';
import { cancelServerWrite } from './serverChanges';
import { LoginBrand } from './LoginBrand';
import { serverOrbit } from './serverOrbit';
import { Planet } from './Planet';
import { ServerRoutes, serverName, defaultName, routeName } from './ServerRoutes';
import './serverPicker.css';

const orbitScope = 'server-orbit';
const renameScope = 'server-rename';
type Panel = 'routes' | 'list' | 'orbit' | 'add' | 'renew' | 'manage' | 'rename' | 'remove' | 'clear';
const lanes = [
  { id: 'tools', cells: [{ key: 'server:close', center: 0 }, { key: 'server:account', center: 2 }] },
  { id: 'choice', cells: [{ key: 'server:select', center: 0 }, { key: 'server:add', center: 2 }],
    fromAbove: 'server:select' },
  { id: 'manage', cells: [{ key: 'server:routes', center: 0 }, { key: 'server:manage', center: 1 }] },
];

interface Props {
  directory: BootstrapResult;
  renewId?: string;
  saveRenewalOnly?: boolean;
  onExpired?: (id: string) => void;
  xbox: boolean;
  onClose: (enter?: boolean, snapshot?: BootstrapResult) => void;
  onFormChange?: (visible: boolean) => void;
  onSettings: () => void;
  onResult: (next: BootstrapResult, enter?: boolean) => Promise<void>;
}
export function failure(code: string) {
  switch (code) {
    case 'parental-control':
      return b('家长控制限制了访问。', 'Access restricted by parental controls.');
    case 'access-denied':
      return b('此账号无权访问。', 'Access denied.');
    case 'session-unavailable':
      return b('暂时无法验证当前账号，请重试。', 'Could not verify this account. Try again.');
    case 'server-expired':
    case 'login-credentials':
      return b('登录已失效或凭据有误，请重新登录。', 'Check your credentials and sign in again.');
    case 'server-limit':
      return b('最多保存 19 个账号，请先移除一个。', 'Remove a saved account first (limit 19).');
    case 'server-mismatch':
      return b('此账号与原记录不匹配，请使用添加服务器。', 'This identity differs. Use Add server instead.');
    case 'server-busy':
      return b('请在退出播放或当前操作结束后重试。', 'Finish playback or the current operation first.');
    case 'server-changed':
      return b('服务器列表已更新，请重新选择。', 'Server list updated. Select again.');
    case 'server-cancelled':
      return '';
    case 'session-timeout':
    case 'login-timeout':
      return t('连接超时，请检查服务器地址后重试。');
    case 'session-tls':
    case 'login-tls':
      return t('安全连接失败，请检查 HTTPS 设置和服务器证书。');
    case 'login-connection':
      return b(
        '无法连接，请检查地址、端口及网络。',
        'Connection failed. Check the address, port and network.',
      );
    default:
      return b('操作未完成，请重试。', 'Could not complete the operation. Try again.');
  }
}
export function ServerPicker({ directory, xbox, onClose, onResult, onSettings, renewId, saveRenewalOnly, onExpired, onFormChange }: Props) {
  const list = directory.servers!;
  const single = list.length === 1;
  const narrow = useMemo(() => window.matchMedia?.('(max-width: 680px)'), []);
  const [compact, setCompact] = useState(!!narrow?.matches);
  useEffect(() => {
    const resize = () => setCompact(!!narrow?.matches);
    narrow?.addEventListener('change', resize);
    return () => narrow?.removeEventListener('change', resize);
  }, [narrow]);
  const active = list.find((s) => s.id === directory.activeServerId);
  const [focusId, select] = useState(renewId ?? active?.id ?? directory.reauthServerId ?? list[0]?.id);
  const current = list.find((s) => s.id === focusId) ?? list[0];
  const index = list.indexOf(current);
  const routes = current.routes ?? [];
  const route = routes.find(r => r.url === current.serverUrl);
  const multiple = routes.length > 1 && !!route;
  const returnKey = useRef('server:select');
  const [panel, setPanel] = useState<Panel>(renewId ? 'renew' : 'orbit');
  const routing = panel === 'routes' || panel === 'list';
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [errorId, bump] = useState(0);
  const [badPassword, credential] = useState(false);
  const [retrySync, resync] = useState(false);
  const [loginId, setLoginId] = useState<string | undefined>(renewId);
  const running = useRef(false);
  const cancelling = useRef(false);
  const attempt = useRef(0);
  const requestId = useRef('');
  const onRequestId = (id: string) => { requestId.current = id; };
  const mounted = useRef(false);
  const entry = useMemo(
    () => createFocusRestoreRequest({ scopeKey: orbitScope, focusKey: returnKey.current }),
    [panel],
  );
  const form = panel === 'add' || panel === 'renew';
  useLayoutEffect(() => {
    if (!form || !onFormChange) return;
    onFormChange(true);
    return () => onFormChange(false);
  }, [form, onFormChange]);
  const dialog = panel === 'manage' || panel === 'clear' || panel === 'remove';
  const revision = directory.revision!;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      attempt.current++;
      if (running.current && !cancelling.current && requestId.current)
        void cancelServerWrite(revision, requestId.current).catch(() => {});
    };
  }, []);
  const go = (p: Panel) => {
    setError('');
    credential(false);
    if (p === 'orbit') returnKey.current = panel === 'routes' && multiple ? 'server:routes' : 'server:select';
    setPanel(p);
  };
  function move(delta: number) {
    select(list[index + delta].id);
    setError('');
  }
  function back() {
    if (running.current) {
      if (cancelling.current) return;
      cancelling.current = true;
      const operation = ++attempt.current;
      void cancelServerWrite(revision, requestId.current).then(async snapshot => {
        if (!mounted.current || operation !== attempt.current) return;
        if (renewId) onClose(false, snapshot);
        else {
          if (form) go('orbit');
          if (snapshot.revision !== revision) await onResult(snapshot);
        }
      }).catch(() => {
        if (!mounted.current || operation !== attempt.current) return;
        if (renewId) onClose();
        else { go('orbit'); resync(true); }
      }).finally(() => {
        if (mounted.current && operation === attempt.current) {
          cancelling.current = running.current = false;
          setPending(false);
        }
      });
      return;
    }
    if (renewId) { onClose(); return; }
    if (retrySync) {
      void update('refresh');
      return;
    }
    if (panel === 'orbit') {
      onClose();
      return;
    }
    go(panel === 'rename' || panel === 'remove' || panel === 'clear' ? 'manage' : 'orbit');
  }
  async function update(action: ServerChange['action'], alias?: string, login?: LoginPayload) {
    if (running.current) return;
    running.current = true;
    requestId.current = '';
    const operation = ++attempt.current;
    setPending(true);
    setError('');
    const refresh = () => requestBridge('auth.bootstrap', {}, { timeoutMs: 65000 });
    try {
      const next = login
        ? await requestBridge('auth.login', login, { timeoutMs: 65000, onRequestId })
        : action === 'refresh'
          ? await refresh()
          : await requestBridge(
              'servers.change',
              { action, serverId: current.id, revision, alias },
              { timeoutMs: 45000, onRequestId },
            );
      if (!mounted.current || operation !== attempt.current) return;
      requestId.current = '';
      resync(false);
      if (action === 'remove') select(next.servers?.[Math.min(index, next.servers.length - 1)]?.id ?? '');
      if (login?.saveOnly)
        select(next.servers?.find((s) => !list.some((old) => old.id === s.id))?.id ?? current.id);
      if (!renewId && action !== 'select') go('orbit');
      await onResult(next, action === 'select');
    } catch (cause) {
      if (!mounted.current || operation !== attempt.current) return;
      const code = cause instanceof Error && 'code' in cause ? String(cause.code) : '';
      if (!code && requestId.current && cause instanceof Error && /timed out/i.test(cause.message)) {
        const snapshot = await cancelServerWrite(revision, requestId.current).catch(() => undefined);
        if (!mounted.current || operation !== attempt.current) return;
        if (snapshot) {
          if (snapshot.revision !== revision) {
            if (renewId) { onClose(false, snapshot); return; }
            go('orbit');
            await onResult(snapshot);
          }
          setError(failure('login-timeout'));
          return;
        }
      }
      if (renewId && (code === 'server-changed' || code === 'server-cancelled')) { onClose(); return; }
      if (code === 'server-expired') {
        setLoginId(current.id);
        setPanel('renew');
      }
      if (code === 'server-changed') go('orbit');
      if (!renewId && (code === 'server-expired' || code === 'server-changed' || !code || code === 'bridge-failed')) {
        try {
          const next = await refresh();
          if (!mounted.current || operation !== attempt.current) return;
          if (!next.servers?.some(s => s.id === current.id)) go('orbit');
          await onResult(next);
        } catch {
          resync(true);
          setPanel('orbit');
        }
      }
      credential(code === 'login-credentials' || code === 'server-expired');
      setError(failure(code));
      bump((i) => i + 1);
    } finally {
      if (operation === attempt.current) {
        running.current = false;
        if (mounted.current) setPending(false);
      }
    }
  }
  function activate() {
    if (retrySync) {
      void update('refresh');
      return;
    }
    if (current === active) return onClose(true);
    if (current.expired) {
      setLoginId(current.id);
      go('renew');
      return;
    }
    void update('select');
  }
  useServerInput({
    enabled: !form && !routing && panel !== 'rename', index, count: list.length, pending, dialog, retrySync,
    move, back, manage: () => go('manage'), add: () => go('add'),
  });
  const caption = pending
    ? b('正在连接…', 'Connecting…')
    : retrySync
      ? b('重新同步', 'Sync again')
      : current === active
        ? b('返回首页', 'Return')
        : current.expired
          ? b('重新登录', 'Sign in')
          : b('切换', 'Switch');
  const total = list.length;
  const { first, slots, selected, add } = serverOrbit(total, index, compact);
  const position = ({ x, y }: typeof selected) => ({ '--x': x, '--y': y } as CSSProperties);
  const landing = [[260, 540], [260, 540], [605, 726], [605, 726], [783, 292]];
  const visible = list.slice(first, first + slots.length - 1);
  // The visual survives focus-scope changes, including a reversal mid-flight.
  const planets = visible.map((server, j) => {
    const slot = slots[j];
    const chosen = server === current;
    const [lx, ly] = landing[j];
    return (
      <span key={server.id} aria-hidden="true" className={'orbit-body' + (chosen ? ' selected' : '')}
        style={{
          ...position(slot), '--delay': -j * 2.6 + 's',
          '--end-x': (lx - 535) / 1070, '--end-y': (ly - 540) / 1070,
        } as CSSProperties}>
        <Planet seed={server.iconSeed} active={chosen} angle={slot.angle} />
      </span>
    );
  });
  const gallery = visible.map((server, j) => {
    const slot = slots[j];
    const chosen = server === current;
    const name = serverName(server, list);
    const status = server === active ? b('当前', 'Current') : server.expired ? b('需登录', 'Sign in') : '';
    return (
      <PointerShortcut
        key={server.id}
        action={first + j < index ? 'previous' : 'next'}
        ownerKey="server:select"
        className={'planet-slot' + (chosen ? ' selected' : '')}
        label={[name, status].filter(Boolean).join(' · ')}
        disabled={pending || retrySync}
        style={position(slot)}
        onInvoke={() => chosen ? activate() : move(first + j - index)}
      >
        {!chosen && <span className="orbit-id" title={name}>
          <strong>{name}</strong>
          {status && <small><span className={server.expired ? 'expired' : ''}>{status}</span></small>}
        </span>}
      </PointerShortcut>
    );
  });
  return (
    <section
      data-single={single || undefined}
      data-pair={total === 2 || undefined}
      className={'server-stage' + (form ? ' adding' : '') + (renewId ? ' session-renewal' : '')}
      role="dialog"
      aria-modal="true"
      aria-label={b('切换服务器', 'Switch server')}
    >
      <LoginBrand />
      {planets}
      <div className="orbit-ui" inert={panel !== 'orbit'}>
        {(form || panel === 'orbit') && <h1>{b('选择服务器', 'Choose a server')}</h1>}
        {panel === 'orbit' && (
          <FocusScope
            scopeKey={orbitScope}
            lanes={lanes}
            orderedKeys={lanes.flatMap((l) => l.cells.map((c) => c.key))}
            restoreRequestId={entry.requestId}
            restoreFocusKey={entry.target.focusKey}
          >
            {gallery}
            <header className="orbit-head">
              {active && <>
                <Focusable className="orbit-back" focusKey="server:close" disabled={pending || retrySync}
                  onSelect={back} aria-label={b('返回', 'Back')}>
                  <ChevronLeft />
                </Focusable>
                <Focusable focusKey="server:account" disabled={pending || retrySync} onSelect={onSettings}
                  aria-label={b('账户设置', 'Account')} title={b('账户设置', 'Account')}>
                  <UserRound />
                </Focusable>
              </>}
            </header>
            <Focusable className="orbit-add" style={position(add)} focusKey="server:add"
              disabled={pending || retrySync} onSelect={() => go('add')}>
              <Plus />
              <span>{b('添加服务器', 'Add server')}</span>
            </Focusable>
            <div className={'orbit-preview selected' + (multiple ? ' multi' : '')} style={position(selected)}>
              <Focusable className="orbit-switch" id={current.number ? `noira-server:select--${current.number}` : undefined} focusKey="server:select" onSelect={activate}
                aria-live="polite" aria-label={serverName(current, list) + ' · ' + caption}
                title={serverName(current, list)}>
                <strong>{serverName(current, list)}</strong>
                {(pending || retrySync || current === active || current.expired) &&
                  <span className={'orbit-tag' + (current.expired ? ' expired' : '')}>
                    {pending || retrySync ? caption : current === active ? <><Check />{b('当前', 'Current')}</> : b('需登录', 'Sign in')}
                  </span>}
              </Focusable>
              <div className="orbit-actions">
                {multiple && <Focusable className="orbit-route" focusKey="server:routes" disabled={pending || retrySync}
                  onSelect={() => go('routes')} aria-label={b('切换线路', 'Switch route') + ' · ' + routeName(route)}>
                  <Route /><span>{routeName(route)}</span><ChevronDown />
                </Focusable>}
                <Focusable className="orbit-more" focusKey="server:manage" disabled={pending || retrySync}
                  onSelect={() => go('manage')} aria-label={b('管理服务器', 'Manage server')}>
                  <Ellipsis />
                </Focusable>
              </div>
            </div>
            <footer className="orbit-foot">
              <span><kbd>← →</kbd>{b('选择', 'Choose')}</span>
              <span><kbd>{xbox ? 'A' : 'Enter'}</kbd>{b('确认', 'Select')}</span>
              <span><kbd>Y</kbd>{b('添加', 'Add')}</span>
              <span><kbd>X</kbd>{b('管理', 'Manage')}</span>
              <span><kbd>{xbox ? 'B' : 'Esc'}</kbd>{b('返回', 'Back')}</span>
              {total > slots.length - 1 && <span>{index + 1} / {total}</span>}
            </footer>
          </FocusScope>
        )}
      </div>
      {form && (
        <LoginView
          key={panel}
          serverMode={panel}
          nativeTextEntry={xbox}
          initialAccount={panel === 'renew' ? current : undefined}
          busy={pending}
          onBack={back}
          error={error || (renewId ? b('登录已失效，请重新登录。', 'Your session expired. Sign in again.') : '')}
          errorRequestId={errorId}
          credentialError={badPassword || !!renewId}
          onClearError={() => setError('')}
          onSubmit={(e, address, saveOnly) => {
            if (!address) return;
            const data = new FormData(e.currentTarget);
            void update('login', undefined, {
              serverUrl: panel === 'renew' ? current.serverUrl : address.url,
              username: String(data.get('username') || '').trim(),
              password: String(data.get('password') || ''),
              alias: String(data.get('alias') || ''),
              revision,
              serverId: panel === 'renew' ? loginId : undefined,
              saveOnly: renewId ? !!saveRenewalOnly : !!saveOnly,
            });
          }}
        />
      )}
      {routing && <ServerRoutes onExpired={onExpired} server={current} directory={directory} xbox={xbox}
        initial={panel === 'routes' ? 'switch' : 'list'} onResult={onResult}
        close={() => go(panel === 'list' ? 'manage' : 'orbit')} />}
      {dialog && (
        <div className="account-panel">
          <DetailsPanel
            key={panel}
            close={back}
            title={
              panel === 'manage'
                ? b('管理服务器', 'Manage server')
                : panel === 'clear'
                  ? b('清除全部登录信息？', 'Clear all sign-ins?')
                  : b('从本机移除？', 'Remove saved account?')
            }
            entries={
              panel === 'manage'
                ? [
                    { title: b('管理线路', 'Manage routes'), detail: b(routes.length + ' 条线路', routes.length + ' routes'),
                      choose: () => go('list') },
                    { title: b('重命名', 'Rename'), choose: () => go('rename') },
                    {
                      title: b('重新登录', 'Sign in again'),
                      choose: () => {
                        setLoginId(current.id);
                        go('renew');
                      },
                    },
                    { title: b('从本机移除', 'Remove from device'), choose: () => go('remove') },
                    { title: b('清除全部登录信息', 'Clear all sign-ins'), choose: () => go('clear') },
                  ]
                : [
                    { title: b('取消', 'Cancel'), choose: back },
                    {
                      title: panel === 'clear' ? b('全部清除', 'Clear all') : b('移除', 'Remove'),
                      keepOpen: true,
                      choose: () => void update(panel),
                    },
                  ]
            }
          >
            <div className="server-summary">
              <Planet seed={current.iconSeed} />
              <div>
                {serverName(current, list)}
                <small>{current.serverUrl}</small>
              </div>
            </div>
            {panel === 'clear' && (
              <p>
                {b(
                  '将从本机移除 ' + total + ' 个账号。',
                  'Remove ' + total + ' saved accounts from this device.',
                )}
              </p>
            )}
          </DetailsPanel>
        </div>
      )}
      {panel === 'rename' && (
        <Rename
          server={current}
          xbox={xbox}
          close={back}
          busy={pending}
          save={(name) => void update('rename', name)}
        />
      )}
      {!form && (error || retrySync) && (
        <p className="server-error" role="alert">
          {retrySync ? b('正在确认当前服务器，请重新同步。', 'Sync to confirm the active server.') : error}
        </p>
      )}
    </section>
  );
}
function Rename({
  server,
  xbox,
  close,
  busy,
  save,
}: {
  server: SavedServer;
  xbox: boolean;
  close: () => void;
  busy: boolean;
  save: (name: string) => void;
}) {
  const root = useRef<HTMLFormElement>(null);
  const [editing, engage] = useState(false);
  const [error, setError] = useState(false);
  const working = useRef(false);
  const focus = useFormFocus({
    root,
    scopeKey: renameScope,
    defaultFocusKey: 'server:alias',
    editing,
    blocked: () => working.current || busy,
    onBack: () => {
      if (!working.current && !busy) close();
    },
    cancel: () => engage(false),
    next: { 'server:alias': 'server:save' },
  });
  async function native() {
    const input = root.current?.elements.namedItem('alias');
    if (!(input instanceof HTMLInputElement) || working.current) return;
    working.current = true;
    try {
      const { value } = await editWithHost(input, 'alias', input.value);
      if (typeof value === 'string') input.value = value.slice(0, 32);
      focus.finishEditor('server:alias', value != null);
    } catch {
      setError(true);
    } finally {
      working.current = false;
    }
  }
  const keys = ['server:alias', 'server:save', 'server:cancel'];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save(String(new FormData(event.currentTarget).get('alias') || ''));
  }
  return (
    <div className="auth-page rename-server">
      <FocusScope
        {...focus.scopeProps}
        scopeKey={renameScope}
        orderedKeys={keys}
        lanes={keys.map((key) => ({ id: key, cells: [{ key, center: 0 }] }))}
      >
        <form className="login-form" ref={root} onSubmit={submit}>
          <h1>{b('重命名', 'Rename server')}</h1>
          <AuthTextInput
            name="alias"
            label={b('显示名称', 'Display name')}
            icon={Pencil}
            focusKey="server:alias"
            maxLength={32}
            defaultValue={server.alias}
            placeholder={defaultName(server)}
            engaged={editing}
            onFinish={() => {}}
            onEngagedChange={engage}
            onOpenNativeEditor={xbox ? () => void native() : undefined}
          />
          <Focusable focusKey="server:save" onSelect={() => root.current?.requestSubmit()}>
            {b('保存', 'Save')}
          </Focusable>
          <Focusable focusKey="server:cancel" onSelect={close}>
            {b('取消', 'Cancel')}
          </Focusable>
          {error && <p role="alert">{t('无法打开键盘，请按 A 重试。')}</p>}
        </form>
      </FocusScope>
    </div>
  );
}
