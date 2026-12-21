// @vitest-environment jsdom

import { StrictMode } from 'react';
import { setFocus } from '@noriginmedia/norigin-spatial-navigation';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestBridge } from './bridge';
import {
  loadHomeCatalog,
  loadLibraryLatestCatalog,
  type HomeCatalog,
  type LibraryLatestCatalog,
} from './catalog/homeCatalog';
import { FocusProvider } from './focus/FocusProvider';
import { createFocusNavigationPolicy } from './focus/focusPolicy';
import { createEmbyFetchTransport } from './transport';
import { App } from './App';
import { PersonLookup } from './publicPerson';
import { useLanguage } from './i18n';
import appSource from './App.tsx?raw';
import homePageSource from './pages/HomePage.tsx?raw';
import libraryPageSource from './pages/LibraryPage.tsx?raw';

vi.mock('./bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bridge')>();
  return {
    ...actual,
    requestBridge: vi.fn(),
  };
});

vi.mock('./catalog/homeCatalog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./catalog/homeCatalog')>();
  return {
    ...actual,
    loadHomeCatalog: vi.fn(),
    loadLibraryLatestCatalog: vi.fn(),
  };
});

vi.mock('./transport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./transport')>();
  return {
    ...actual,
    createEmbyFetchTransport: vi.fn(),
  };
});

afterEach(async () => {
  cleanup();
  // Each boot starts in a new WebView; do not inherit the last test's editor.
  await setFocus('unmounted-test-root');
  useLanguage('zh-CN');
  Reflect.deleteProperty(window, 'chrome');
  vi.resetAllMocks();
});

describe('Packaged home verification', () => {
  it('reports normalized counts only after supplemental rows commit, without sending names or IDs', async () => {
    mockBridge().mockResolvedValue({ reportHome: true, session: {
      serverUrl: 'https://media.invalid', userId: 'me', userName: 'viewer', nativeTransport: true,
    } });
    const more = deferred<LibraryLatestCatalog>();
    vi.mocked(loadLibraryLatestCatalog).mockReturnValue(more.promise);
    vi.mocked(loadHomeCatalog).mockResolvedValue({ rows: [
      { key: 'libraries', kind: 'libraries', title: '媒体库', items: [
        { id: 'movies', name: '电影库', collectionType: 'movies' },
      ] },
    ], failedKinds: [] });
    render(<FocusProvider><App /></FocusProvider>);
    await screen.findByText('电影库');
    expect(mockBridge()).toHaveBeenCalledTimes(1);
    await act(async () => more.resolve({ rows: [
      { key: 'latest:movies', kind: 'latest', title: '新片', items: [
        { id: 'movie1', name: '测试电影', type: 'Movie', artwork: {} },
      ] },
    ], failedRowKeys: [] }));
    expect(await screen.findByText('测试电影')).toBeTruthy();
    expect(mockBridge()).toHaveBeenCalledTimes(2);
    expect(mockBridge()).toHaveBeenLastCalledWith('diagnostics.homeRendered', {
      page: 'Home', renderStage: 'supplemental', rowCount: 2, libraryCount: 1,
      libraryWithIdCount: 1, continueItemCount: 0, nextUpItemCount: 0, latestItemCount: 1,
    });
  });
});

describe('Cast and filmography', () => {
  it('keeps late public metadata behind the focused work and restores the cast row', async () => {
    const extra = deferred<{ biography: string; sources: string[] }>();
    const lookup = vi.spyOn(PersonLookup.prototype, 'get').mockReturnValue(extra.promise);
    try {
      mockBridge().mockResolvedValue({ session: {
        serverUrl: 'https://media.invalid', userId: 'me', userName: 'viewer', nativeTransport: true,
      } });
      vi.mocked(loadHomeCatalog).mockResolvedValue({ rows: [{
        key: 'latest', title: '电影', kind: 'latest',
        items: [{ id: 'film', name: '电影甲', type: 'Movie', artwork: {} }],
      }], failedKinds: [] });
      vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({ rows: [], failedRowKeys: [] });
      vi.mocked(createEmbyFetchTransport).mockReturnValue(async input => {
        const { pathname } = new URL(String(input));
        if (pathname.endsWith('/Items/film')) return Response.json({
          Id: 'film', Name: '电影甲', Type: 'Movie', People: [{ Name: '演员甲', Id: 'p2', PrimaryImageTag: 'p' }],
        });
        if (pathname.endsWith('/Items/p2')) return Response.json({ ProviderIds: { Tmdb: '123' } });
        return Response.json({ Items: [{ Id: 'other', Name: '作品乙', Type: 'Movie' }], TotalRecordCount: 1 });
      });
      render(<FocusProvider><App /></FocusProvider>);
      const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
      await click('打开 电影甲');
      await click(/演员甲/);
      const work = await screen.findByRole('button', { name: /作品乙/ });
      expect(lookup).toHaveBeenCalledWith({ Tmdb: '123' }, 'zh', true, false);
      await act(async () => { extra.resolve({ biography: '补充介绍', sources: ['Wikipedia · CC BY-SA 4.0'] }); });
      expect(await screen.findByText('补充介绍')).toBeTruthy();
      expect(screen.getByRole('button', { name: /作品乙/ })).toBe(work);
      await click('资料与来源');
      expect(await screen.findByText(/CC BY-SA/)).toBeTruthy();
      await click('关闭');
      await click('关闭');
      expect(screen.getByRole('button', { name: /演员甲/ })).toBeTruthy();
    } finally { lookup.mockRestore(); }
  });

  it('handles missing IDs, retry, paging, and a cancelled detail request', async () => {
    mockBridge().mockResolvedValue({ session: {
      serverUrl: 'https://media.invalid', userId: 'me', userName: 'viewer', nativeTransport: true,
    } });
    vi.mocked(loadHomeCatalog).mockResolvedValue({ rows: [{
      key: 'latest', title: '电影', kind: 'latest',
      items: [{ id: 'film', name: '电影甲', type: 'Movie', artwork: {} }],
    }], failedKinds: [] });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({ rows: [], failedRowKeys: [] });
    const starts: string[] = [];
    let finish!: (result: Response) => void;
    const stalled = new Promise<Response>(resolve => { finish = resolve; });
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const { pathname, searchParams } = new URL(String(input));
      if (pathname.endsWith('/Items/film')) return Response.json({
        Id: 'film', Name: '电影甲', Type: 'Movie', People: [
          { Name: '无标识' }, { Name: '小燕', Role: '记者', Id: 'p2', PrimaryImageTag: 't' },
        ],
      });
      if (pathname.endsWith('/Items/p2')) return Response.json({ Overview: '影人小传' });
      if (pathname.endsWith('/Items/other')) return stalled;
      if (pathname.endsWith('/Items') && searchParams.get('PersonIds') === 'p2') {
        starts.push(searchParams.get('StartIndex')!);
        if (starts.length === 1) return new Response(null, { status: 503 });
        const work = { Id: 'other', Name: '电影乙', Type: 'Movie' };
        return Response.json({ Items: starts.length === 2 ?
          [{ Id: 'film', Type: 'Movie' }, work] : [work, { Id: 'more', Name: '剧丙', Type: 'Series' }],
        TotalRecordCount: 4 });
      }
      return Response.json({});
    });
    vi.mocked(createEmbyFetchTransport).mockReturnValue(fetcher);
    render(<FocusProvider><App /></FocusProvider>);
    const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
    await click('打开 电影甲');
    expect(await screen.findByRole('heading', { name: '演职人员' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '演职人员' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    await click('无标识');
    expect(await screen.findByText('媒体库未提供此人的标识。')).toBeTruthy();
    expect(starts).toEqual([]);
    await click('关闭');
    await click(/小燕/);
    expect(await screen.findByText('影人小传')).toBeTruthy();
    await click('重试');
    await click('更多作品');
    expect(await screen.findByText('剧丙')).toBeTruthy();
    expect(starts).toEqual(['0', '0', '2']);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText('电影甲')).toBeNull();
    expect(within(dialog).getAllByText('电影乙')).toHaveLength(1);
    await click(/电影乙/);
    await click('关闭');
    await act(async () => { finish(Response.json({ Id: 'other', Name: '电影乙', Type: 'Movie' })); await stalled; });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /小燕/ })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '电影甲' })).toBeTruthy();
  });
});

