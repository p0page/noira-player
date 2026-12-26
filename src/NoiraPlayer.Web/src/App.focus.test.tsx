// @vitest-environment jsdom
// No browser or layout. Exercise the real route stack and async effect wiring.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { keepAlive } from './navigation/browseTabs';
import { FocusProvider } from './focus/FocusProvider';
import { requestBridge, subscribeHostLifecycle } from './bridge';
import { loadHomeCatalog, loadLibraryLatestCatalog } from './catalog/homeCatalog';
import { createEmbyFetchTransport } from './transport';

vi.mock('./bridge', async original => ({ ...await original<typeof import('./bridge')>(), requestBridge: vi.fn(), subscribeHostLifecycle: vi.fn(() => () => {}) }));
vi.mock('./catalog/homeCatalog', async original => ({
  ...await original<typeof import('./catalog/homeCatalog')>(), loadHomeCatalog: vi.fn(), loadLibraryLatestCatalog: vi.fn(),
}));
vi.mock('./transport', () => ({ createEmbyFetchTransport: vi.fn() }));

const lifecycleListeners = new Set<Parameters<typeof subscribeHostLifecycle>[0]>();
afterEach(async () => { cleanup(); lifecycleListeners.clear(); vi.resetAllMocks(); });
const target = (key: string) => document.querySelector<HTMLElement>('[data-focus-key="' + key + '"]');
const active = (key: string) => waitFor(() => expect((document.activeElement as HTMLElement)?.dataset.focusKey).toBe(key));
const resume = (n: number) => 'home-card:resume:media:id' + n;
function press(key: string) {
  fireEvent.keyDown(document.activeElement!, { key, keyCode: key === 'Escape' ? 27 : 0 });
}
async function open(key: string) {
  await waitFor(() => expect(target(key)).toBeTruthy());
  fireEvent.click(target(key)!);
}

function setup(failure = false, directory?: unknown) {
  vi.mocked(subscribeHostLifecycle).mockImplementation(listener => {
    lifecycleListeners.add(listener);
    return () => { lifecycleListeners.delete(listener); };
  });
  const movies = [0,1,2].map(n => ({ Id: 'id' + n, Name: 'Title ' + n, Type: 'Movie' }));
  const catalog = (indices = [0,1,2]) => ({
    failedKinds: [],
    rows: [
      { key: 'resume', kind: 'resume' as const, title: 'Resume', items: indices.map(n => ({
        id: 'id' + n, name: 'Title ' + n, type: 'Movie', artwork: {},
      })) },
      { key: 'libraries', kind: 'libraries' as const, title: 'Libraries',
        items: [{ id: 'movies', name: 'Movies', collectionType: 'movies' }] },
    ],
  });
  mockBridge().mockResolvedValueOnce(directory ?? {
    session: { serverUrl: 'https://fixture.invalid', userId: 'me', accessToken: 'test', authorization: 'test' },
  });
  vi.mocked(loadHomeCatalog).mockResolvedValue(catalog());
  vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({ rows: [], failedRowKeys: [] });
  vi.mocked(createEmbyFetchTransport).mockReturnValue(vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const detail = movies.find(item => url.pathname.endsWith('/Items/' + item.Id));
    if (failure && url.pathname.endsWith('/Items')) return new Response('{}', { status: 500 });
    return Response.json(detail ?? { Items: movies, TotalRecordCount: movies.length });
  }));
  render(<FocusProvider><App /></FocusProvider>);
  return catalog;
}

