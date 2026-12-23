import { createFocusRestoreRequest } from '../navigation/focusRequests';
import { useEffect, useMemo, useRef, useState, type FormEvent, type CSSProperties } from 'react';
import { ArrowRight, Check, ChevronLeft, Ellipsis, KeyRound, Pencil, Plus, UserRound } from 'lucide-react';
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
import { LoginBrand } from './LoginBrand';
import { OrbitAction } from './OrbitAction';
import { Planet } from './Planet';
import './serverPicker.css';

const orbitScope = 'server-orbit';
const renameScope = 'server-rename';
type Panel = 'orbit' | 'add' | 'renew' | 'manage' | 'rename' | 'remove' | 'clear';
const wrap = (i: number, n: number) => ((i % n) + n) % n;
const multiLanes = [
  {
    id: 'tools',
    cells: [
      { key: 'server:close', center: 0 },
      { key: 'server:add', center: 2 },
      { key: 'server:account', center: 3 },
    ],
    fromBelow: 'server:add',
  },
  {
    id: 'choice',
    cells: [
      { key: 'server:select', center: 1 },
      { key: 'server:manage', center: 2 },
    ],
    fromAbove: 'server:select',
  },
];
const singleLanes = [
  { id: 'tools', cells: [{ key: 'server:close', center: 0 }, { key: 'server:account', center: 2 }] },
  multiLanes[1],
  { id: 'add', cells: [{ key: 'server:add', center: 1 }] },
];

