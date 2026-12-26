import { useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Route, Server, Trash2 } from 'lucide-react';
import { requestBridge, type BootstrapResult, type SavedServer, type ServerChange, type ServerRoute } from '../bridge';
import { bilingual as b } from '../i18n';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { useRoutePanelInput } from '../focus/useServerInput';
import { cancelServerWrite } from './serverChanges';
import { connectionLanes } from '../focus/regionNavigation';
import { DetailsPanel, type PanelEntry } from '../pages/DetailsPanel';
import { AuthTextInput, ConnectionInputs, useConnectionEditor } from './AuthViews';

export function defaultName(server: SavedServer) {
  return server.serverName?.trim() || b('服务器 ', 'Server ') + (server.number ?? 1);
}

export function serverName(server: SavedServer, all: SavedServer[] = []) {
  const name = (s: SavedServer) => s.alias.trim() || defaultName(s);
  const same = all.filter(s => name(s) === name(server)).sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
  const index = same.findIndex(s => s.id === server.id);
  return name(server) + (index > 0 ? ' ' + (index + 1) : '');
}

export function routeName(route: ServerRoute) {
  return route.alias.trim() || new URL(route.url).host;
}

type View = 'home' | 'switch' | 'list' | 'form' | 'remove' | 'replace';
interface Props {
  server: SavedServer;
  directory: BootstrapResult;
  xbox: boolean;
  initial: 'home' | 'switch' | 'list';
  close: () => void;
  openServers?: () => void;
  onExpired?: (id: string) => void;
  onResult: (result: BootstrapResult) => Promise<void>;
}