describe('App authentication surfaces', () => {
  it.each(['http', 'https'])('restores only the %s address and username after a cold-start 401', async protocol => {
    const session = {
      serverUrl: protocol + '://media.example:9443/emby', userName: 'viewer', userId: 'user-1',
      accessToken: 'do-not-restore', authorization: 'do-not-copy',
    };
    mockBridge().mockResolvedValueOnce({ session });
    vi.mocked(createEmbyFetchTransport).mockReturnValue(vi.fn(async () =>
      new Response(null, { status: 401 })));
    vi.mocked(loadHomeCatalog).mockImplementationOnce(async client => {
      await Promise.allSettled([client.getViews(), client.getResumeItems(2)]);
      return { rows: [], failedKinds: ['libraries', 'resume'] };
    });
    render(<FocusProvider><App /></FocusProvider>);
    const password = await screen.findByLabelText('密码');
    expect(password).toHaveProperty('value', '');
    expect(screen.getByLabelText('服务器地址')).toHaveProperty('value', 'media.example/emby');
    expect(screen.getByLabelText('端口')).toHaveProperty('value', '9443');
    expect(screen.getByLabelText('用户名')).toHaveProperty('value', 'viewer');
    expect(document.body.innerHTML).not.toContain('do-not-');
    await waitFor(() => expect(document.activeElement).toBe(password));
    mockBridge().mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.change(password, { target: { value: 'new-password' } });
    fireEvent.click(screen.getByRole('button', { name: '登录 Emby' }));
    expect(requestBridge).toHaveBeenLastCalledWith('auth.login', {
      serverUrl: session.serverUrl, username: 'viewer', password: 'new-password',
    }, expect.anything());
  });

  it('switches language without losing the HTTP choice, custom port or credentials', async () => {
    mockBridge().mockResolvedValueOnce({ session: null, language: 'en-US' })
      .mockResolvedValueOnce({}).mockReturnValueOnce(new Promise(() => undefined));
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.change(await screen.findByLabelText('Server address'), { target: { value: 'nas/emby' } });
    expect(screen.getByRole('button', { pressed: true }).textContent).toBe('HTTPS');
    fireEvent.click(screen.getByRole('button', { name: 'HTTP' }));
    expect(screen.getByText('HTTP sends credentials unencrypted. Use a trusted LAN.')).toBeTruthy();
    expect(screen.getByLabelText('Port').getAttribute('placeholder')).toBe('8096');
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '9001' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'viewer' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'fixture' } });
    fireEvent.click(screen.getByRole('button', { name: 'Language · English' }));
    expect(screen.getByRole('button', { name: 'English', pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '简体中文', pressed: false }));
    await screen.findByRole('button', { name: '语言 · 简体中文' });
    expect(requestBridge).toHaveBeenLastCalledWith('settings.language', { language: 'zh-CN' });
    expect(screen.getByText('HTTP 不加密登录信息，仅建议在可信局域网使用')).toBeTruthy();
    expect(screen.getByRole('button', { pressed: true }).textContent).toBe('HTTP');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '登录 Emby' }));
    expect(requestBridge).toHaveBeenLastCalledWith('auth.login', {
      serverUrl: 'http://nas:9001/emby', username: 'viewer', password: 'fixture',
    }, expect.anything());
  });

  it('keeps the original language and allows retry after a failed language save', async () => {
    mockBridge().mockResolvedValueOnce({ session: null })
      .mockRejectedValueOnce(new Error('storage')).mockResolvedValueOnce({});
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', { name: '语言 · 简体中文' }));
    const button = await screen.findByRole('button', { name: 'English' });
    fireEvent.click(button);
    expect((await screen.findByRole('alert')).textContent).toContain('未能切换语言');
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Language · English' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('does not write settings on open, cancel or confirming the current language', async () => {
    mockBridge().mockResolvedValueOnce({session:null});
    render(<FocusProvider><App /></FocusProvider>);
    const trigger = await screen.findByRole('button', {name:'语言 · 简体中文'});
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', {name:'语言'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button', {name:'关闭'}));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', {name:'简体中文', pressed:true}));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requestBridge).not.toHaveBeenCalledWith('settings.language', expect.anything());
  });

  it('honors a pasted HTTP URL in English without probing or rewriting it', async () => {
    mockBridge().mockResolvedValueOnce({ language: 'en-US', session: null });
    render(<FocusProvider><App /></FocusProvider>);
    const server = await screen.findByLabelText('Server address');
    expect(document.documentElement.lang).toBe('en-US');
    fireEvent.change(server, { target: { value: 'nas' } });
    expect(screen.getByLabelText('Port').getAttribute('placeholder')).toBe('8920');
    fireEvent.change(server, { target: { value: 'http://nas:8096' } });
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'viewer' } });
    expect(screen.getByRole('button', { pressed: true }).textContent).toBe('HTTP');
    expect(requestBridge).toHaveBeenCalledTimes(1);
    mockBridge().mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Emby' }));
    expect(requestBridge).toHaveBeenLastCalledWith('auth.login', expect.objectContaining({ serverUrl:'http://nas:8096' }), expect.anything());
  });

  it.each(['gamepad', 'keyboard'])('handles Xbox login from boot to home using %s and native text edits', async (device) => {
    const values = { serverUrl: device === 'gamepad' ? '192.168.1.10' : 'emby.example', username: 'viewer', password: 'secret' };
    const resolved = device === 'gamepad' ? 'https://192.168.1.10:8920' : 'https://emby.example';
    const session = {
      serverUrl: resolved, userId: 'viewer-id', userName: values.username,
      accessToken: 'fixture-session', authorization: 'fixture-authorization',
    };
    let receive: ((event: { data: unknown }) => void) | undefined;
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: { webview: {
        addEventListener: (_type: string, handler: typeof receive) => { receive = handler; },
        removeEventListener: vi.fn(),
        postMessage: vi.fn(),
      } },
    });

    const canceled = deferred<{ value: null }>();
    let editCount = 0;
    mockBridge().mockImplementation(async (type, payload) => {
      if (type === 'auth.bootstrap') return { isXbox: true, session: null };
      if (type === 'auth.editField' && ++editCount === 2) return canceled.promise;
      if (type === 'auth.editField') return {
        value: values[(payload as { field: keyof typeof values }).field],
      };
      if (type === 'auth.login') return { isXbox: true, session };
      throw new Error('Unexpected fixture command');
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [{
        key: 'libraries', kind: 'libraries', title: 'Libraries',
        items: [{ id: 'movies', name: 'Movies', collectionType: 'movies' }],
      }],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({ rows: [], failedRowKeys: [] });

    render(<FocusProvider><App /></FocusProvider>);
    const server = await screen.findByRole('textbox', { name: '服务器地址' });
    const fields = [
      server, screen.getByRole('textbox', { name: '用户名' }), screen.getByLabelText('密码'),
    ] as HTMLInputElement[];
    let sequence = 0;
    const press = (command: 'moveDown' | 'moveUp' | 'accept') => act(() => {
      if (device === 'keyboard') {
        const key = { moveDown: 'ArrowDown', moveUp: 'ArrowUp', accept: 'Enter' }[command];
        fireEvent.keyDown(document.activeElement!, { key });
        fireEvent.keyUp(document.activeElement!, { key });
        return;
      }
      for (const phase of ['pressed', 'released']) {
        receive?.({ data: {
          type: 'host.input', version: 1, sequence: ++sequence, command,
          phase, source: 'gamepad', timestamp: sequence,
        } });
      }
    });

    const submit = screen.getByRole('button', { name: '登录 Emby' });
    await waitFor(() => expect(document.activeElement).toBe(server));
    const port = screen.getByRole('textbox', { name: '端口' });
    const protocol = screen.getByRole('button', { name: 'HTTPS' });
    for (const next of [protocol, fields[1], fields[2], submit]) {
      press('moveDown');
      await waitFor(() => expect(document.activeElement).toBe(next));
    }
    for (const previous of [fields[2], fields[1], port, server]) {
      press('moveUp');
      await waitFor(() => expect(document.activeElement).toBe(previous));
    }

    for (const [index, value] of Object.values(values).entries()) {
      await waitFor(() => expect(document.activeElement).toBe(fields[index]));
      press('accept');
      await waitFor(() => expect(fields[index].value).toBe(value));
      if (index === 0) {
        await waitFor(() => expect(document.activeElement).toBe(fields[1]));
        press('moveUp');
        await waitFor(() => expect(document.activeElement).toBe(port));
        press('moveUp');
        await waitFor(() => expect(document.activeElement).toBe(server));
        press('accept');
        press('moveDown');
        press('accept');
        expect(editCount).toBe(2);
        await act(async () => canceled.resolve({ value: null }));
        expect(document.activeElement).toBe(server);
        expect(fields[0].value).toBe(value);
        press('moveDown');
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { pressed: true })));
        press('moveDown');
      }
    }

    await waitFor(() => expect(document.activeElement).toBe(submit));
    expect(requestBridge).not.toHaveBeenCalledWith('auth.login', expect.anything(), expect.anything());
    press('accept');
    expect(requestBridge).toHaveBeenCalledWith('auth.login', { ...values, serverUrl: resolved }, { timeoutMs: 45000 });
    await screen.findByRole('button', { name: '打开 Movies' });
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('moves initial spatial focus into login after bootstrap finds no session', async () => {
    mockBridge().mockResolvedValue({ session: null });

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const serverUrl = await screen.findByRole('textbox', { name: '服务器地址' });
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));
    expect(serverUrl).toHaveProperty('readOnly', true);
    expect(serverUrl.getAttribute('data-focus-key')).toBe('auth:server-url');
  });

  it('renders custom couch-safe validation instead of browser constraint UI', async () => {
    mockBridge().mockResolvedValue({ session: null });

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const serverUrl = await screen.findByRole('textbox', { name: '服务器地址' });
    const username = screen.getByRole('textbox', { name: '用户名' });
    const password = screen.getByLabelText('密码');
    const submit = screen.getByRole('button', { name: '登录 Emby' });
    submit.focus();
    expect(document.activeElement).toBe(submit);
    fireEvent.click(submit);

    expect((await screen.findByRole('alert')).textContent).toBe(
      '请填写有效的域名、IP 或完整网址。',
    );
    expect(requestBridge).toHaveBeenCalledTimes(1);
    expect(requestBridge).toHaveBeenCalledWith('auth.bootstrap');
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));

    fireEvent.change(serverUrl, { target: { value: 'https://emby.example' } });
    fireEvent.change(password, { target: { value: 'secret' } });
    submit.focus();
    fireEvent.click(submit);
    await waitFor(() => expect(document.activeElement).toBe(username));
    expect(requestBridge).toHaveBeenCalledTimes(1);
  });

  it('blocks malformed server addresses before sending credentials, then accepts a corrected host', async () => {
    mockBridge().mockResolvedValueOnce({ session: null }).mockRejectedValueOnce(new Error('offline'));
    render(<FocusProvider><App /></FocusProvider>);
    const server = await screen.findByRole('textbox', { name: '服务器地址' });
    fireEvent.change(server, { target: { value: 'nas:65536' } });
    fireEvent.change(screen.getByRole('textbox', { name: '用户名' }), { target: { value: 'test' } });
    fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'fixture' } });
    const submit = screen.getByRole('button', { name: '登录 Emby' });
    fireEvent.click(submit);
    await screen.findByRole('alert');
    expect(requestBridge).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement).toBe(server));

    fireEvent.change(server, { target: { value: 'nas' } });
    fireEvent.click(screen.getByRole('button', { name: 'HTTPS' }));
    fireEvent.click(submit);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('登录失败'));
    expect(requestBridge).toHaveBeenCalledWith('auth.login', expect.objectContaining({
      serverUrl: 'https://nas:8920',
    }), { timeoutMs: 45000 });
    expect(requestBridge).toHaveBeenCalledTimes(2);
  });

  it('distinguishes a local sign-in storage error from invalid credentials', async () => {
    mockBridge().mockResolvedValueOnce({ session: null })
      .mockRejectedValueOnce(Object.assign(new Error('sensitive detail'), { code: 'session-unavailable' }));
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.change(await screen.findByLabelText('服务器地址'), {target:{value:'https://media.test'}});
    fireEvent.change(screen.getByLabelText('用户名'), {target:{value:'viewer'}});
    fireEvent.click(screen.getByRole('button', {name:'登录 Emby'}));
    expect((await screen.findByRole('alert')).textContent).toBe('无法保存登录信息，请重试。');
  });

  it('keeps the default port empty, validates custom ports, and returns credential errors to password', async () => {
    mockBridge().mockResolvedValueOnce({ session: null })
      .mockRejectedValueOnce(Object.assign(new Error('401'), { code: 'login-credentials' }));
    render(<FocusProvider><App /></FocusProvider>);
    const server = await screen.findByLabelText('服务器地址');
    const port = screen.getByLabelText('端口') as HTMLInputElement;
    const password = screen.getByLabelText('密码');
    const submit = screen.getByRole('button', { name: '登录 Emby' });
    expect([port.value, port.placeholder]).toEqual(['', '443']);
    fireEvent.change(server, { target: { value: 'nas' } });
    expect([port.value, port.placeholder]).toEqual(['', '8920']);
    fireEvent.click(screen.getByRole('button', { name: 'HTTP' }));
    expect([port.value, port.placeholder]).toEqual(['', '8096']);
    fireEvent.change(screen.getByLabelText('用户名'), { target: { value: 'viewer' } });
    fireEvent.change(port, { target: { value: '65536' } });
    fireEvent.click(submit);
    await waitFor(() => expect(document.activeElement).toBe(port));
    expect(requestBridge).toHaveBeenCalledTimes(1);
    fireEvent.change(port, { target: { value: '9443' } });
    fireEvent.click(screen.getByRole('button', { name: 'HTTPS' }));
    fireEvent.change(server, { target: { value: 'nas2' } });
    fireEvent.click(submit);
    expect(requestBridge).toHaveBeenCalledWith('auth.login', {
      serverUrl: 'https://nas2:9443', username: 'viewer', password: '',
    }, { timeoutMs: 45000 });
    await waitFor(() => expect(document.activeElement).toBe(password));
    expect(screen.getByRole('alert').textContent).toContain('登录被拒绝');
    fireEvent.change(password, { target: { value: 'updated' } });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a couch-safe bootstrap error and gives Retry default focus', async () => {
    mockBridge().mockRejectedValue(
      new TypeError('Failed to fetch because of CORS and a certificate error'),
    );

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      '无法连接到 Emby，请检查网络和服务器状态。',
    );
    expect(document.body.textContent).not.toMatch(/CORS|certificate|WebView/i);
    const retry = screen.getByRole('button', { name: '重新连接' });
    await waitFor(() => expect(document.activeElement).toBe(retry));
  });

  it('keeps login failures actionable without exposing native bridge details', async () => {
    mockBridge()
      .mockResolvedValueOnce({ session: null })
      .mockRejectedValueOnce(
        new Error('Native login completed without a saved Emby session at bridge.cs:118'),
      );

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const serverUrl = await screen.findByRole('textbox', { name: '服务器地址' });
    fireEvent.change(serverUrl, { target: { value: 'https://emby.example' } });
    fireEvent.change(screen.getByRole('textbox', { name: '用户名' }), {
      target: { value: 'viewer' },
    });
    fireEvent.change(screen.getByLabelText('密码'), {
      target: { value: 'secret' },
    });
    const submit = screen.getByRole('button', { name: '登录 Emby' });
    submit.focus();
    expect(document.activeElement).toBe(submit);
    fireEvent.click(submit);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      '登录失败，请检查服务器地址、用户名和密码。',
    );
    expect(document.body.textContent).not.toMatch(/bridge\.cs|saved Emby session/i);
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));
  });
});