export function serverName(server: SavedServer) {
  return server.alias || new URL(server.serverUrl).hostname;
}
function address(server: SavedServer) {
  const url = new URL(server.serverUrl);
  return (url.protocol === 'http:' ? 'HTTP · ' : '') + url.host + url.pathname.replace(/\/$/, '');
}
interface Props {
  directory: BootstrapResult;
  xbox: boolean;
  onClose: () => void;
  onSettings: () => void;
  onResult: (next: BootstrapResult) => void;
}
function failure(code: string) {
  switch (code) {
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
    case 'login-connection':
    case 'login-timeout':
    case 'login-tls':
      return b(
        '无法连接，请检查地址、端口及网络。',
        'Connection failed. Check the address, port and network.',
      );
    default:
      return b('操作未完成，请重试。', 'Could not complete the operation. Try again.');
  }
}
export function ServerPicker({ directory, xbox, onClose, onResult, onSettings }: Props) {
  const list = directory.servers!;
  const single = list.length === 1;
  const lanes = single ? singleLanes : multiLanes;
  const active = list.find((s) => s.id === directory.activeServerId);
  const [focusId, select] = useState(active?.id ?? list[0]?.id);
  const current = list.find((s) => s.id === focusId) ?? list[0];
  const index = list.indexOf(current);
  const [travel, setTravel] = useState(0);
  const [panel, setPanel] = useState<Panel>('orbit');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [errorId, bump] = useState(0);
  const [badPassword, credential] = useState(false);
  const [retrySync, resync] = useState(false);
  const [loginId, setLoginId] = useState<string>();
  const running = useRef(false);
  const mounted = useRef(false);
  const entry = useMemo(
    () => createFocusRestoreRequest({ scopeKey: orbitScope, focusKey: 'server:select' }),
    [panel],
  );
  const form = panel === 'add' || panel === 'renew';
  const dialog = panel === 'manage' || panel === 'clear' || panel === 'remove';
  const revision = directory.revision!;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const go = (p: Panel) => {
    setError('');
    credential(false);
    setPanel(p);
  };
  function move(delta: number) {
    if (list.length === 1) return;
    setTravel((value) => value + delta);
    select(list[wrap(index + delta, list.length)].id);
    setError('');
  }
  function back() {
    if (running.current) {
      void requestBridge('servers.change', { action: 'cancel', revision }).catch(() => {});
      return;
    }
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
    setPending(true);
    setError('');
    const refresh = () => requestBridge('auth.bootstrap', {}, { timeoutMs: 65000 });
    try {
      const next = login
        ? await requestBridge('auth.login', login, { timeoutMs: 65000 })
        : action === 'refresh'
          ? await refresh()
          : await requestBridge(
              'servers.change',
              { action, serverId: current.id, revision, alias },
              { timeoutMs: 45000 },
            );
      if (!mounted.current) return;
      resync(false);
      if (action === 'remove') select(next.servers?.[Math.min(index, next.servers.length - 1)]?.id ?? '');
      if (login?.saveOnly)
        select(next.servers?.find((s) => !list.some((old) => old.id === s.id))?.id ?? current.id);
      go('orbit');
      onResult(next);
    } catch (cause) {
      if (!mounted.current) return;
      const code = cause instanceof Error && 'code' in cause ? String(cause.code) : '';
      if (code === 'server-expired') {
        setLoginId(current.id);
        setPanel('renew');
      }
      if (code === 'server-changed') go('orbit');
      if (code === 'server-expired' || code === 'server-changed' || !code || code === 'bridge-failed') {
        try {
          const next = await refresh();
          if (!mounted.current) return;
          if (!next.servers?.some(s => s.id === current.id)) go('orbit');
          onResult(next);
        } catch {
          resync(true);
          setPanel('orbit');
        }
      }
      credential(code === 'login-credentials' || code === 'server-expired');
      setError(failure(code));
      bump((i) => i + 1);
    } finally {
      running.current = false;
      if (mounted.current) setPending(false);
    }
  }
  function activate() {
    if (retrySync) {
      void update('refresh');
      return;
    }
    if (current === active) return onClose();
    if (current.expired) {
      setLoginId(current.id);
      go('renew');
      return;
    }
    void update('select');
  }
  useServerInput({
    enabled: !form && panel !== 'rename', active: !!active, single, pending, dialog, retrySync,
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
  const number = (n: number) => String(n).padStart(2, '0');
  const status = (s: SavedServer) =>
    s === active ? (
      <span className="planet-state">
        <Check />
        {s === current && b('当前使用', 'Current')}
      </span>
    ) : s.expired ? (
      <span className="planet-state expired">
        <KeyRound />
        {b('需登录', 'Sign in')}
      </span>
    ) : null;
  const total = list.length;
  const radius = 640;
  // End positions in the login illustration's 1070 × 1080 coordinate system.
  const landing = [[315, 182], [260, 540], [783, 292], [605, 726], [740, 868]];
  const gallery = list.map((s, i) => {
    const offset = wrap(i - index + Math.floor((total - 1) / 2), total) - Math.floor((total - 1) / 2);
    if (Math.abs(offset) > 2) return null;
    const angle = single ? -0.135 : offset * 0.257;
    const x = radius * Math.cos(angle),
      y = radius * Math.sin(angle);
    const chosen = s === current;
    const light = (Math.atan2(y + 51.92, x) * 180) / Math.PI;
    if (form) {
      const [lx, ly] = landing[offset + 2];
      return (
        <span key={s.id} aria-hidden="true" className="planet-landing" style={{
          '--start-x': x / 19.2 + 'vw', '--start-y': y / 19.2 + 'vw',
          '--end-x': (lx - 535) / 1070, '--end-y': (ly - 540) / 1070,
          width: chosen ? 'var(--selected-size)' : '1.365em',
        } as CSSProperties}>
          <Planet seed={s.iconSeed} active={chosen} angle={light} />
        </span>
      );
    }
    return (
      <PointerShortcut
        key={s.id + ':' + (travel + offset)}
        action={offset < 0 ? 'previous' : 'next'}
        ownerKey="server:select"
        className={'planet-slot' + (chosen ? ' selected' : '')}
        label={serverName(s)}
        disabled={pending || retrySync}
        style={{ '--delay': -i * 2.6 + 's', '--angle': angle + 'rad', '--slot-y': y / 19.2 + 'vw' } as CSSProperties}
        onInvoke={() => chosen ? activate() : move(offset)}
      >
        <Planet seed={s.iconSeed} active={chosen} angle={light} />
        {!chosen && (
          <span className="orbit-label">
            <b>{serverName(s)}</b>
            {status(s)}
          </span>
        )}
      </PointerShortcut>
    );
  });
  const addButton = (
    <Focusable className="orbit-add" focusKey="server:add" disabled={pending || retrySync} onSelect={() => go('add')}>
      <Plus />
      {b('添加服务器', 'Add server')}
    </Focusable>
  );
  return (
    <section
      data-single={single || undefined}
      className={'server-stage' + (form ? ' adding' : '')}
      role="dialog"
      aria-modal="true"
      aria-label={b('切换服务器', 'Switch server')}
    >
      <LoginBrand />
      {form && gallery}
      <div className="orbit-ui" inert={panel !== 'orbit'}>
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
              {active ? (
                <Focusable className="orbit-title" focusKey="server:close" disabled={pending || retrySync} onSelect={back}>
                  <ChevronLeft />
                  {b('切换服务器', 'Switch server')}
                </Focusable>
              ) : <h1 className="orbit-title">{b('选择服务器', 'Choose a server')}</h1>}
              {!single && addButton}
              {active && <Focusable
                focusKey="server:account"
                disabled={pending || retrySync}
                onSelect={onSettings}
              >
                <UserRound />
                {b('账户设置', 'Account')}
              </Focusable>}
            </header>
            <div className="orbit-preview">
              <div className="orbit-id" aria-live="polite">
                <div>
                  <strong>{serverName(current)}</strong>
                  {status(current)}
                </div>
                <small>
                  {current.userName}
                  {serverName(current) !== address(current) && '　·　' + address(current)}
                </small>
              </div>
              <OrbitAction
                className="orbit-switch"
                focusKey="server:select"
                icon={ArrowRight}
                onSelect={activate}
              >
                {caption}
              </OrbitAction>
              <Focusable
                className="orbit-more"
                focusKey="server:manage"
                disabled={pending || retrySync}
                onSelect={() => go('manage')}
                aria-label={b('管理服务器', 'Manage server')}
              >
                <Ellipsis />
              </Focusable>
            </div>
            {single && addButton}
            <footer className="orbit-foot">
              <span>
                {!single && active && (
                  <>
                    <Check />
                    {b('当前使用', 'Current')} <b>{serverName(active)}</b>
                  </>
                )}
              </span>
              <span>
                {!single && <span>↑ ↓　{b('选择', 'Choose')}</span>}
                <span>{xbox ? 'A' : 'Enter'}　{b('确认', 'Select')}</span>
                <span>Y　{b('添加', 'Add')}</span>
                <span>X　{b('管理', 'Manage')}</span>
                <span>{xbox ? 'B' : 'Esc'}　{b('返回', 'Back')}</span>
              </span>
              <span>
                {!single && <>{number(index + 1)}　/　{number(total)}</>}
              </span>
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
          error={error}
          errorRequestId={errorId}
          credentialError={badPassword}
          onClearError={() => setError('')}
          onSubmit={(e, address, saveOnly) => {
            if (!address) return;
            const data = new FormData(e.currentTarget);
            void update('login', undefined, {
              serverUrl: address.url,
              username: String(data.get('username') || '').trim(),
              password: String(data.get('password') || ''),
              alias: String(data.get('alias') || ''),
              revision,
              serverId: panel === 'renew' ? loginId : undefined,
              saveOnly: !!saveOnly,
            });
          }}
        />
      )}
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
                {serverName(current)} · {current.userName}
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
            placeholder={new URL(server.serverUrl).hostname}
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