export function ServerRoutes({ server, directory, xbox, initial, close, openServers, onResult, onExpired }: Props) {
  const [view, setView] = useState<View>(initial);
  const [target, setTarget] = useState<ServerRoute>();
  const [error, setError] = useState('');
  const [confirmation, confirm] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const cancelling = useRef(false);
  const generation = useRef(0);
  const requestId = useRef('');
  function cancel(unmount = false) {
    const operation = ++generation.current;
    if (!lock.current || cancelling.current || (unmount && !requestId.current)) return;
    cancelling.current = true;
    const snapshot = cancelServerWrite(directory.revision!, requestId.current);
    requestId.current = '';
    void snapshot.then(async updated => {
      if (unmount || operation !== generation.current || updated.revision === directory.revision) return;
      // The write might have committed first. Reflect it without replaying
      // the action, closing the editor or navigating on a stale reply.
      await onResult(updated);
      if (operation === generation.current)
        setError(b('线路列表已更新，请核对当前线路。', 'Routes changed. Check the current route.'));
    }).catch(() => {
      if (!unmount && operation === generation.current)
        setError(b('无法确认取消结果，请检查当前线路。', 'Could not confirm cancellation. Check the current route.'));
    }).finally(() => {
      if (!unmount && operation === generation.current) {
        cancelling.current = lock.current = false;
        setBusy(false);
      }
    });
  }
  useEffect(() => () => cancel(true), []);
  const routes = server.routes ?? [];
  const multi = routes.length > 1;
  const title = serverName(server, directory.servers);
  function show(next: View) { confirm(''); setError(''); setView(next); }
  function back() {
    if (lock.current) {
      if (!cancelling.current) cancel();
      return;
    }
    if (view === 'form') show('list');
    else if (view === 'remove' || view === 'replace') show('form');
    else if (view === 'list' && initial !== 'list' && (initial !== 'switch' || multi)) show(initial);
    else close();
  }
  useRoutePanelInput(view !== 'form', busy, back);

  function selectedRoute(result: BootstrapResult, routeId?: string) {
    const requested = routes.find(route => route.id === routeId);
    const saved = result.servers?.find(entry => entry.id === server.id);
    if (!requested || requested.url !== saved?.serverUrl ||
        !saved.routes?.some(route => route.id === requested.id && route.url === requested.url)) return false;
    // Managing a different saved server should not switch the signed-in account.
    return server.id !== directory.activeServerId ||
      (result.activeServerId === server.id && result.session?.serverUrl === requested.url &&
        result.session.userId === directory.session?.userId);
  }

  async function change(data: Omit<ServerChange, 'revision' | 'serverId'>) {
    if (lock.current) return;
    const destination = data.routeUrl || routes.find(r => r.id === (data.replacementId || data.routeId))?.url;
    const confirmed = confirmation && destination === confirmation ? { confirmedUrl: confirmation } : {};
    confirm('');
    const operation = ++generation.current;
    requestId.current = '';
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestBridge('servers.change', {
        ...data, ...confirmed, revision: directory.revision!, serverId: server.id,
      }, { timeoutMs: 60000, onRequestId: id => { requestId.current = id; } });
      if (operation !== generation.current) return;
      requestId.current = '';
      await onResult(result);
      if (operation !== generation.current) return;
      if (data.action !== 'route-select') show('list');
      else if (selectedRoute(result, data.routeId)) close();
      else setError(b('未确认切换成功，请检查当前线路后重试。', 'Switch not confirmed. Check the selected route and retry.'));
    } catch (cause) {
      if (operation !== generation.current) return;
      const code = cause instanceof Error && 'code' in cause ? cause.code : '';
      if (code === 'route-confirm' && destination) {
        confirm(destination);
        setError(b('无法核对服务器标识。再次确认将向以下地址发送当前登录令牌，仅在信任该地址时继续。',
          'Could not verify server identity. Confirm again only if you trust this address with your sign-in token.') + ' ' + destination);
        return;
      }
      if (code === 'server-expired' && onExpired) {
        setError(b('线路尚未更改。登录后请再次确认。', 'Route unchanged. Confirm again after signing in.'));
        onExpired(server.id);
        return;
      }
      if (code === 'server-changed' || !code || code === 'bridge-failed') {
        try {
          const updated = !code && requestId.current && cause instanceof Error && /timed out/i.test(cause.message)
            ? await cancelServerWrite(directory.revision!, requestId.current)
            : await requestBridge('auth.bootstrap');
          if (operation !== generation.current) return;
          await onResult(updated);
          if (operation !== generation.current) return;
          if (data.action === 'route-select' && selectedRoute(updated, data.routeId)) {
            close();
            return;
          }
        } catch { /* The operation is still unconfirmed. */ }
        setError(code === 'server-changed'
          ? b('线路列表已更新，请重新选择后重试。', 'Routes changed. Check your selection and try again.')
          : b('未确认操作结果，请检查当前线路后重试。', 'Change not confirmed. Check the selected route and retry.'));
        return;
      }
      setError(code === 'parental-control' ? b('家长控制限制了访问。', 'Access restricted by parental controls.')
        : code === 'access-denied' ? b('当前账号无权访问。', 'Access denied.')
        : code === 'session-timeout' ? b('验证当前线路超时，请重试。', 'Current route verification timed out. Try again.')
        : code === 'session-tls' ? b('无法与当前线路建立安全连接，请检查网络或 HTTPS 设置。', 'Could not establish a secure connection to the current route.')
        : code === 'session-unavailable' ? b('暂时无法验证当前线路，原线路未变，请重试。', 'Could not verify the current route. Try again.')
        : code === 'route-duplicate' ? b('该地址已添加。', 'This address is already saved.')
        : code === 'route-address' ? b('请填写有效的 HTTP 或 HTTPS 地址。', 'Enter a valid HTTP or HTTPS address.')
        : code === 'route-mismatch' ? b('无法确认是同一台服务器，已保留原线路。', 'Could not match the server. Original route kept.')
        : code === 'route-tls' ? b('无法与目标线路建立安全连接，请检查网络或 HTTPS 设置。', 'Could not establish a secure connection. Check the network or HTTPS settings.')
        : code === 'route-identity-timeout' ? b('验证目标线路超时，请重试。', 'Route verification timed out. Try again.')
        : code === 'route-identity' ? b('无法读取目标线路的 Emby 服务器信息，请检查地址。', 'Could not read Emby server information on this route. Check its address.')
        : code === 'route-redirect' ? b('线路地址发生重定向，请填写最终的 Emby 地址。', 'The route redirects. Enter the final Emby address.')
        : code === 'route-account-timeout' ? b('目标线路的账户验证超时，请重试。', 'Account verification timed out on this route. Try again.')
        : code === 'route-account-denied' ? b('目标线路拒绝了当前账户，原线路登录有效。请检查目标地址。', 'This route rejected the current account. Check your sign-in.')
        : code === 'route-account' ? b('无法通过目标线路访问媒体库，请检查代理或网络。', 'Could not access the library on this route. Check its proxy or network.')
        : code === 'server-busy' ? b('请等当前操作结束后再试。', 'Wait for the current operation to finish and try again.')
        : code === 'server-expired' ? b('请在切换服务器页选择「… → 重新登录」。', 'Sign in again from the server menu.')
        : b('操作失败，原线路已保留。请检查地址后重试。', 'Route unchanged. Check the address and retry.'));
    } finally {
      if (operation === generation.current) { lock.current = false; setBusy(false); }
    }
  }

  const feedback = busy ? b('正在处理…', 'Working…') : error;
  const edit = (route?: ServerRoute) => { setTarget(route); show('form'); };
  const manage = b('管理线路', 'Manage routes');
  const active = (r: ServerRoute) => r.url === server.serverUrl;
  const entry = (r: ServerRoute, choose: () => void): PanelEntry => {
    const title = routeName(r);
    const showAddress = view === 'list' || r.alias || r.url !== 'https://' + title;
    return { title, detail: showAddress ? r.url : undefined, keepOpen: true, selected: active(r), choose };
  };
  if (view === 'form') return <RouteEditor {...{ xbox, target, feedback, busy, back }} confirming={!!confirmation}
    onClearError={() => { setError(''); confirm(''); }} current={!!target && active(target)} remove={multi && target
      ? () => show(active(target) ? 'replace' : 'remove') : undefined}
    save={(routeUrl, alias) => void change({ action: target ? 'route-edit' : 'route-add',
      routeId: target?.id, routeUrl, alias })} />;

  let heading: string;
  const entries: PanelEntry[] = [];
  if (view === 'list') {
    heading = manage;
    for (const r of routes) entries.push({ ...entry(r, () => edit(r)), artwork: <Pencil /> });
    entries.push({ title: b('添加线路', 'Add route'), artwork: <Plus />, keepOpen: true, choose: () => edit() });
  } else if (view === 'replace' || view === 'remove') {
    heading = view === 'replace' ? b('切换后删除当前线路', 'Switch and remove current route') : b('删除线路？', 'Remove route?');
    entries.push({ title: b('取消', 'Cancel'), keepOpen: true, choose: back });
    if (view === 'replace') {
      for (const r of routes.filter(r => r.id !== target?.id))
        entries.push(entry(r, () => void change({ action: 'route-remove', routeId: target?.id, replacementId: r.id })));
    } else entries.push({ title: b('确认删除', 'Remove'), keepOpen: true,
      choose: () => void change({ action: 'route-remove', routeId: target?.id }) });
  } else {
    heading = view === 'home' ? title : b('切换线路', 'Switch route');
    if (multi) for (const r of routes)
      entries.push(entry(r, () => active(r) ? close() : void change({ action: 'route-select', routeId: r.id })));
    entries.push({ title: manage, artwork: <Route />, keepOpen: true, choose: () => show('list') });
    if (openServers) entries.push({ title: b('切换服务器', 'Switch server'), artwork: <Server />,
      keepOpen: true, choose: openServers });
  }
  return <div className={'account-panel route-panel route-' + view} aria-busy={busy}>
    <DetailsPanel busy={busy} key={view} title={heading} entries={entries} close={back}>
      {view === 'list' && <p>{title}</p>}
      {(view === 'remove' || view === 'replace') && <p>{target?.url}</p>}
      {feedback && <p role="alert">{feedback}</p>}
    </DetailsPanel>
  </div>;
}