describe('App Home orchestration', () => {
  it('bootstraps once in StrictMode and defaults focus to media rendered after the Guide', async () => {
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'latest',
          title: 'Latest',
          kind: 'latest',
          items: [
            {
              id: 'strict-item-anonymous',
              name: 'Strict item anonymous',
              type: 'Movie',
              artwork: {},
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });

    render(
      <StrictMode>
        <FocusProvider>
          <App />
        </FocusProvider>
      </StrictMode>,
    );

    const card = await screen.findByRole('button', {
      name: '打开 Strict item anonymous',
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(card);
    });
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: '首页' }));
    expect(mockBridge()).toHaveBeenCalledTimes(1);
    expect(mockBridge()).toHaveBeenCalledWith('auth.bootstrap');
    expect(vi.mocked(loadHomeCatalog)).toHaveBeenCalledTimes(1);
  });

  it('ignores stale supplemental results after a newer Home generation completes', async () => {
    const staleSupplemental = deferred<LibraryLatestCatalog>();
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog)
      .mockResolvedValueOnce({
        rows: [
          {
            key: 'libraries',
            title: 'My Media',
            kind: 'libraries',
            items: [
              {
                id: 'library-anonymous',
                name: 'Library anonymous',
                collectionType: 'movies',
              },
            ],
          },
        ],
        failedKinds: [],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            key: 'latest',
            title: 'Latest',
            kind: 'latest',
            items: [
              {
                id: 'fresh-item-anonymous',
                name: 'Fresh item anonymous',
                type: 'Movie',
                artwork: {},
              },
            ],
          },
        ],
        failedKinds: [],
      });
    vi.mocked(loadLibraryLatestCatalog)
      .mockReturnValueOnce(staleSupplemental.promise)
      .mockResolvedValueOnce({ rows: [], failedRowKeys: [] });

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    await screen.findByRole('button', { name: '打开 Library anonymous' });
    fireEvent.click(screen.getByRole('button', { name: '首页' }));
    await screen.findByRole('button', { name: '打开 Fresh item anonymous' });

    await act(async () => {
      staleSupplemental.resolve({
        rows: [
          {
            key: 'latest:library-anonymous',
            title: 'Latest in Library anonymous',
            kind: 'latest',
            items: [
              {
                id: 'stale-item-anonymous',
                name: 'Stale item anonymous',
                type: 'Movie',
                artwork: {},
              },
            ],
          },
        ],
        failedRowKeys: [],
      });
      await staleSupplemental.promise;
    });

    expect(screen.queryByText('Stale item anonymous')).toBeNull();
    expect(screen.getByText('Fresh item anonymous')).toBeTruthy();
  });

  it('retains only rejected supplemental rows, removes successful empty rows, and preserves library order', async () => {
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'libraries',
          title: 'My Media',
          kind: 'libraries',
          items: [
            {
              id: '  library-a-anonymous  ',
              name: 'Library A anonymous',
              collectionType: 'movies',
            },
            {
              id: 'library-a-anonymous',
              name: 'Duplicate A anonymous',
              collectionType: 'tvshows',
            },
            {
              id: ' ',
              name: 'Blank library anonymous',
              collectionType: 'movies',
            },
            {
              id: ' library-b-anonymous ',
              name: 'Library B anonymous',
              collectionType: 'tvshows',
            },
            {
              id: 'library-c-anonymous',
              name: 'Library C anonymous',
              collectionType: 'music',
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog)
      .mockResolvedValueOnce({
        rows: [
          {
            key: 'latest:library-a-anonymous',
            title: 'Latest in Library A anonymous',
            kind: 'latest',
            items: [
              {
                id: 'old-a-anonymous',
                name: 'Old A anonymous',
                type: 'Movie',
                artwork: {},
              },
            ],
          },
          {
            key: 'latest:library-b-anonymous',
            title: 'Latest in Library B anonymous',
            kind: 'latest',
            items: [
              {
                id: 'old-b-anonymous',
                name: 'Old B anonymous',
                type: 'Series',
                artwork: {},
              },
            ],
          },
          {
            key: 'latest:library-c-anonymous',
            title: 'Latest in Library C anonymous',
            kind: 'latest',
            items: [
              {
                id: 'old-c-anonymous',
                name: 'Old C anonymous',
                type: 'Audio',
                artwork: {},
              },
            ],
          },
        ],
        failedRowKeys: [],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            key: 'latest:library-b-anonymous',
            title: 'Latest in Library B anonymous',
            kind: 'latest',
            items: [
              {
                id: 'new-b-anonymous',
                name: 'New B anonymous',
                type: 'Series',
                artwork: {},
              },
            ],
          },
        ],
        failedRowKeys: ['latest:library-a-anonymous'],
      });

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    await screen.findByText('Old C anonymous');
    fireEvent.click(screen.getByRole('button', { name: '首页' }));
    await screen.findByText('New B anonymous');

    expect(screen.getByText('Old A anonymous')).toBeTruthy();
    expect(screen.queryByText('Old B anonymous')).toBeNull();
    expect(screen.queryByText('Old C anonymous')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-row-key^="latest:"]')).map(
        (row) => row.dataset.rowKey,
      ),
    ).toEqual(['latest:library-a-anonymous', 'latest:library-b-anonymous']);
    expect(
      vi.mocked(loadLibraryLatestCatalog).mock.calls[1]?.[1].map((library) => ({
        id: library.id,
        name: library.name,
      })),
    ).toEqual([
      { id: 'library-a-anonymous', name: 'Library A anonymous' },
      { id: 'library-b-anonymous', name: 'Library B anonymous' },
      { id: 'library-c-anonymous', name: 'Library C anonymous' },
    ]);
  });

  it('keeps Home controls focusable while a newer Home action supersedes stale work', async () => {
    const staleCore = deferred<HomeCatalog>();
    const currentCore = deferred<HomeCatalog>();
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog)
      .mockResolvedValueOnce({
        rows: [
          {
            key: 'latest',
            title: 'Latest',
            kind: 'latest',
            items: [
              {
                id: 'initial-item-anonymous',
                name: 'Initial item anonymous',
                type: 'Movie',
                artwork: {},
              },
            ],
          },
        ],
        failedKinds: [],
      })
      .mockReturnValueOnce(staleCore.promise)
      .mockReturnValueOnce(currentCore.promise);
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const initialCard = await screen.findByRole('button', {
      name: '打开 Initial item anonymous',
    });
    const home = screen.getByRole('button', { name: '首页' });
    fireEvent.click(home);
    expect(screen.getByRole('main').getAttribute('aria-busy')).toBe('true');
    expect((home as HTMLButtonElement).disabled).toBe(false);
    expect((initialCard as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(home);
    await act(async () => {
      currentCore.resolve({
        rows: [
          {
            key: 'latest',
            title: 'Latest',
            kind: 'latest',
            items: [
              {
                id: 'current-item-anonymous',
                name: 'Current item anonymous',
                type: 'Movie',
                artwork: {},
              },
            ],
          },
        ],
        failedKinds: [],
      });
      await currentCore.promise;
    });
    await screen.findByText('Current item anonymous');

    await act(async () => {
      staleCore.resolve({
        rows: [
          {
            key: 'latest',
            title: 'Latest',
            kind: 'latest',
            items: [
              {
                id: 'stale-core-item-anonymous',
                name: 'Stale core item anonymous',
                type: 'Movie',
                artwork: {},
              },
            ],
          },
        ],
        failedKinds: [],
      });
      await staleCore.promise;
    });

    expect(screen.queryByText('Stale core item anonymous')).toBeNull();
    expect(screen.getByText('Current item anonymous')).toBeTruthy();
  });

  it('retains Home content and focus policy memory when logout fails', async () => {
    mockBridge().mockImplementation(async (type) => {
      if (type === 'auth.bootstrap') {
        return {
          session: {
            serverUrl: 'https://anonymous.invalid',
            userId: 'anonymous-user',
            userName: 'Anonymous User',
            accessToken: 'anonymous-token',
            authorization: 'Anonymous authorization',
          },
        };
      }

      throw Object.assign(new Error('Anonymous logout failure'), {code:'logout-incomplete'});
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'latest',
          title: 'Latest',
          kind: 'latest',
          items: [
            {
              id: 'logout-item-anonymous',
              name: 'Logout item anonymous',
              type: 'Movie',
              artwork: {},
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });
    const policy = createFocusNavigationPolicy();
    const clear = vi.spyOn(policy, 'clear');

    render(
      <FocusProvider policy={policy}>
        <App />
      </FocusProvider>,
    );

    const card = await screen.findByRole('button', {
      name: '打开 Logout item anonymous',
    });
    await act(async () => {
      card.focus();
    });
    expect(document.activeElement).toBe(card);
    const focusKey = card.getAttribute('data-focus-key') as string;
    policy.remember('home-row:latest', focusKey, [focusKey]);

    fireEvent.click(screen.getByRole('button', { name: /^账户 ·/ }));
    await screen.findByRole('dialog');
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }));
    expect((await screen.findByRole('alert')).textContent).toBe('未能清除登录信息，请重试退出登录。');
    expect(screen.getByText('Logout item anonymous')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^账户 ·/ }));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(card));
    expect(policy.resolve('home-row:latest', [focusKey])).toBe(focusKey);
    expect(clear).not.toHaveBeenCalled();
  });

  it('does not continue bootstrap work after unmount', async () => {
    const bootstrapRequest = deferred<{
      session: {
        serverUrl: string;
        userId: string;
        userName: string;
        accessToken: string;
        authorization: string;
      };
    }>();
    mockBridge().mockReturnValue(bootstrapRequest.promise);

    const view = render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );
    view.unmount();

    await act(async () => {
      bootstrapRequest.resolve({
        session: {
          serverUrl: 'https://anonymous.invalid',
          userId: 'anonymous-user',
          userName: 'Anonymous User',
          accessToken: 'anonymous-token',
          authorization: 'Anonymous authorization',
        },
      });
      await bootstrapRequest.promise;
    });

    expect(vi.mocked(loadHomeCatalog)).not.toHaveBeenCalled();
  });
});

