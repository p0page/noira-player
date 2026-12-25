import { useRef, useState } from 'react';
import { Pencil, Plus, Route, Server, Trash2 } from 'lucide-react';
import { requestBridge, type BootstrapResult, type SavedServer, type ServerChange, type ServerRoute } from '../bridge';
import { bilingual as b } from '../i18n';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { useRoutePanelInput } from '../focus/useServerInput';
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
    onClearError={() => setError('')} current={!!target && active(target)} remove={multi && target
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
function RouteEditor({ xbox, target, feedback, busy, current, save, remove, back, onClearError }: {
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
        <Focusable type="button" focusKey="route:save" onSelect={() => formRef.current?.requestSubmit()}>
          {target ? b('保存', 'Save') : b('添加', 'Add')}</Focusable>
        <Focusable type="button" focusKey="route:cancel" onSelect={back}>{b('取消', 'Cancel')}</Focusable>
        {remove && <Focusable type="button" focusKey="route:delete" onSelect={remove}><Trash2 />{b('删除线路', 'Delete route')}</Focusable>}
      </form>
    </FocusScope>
  </div>;
}