const routeScope = 'route-editor';
function RouteEditor({ xbox, target, feedback, busy, current, save, remove, back, onClearError, confirming }: {
  confirming: boolean;
  xbox: boolean; target?: ServerRoute; feedback: string; busy: boolean; current: boolean;
  onClearError: () => void;
  save: (url: string, name: string) => void; remove?: () => void; back: () => void;
}) {
  const editor = useConnectionEditor({
    mode: 'route', initialUrl: target?.url, busy, nativeTextEntry: xbox, onClearError,
    scopeKey: routeScope, defaultFocusKey: 'route:url', onBack: back,
    next: { 'route:url': 'route:name', 'route:port': 'route:name', 'route:name': 'route:save' },
  });
  const { formRef, focus, fields, binding, editorError, nativeEditorPending } = editor;
  const recover = focus.recover;
  useEffect(() => {
    if (confirming && !busy) recover('route:save');
  }, [confirming, busy, recover]);
  const lanes = connectionLanes('route', fields.protocol, [
    'route:name', 'route:save', 'route:cancel', ...(remove ? ['route:delete'] : []),
  ]);
  return <div className="auth-page rename-server route-editor">
    <FocusScope {...focus.scopeProps} scopeKey={routeScope} lanes={lanes}
      orderedKeys={lanes.flatMap(row => row.cells.map(cell => cell.key))}>
      <form className="login-form" aria-busy={busy} ref={formRef} noValidate onChange={editor.clearError} onSubmit={e => {
        e.preventDefault();
        if (busy || nativeEditorPending.current) return;
        const address = editor.validate();
        if (address) save(address.url, String(new FormData(e.currentTarget).get('alias') ?? '').trim());
      }}>
        <h1>{target ? b('编辑线路', 'Edit route') : b('添加线路', 'Add route')}</h1>
        <ConnectionInputs editor={editor} />
        <AuthTextInput {...binding('route:name')} maxLength={32} icon={Pencil} optional label={b('线路名称', 'Route name')}
          defaultValue={target?.alias} placeholder={b('默认使用域名', 'Defaults to host')} />
        <p>{current ? b('更改当前地址后会重新连接。', 'Changing the address reconnects this server.')
          : b('仅填写可信地址。沿用原账号，保存后不自动切换。', 'Use a trusted address for this account. Saving does not switch routes.')}</p>
        {(feedback || editorError) && <p role="alert">{editorError || feedback}</p>}
        <Focusable type="button" focusKey="route:save" disabled={busy} onSelect={() => formRef.current?.requestSubmit()}>
          {confirming ? b('信任并保存', 'Trust and save') : target ? b('保存', 'Save') : b('添加', 'Add')}</Focusable>
        <Focusable type="button" focusKey="route:cancel" onSelect={back}>{b('取消', 'Cancel')}</Focusable>
        {remove && <Focusable type="button" focusKey="route:delete" disabled={busy} onSelect={remove}><Trash2 />{b('删除线路', 'Delete route')}</Focusable>}
      </form>
    </FocusScope>
  </div>;
}