describe('App browse route integration', () => {
  it('keeps one persistent BrowseShell Guide across browse route changes', async () => {
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'latest',
          title: 'Persistent shell row anonymous',
          kind: 'latest',
          items: [
            {
              id: 'persistent-shell-item-anonymous',
              name: 'Persistent shell item anonymous',
              type: 'Movie',
              artwork: {},
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    await screen.findByRole('button', {
      name: '打开 Persistent shell item anonymous',
    });
    const guide = screen.getByRole('navigation', { name: '主导航' });
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    await screen.findByRole('heading', { name: '搜索' });

    expect(screen.getAllByRole('navigation', { name: '主导航' })).toHaveLength(1);
    expect(screen.getByRole('navigation', { name: '主导航' })).toBe(guide);
    expect(appSource).toContain('<BrowseShell');
    expect(appSource).not.toContain('<Guide');
    expect(appSource).not.toContain("guideHidden={currentRoute.kind === 'details'}");
    expect(homePageSource).not.toMatch(/from ['"]\.\.\/components\/Guide['"]/);
    expect(libraryPageSource).not.toMatch(/from ['"]\.\.\/components\/Guide['"]/);
  });

  it('uses the shared route graph and policy Back decision without a parallel details origin', () => {
    expect(appSource).toMatch(/\bpushRoute\b/);
    expect(appSource).toMatch(/\breplaceRoute\b/);
    expect(appSource).toMatch(/\bbackRoute\b/);
    expect(appSource).toMatch(/\.decideBack\(/);
    expect(appSource).not.toMatch(/\bDetailsOrigin\b|\bdetailsOrigin\b/);
  });

  it.each([401, 403])(
    'distinguishes expired sessions from denied library access on HTTP %s',
    async (status) => {
      mockBridge().mockResolvedValue({
        session: {
          serverUrl: 'https://anonymous.invalid',
          userId: 'anonymous-user',
          userName: 'Anonymous User',
          accessToken: 'anonymous-token',
          authorization: 'Anonymous authorization',
        },
      });
      vi.mocked(loadHomeCatalog).mockResolvedValue({
        rows: [
          {
            key: 'libraries',
            title: 'Expired libraries anonymous',
            kind: 'libraries',
            items: [
              {
                id: 'expired-library-anonymous',
                name: 'Expired library anonymous',
                collectionType: 'movies',
              },
            ],
          },
        ],
        failedKinds: [],
      });
      vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
        rows: [],
        failedRowKeys: [],
      });
      const statusText = status === 401 ? 'Unauthorized' : 'Forbidden';
      vi.mocked(createEmbyFetchTransport).mockReturnValue(
        vi.fn(async () => new Response(null, { status, statusText })),
      );
      const policy = createFocusNavigationPolicy();
      const clear = vi.spyOn(policy, 'clear');

      render(
        <FocusProvider policy={policy}>
          <App />
        </FocusProvider>,
      );

      fireEvent.click(
        await screen.findByRole('button', {
          name: '打开 Expired library anonymous',
        }),
      );

      if (status === 401) {
        await screen.findByRole('textbox', { name: '服务器地址' });
        expect(clear).toHaveBeenCalledTimes(1);
        expect(screen.queryByText('Expired library anonymous')).toBeNull();
        expect(screen.getByRole('alert').textContent).toContain('登录已过期，请重新登录。');
      } else {
        expect((await screen.findByRole('alert')).textContent).toBe('服务器拒绝访问，请检查账户权限。');
        expect(screen.getByRole('button', { name: '重试加载媒体库' })).toBeTruthy();
        expect(screen.queryByLabelText('服务器地址')).toBeNull();
        expect(clear).not.toHaveBeenCalled();
      }
      expect(document.body.textContent).not.toContain(String(status));
      expect(document.body.textContent).not.toContain(statusText);
    },
  );

  it('opens a mapped blank collection type as mixed through the real client', async () => {
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'libraries',
          title: 'Mapped libraries anonymous',
          kind: 'libraries',
          items: [
            {
              id: 'mapped-mixed-library-anonymous',
              name: 'Mapped mixed library anonymous',
              collectionType: '   ',
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });
    const transport = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(
        JSON.stringify({
          Items: [
            {
              Id: 'mapped-mixed-item-anonymous',
              Name: 'Mapped mixed item anonymous',
              Type: 'Video',
            },
          ],
          StartIndex: 0,
          TotalRecordCount: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.mocked(createEmbyFetchTransport).mockReturnValue(transport);

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: '打开 Mapped mixed library anonymous',
      }),
    );

    await screen.findByRole('heading', {
      name: 'Mapped mixed library anonymous',
    });
    await screen.findByRole('button', {
      name: '打开 Mapped mixed item anonymous',
    });
    const requestUrl = new URL(String(transport.mock.calls[0]?.[0]));
    expect(requestUrl.searchParams.get('ParentId')).toBe(
      'mapped-mixed-library-anonymous',
    );
    expect(requestUrl.searchParams.get('IncludeItemTypes')).toBe(
      'Movie,Series,Episode,Video,MusicVideo,BoxSet,Playlist,MusicAlbum,Audio,Photo',
    );
  });

  it('backs Home to library to Details with exact source restoration through the real client', async () => {
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'libraries',
          title: 'Route libraries anonymous',
          kind: 'libraries',
          items: [
            {
              id: 'route-library-anonymous',
              name: 'Route library anonymous',
              collectionType: 'movies',
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        typeof input === 'string' || input instanceof URL
          ? String(input)
          : input.url,
      );
      if (url.pathname.endsWith('/Items/route-library-item-anonymous')) {
        return new Response(
          JSON.stringify({
            Id: 'route-library-item-anonymous',
            Name: 'Route library details anonymous',
            Type: 'Movie',
            Overview: 'Route library overview anonymous',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (
        url.pathname.endsWith('/Items') &&
        url.searchParams.get('ParentId') === 'route-library-anonymous'
      ) {
        return new Response(
          JSON.stringify({
            Items: [
              {
                Id: 'route-library-item-anonymous',
                Name: 'Route library item anonymous',
                Type: 'Movie',
              },
            ],
            StartIndex: 0,
            TotalRecordCount: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected anonymous route request: ${url.pathname}`);
    });
    vi.mocked(createEmbyFetchTransport).mockReturnValue(transport);

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const homeLibrary = await screen.findByRole('button', {
      name: '打开 Route library anonymous',
    });
    fireEvent.click(homeLibrary);

    const gridItem = await screen.findByRole('button', {
      name: '打开 Route library item anonymous',
    });
    expect(screen.getByRole('heading', { name: 'Route library anonymous' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '媒体库' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(gridItem);

    await screen.findByRole('heading', {
      name: 'Route library details anonymous',
    });
    fireEvent.keyDown(screen.getByRole('button', { name: '播放' }), {
      key: 'Escape',
    });

    const restoredGridItem = await screen.findByRole('button', {
      name: '打开 Route library item anonymous',
    });
    await waitFor(() => expect(document.activeElement).toBe(restoredGridItem));
    fireEvent.keyDown(restoredGridItem, { key: 'Escape' });

    const restoredHomeLibrary = await screen.findByRole('button', {
      name: '打开 Route library anonymous',
    });
    await waitFor(() => expect(document.activeElement).toBe(restoredHomeLibrary));
    expect(restoredHomeLibrary).not.toBe(homeLibrary);

    const pageRequests = transport.mock.calls
      .map(([input]) =>
        new URL(
          typeof input === 'string' || input instanceof URL
            ? String(input)
            : input.url,
        ),
      )
      .filter((url) => url.searchParams.has('StartIndex'));
    expect(pageRequests).toHaveLength(1);
    expect(pageRequests[0].searchParams.get('StartIndex')).toBe('0');
    expect(pageRequests[0].searchParams.get('Limit')).toBe('50');
    expect(pageRequests[0].searchParams.get('ParentId')).toBe(
      'route-library-anonymous',
    );
  });

  it('backs direct Home details to the exact originating row card', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: {
        webview: {
          addEventListener: vi.fn(
            (_type: 'message', handler: (event: { data: unknown }) => void) => {
              messageHandler = handler;
            },
          ),
          removeEventListener: vi.fn(),
          postMessage: vi.fn(),
        },
      },
    });
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'latest',
          title: 'Direct details row anonymous',
          kind: 'latest',
          items: [
            {
              id: 'direct-details-item-anonymous',
              name: 'Direct details item anonymous',
              type: 'Movie',
              artwork: {},
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });
    const transport = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        typeof input === 'string' || input instanceof URL
          ? String(input)
          : input.url,
      );
      if (url.pathname.endsWith('/Items/direct-details-item-anonymous')) {
        return new Response(
          JSON.stringify({
            Id: 'direct-details-item-anonymous',
            Name: 'Direct details result anonymous',
            Type: 'Movie',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected anonymous direct request: ${url.pathname}`);
    });
    vi.mocked(createEmbyFetchTransport).mockReturnValue(transport);

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const source = await screen.findByRole('button', {
      name: '打开 Direct details item anonymous',
    });
    fireEvent.click(source);
    await screen.findByRole('heading', { name: 'Direct details result anonymous' });
    const guide = document.querySelector<HTMLElement>('[aria-label="主导航"]');
    expect(guide).not.toBeNull();
    expect(guide).toHaveProperty('hidden', true);
    act(() => {
      messageHandler?.({
        data: {
          type: 'host.input',
          version: 1,
          sequence: 1,
          command: 'menu',
          phase: 'pressed',
          source: 'gamepad',
          timestamp: 1,
        },
      });
    });
    await waitFor(() => {
      expect(guide).toHaveProperty('hidden', false);
      expect(guide?.getAttribute('aria-expanded')).toBe('true');
    });
    act(() => {
      messageHandler?.({
        data: {
          type: 'host.input',
          version: 1,
          sequence: 2,
          command: 'menu',
          phase: 'pressed',
          source: 'gamepad',
          timestamp: 2,
        },
      });
    });
    await waitFor(() => {
      expect(guide).toHaveProperty('hidden', true);
      expect(guide?.getAttribute('aria-expanded')).toBe('false');
    });
    fireEvent.keyDown(screen.getByRole('button', { name: '播放' }), {
      key: 'Escape',
    });

    const restored = await screen.findByRole('button', {
      name: '打开 Direct details item anonymous',
    });
    await waitFor(() => expect(document.activeElement).toBe(restored));
    expect(restored).not.toBe(source);
  });

  it('clears superseded Home busy state when a library route wins', async () => {
    let resolveStaleHome!: (value: HomeCatalog) => void;
    const staleHome = new Promise<HomeCatalog>((resolve) => {
      resolveStaleHome = resolve;
    });
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog)
      .mockResolvedValueOnce({
        rows: [
          {
            key: 'libraries',
            title: 'Busy libraries anonymous',
            kind: 'libraries',
            items: [
              {
                id: 'busy-route-library-anonymous',
                name: 'Busy route library anonymous',
                collectionType: 'movies',
              },
            ],
          },
        ],
        failedKinds: [],
      })
      .mockReturnValueOnce(staleHome);
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });
    vi.mocked(createEmbyFetchTransport).mockReturnValue(
      vi.fn(async () =>
        new Response(
          JSON.stringify({ Items: [], StartIndex: 0, TotalRecordCount: 0 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    const library = await screen.findByRole('button', {
      name: '打开 Busy route library anonymous',
    });
    fireEvent.click(screen.getByRole('button', { name: '首页' }));
    expect(screen.getByText('正在加载…').getAttribute('role')).toBe('status');
    expect(document.querySelector('.app-notices')).toBeNull();
    fireEvent.click(library);

    await screen.findByRole('heading', { name: 'Busy route library anonymous' });
    await waitFor(() => expect(screen.queryByText('正在加载…')).toBeNull());

    await act(async () => {
      resolveStaleHome({ rows: [], failedKinds: [] });
      await staleHome;
    });
    expect(screen.getByRole('heading', { name: 'Busy route library anonymous' })).toBeTruthy();
  });

  it('clears pending Details busy state when Library Escape wins Back', async () => {
    let resolveDetails!: (value: Response) => void;
    const pendingDetails = new Promise<Response>((resolve) => {
      resolveDetails = resolve;
    });
    mockBridge().mockResolvedValue({
      session: {
        serverUrl: 'https://anonymous.invalid',
        userId: 'anonymous-user',
        userName: 'Anonymous User',
        accessToken: 'anonymous-token',
        authorization: 'Anonymous authorization',
      },
    });
    vi.mocked(loadHomeCatalog).mockResolvedValue({
      rows: [
        {
          key: 'libraries',
          title: 'Pending details libraries anonymous',
          kind: 'libraries',
          items: [
            {
              id: 'pending-details-library-anonymous',
              name: 'Pending details library anonymous',
              collectionType: 'movies',
            },
          ],
        },
      ],
      failedKinds: [],
    });
    vi.mocked(loadLibraryLatestCatalog).mockResolvedValue({
      rows: [],
      failedRowKeys: [],
    });
    vi.mocked(createEmbyFetchTransport).mockReturnValue(
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(
          typeof input === 'string' || input instanceof URL
            ? String(input)
            : input.url,
        );
        if (url.pathname.endsWith('/Items/pending-details-item-anonymous')) {
          return pendingDetails;
        }

        return new Response(
          JSON.stringify({
            Items: [
              {
                Id: 'pending-details-item-anonymous',
                Name: 'Pending details item anonymous',
                Type: 'Movie',
              },
            ],
            StartIndex: 0,
            TotalRecordCount: 1,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );

    fireEvent.click(
      await screen.findByRole('button', {
        name: '打开 Pending details library anonymous',
      }),
    );
    const item = await screen.findByRole('button', {
      name: '打开 Pending details item anonymous',
    });
    fireEvent.click(item);
    expect(screen.getByText('正在加载…').getAttribute('role')).toBe('status');
    expect(document.querySelector('.app-notices')).toBeNull();
    fireEvent.keyDown(item, { key: 'Escape' });

    await screen.findByRole('button', {
      name: '打开 Pending details library anonymous',
    });
    await waitFor(() => expect(screen.queryByText('正在加载…')).toBeNull());

    await act(async () => {
      resolveDetails(
        new Response(
          JSON.stringify({
            Id: 'pending-details-item-anonymous',
            Name: 'Stale pending details anonymous',
            Type: 'Movie',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await pendingDetails;
    });
    expect(screen.queryByText('Stale pending details anonymous')).toBeNull();
  });
});

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, reject, resolve };
}

interface Deferred<T> {
  promise: Promise<T>;
  reject(reason?: unknown): void;
  resolve(value: T | PromiseLike<T>): void;
}

// Fixtures include standalone sessions and deliberately malformed or late replies.
function mockBridge() {
  return vi.mocked(requestBridge as (...args: Parameters<typeof requestBridge>) => Promise<unknown>);
}