describe('route handoff without measured layout', () => {
  const servers = ['alpha', 'beta'].map((id, index) => ({
    id, alias: id, serverUrl: 'https://' + id + '.invalid', iconSeed: index + 1, userName: 'viewer', expired: false,
  }));
  function directory(index: number) {
    const server = servers[index];
    return {
      servers, activeServerId: server.id, revision: 'rev' + index,
      session: { serverUrl: server.serverUrl, userName: server.userName, userId: 'same',
        nativeTransport: true, scope: server.id },
    };
  }

  it('places Add to the right of the only saved account and restores the expired account after Back', async () => {
    setup(false, {
      session: null, revision: 'one', activeServerId: '',
      servers: [{ ...servers[0], expired: true, alias: '' }],
    });
    await active('server:select');
    expect(document.querySelector('.orbit-switch strong')?.textContent).toBe('服务器 1');
    expect(document.querySelector('.orbit-ui')?.textContent).not.toContain('viewer');
    expect(target('server:account')).toBeNull();
    expect(target('server:close')).toBeNull();
    press('ArrowRight');
    await active('server:add');
    press('ArrowLeft');
    await active('server:select');
    press('Enter');
    await active('auth:password');
    press('Escape');
    await active('server:select');
    expect(requestBridge).toHaveBeenCalledTimes(1);
  });

  function withRoutes(index = 0) {
    const routes = [{ id: 'a', alias: '', url: 'https://alpha.invalid' },
      { id: 'b', alias: 'Backup', url: 'https://other.invalid/emby' }];
    const base = directory(0);
    return { ...base, revision: 'r' + index, session: { ...base.session, serverUrl: routes[index].url },
      servers: [{ ...servers[0], serverUrl: routes[index].url, routes, alias: '', number: 3 }] };
  }

  const expired = () => ({ ...withRoutes(), activeServerId: '', session: null, revision: 'expired',
    servers: withRoutes().servers.map(s => ({...s, expired:true})) });
  const notify = (scope = 'alpha') => [...lifecycleListeners].forEach(listener => listener({
    type: 'host.lifecycle', event: 'session-expired', scope, serverId: 'alpha',
  }));

  it('opens only the last selected expired account on startup and returns to that planet on Back', async () => {
    const last = { ...servers[1], expired: true };
    setup(false, { ...expired(), servers: [...expired().servers, last], reauthServerId: last.id });
    await active('auth:password');
    expect(document.querySelector('.renewal-address')?.textContent).toContain(last.serverUrl);
    expect(target('auth:server-url')).toBeNull();
    expect(loadHomeCatalog).not.toHaveBeenCalled();
    press('Escape');
    await active('server:select');
    expect(document.querySelector('.orbit-switch strong')?.textContent).toBe(last.alias);
    expect(mockBridge()).toHaveBeenCalledTimes(1);
  });

  it('activates the selected account when renewing at startup, then loads its home', async () => {
    setup(false, { ...expired(), reauthServerId: 'alpha' });
    await active('auth:password');
    mockBridge().mockResolvedValueOnce(withRoutes());
    await open('auth:submit');
    await active(resume(0));
    expect(mockBridge().mock.calls[1][1]).toMatchObject({serverId:'alpha', saveOnly:false});
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('does not reopen renewal after Back through an expired route menu', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    const locked = {...expired(), reauthServerId:'alpha'};
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('expired'),{code:'server-expired'}))
      .mockResolvedValueOnce(locked).mockResolvedValueOnce(locked);
    press('ArrowDown');
    await active('choice:1');
    press('Enter');
    await active('auth:password');
    press('Escape');
    await active('choice:1');
    const before = mockBridge().mock.calls.length;
    await act(async () => notify());
    expect(mockBridge()).toHaveBeenCalledTimes(before);
    expect(target('auth:password')).toBeNull();
    press('Escape');
    await active('server:select');
    expect(target('auth:password')).toBeNull();
    expect(mockBridge().mock.calls.filter(call => call[0] === 'servers.change')).toHaveLength(1);
  });

  it('does not let late data from the expired session overwrite the renewed home', async () => {
    const catalog = setup(false, withRoutes());
    let complete!: (result: ReturnType<typeof catalog>) => void;
    vi.mocked(loadHomeCatalog).mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    await waitFor(() => expect(loadHomeCatalog).toHaveBeenCalledTimes(1));
    mockBridge().mockResolvedValueOnce({...expired(), reauthServerId:'alpha'})
      .mockResolvedValueOnce({...withRoutes(), session:{ ...withRoutes().session, scope:'fresh'}});
    act(() => notify());
    await active('auth:password');
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce(catalog([2]));
    await open('auth:submit');
    await active(resume(2));
    await act(async () => complete(catalog([0])));
    expect(target(resume(0))).toBeNull();
    await active(resume(2));
  });

  it.each(['parental-control', 'access-denied', 'session-timeout'])('keeps an unexpired account on %s at startup', async code => {
    const actual = await vi.importActual<typeof import('./catalog/homeCatalog')>('./catalog/homeCatalog');
    setup(false, withRoutes());
    vi.mocked(loadHomeCatalog).mockImplementationOnce(actual.loadHomeCatalog);
    vi.mocked(createEmbyFetchTransport).mockReturnValueOnce(async () => {throw Object.assign(new Error('fixture'),{code});});
    await active('home-retry');
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      code === 'session-timeout' ? '连接' : code === 'parental-control' ? '家长控制' : '权限');
    expect(target('auth:password')).toBeNull();
    expect(mockBridge()).toHaveBeenCalledTimes(1);
  });

  it('refreshes the signed-in account behind the route menu, keeping the pending choice on a network failure', async () => {
    const catalog = setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    press('ArrowDown');
    await active('choice:1');
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('expired'),{code:'server-expired'}))
      .mockResolvedValueOnce(expired());
    press('Enter');
    await active('auth:password');
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce(catalog([2]));
    mockBridge().mockResolvedValueOnce({...withRoutes(), revision:'new', session:{...withRoutes().session,scope:'new'}});
    await open('auth:submit');
    await waitFor(() => expect(target('auth:password')).toBeNull());
    await active('choice:1');
    expect(mockBridge().mock.calls.filter(call => call[0] === 'servers.change')).toHaveLength(1);
    expect(vi.mocked(loadHomeCatalog).mock.calls.at(-1)?.[0]).toMatchObject({scope:'new'});
    expect(target(resume(0))).toBeNull();
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('offline'),{code:'route-account-timeout'}));
    press('Enter');
    await waitFor(() => expect(document.querySelector('.route-panel [role=alert]')?.textContent).toContain('超时'));
    expect(mockBridge().mock.calls.at(-1)?.[1]).toMatchObject({action:'route-select',routeId:'b',revision:'new'});
    press('Escape');
    await active('guide:logout');
    expect(target(resume(2))).toBeTruthy();
    expect(target('home-card:libraries:library:movies')).toBeTruthy();
  });

  it('uses the latest catalog result when a route change outlives a failing read on the renewed account', async () => {
    const catalog = setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('expired'),{code:'server-expired'}))
      .mockResolvedValueOnce(expired());
    press('ArrowDown');
    await active('choice:1');
    press('Enter');
    await active('auth:password');
    let fail!: () => void;
    vi.mocked(loadHomeCatalog).mockImplementationOnce(() => new Promise(done => {
      fail = () => done({rows:[], failedKinds:['resume','nextUp','latest','libraries']});
    })).mockResolvedValueOnce(catalog([1]));
    const renewed = (index:number) => ({...withRoutes(index), revision:'new' + index,
      session:{...withRoutes(index).session,scope:'renewed'}});
    let switched!: () => void;
    mockBridge().mockResolvedValueOnce(renewed(0))
      .mockImplementationOnce(() => new Promise(done => { switched = () => done(renewed(1)); }));
    await open('auth:submit');
    await active('choice:1');
    press('Enter');
    expect(mockBridge().mock.calls.at(-1)?.[1]).toMatchObject({routeId:'b', revision:'new0'});
    await act(async () => fail());
    expect(loadHomeCatalog).toHaveBeenCalledTimes(2);
    await act(async () => switched());
    await active('guide:logout');
    expect(loadHomeCatalog).toHaveBeenCalledTimes(3);
    expect(target(resume(0))).toBeNull();
    expect(target(resume(1))).toBeTruthy();
  });

  it('moves from the guide through the retry action to the first loaded card', async () => {
    setup(false, withRoutes());
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({rows:[], failedKinds:['resume','nextUp','latest','libraries']});
    await active('home-retry');
    press('ArrowUp');
    await active('guide:home');
    press('ArrowDown');
    await active('home-retry');
    press('Enter');
    await active(resume(0));
    expect(loadHomeCatalog).toHaveBeenCalledTimes(2);
  });

  it('keeps navigation available after connection failure, then refreshes on the chosen working route', async () => {
    const catalog = setup(false, withRoutes());
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({rows:[], failedKinds:['resume','nextUp','latest','libraries']});
    await active('home-retry');
    expect(document.querySelector('[role=alert]')?.textContent).toContain('连接');
    expect(document.querySelector('.home-page__empty')).toBeNull();
    press('ArrowUp');
    await active('guide:home');
    await open('guide:logout');
    await active('choice:0');
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce(catalog([1]));
    mockBridge().mockResolvedValueOnce(withRoutes(1));
    await open('choice:1');
    await active('guide:logout');
    await waitFor(() => expect(target(resume(1))).toBeTruthy());
    expect(target('home-retry')).toBeNull();
    expect(loadHomeCatalog).toHaveBeenCalledTimes(2);
  });

  it('releases the superseded detail load when a new Home action takes over', async () => {
    const catalog = setup(false, withRoutes());
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({failedKinds:[], rows:[
      {key:'latest', kind:'latest', title:'Latest', items:[{id:'film', name:'Film', type:'Movie', artwork:{}}]},
    ]}).mockResolvedValueOnce(catalog([1]));
    let finish!: () => void;
    vi.mocked(createEmbyFetchTransport).mockReturnValueOnce(() => new Promise(done => {
      finish = () => done(Response.json({Id:'film', Name:'Film', Type:'Movie'}));
    }));
    await open('home-card:latest:media:film');
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(document.querySelector('.home-page[aria-busy=true]')).toBeTruthy();
    await open('guide:home');
    await waitFor(() => expect(target(resume(1))).toBeTruthy());
    await act(async () => finish());
    expect(target('details-action:play')).toBeNull();
    expect(document.querySelector('.home-page[aria-busy=true]')).toBeNull();
  });

  it('releases a hanging manual retry as soon as the new route takes over the home load', async () => {
    const catalog = setup(false, withRoutes());
    let finish!: () => void;
    vi.mocked(loadHomeCatalog)
      .mockResolvedValueOnce({rows:[], failedKinds:['resume','nextUp','latest','libraries']})
      .mockImplementationOnce(() => new Promise(done => { finish = () => done(catalog([0])); }))
      .mockResolvedValueOnce(catalog([1]));
    await active('home-retry');
    press('Enter');
    await waitFor(() => expect(loadHomeCatalog).toHaveBeenCalledTimes(2));
    expect(document.querySelector('.home-page[aria-busy=true]')).toBeTruthy();
    await open('guide:logout');
    await active('choice:0');
    mockBridge().mockResolvedValueOnce(withRoutes(1));
    await open('choice:1');
    await active('guide:logout');
    expect(target(resume(1))).toBeTruthy();
    expect(document.querySelector('.home-page[aria-busy=true]')).toBeNull();
    await act(async () => finish());
    expect(target(resume(0))).toBeNull();
    expect(target(resume(1))).toBeTruthy();
  });

  it('coalesces expiry notices, ignores stale scopes and allows Back without signing in', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    act(() => notify('old'));
    expect(requestBridge).toHaveBeenCalledTimes(1);
    mockBridge().mockResolvedValueOnce(expired());
    act(() => { for (let n=0;n<10;n++) notify(); });
    await active('auth:password');
    expect(requestBridge).toHaveBeenCalledTimes(2);
    expect(target('auth:server-url')).toBeNull();
    expect(document.querySelector('.renewal-address [aria-disabled=true]')?.textContent).toBe('https://alpha.invalid');
    expect(document.querySelector('.renewal-address')?.textContent).toContain('添加服务器');
    press('Escape');
    await active('server:select');
    expect(requestBridge).toHaveBeenCalledTimes(2);
  });

  it.each(['server-expired','not-authenticated'])('handles scoped %s at cold start even without a lifecycle notice', async code => {
    const {loadHomeCatalog: realLoad} = await vi.importActual<typeof import('./catalog/homeCatalog')>('./catalog/homeCatalog');
    const {createEmbyFetchTransport: realTransport} = await vi.importActual<typeof import('./transport')>('./transport');
    setup(false, withRoutes());
    vi.mocked(loadHomeCatalog).mockImplementationOnce(realLoad);
    const refused = vi.fn(async () => { throw Object.assign(new Error('expired'),{code}); });
    vi.mocked(createEmbyFetchTransport).mockImplementationOnce(session => realTransport(session, {bridgeRequest:refused}));
    mockBridge().mockResolvedValueOnce(expired());
    await active('auth:password');
    expect(refused).toHaveBeenCalledTimes(4);
    expect(target('guide:home')).toBeNull();
    expect(document.querySelectorAll('.session-renewal')).toHaveLength(1);
    act(() => notify());
    expect(mockBridge()).toHaveBeenCalledTimes(2);
    mockBridge().mockResolvedValueOnce({...withRoutes(),session:{...withRoutes().session,scope:'renewed'}});
    await open('auth:submit');
    await active(resume(0));
    expect(vi.mocked(loadHomeCatalog).mock.calls.at(-1)?.[0]).toMatchObject({scope:'renewed'});
  });

  it('cancels an in-flight login and ignores a late success', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    mockBridge().mockResolvedValueOnce(expired());
    act(() => notify());
    await active('auth:password');
    let finish!: (value: unknown) => void;
    mockBridge().mockImplementationOnce((_type, _data, options) => {
      options?.onRequestId?.('login-42');
      return new Promise(resolve => { finish = resolve; });
    })
      .mockResolvedValueOnce(expired());
    await open('auth:submit');
    await waitFor(() => expect(mockBridge().mock.calls.at(-1)?.[0]).toBe('auth.login'));
    press('Escape');
    await active('server:select');
    expect(mockBridge().mock.calls.at(-1)?.[1]).toMatchObject({action:'cancel', cancelRequestId:'login-42'});
    await act(async () => finish(withRoutes()));
    expect(target('server:select')).toBeTruthy();
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('unmounts the first sign-in before a fast denial during a pending initial home load', async () => {
    const catalog = setup(false, {session:null, revision:'empty', servers:[]});
    await active('auth:server-url');
    fireEvent.change(target('auth:server-url')!, {target:{value:'alpha.invalid'}});
    fireEvent.change(target('auth:username')!, {target:{value:'viewer'}});
    let finish!: (value: ReturnType<typeof catalog>) => void;
    vi.mocked(loadHomeCatalog).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    mockBridge().mockResolvedValueOnce(withRoutes()).mockResolvedValueOnce(expired());
    await open('auth:submit');
    await waitFor(() => expect(loadHomeCatalog).toHaveBeenCalledTimes(1));
    expect(target('auth:server-url')).toBeNull();
    act(() => notify());
    await active('auth:password');
    expect(document.querySelectorAll('[data-focus-key="auth:password"]')).toHaveLength(1);
    await act(async () => finish(catalog()));
    expect(document.querySelector('.session-renewal')).toBeTruthy();
  });

  it('keeps just one login form while an expiry arrives during Add server', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await open('choice:3');
    await active('server:select');
    await open('server:add');
    await active('auth:server-url');
    const input = target('auth:server-url') as HTMLInputElement;
    fireEvent.change(input, {target:{value:'draft.invalid'}});
    mockBridge().mockResolvedValueOnce(expired());
    await act(async () => notify());
    expect(document.querySelectorAll('[data-focus-key="auth:password"]')).toHaveLength(1);
    expect(document.querySelector('.session-renewal')).toBeNull();
    expect(input.value).toBe('draft.invalid');
    expect(requestBridge).toHaveBeenCalledTimes(1);
    await open('auth:close');
    await active('auth:password');
    expect(document.querySelector('.session-renewal')).toBeTruthy();
    expect(requestBridge).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])('reconciles a committed route when cancelling, lost cancel reply %s', async lost => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    let finish!: (value: unknown) => void;
    mockBridge().mockImplementationOnce((_type, _data, options) => {
      options?.onRequestId?.('route-12');
      return new Promise(resolve => { finish = resolve; });
    });
    let settle!: () => void;
    mockBridge().mockImplementationOnce(() => new Promise((resolve, reject) => {
      settle = () => lost ? reject(new Error('reply lost')) : resolve(withRoutes(1));
    }));
    if (lost) mockBridge().mockResolvedValueOnce(withRoutes(1));
    await open('choice:1');
    expect(target('choice:0')?.getAttribute('aria-disabled')).toBe('true');
    await open('choice:0');
    expect(mockBridge()).toHaveBeenCalledTimes(2);
    expect(target('choice:1')).toBeTruthy();
    expect(target('choice:close')).toHaveProperty('disabled', false);
    await open('choice:close');
    press('Escape');
    expect(mockBridge()).toHaveBeenCalledTimes(3);
    await act(async () => settle());
    await waitFor(() => expect(target('choice:1')?.getAttribute('aria-pressed')).toBe('true'));
    expect(mockBridge().mock.calls[2][1]).toMatchObject({action:'cancel',cancelRequestId:'route-12'});
    if (lost) expect(mockBridge().mock.calls[3][0]).toBe('auth.bootstrap');
    await act(async () => finish(withRoutes()));
    expect(target('choice:1')?.getAttribute('aria-pressed')).toBe('true');
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('restores focus to an explicit trust action after delayed identity verification', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await open('choice:2');
    await waitFor(() => expect(document.querySelector('.route-list')).toBeTruthy());
    await open('choice:2');
    await active('route:url');
    fireEvent.change(target('route:url')!, {target:{value:'backup.invalid/emby'}});
    let reply!: (cause: Error) => void;
    mockBridge().mockImplementationOnce(() => new Promise((_resolve, reject) => { reply = reject; }));
    await open('route:save');
    await waitFor(() => expect(target('route:save')).toHaveProperty('disabled', true));
    await act(async () => reply(Object.assign(new Error('confirm'), {code:'route-confirm'})));
    await active('route:save');
    expect(target('route:save')?.textContent).toContain('信任并保存');
    expect(document.querySelector('.route-editor [role="alert"]')?.textContent).toContain('https://backup.invalid/emby');
    const saved = withRoutes();
    saved.revision = 'new';
    saved.servers[0].routes.push({id:'c', alias:'', url:'https://backup.invalid/emby'});
    mockBridge().mockResolvedValueOnce(saved);
    press('Enter');
    await active('choice:0');
    expect(mockBridge().mock.calls.at(-1)?.[1]).toMatchObject({action:'route-add',confirmedUrl:'https://backup.invalid/emby'});
  });

  it('locks the entire submitted address but lets the user cancel validation without losing the draft', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await open('choice:2');
    await waitFor(() => expect(document.querySelector('.route-list')).toBeTruthy());
    await open('choice:1');
    await active('route:url');
    const input = target('route:url') as HTMLInputElement;
    fireEvent.change(input, {target:{value:'draft.invalid'}});
    let finish!: (value: unknown) => void;
    mockBridge().mockImplementationOnce((_type, _data, options) => {
      options?.onRequestId?.('edit-27');
      return new Promise(resolve => { finish = resolve; });
    }).mockResolvedValueOnce(withRoutes());
    await open('route:save');
    for (const key of ['url','name','http','https','port','save','delete'])
      expect(target('route:' + key)).toHaveProperty('disabled', true);
    expect(target('route:cancel')).toHaveProperty('disabled',false);
    await open('route:cancel');
    await waitFor(() => expect(input.disabled).toBe(false));
    expect(mockBridge().mock.calls[2][1]).toMatchObject({action:'cancel',cancelRequestId:'edit-27'});
    await act(async () => finish(withRoutes(1)));
    expect(target('route:url')).toBe(input);
    expect(input.value).toBe('draft.invalid');
  });

  it('keeps a route draft through renewal and does not replay a write', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await open('choice:2');
    await waitFor(() => expect(document.querySelector('.route-list')).toBeTruthy());
    await open('choice:2');
    await active('route:url');
    fireEvent.change(target('route:url')!, { target: { value: 'third.invalid' } });
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('expired'), { code: 'server-expired' }))
      .mockResolvedValueOnce(expired());
    await open('route:save');
    await active('auth:password');
    mockBridge().mockResolvedValueOnce({ ...withRoutes(), revision: 'renewed',
      session: {...withRoutes().session, scope:'new'} });
    await open('auth:submit');
    await waitFor(() => expect(target('auth:password')).toBeNull());
    expect((target('route:url') as HTMLInputElement).value).toContain('third.invalid');
    expect(mockBridge().mock.calls.filter(call => call[0] === 'servers.change')).toHaveLength(1);
    press('Escape');
    await waitFor(() => expect(document.querySelector('.route-list')).toBeTruthy());
    expect(mockBridge().mock.calls.filter(call => call[0] === 'servers.change')).toHaveLength(1);
  });

  it('switches trusted routes without changing the planet name, home position or account', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    const home = target(resume(0))!;
    await open('guide:logout');
    await active('choice:0');
    expect(target('choice:0')?.textContent).toContain('alpha.invalid');
    expect(target('guide:logout')?.textContent).toContain('服务器 3');
    press('ArrowDown');
    await active('choice:1');
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('wrong'), { code: 'route-mismatch' }));
    press('Enter');
    await waitFor(() => expect(document.querySelector('.route-panel [role="alert"]')?.textContent).toContain('同一台服务器'));
    expect(target('choice:0')?.getAttribute('aria-pressed')).toBe('true');
    mockBridge().mockResolvedValueOnce(withRoutes(1));
    press('Enter');
    await active('guide:logout');
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'route-select', revision: 'r0', serverId: 'alpha', routeId: 'b' }, expect.anything());
    expect(home.isConnected).toBe(true);
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
    await open('guide:logout');
    await active('choice:1');
    await open('choice:3');
    await active('server:select');
    expect(target('server:select')?.textContent).toContain('服务器 3');
    expect(target('server:routes')?.textContent).toBe('Backup');
    press('ArrowDown');
    await active('server:routes');
    press('Enter');
    await active('choice:1');
    press('Escape');
    await active('server:routes');
  });

  it('keeps the route menu open after refreshing an unconfirmed selection', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('stale'), { code: 'server-changed' }))
      .mockResolvedValueOnce({ ...withRoutes(), revision: 'refreshed' });
    await open('choice:1');
    await waitFor(() => expect(document.querySelector('.route-panel [role="alert"]')?.textContent)
      .toContain('线路列表已更新'));
    expect(target('choice:0')?.getAttribute('aria-pressed')).toBe('true');
    mockBridge().mockResolvedValueOnce(withRoutes(1));
    await open('choice:1');
    await active('guide:logout');
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'route-select', revision: 'refreshed', serverId: 'alpha', routeId: 'b' }, expect.anything());
  });

  it('closes the route menu when a refreshed directory confirms the requested change', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    mockBridge().mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce(withRoutes(1));
    await open('choice:1');
    await active('guide:logout');
    expect(document.querySelector('.route-panel')).toBeNull();
    await open('guide:logout');
    await active('choice:1');
    expect(target('choice:1')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('requires the active session to match the route when the response is recovered from a refresh', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    const stale = withRoutes(1);
    stale.session.serverUrl = withRoutes().session.serverUrl;
    mockBridge().mockRejectedValueOnce(new Error('lost reply')).mockResolvedValueOnce(stale);
    await open('choice:1');
    await waitFor(() => expect(document.querySelector('.route-panel [role="alert"]')?.textContent)
      .toContain('未确认操作结果'));
    expect(target('choice:1')).not.toBeNull();
  });

  it('does not confirm a stale route ID when its address has changed', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    const changed = withRoutes(1);
    const saved = changed.servers[0];
    saved.routes[1].url = saved.serverUrl = changed.session.serverUrl = 'https://replacement.invalid';
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('stale'), { code: 'server-changed' }))
      .mockResolvedValueOnce(changed);
    await open('choice:1');
    await waitFor(() => expect(document.querySelector('.route-panel [role="alert"]')?.textContent)
      .toContain('线路列表已更新'));
    expect(target('choice:1')?.getAttribute('aria-pressed')).toBe('true');
  });

  it.each([
    ['route-account-denied', '拒绝了当前账户'],
    ['route-tls', '建立安全连接'],
    ['route-identity-timeout', '验证目标线路超时'],
    ['route-mismatch', '无法确认是同一台服务器'],
    ['route-redirect', '重定向'],
    ['session-unavailable', '暂时无法验证当前线路'],
    ['session-timeout', '验证当前线路超时'],
    ['session-tls', '无法与当前线路建立安全连接'],
    ['access-denied', '无权访问'],
    ['parental-control', '家长控制'],
    ['server-busy', '当前操作结束'],
  ])('shows %s without closing the route menu or changing the selection', async (code, reason) => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('denied'), { code }));
    await open('choice:1');
    await waitFor(() => expect(document.querySelector('.route-panel [role="alert"]')?.textContent)
      .toContain(reason));
    expect(target('choice:0')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('adds a second endpoint without a server name field or a redundant enter button', async () => {
    const single = withRoutes();
    single.servers[0].routes.pop();
    setup(false, single);
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    await open('choice:1');
    await active('server:select');
    expect(target('server:routes')).toBeNull();
    expect(target('server:select')?.textContent).not.toMatch(/进入|返回首页|viewer/);
    press('ArrowDown');
    await active('server:manage');
    press('Enter');
    await active('choice:0');
    press('Enter');
    await active('choice:0');
    await waitFor(() => expect(document.querySelector('.route-list')).toBeTruthy());
    await open('choice:1');
    await active('route:url');
    expect(Array.from(document.querySelectorAll<HTMLInputElement>('.route-editor input'), el => el.name))
      .toEqual(['serverUrl', 'port', 'alias']);
    expect(target('route:https')?.getAttribute('aria-pressed')).toBe('true');
    expect(target('route:port')?.getAttribute('placeholder')).toBe('443');
    expect(target('route:delete')).toBeNull();
    fireEvent.change(target('route:url')!, { target: { value: 'other.invalid/emby' } });
    const added = withRoutes();
    added.revision = 'r-added';
    added.servers[0].routes[1].alias = '';
    mockBridge().mockResolvedValueOnce(added);
    await open('route:save');
    await active('choice:0');
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'route-add', revision: 'r0', serverId: 'alpha', routeId: undefined, routeUrl: 'https://other.invalid/emby', alias: '' },
      expect.anything());
    expect(target('choice:1')?.textContent).toContain('https://other.invalid/emby');
    expect(target('choice:0')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('uses the login protocol defaults, validates the port and keeps the route path', async () => {
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    await open('choice:2');
    await active('choice:0');
    await open('choice:2');
    await active('route:url');
    fireEvent.change(target('route:url')!, { target: { value: '192.168.1.10/emby' } });
    expect(target('route:port')?.getAttribute('placeholder')).toBe('8920');
    press('ArrowDown');
    await active('route:https');
    press('ArrowLeft');
    await active('route:http');
    press('Enter');
    expect(target('route:port')?.getAttribute('placeholder')).toBe('8096');
    expect(document.querySelector('.route-editor #address-help')?.textContent).toContain('HTTP');
    fireEvent.change(target('route:port')!, { target: { value: '65536' } });
    await open('route:save');
    await active('route:port');
    expect(document.querySelector('.route-editor [role="alert"]')?.textContent).toContain('65535');
    expect(requestBridge).toHaveBeenCalledTimes(1);
    fireEvent.change(target('route:port')!, { target: { value: '8097' } });
    const added = withRoutes();
    added.revision = 'r-added';
    added.servers[0].routes.push({id:'c', alias:'', url:'http://192.168.1.10:8097/emby'});
    mockBridge().mockResolvedValueOnce(added);
    await open('route:save');
    await active('choice:0');
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'route-add', revision: 'r0', serverId: 'alpha', routeId: undefined, routeUrl: 'http://192.168.1.10:8097/emby', alias: '' },
      expect.anything());
    expect(target('choice:2')?.textContent).toContain('http://192.168.1.10:8097/emby');
  });

  it('splits stored and pasted route URLs and restores the whole address when editing is cancelled', async () => {
    const data = withRoutes();
    data.servers[0].routes[1].url = 'http://other.invalid:8096/emby';
    setup(false, data);
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    await open('choice:2');
    await active('choice:0');
    await open('choice:1');
    await active('route:url');
    const url = target('route:url') as HTMLInputElement;
    const port = target('route:port') as HTMLInputElement;
    expect(url.value).toBe('other.invalid/emby');
    expect(port.value).toBe('8096');
    expect(target('route:http')?.getAttribute('aria-pressed')).toBe('true');
    const paste = () => fireEvent.change(url, { target: { value: 'https://new.invalid:8443/path/' } });
    press('Enter');
    paste();
    expect(port.value).toBe('8443');
    press('Escape');
    expect(url.value).toBe('other.invalid/emby');
    expect(port.value).toBe('8096');
    press('Enter');
    paste();
    press('Enter');
    expect(url.value).toBe('new.invalid/path');
    expect(target('route:https')?.getAttribute('aria-pressed')).toBe('true');
    const edited = withRoutes();
    edited.revision = 'r-edited';
    edited.servers[0].routes[1].url = 'https://new.invalid:8443/path';
    mockBridge().mockResolvedValueOnce(edited);
    await open('route:save');
    await active('choice:0');
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'route-edit', revision: 'r0', serverId: 'alpha', routeId: 'b', routeUrl: 'https://new.invalid:8443/path', alias: 'Backup' },
      expect.anything());
    expect(target('choice:1')?.textContent).toContain('https://new.invalid:8443/path');
  });

  it('requires choosing another route before removing the current one and hides the last delete action', async () => {
    const next = withRoutes(1);
    next.servers[0].routes.shift();
    setup(false, withRoutes());
    await active(resume(0));
    await open('guide:logout');
    await active('choice:0');
    await open('choice:2');
    await active('choice:0');
    await open('choice:0');
    await active('route:url');
    await open('route:delete');
    await active('choice:0');
    expect(target('choice:0')?.textContent).toBe('取消');
    expect(requestBridge).toHaveBeenCalledTimes(1);
    mockBridge().mockResolvedValueOnce(next);
    await open('choice:1');
    await waitFor(() => expect(document.querySelector('.route-list')).toBeTruthy());
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'route-remove', revision: 'r0', serverId: 'alpha', routeId: 'a', replacementId: 'b' }, expect.anything());
    await open('choice:0');
    await active('route:url');
    expect(target('route:delete')).toBeNull();
    expect((target('route:name') as HTMLInputElement).value).toBe('Backup');
  });

  it('keeps home on failed selection and rebuilds it only after a confirmed switch', async () => {
    setup(false, directory(0));
    await active(resume(0));
    const home = target(resume(0))!;
    await open('guide:logout');
    await active('server:select');
    press('ArrowRight');
    expect(document.querySelector('.selected strong')?.textContent).toBe('beta');
    mockBridge().mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'login-connection' }));
    press('Enter');
    await waitFor(() => expect(document.querySelector('.server-error')).toBeTruthy());
    expect(home.isConnected).toBe(true);
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
    expect(requestBridge).toHaveBeenCalledWith('servers.change',
      { action: 'select', revision: 'rev0', serverId: 'beta', alias: undefined }, expect.anything());
    mockBridge().mockResolvedValueOnce(directory(1));
    press('Enter');
    await active(resume(0));
    expect(home.isConnected).toBe(false);
    expect(loadHomeCatalog).toHaveBeenCalledTimes(2);
    expect(target('guide:logout')?.textContent).toContain('beta');
  });

  it('cycles across the horizontal rail including Add without committing a server', async () => {
    setup(false, directory(0));
    await active(resume(0));
    await open('guide:logout');
    await active('server:select');
    press('ArrowLeft');
    await active('server:add');
    press('ArrowLeft');
    await active('server:select');
    expect(document.querySelector('.selected strong')?.textContent).toBe('beta');
    press('ArrowRight');
    await active('server:add');
    press('ArrowRight');
    await active('server:select');
    expect(document.querySelector('.selected strong')?.textContent).toBe('alpha');
    press('ArrowDown');
    await active('server:manage');
    press('ArrowUp');
    await active('server:select');
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('returns from add and manage through the planet to the guide without loading home again', async () => {
    setup(false, directory(0));
    await active(resume(0));
    await open('guide:logout');
    await active('server:select');
    press('y');
    await active('auth:server-url');
    expect(target('auth:only')).toBeTruthy();
    press('Escape');
    await active('server:select');
    press('x');
    await active('choice:0');
    press('Escape');
    await active('server:select');
    press('Escape');
    await active('guide:logout');
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('rebuilds a disabled tab at its saved item without evicting other tabs', async () => {
    const original = keepAlive.favorites;
    keepAlive.favorites = false;
    try {
      setup();
      await active(resume(0));
      const home = document.activeElement;
      press('PageUp');
      await active('favorite-card:id0');
      await act(async () => target('favorite-card:id1')!.focus());
      const favorite = document.activeElement;
      press('PageDown');
      await active(resume(0));
      expect(document.activeElement).toBe(home);
      press('PageUp');
      await active('favorite-card:id1');
      expect(document.activeElement).not.toBe(favorite);
    } finally {
      keepAlive.favorites = original;
    }
  });

  it('parks the whole browse deck behind details, with just one connected page', async () => {
    setup();
    await active(resume(0));
    const home = document.activeElement;
    press('PageUp');
    await active('favorite-card:id0');
    const favorite = document.activeElement!;
    press('Enter');
    await active('details-action:play');
    expect(document.querySelectorAll('main')).toHaveLength(1);
    expect(favorite.isConnected).toBe(false);
    expect(favorite.hasAttribute('data-focused')).toBe(false);
    press('Escape');
    await active('favorite-card:id0');
    expect(document.activeElement === favorite).toBe(true);
    press('PageDown');
    await active(resume(0));
    expect(document.activeElement).toBe(home);
  });

  it('restores independent shoulder destinations including the open library and its Back stack', async () => {
    setup();
    await active(resume(0));
    press('ArrowRight');
    await active(resume(1));
    const home = target(resume(1))!;
    const homeLibrary = target('home-card:libraries:library:movies')!;
    press('PageDown');
    const library = 'home-card:libraries:library:movies';
    await active(library);
    expect(home.isConnected).toBe(false);
    expect(home.hasAttribute('data-focused')).toBe(false);
    expect(homeLibrary.isConnected).toBe(false);
    expect(target(library)).not.toBe(homeLibrary);
    press('Enter');
    await active('library-card:movies:media:id0');
    await act(async () => target('library-card:movies:media:id2')!.focus());
    await active('library-card:movies:media:id2');
    const grid = document.activeElement;
    press('PageDown');
    await active('favorite-card:id0');
    await act(async () => target('favorite-card:id1')!.focus());
    await active('favorite-card:id1');
    const favorite = document.activeElement;
    press('PageDown');
    await active(resume(1));
    expect(document.activeElement).toBe(home);
    expect(target(library)).toBe(homeLibrary);
    expect(document.querySelectorAll('main')).toHaveLength(1);
    press('PageUp');
    await active('favorite-card:id1');
    expect(document.activeElement).toBe(favorite);
    press('PageUp');
    await active('library-card:movies:media:id2');
    expect(document.activeElement).toBe(grid);
    press('Escape');
    await active(library);
    press('PageUp');
    await active(resume(1));
    press('PageDown');
    await active(library);
  });

  it('parks a pending favorite load without stealing focus or requesting it twice', async () => {
    setup();
    await active(resume(0));
    let finish!: (result: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const fetch = vi.mocked(createEmbyFetchTransport).mock.results[0].value;
    fetch.mockReturnValueOnce(pending);
    press('PageUp');
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    press('PageDown');
    await active(resume(0));
    await act(async () => finish(Response.json({
      Items: [{ Id: 'late', Name: 'Late', Type: 'Movie' }], TotalRecordCount: 1,
    })));
    expect(target('favorite-card:late')).toBeNull();
    await active(resume(0));
    press('PageUp');
    await active('favorite-card:late');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([200, 403])('never focuses stale favorites after a parked refresh returns %i', async status => {
    const now = Date.now();
    const time = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      setup();
      await active(resume(0));
      press('PageUp');
      await active('favorite-card:id0');
      press('PageDown');
      await active(resume(0));
      time.mockReturnValue(now + 301_000);
      const fetch = vi.mocked(createEmbyFetchTransport).mock.results[0].value;
      let finish!: (result: Response) => void;
      fetch.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
      press('PageUp');
      await active('favorite-card:id0');
      press('PageDown');
      await active(resume(0));
      await act(async () => finish(Response.json({
        Items: [{ Id: 'new', Name: 'New', Type: 'Movie' }], TotalRecordCount: 1,
      }, { status })));
      fetch.mockReturnValueOnce(new Promise(() => {}));
      const focused: (string | undefined)[] = [];
      const staleFocus = (event: FocusEvent) => { focused.push((event.target as HTMLElement).dataset.focusKey); };
      document.addEventListener('focusin', staleFocus);
      try {
        press('PageUp');
        await active(status === 403 ? 'guide:favorites' : 'favorite-card:new');
        expect(focused).not.toContain('favorite-card:id0');
        expect(fetch).toHaveBeenCalledTimes(status === 403 ? 3 : 2);
        expect(target('favorite-card:id0')).toBeNull();
      } finally { document.removeEventListener('focusin', staleFocus); }
    } finally { time.mockRestore(); }
  });

  it('re-enters an expired library without handing focus to the stale grid', async () => {
    const now = Date.now();
    const time = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      setup();
      await active(resume(0));
      press('PageDown');
      await active('home-card:libraries:library:movies');
      press('Enter');
      await active('library-card:movies:media:id0');
      const prior = document.activeElement!;
      press('PageUp');
      await active(resume(0));
      time.mockReturnValue(now + 301_000);
      const fetch = vi.mocked(createEmbyFetchTransport).mock.results[0].value;
      fetch.mockResolvedValueOnce(Response.json({
        Items: [{ Id: 'changed', Name: 'Changed', Type: 'Movie' }], TotalRecordCount: 1,
      }));
      const reentered = vi.fn();
      prior.addEventListener('focus', reentered);
      press('PageDown');
      await active('library-card:movies:media:changed');
      expect(reentered).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally { time.mockRestore(); }
  });

  it('keeps late supplemental rows across tab switches without reloading Home', async () => {
    let resolve!: (result: Awaited<ReturnType<typeof loadLibraryLatestCatalog>>) => void;
    vi.mocked(loadLibraryLatestCatalog).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    setup();
    await active(resume(0));
    await open('guide:libraries');
    await waitFor(() => expect(target(resume(0))).toBeNull());
    await act(async () => resolve({failedRowKeys:[],rows:[{
      key:'latest:movies', kind:'latest', title:'New', items:[{ id:'late', type:'Movie', name:'Late', artwork:{} }],
    }]}));
    expect(target('home-card:latest%3Amovies:media:late')).toBeNull();
    await open('guide:home');
    expect(target('home-card:latest%3Amovies:media:late')).toBeTruthy();
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
    expect(loadLibraryLatestCatalog).toHaveBeenCalledTimes(1);
  });

  it('has the favorite grid on the very first render after returning to the tab', async () => {
    setup();
    await active(resume(0));
    await open('guide:favorites');
    await active('favorite-card:id0');
    await open('guide:libraries');
    expect(target('favorite-card:id0')).toBeNull();
    fireEvent.click(target('guide:favorites')!);
    expect(target('favorite-card:id0')).toBeTruthy();
    expect(document.querySelector('.favorites-page[aria-busy=true]')).toBeNull();
    await active('favorite-card:id0');
  });

  it('selects tabs on one direction and keeps the guide owner through a late favorites load', async () => {
    setup();
    await active(resume(0));
    press('ArrowUp');
    await active('guide:home');
    press('ArrowRight');
    await active('guide:libraries');
    expect(target('guide:libraries')?.getAttribute('aria-current')).toBe('page');
    expect(target(resume(0))).toBeNull();
    press('ArrowRight');
    await active('guide:favorites');
    await waitFor(() => expect(target('favorite-card:id0')).toBeTruthy());
    await active('guide:favorites');
    expect(target('guide:favorites')?.getAttribute('aria-current')).toBe('page');
    press('ArrowDown');
    await active('favorite-card:id0');
  });

  it.each([
    ['refresh', [0,1,2], 1], ['removal', [0,2], 2],
  ] as const)('%s', async (_, indices, expected) => {
    const catalog = setup();
    await active(resume(0));
    press('ArrowRight');
    await active(resume(1));
    press('ArrowUp');
    await active('guide:home');
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce(catalog([...indices]));
    await open('guide:home');
    await active(resume(expected));
  });

  it('refresh does not steal a later guide selection', async () => {
    const catalog = setup();
    await active(resume(0));
    press('ArrowUp');
    await active('guide:home');
    let finish!: (value: ReturnType<typeof catalog>) => void;
    vi.mocked(loadHomeCatalog).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await open('guide:home');
    press('ArrowRight');
    await active('guide:libraries');
    await act(async () => finish(catalog([0,2])));
    expect(target(resume(1))).toBeNull();
    await active('guide:libraries');
  });

  it('returns to the next surviving section after an entire row disappears', async () => {
    const catalog = setup();
    await active(resume(0));
    press('ArrowUp');
    await active('guide:home');
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce(catalog([]));
    await open('guide:home');
    await active('home-card:libraries:library:movies');
  });

  it('library-error', async () => {
    setup(true);
    await active(resume(0));
    await open('home-card:libraries:library:movies');
    await active('library-retry:movies');
  });

  it.each(['favorites','search'])('%s', async tab => {
    setup();
    await active(resume(0));
    const home = document.activeElement;
    await open('guide:' + tab);
    if (tab === 'search') {
      const input = await waitFor(() => {
        const node = target('search-input');
        if (!node) throw Error('no input');
        return node;
      });
      fireEvent.click(input);
      fireEvent.change(input, { target: { value: 'Title' } });
      fireEvent.keyDown(input, { key: 'Enter' });
    }
    const prefix = tab === 'search' ? 'search-card:id' : 'favorite-card:id';
    await waitFor(() => expect(target(prefix + 1)).toBeTruthy());
    target(prefix + 1)!.focus();
    await active(prefix + 1);
    const result = document.activeElement;
    await open(prefix + 1);
    await active('details-action:play');
    press('Escape');
    await active(prefix + 1);
    if (tab === 'search') {
      expect(document.activeElement).not.toBe(result);
      expect(target('search-input')).toHaveProperty('value', 'Title');
      await open('guide:home');
      await waitFor(() => expect(target(resume(0))).toBe(home));
    } else expect(document.activeElement).toBe(result);
  });
});

// Fixtures include standalone sessions and deliberately malformed or late replies.
function mockBridge() {
  return vi.mocked(requestBridge as (...args: Parameters<typeof requestBridge>) => Promise<unknown>);
}
