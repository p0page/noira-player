import { useRef, useState } from 'react';
import { Link, Pencil, Plus, Route, Server, Trash2 } from 'lucide-react';
import { requestBridge, type BootstrapResult, type SavedServer, type ServerChange, type ServerRoute } from '../bridge';
import { bilingual as b } from '../i18n';
import { editWithHost } from '../editorBounds';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { useRoutePanelInput } from '../focus/useServerInput';
import { useFormFocus } from '../focus/useFormFocus';
import { DetailsPanel, type PanelEntry } from '../pages/DetailsPanel';
import { AuthTextInput } from './AuthViews';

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
  onResult: (result: BootstrapResult) => Promise<void>;
}

export function ServerRoutes({ server, directory, xbox, initial, close, openServers, onResult }: Props) {
  const [view, setView] = useState<View>(initial);
  const [target, setTarget] = useState<ServerRoute>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const routes = server.routes ?? [];
  const multi = routes.length > 1;
  const title = serverName(server, directory.servers);
  function show(next: View) { setError(''); setView(next); }
  function back() {
    if (lock.current) return;
    if (view === 'form') show('list');
    else if (view === 'remove' || view === 'replace') show('form');
    else if (view === 'list' && initial !== 'list' && (initial !== 'switch' || multi)) show(initial);
    else close();
  }
  useRoutePanelInput(view !== 'form', busy, back);

  async function change(data: Omit<ServerChange, 'revision' | 'serverId'>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await requestBridge('servers.change', {
        ...data, revision: directory.revision!, serverId: server.id,
      }, { timeoutMs: 60000 });
      await onResult(result);
      if (data.action === 'route-select') close();
      else show('list');
    } catch (cause) {
      const code = cause instanceof Error && 'code' in cause ? cause.code : '';
      if (code === 'server-changed' || !code || code === 'bridge-failed') {
        try {
          await onResult(await requestBridge('auth.bootstrap'));
          close();
          return;
        } catch { /* Keep the error visible if the host is unavailable. */ }
      }
      setError(code === 'route-duplicate' ? b('该地址已添加。', 'This address is already saved.')
        : code === 'route-address' ? b('请填写有效的 HTTP 或 HTTPS 地址。', 'Enter a valid HTTP or HTTPS address.')
        : code === 'route-mismatch' ? b('无法确认是同一台服务器，已保留原线路。', 'Could not match the server. Original route kept.')
        : code === 'server-expired' ? b('请重新登录。', 'Sign in again.')
        : b('操作失败，原线路已保留。请检查地址后重试。', 'Route unchanged. Check the address and retry.'));
    } finally {
      lock.current = false;
      setBusy(false);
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
  if (view === 'form') return <RouteEditor {...{ xbox, target, feedback, busy, back }}
    current={!!target && active(target)} remove={multi && target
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
    <DetailsPanel key={view} title={heading} entries={entries} close={back}>
      {view === 'list' && <p>{title}</p>}
      {(view === 'remove' || view === 'replace') && <p>{target?.url}</p>}
      {feedback && <p role="alert">{feedback}</p>}
    </DetailsPanel>
  </div>;
}

const routeScope = 'route-editor';
function RouteEditor({ xbox, target, feedback, busy, current, save, remove, back }: {
  xbox: boolean; target?: ServerRoute; feedback: string; busy: boolean; current: boolean;
  save: (url: string, name: string) => void; remove?: () => void; back: () => void;
}) {
  const root = useRef<HTMLFormElement>(null);
  const working = useRef(false);
  const [editing, engage] = useState('');
  const [error, setError] = useState('');
  const focus = useFormFocus({
    root, scopeKey: routeScope, defaultFocusKey: 'route:url', editing: !!editing,
    blocked: () => busy || working.current, cancel: () => engage(''),
    onBack: () => { if (!busy && !working.current) back(); },
    next: { 'route:url': 'route:name', 'route:name': 'route:save' },
  });
  const keys = ['route:url', 'route:name', 'route:save', 'route:cancel', ...(remove ? ['route:delete'] : [])];
  function binding(name: 'serverUrl' | 'alias', key: string, maxLength: number) {
    async function native() {
      const input = root.current?.elements.namedItem(name);
      if (!(input instanceof HTMLInputElement) || working.current) return;
      working.current = true;
      try {
        const { value } = await editWithHost(input, name, input.value);
        if (typeof value === 'string') input.value = value.slice(0, maxLength);
        focus.finishEditor(key, value != null);
      } catch { setError(b('无法打开键盘，请重试。', 'Could not open keyboard.')); }
      finally { working.current = false; }
    }
    return { name, focusKey: key, maxLength, engaged: editing === key,
      onEngagedChange: (on: boolean) => engage(on ? key : ''), onFinish: () => {},
      onOpenNativeEditor: xbox ? () => void native() : undefined };
  }
  return <div className="auth-page rename-server route-editor">
    <FocusScope {...focus.scopeProps} scopeKey={routeScope} orderedKeys={keys}
      lanes={keys.map(key => ({ id: key, cells: [{key, center: 0}] }))}>
      <form className="login-form" aria-busy={busy} ref={root} onSubmit={e => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const value = String(fields.get('serverUrl') || '').trim();
        if (!value) { setError(b('请填写线路地址。', 'Enter a route address.')); focus.recover('route:url'); return; }
        setError('');
        save(value.includes('://') ? value : 'https://' + value, String(fields.get('alias') || '').trim());
      }}>
        <h1>{target ? b('编辑线路', 'Edit route') : b('添加线路', 'Add route')}</h1>
        <AuthTextInput {...binding('serverUrl', 'route:url', 2048)} icon={Link} label={b('线路地址', 'Route address')}
          defaultValue={target?.url} placeholder="https://example.com" />
        <AuthTextInput {...binding('alias', 'route:name', 32)} icon={Pencil} optional label={b('线路名称', 'Route name')}
          defaultValue={target?.alias} placeholder={b('默认使用域名', 'Defaults to host')} />
        <p>{current ? b('更改当前地址后会重新连接。', 'Changing the address reconnects this server.')
          : b('请仅填写同一台服务器的可信地址。保存后不会自动切换。', 'Use a trusted address for this server. Saving does not switch routes.')}</p>
        {(feedback || error) && <p role="alert">{error || feedback}</p>}
        <Focusable type="button" focusKey="route:save" onSelect={() => root.current?.requestSubmit()}>
          {target ? b('保存', 'Save') : b('添加', 'Add')}</Focusable>
        <Focusable type="button" focusKey="route:cancel" onSelect={back}>{b('取消', 'Cancel')}</Focusable>
        {remove && <Focusable type="button" focusKey="route:delete" onSelect={remove}><Trash2 />{b('删除线路', 'Delete route')}</Focusable>}
      </form>
    </FocusScope>
  </div>;
}
