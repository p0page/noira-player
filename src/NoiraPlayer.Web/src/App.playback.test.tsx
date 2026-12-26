// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostLifecycleEvent } from './bridge';
import { requestBridge, subscribeHostLifecycle } from './bridge';
import { loadHomeCatalog, loadLibraryLatestCatalog } from './catalog/homeCatalog';
import { FocusProvider } from './focus/FocusProvider';
import { createFocusNavigationPolicy } from './focus/focusPolicy';
import { createEmbyFetchTransport } from './transport';
import { App } from './App';

vi.mock('./bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bridge')>();
  return {
    ...actual,
    requestBridge: vi.fn(),
    subscribeHostLifecycle: vi.fn(),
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

const lifecycleListeners = new Set<(event: HostLifecycleEvent) => void>();

beforeEach(() => {
  lifecycleListeners.clear();
  vi.mocked(subscribeHostLifecycle).mockImplementation((listener) => {
    lifecycleListeners.add(listener);
    return () => lifecycleListeners.delete(listener);
  });
  vi.mocked(loadHomeCatalog).mockResolvedValue({
    rows: [
      {
        key: 'latest',
        title: 'Latest anonymous',
        kind: 'latest',
        items: [
          {
            id: 'playback-details-item-anonymous',
            name: 'Playback details item anonymous',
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
  vi.mocked(createEmbyFetchTransport).mockReturnValue(
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(
        typeof input === 'string' || input instanceof URL
          ? String(input)
          : input.url,
      );
      if (!url.pathname.endsWith('/Items/playback-details-item-anonymous')) {
        throw new Error(`Unexpected playback test request: ${url.pathname}`);
      }

      return new Response(
        JSON.stringify({
          Id: 'playback-details-item-anonymous',
          Name: 'Playback details result anonymous',
          Type: 'Movie',
          RunTimeTicks: 72000000000,
          UserData: { PlaybackPositionTicks: 1800000000 },
          MediaSources: [{ Id: 'media-source-anonymous' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('App native playback handoff', () => {
  it.each([
    { resumeAfterLogin:false, missing:false },
    { resumeAfterLogin:true, missing:false },
    { resumeAfterLogin:true, missing:true },
  ])('honors the post-login resume choice only with the original cut: %j', async ({resumeAfterLogin, missing}) => {
    const {session} = bootstrapResult();
    const profile = {id:'profile', serverUrl:session.serverUrl, userName:session.userName, iconSeed:1, alias:'', expired:false};
    const signed = {session:{...session, scope:'old'}, servers:[profile], activeServerId:profile.id, revision:'r1'};
    mockBridge().mockResolvedValueOnce(signed).mockResolvedValueOnce({ started:true });
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', { name:'打开 Playback details item anonymous' }));
    fireEvent.click(await screen.findByRole('button', { name:'继续播放' }));
    const expired = {type:'host.lifecycle', event:'session-expired', serverId:profile.id, scope:'old'} as const;
    act(() => { for (const notify of [...lifecycleListeners]) notify(expired); });
    expect(mockBridge()).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.session-renewal')).toBeNull();
    mockBridge().mockResolvedValueOnce({ session:null, servers:[{...profile, expired:true}], activeServerId:'', revision:'r2' })
      .mockResolvedValueOnce({ ...signed, session:{...session, scope:'fresh'}, revision:'r3' })
      .mockResolvedValueOnce({started:true});
    act(() => {
      for(const notify of [...lifecycleListeners]) {
        notify({type:'host.lifecycle', event:'playback-returned', itemId:'playback-details-item-anonymous',
          resumeAfterLogin, positionTicks:2300000000,
          mediaSourceId:missing ? 'removed-cut' : 'media-source-anonymous'});
      }
    });
    const submit = await screen.findByRole('button', { name:'登录 Emby' });
    fireEvent.click(submit);
    await waitFor(() => expect(document.querySelector('.session-renewal')).toBeNull());
    const plays = () => mockBridge().mock.calls.filter(call => call[0] === 'playback.nativePlayItem');
    if (missing) await screen.findByText('原片源已不可用，请重新选择片源。');
    await waitFor(() => expect(plays()).toHaveLength(resumeAfterLogin && !missing ? 2 : 1));
    if (resumeAfterLogin && !missing) expect(plays()[1][1]).toMatchObject({
      scope:'fresh', mediaSourceId:'media-source-anonymous', requireMediaSource:true, startPositionTicks:2300000000,
    });
  });

  it('binds the local resume button to the cut that recorded the stop', async () => {
    const {session} = bootstrapResult();
    const stop = {itemId:'playback-details-item-anonymous', positionTicks:2300000000, stoppedAt:Date.now(),
      mediaSourceId:'media-source-anonymous', completed:false};
    mockBridge().mockResolvedValueOnce({session:{...session, scope:'fresh', localStop:stop}})
      .mockResolvedValueOnce({started:true});
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'打开 Playback details item anonymous'}));
    fireEvent.click(await screen.findByRole('button', {name:/从本机 .* 分钟继续/}));
    const plays = mockBridge().mock.calls.filter(([type]) => type === 'playback.nativePlayItem');
    expect(plays).toHaveLength(1);
    expect(plays[0][1]).toMatchObject({
      scope:'fresh', mediaSourceId:stop.mediaSourceId, startPositionTicks:stop.positionTicks, requireMediaSource:true,
    });
  });

  it('drops a pending resume when bootstrap fails and another account later signs in', async () => {
    const {session} = bootstrapResult();
    const a = {id:'a', serverUrl:session.serverUrl, userName:session.userName, iconSeed:1, alias:'Alpha', expired:false};
    const b = {...a, id:'b', alias:'Beta', iconSeed:2, serverUrl:'https://b.invalid'};
    const first = {session:{...session, scope:'one'}, servers:[a,b], activeServerId:a.id, revision:'r1'};
    const second = {session:{...session, serverUrl:b.serverUrl, scope:'two'}, servers:[a,b], activeServerId:b.id, revision:'r2'};
    const send = (event: HostLifecycleEvent) => act(() => { for (const notify of [...lifecycleListeners]) notify(event); });
    const target = (key: string) => document.querySelector('[data-focus-key="' + key + '"]');
    mockBridge().mockResolvedValueOnce(first).mockResolvedValueOnce({started:true}).mockRejectedValueOnce(new Error('snapshot lost'));
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'打开 Playback details item anonymous'}));
    fireEvent.click(await screen.findByRole('button', {name:'继续播放'}));
    send({type:'host.lifecycle', event:'session-expired', serverId:a.id, scope:'one'});
    send({type:'host.lifecycle', event:'playback-returned', itemId:'playback-details-item-anonymous',
      mediaSourceId:'media-source-anonymous', positionTicks:2300000000, resumeAfterLogin:true});
    await screen.findByRole('alert');
    expect(document.querySelector('.session-renewal')).toBeNull();
    fireEvent.keyDown(document.activeElement!, {key:'Escape', keyCode:27});
    await screen.findByRole('button', {name:'打开 Playback details item anonymous'});
    fireEvent.click(target('guide:logout')!);
    await waitFor(() => expect(document.activeElement).toBe(target('server:select')));
    fireEvent.keyDown(document.activeElement!, {key:'ArrowRight'});
    await waitFor(() => expect(target('server:select')?.textContent).toContain('Beta'));
    mockBridge().mockResolvedValueOnce(second);
    fireEvent.click(target('server:select')!);
    await waitFor(() => expect(target('guide:logout')?.textContent).toContain('Beta'));
    mockBridge().mockResolvedValueOnce({session:null, servers:[a,{...b, expired:true}], activeServerId:'', revision:'r3'})
      .mockResolvedValueOnce({...second, session:{...second.session, scope:'renewed'}, revision:'r4'});
    send({type:'host.lifecycle', event:'session-expired', serverId:b.id, scope:'two'});
    fireEvent.click(await screen.findByRole('button', {name:'登录 Emby'}));
    await waitFor(() => expect(loadHomeCatalog).toHaveBeenCalledTimes(3));
    expect(mockBridge().mock.calls.filter(([type]) => type === 'playback.nativePlayItem')).toHaveLength(1);
    expect(document.querySelector('.session-renewal')).toBeNull();
  });

  it('consumes a single expiry notice received during a failed native launch', async () => {
    const {session} = bootstrapResult();
    const profile = {id:'profile', serverUrl:session.serverUrl, userName:session.userName, iconSeed:1, alias:'', expired:false};
    let rejectLaunch!: (error: Error) => void;
    mockBridge().mockResolvedValueOnce({session:{...session, scope:'old'}, servers:[profile], activeServerId:'profile', revision:'r1'})
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectLaunch = reject; }))
      .mockResolvedValueOnce({session:null, servers:[{...profile, expired:true}], activeServerId:'', revision:'r2'});
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'打开 Playback details item anonymous'}));
    fireEvent.click(await screen.findByRole('button', {name:'继续播放'}));
    act(() => {
      for (const notify of lifecycleListeners)
        notify({type:'host.lifecycle', event:'session-expired', serverId:'profile', scope:'old'});
    });
    expect(mockBridge()).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.session-renewal')).toBeNull();
    await act(async () => rejectLaunch(new Error('navigation failed')));
    await screen.findByRole('button', {name:'登录 Emby'});
    expect(mockBridge()).toHaveBeenCalledTimes(3);
    expect(mockBridge().mock.calls[2][0]).toBe('auth.bootstrap');
  });

  it('retains expiry across a switched route and abandons resume when Back races a committed login', async () => {
    const {session} = bootstrapResult();
    const profile = {id:'profile', serverUrl:session.serverUrl, userName:session.userName, iconSeed:1, alias:'', expired:false};
    const signed = {session:{...session, scope:'old'}, servers:[profile], activeServerId:profile.id, revision:'r1'};
    mockBridge().mockResolvedValueOnce(signed).mockResolvedValueOnce({started:true});
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'打开 Playback details item anonymous'}));
    fireEvent.click(await screen.findByRole('button', {name:'继续播放'}));
    const serverUrl = 'https://backup.invalid';
    const expired = {...profile, serverUrl, expired:true};
    await act(async () => {
      for (const notify of [...lifecycleListeners])
        notify({type:'host.lifecycle', event:'playback-returned', itemId:'playback-details-item-anonymous',
          positionTicks:2300000000, resumeAfterLogin:true,
          routeDirectory:{...signed, session:{...signed.session, serverUrl}, activeServerId:'', servers:[expired]}});
    });
    mockBridge().mockResolvedValueOnce({session:null, servers:[expired], activeServerId:'', revision:'r2'});
    act(() => {
      for (const notify of [...lifecycleListeners])
        notify({type:'host.lifecycle', event:'session-expired', serverId:profile.id, scope:'old'});
    });
    const submit = await screen.findByRole('button', {name:'登录 Emby'});
    expect(document.querySelector('.renewal-address')?.textContent).toContain(serverUrl);
    const fresh = {...signed, servers:[{...profile, serverUrl}], session:{...session, serverUrl, scope:'fresh'}, revision:'r3'};
    let finish!: (value: unknown) => void;
    mockBridge().mockImplementationOnce((_type, _payload, options) => {
      options?.onRequestId?.('login-38');
      return new Promise(resolve => { finish = resolve; });
    });
    let confirmCancel!: (value: unknown) => void;
    mockBridge().mockImplementationOnce(() => new Promise(resolve => { confirmCancel = resolve; }));
    fireEvent.click(submit);
    expect(mockBridge().mock.calls.at(-1)?.[1]).toMatchObject({serverId:'profile', serverUrl, saveOnly:false});
    const close = document.querySelector('[data-focus-key="auth:close"]')!;
    fireEvent.click(close);
    fireEvent.click(close);
    expect(mockBridge().mock.calls.filter(call => call[0] === 'servers.change')).toHaveLength(1);
    await act(async () => confirmCancel(fresh));
    await waitFor(() => expect(document.querySelector('.session-renewal')).toBeNull());
    expect(mockBridge().mock.calls.at(-1)?.[1]).toMatchObject({action:'cancel',cancelRequestId:'login-38'});
    await act(async () => finish(fresh));
    expect(vi.mocked(createEmbyFetchTransport).mock.calls.at(-1)?.[0]).toMatchObject({scope:'fresh',serverUrl});
    expect(mockBridge().mock.calls.filter(call => call[0] === 'playback.nativePlayItem')).toHaveLength(1);
  });

  it('finishes loading episode choices across a quick play and return on the same details page', async () => {
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({started:true});
    let finish!: (r: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const episode = { Id:'playback-details-item-anonymous', Name:'Day', Type:'Episode',
      SeriesId:'show', SeriesName:'North', ParentIndexNumber:1, IndexNumber:1 };
    vi.mocked(createEmbyFetchTransport).mockReturnValue(async input => {
      const url = new URL(String(input));
      return url.searchParams.get('ParentId') === 'show' ? pending : Response.json(episode);
    });
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'打开 Playback details item anonymous'}));
    fireEvent.click(await screen.findByRole('button', {name:'播放'}));
    expect(screen.queryByText('选集')).toBeNull();
    await act(async () => {
      for(const listener of lifecycleListeners)
        listener({type:'host.lifecycle', event:'playback-returned', itemId:episode.Id, positionTicks:9000000000});
      finish(Response.json({Items:[episode,{...episode, Id:'ep2', Name:'Night', IndexNumber:2}],TotalRecordCount:2}));
    });
    fireEvent.click(await screen.findByText('选集'));
    await screen.findByText('S1 E2 · Night');
    expect(screen.getByText('S1 E1 · Day',{selector:'.details-choice span'}).textContent).toContain('继续播放');
  });

  it('keeps the show focused but resumes the last played episode even before Emby catches up', async () => {
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({ started: true });
    const episodes = ['Day', 'Night'].map((Name, i) => ({
      Id: 'ep'+i, Type: 'Episode', Name, SeriesName: 'North', SeriesId: 'show',
      ParentIndexNumber: i+1, SeasonId: 'season'+i, IndexNumber: 1,
      RunTimeTicks: 36000000000, UserData: { PlaybackPositionTicks: 0 },
    }));
    vi.mocked(loadHomeCatalog).mockResolvedValue({ failedKinds: [], rows: [{
      key: 'resume', kind: 'resume', title: 'Continue Watching',
      items: [{ id:'ep0', name:'Day', type:'Episode', seriesId:'show', seriesName:'North',
        indexNumber:1, parentIndexNumber:1, artwork:{}, startPositionTicks:1000000000 }],
    }]});
    vi.mocked(createEmbyFetchTransport).mockReturnValue(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/NextUp')) return Response.json({ Items:[] });
      if (path.endsWith('/Resume')) return Response.json({ Items:[episodes[0]] });
      return Response.json(episodes.find(e => path.endsWith('/Items/'+e.Id)) ??
        { Items:episodes, TotalRecordCount:episodes.length });
    });
    render(<FocusProvider><App /></FocusProvider>);
    const old = await screen.findByRole('button', {name:'继续播放 North · S1 E1 · Day'});
    const focus = old.dataset.focusKey;
    const details = (card: HTMLElement) => fireEvent.click(card.querySelector('[data-pointer-details]')!);
    details(old);
    fireEvent.click(await screen.findByText('选集'));
    fireEvent.click(await screen.findByText('切换季'));
    fireEvent.click(await screen.findByText('第 2 季'));
    fireEvent.click(await screen.findByText('S2 E1 · Night'));
    await screen.findByText('S2 E1 · Night', {selector:'.details-original'});
    fireEvent.click(await screen.findByRole('button', {name:'播放'}));
    await waitFor(() => expect(requestBridge).toHaveBeenCalledWith('playback.nativePlayItem',
      expect.objectContaining({itemId:'ep1', startPositionTicks:0})));
    act(() => {
      for(const listener of lifecycleListeners)
        listener({ type:'host.lifecycle', event:'playback-returned', itemId:'ep1', positionTicks:9000000000 });
    });
    await screen.findByRole('button', {name:'继续播放'});
    fireEvent.keyDown(document.activeElement!, {key:'Escape', keyCode:27});
    const current = await screen.findByRole('button', {name:'继续播放 North · S2 E1 · Night'});
    expect(current.dataset.focusKey).toBe(focus);
    await waitFor(() => expect(document.activeElement).toBe(current));
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    details(current);
    fireEvent.click(await screen.findByRole('button', {name:'继续播放'}));
    expect(requestBridge).toHaveBeenLastCalledWith('playback.nativePlayItem',
      expect.objectContaining({itemId:'ep1', startPositionTicks:9000000000}));
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('refreshes Resume and Next Up when returning through details without resurrecting a finished movie', async () => {
    const id = 'playback-details-item-anonymous';
    const reads: string[] = [];
    vi.mocked(createEmbyFetchTransport).mockReturnValue(async input => {
      const path = new URL(String(input)).pathname;
      const movie = { Id:id, Name:'Finishing', Type:'Movie', RunTimeTicks:400e7, UserData:{PlaybackPositionTicks:120e7} };
      if (path.endsWith('/Items/' + id)) return Response.json(movie);
      if (path.endsWith('/PlaybackInfo')) return Response.json({MediaSources:[{Id:'cut'}]});
      reads.push(path);
      if (path.endsWith('/Resume')) return Response.json({Items:[movie, {...movie, Id:'other', Name:'Other'}]});
      if (path.endsWith('/NextUp')) return Response.json({Items:[{Id:'ep', Type:'Episode', Name:'Night'}]});
      throw Error('Unexpected home reload');
    });
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({started:true});
    render(<FocusProvider><App /></FocusProvider>);
    const latest = await screen.findByRole('button', { name: '打开 Playback details item anonymous' });
    fireEvent.click(latest);
    fireEvent.click(await screen.findByRole('button', { name:'继续播放' }));
    const {playbackId} = mockBridge().mock.calls.at(-1)![1] as {playbackId:string};
    expect(playbackId).toBeTruthy();
    act(() => {
      for (const notify of lifecycleListeners)
        notify({type:'host.lifecycle', event:'playback-returned', itemId:id, playbackId, positionTicks:400e7, completed:true});
    });
    await screen.findByRole('button',{name:'播放'});
    expect(reads).toEqual([]);
    fireEvent.keyDown(document.activeElement!, {key:'Escape', keyCode:27});
    const card = (key:string) => document.querySelector('[data-focus-key="home-card:' + key + '"]');
    await waitFor(() => expect(card('resume:media:other')).toBeTruthy());
    expect(card('resume:media:' + id)).toBeNull();
    expect(card('nextUp:media:ep')).toBeTruthy();
    expect(reads.map(p => p.split('/').pop()).sort()).toEqual(['NextUp','Resume']);
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
    expect(loadLibraryLatestCatalog).toHaveBeenCalledTimes(1);
    expect([...document.querySelectorAll('.media-row [data-kind]')].map(r => r.getAttribute('data-kind')))
      .toEqual(['resume','latest','nextUp']);
    await waitFor(() => expect(document.activeElement).toBe(card('latest:media:' + id)));
  });

  it.each([false,true])('keeps local progress and usable focus when Resume fails after direct playback (completed=%s)', async completed => {
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({started:true});
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({failedKinds:[], rows:[
      {key:'resume', kind:'resume', title:'Resume', items:[
        {id:'movie', type:'Movie', name:'Film', artwork:{}, startPositionTicks:20e7, runtimeTicks:100e7},
      ]},
      {key:'latest', kind:'latest', title:'Latest', items:[{id:'other', type:'Movie', name:'Other', artwork:{}}]},
    ]});
    const read = vi.fn(async () => new Response(null, {status:503}));
    vi.mocked(createEmbyFetchTransport).mockReturnValue(read);
    render(<FocusProvider><App /></FocusProvider>);
    const resume = await screen.findByRole('button', {name:'继续播放 Film'});
    fireEvent.click(resume);
    const {playbackId} = mockBridge().mock.calls.at(-1)![1] as {playbackId:string};
    expect(playbackId).toBeTruthy();
    act(() => {
      for (const notify of lifecycleListeners)
        notify({type:'host.lifecycle', event:'playback-returned', itemId:'movie', playbackId, positionTicks:60e7, completed});
    });
    await screen.findByRole('alert');
    expect(read).toHaveBeenCalledTimes(2);
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
    if (completed) {
      expect(screen.queryByRole('button', {name:'继续播放 Film'})).toBeNull();
      const next = screen.getByRole('button', {name:'打开 Other'});
      await waitFor(() => expect(document.activeElement).toBe(next));
    } else {
      expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('60');
      await waitFor(() => expect(document.activeElement).toBe(resume));
    }
  });

  it('uses a late accepted stop to refresh Next Up once and ignores an older read finishing afterwards', async () => {
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({started:true});
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({failedKinds:[], rows:[
      {key:'resume', kind:'resume', title:'Resume', items:[
        {id:'movie', type:'Movie', name:'Film', artwork:{}, startPositionTicks:20e7, runtimeTicks:100e7},
      ]},
    ]});
    let release!: (r: Response) => void;
    const beforeStop = new Promise<Response>(resolve => { release = resolve; });
    const next = vi.fn().mockReturnValueOnce(beforeStop).mockImplementation(async () =>
      Response.json({Items:[{Id:'next', Type:'Episode', Name:'Next'}]}));
    vi.mocked(createEmbyFetchTransport).mockReturnValue(async input =>
      new URL(String(input)).pathname.endsWith('/NextUp') ? next() : Response.json({Items:[]}));
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'继续播放 Film'}));
    const {playbackId} = mockBridge().mock.calls.at(-1)![1] as {playbackId:string};
    const send = (event:HostLifecycleEvent) => act(() => { for (const notify of lifecycleListeners) notify(event); });
    send({type:'host.lifecycle', event:'playback-returned', itemId:'movie', playbackId, positionTicks:100e7, completed:true});
    await waitFor(() => expect(next).toHaveBeenCalledTimes(1));
    const accepted = {type:'host.lifecycle', event:'playback-report-result', playbackId, outcome:'accepted'} as const;
    send({...accepted,playbackId:'wrong'});
    expect(next).toHaveBeenCalledTimes(1);
    send(accepted);
    const card = await screen.findByRole('button', {name:'打开 Next'});
    await act(async () => release(Response.json({Items:[]})));
    send(accepted);
    expect(screen.getByRole('button', {name:'打开 Next'})).toBe(card);
    expect(next).toHaveBeenCalledTimes(2);
  });

  function startMovies(read: (path:string) => Promise<Response>) {
    const items = ['First','Second'].map(id => ({id, name:id, type:'Movie', artwork:{},
      startPositionTicks:20e7, runtimeTicks:100e7}));
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({started:true});
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({failedKinds:[], rows:[
      {key:'resume', kind:'resume', title:'Resume', items},
      {key:'latest', kind:'latest', title:'Latest', items},
    ]});
    vi.mocked(createEmbyFetchTransport).mockReturnValue(input => read(new URL(String(input)).pathname));
    render(<FocusProvider><App /></FocusProvider>);
    const send = (event:HostLifecycleEvent) => act(() => { for (const notify of lifecycleListeners) notify(event); });
    return async (itemId:string) => {
      const card = await screen.findByRole('button', {name:'继续播放 ' + itemId});
      await act(async () => { fireEvent.click(card); });
      const {playbackId} = mockBridge().mock.calls.at(-1)![1] as {playbackId:string};
      expect(playbackId).toBeTruthy();
      return {
        finish: () => send({type:'host.lifecycle', event:'playback-returned', itemId, playbackId,
          positionTicks:100e7, completed:true}),
        accept: () => send({type:'host.lifecycle', event:'playback-report-result', playbackId, outcome:'accepted'}),
      };
    };
  }

  it.each(['confirmed', 'next-up-denied'])('does not resurrect a finished movie on a slow Resume read after %s', async scenario => {
    let release!: (value:Response) => void;
    const pending = new Promise<Response>(resolve => { release = resolve; });
    const stale = () => Response.json({Items:[
      {Id:'First', Name:'First', Type:'Movie', UserData:{PlaybackPositionTicks:20e7}},
    ]});
    const read = vi.fn().mockReturnValueOnce(pending).mockImplementation(async () => stale());
    const verify = vi.fn(async () => Response.json({Id:'First', Name:'First', Type:'Movie',
      UserData:{Played:true, PlaybackPositionTicks:0}}));
    const play = startMovies(async path => {
      if (path.endsWith('/Resume')) return read();
      if (path.endsWith('/Items/First')) return verify();
      if (path.endsWith('/NextUp')) return scenario === 'confirmed' ? Response.json({Items:[]}) : new Response(null,{status:403});
      throw Error('Unexpected read');
    });
    const first = await play('First');
    vi.useFakeTimers();
    try {
      first.finish();
      await act(async () => { await vi.advanceTimersByTimeAsync(scenario === 'confirmed' ? 7100 : 1); });
      expect(verify).toHaveBeenCalledTimes(scenario === 'confirmed' ? 1 : 0);
      await act(async () => release(stale()));
      expect(screen.queryByRole('button', {name:'继续播放 First'})).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
      if (scenario === 'next-up-denied') expect(screen.getByRole('alert').textContent).toContain('权限');
    } finally { vi.useRealTimers(); }
  });

  it.each([403, 200])('preserves unrelated Resume changes after one position is confirmed (status %s)', async status => {
    let next!: () => void;
    const play = startMovies(async path => {
      if (path.endsWith('/Resume')) return status === 403 ? new Response(null, {status}) : Response.json({Items:[
        {Id:'First', Name:'First', Type:'Movie', UserData:{PlaybackPositionTicks:20e7}},
        {Id:'Third', Name:'Third', Type:'Movie', UserData:{PlaybackPositionTicks:40e7}},
      ]});
      if (path.endsWith('/Items/First')) return Response.json({Id:'First', Name:'First', Type:'Movie',
        UserData:{Played:true, PlaybackPositionTicks:0}});
      if (path.endsWith('/NextUp')) return new Promise<Response>(resolve => { next = () => resolve(Response.json({Items:[]})); });
      throw Error('Unexpected read');
    });
    const first = await play('First');
    vi.useFakeTimers();
    try {
      first.finish();
      await act(async () => { await vi.advanceTimersByTimeAsync(7100); });
      await act(async () => next());
      expect(screen.queryByRole('button', {name:'继续播放 First'})).toBeNull();
      expect(screen.queryByRole('button', {name:'继续播放 Second'})).toBeNull();
      if (status === 403) expect(screen.getByRole('alert').textContent).toContain('权限');
      else expect(screen.getByRole('button', {name:'继续播放 Third'})).toBeTruthy();
    } finally { vi.useRealTimers(); }
  });

  it.each([
    { change:'watched', index:0, played:true, next:'Night', resume:false },
    { change:'unwatched', index:1, played:false, next:'Day', resume:true },
  ])('refreshes Next Up and only clears the edited episode after marking it $change', async ({index, played, next, resume}) => {
    const episodes = ['Day', 'Night'].map((Name, i) => ({
      Id:'ep'+i, Name, Type:'Episode', SeriesName:'North', SeriesId:'show', ParentIndexNumber:1,
      IndexNumber:i+1, RunTimeTicks:100e7, UserData:{PlaybackPositionTicks:i ? 0 : 20e7, Played:i === index && !played},
    }));
    const cards = episodes.map(e => ({id:e.Id, name:e.Name, type:e.Type, seriesName:e.SeriesName, seriesId:e.SeriesId,
      parentIndexNumber:1, indexNumber:e.IndexNumber, artwork:{}, startPositionTicks:e.UserData.PlaybackPositionTicks}));
    vi.mocked(loadHomeCatalog).mockResolvedValueOnce({failedKinds:[], rows:[
      {key:'resume', kind:'resume', title:'Resume', items:[cards[0]]},
      {key:'nextUp', kind:'nextUp', title:'Next Up', items:[cards[index]]},
    ]});
    vi.mocked(createEmbyFetchTransport).mockReturnValue(async input => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/Items/ep'+index)) return Response.json(episodes[index]);
      if (path.endsWith('/NextUp')) return Response.json({Items:[episodes[1-index]]});
      if (path.endsWith('/Resume')) return Response.json({Items:[episodes[0]]});
      return Response.json({Items:episodes});
    });
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({played,startPositionTicks:0});
    render(<FocusProvider><App /></FocusProvider>);
    await waitFor(() => expect(document.querySelector('[data-focus-key^="home-card:nextUp:"]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-focus-key^="home-card:nextUp:"]')!);
    fireEvent.click(await screen.findByRole('button', {name:played ? '标记已看' : '标记未看'}));
    await screen.findByRole('button', {name:played ? '标记未看' : '标记已看'});
    fireEvent.keyDown(document.activeElement!, {key:'Escape', keyCode:27});
    await waitFor(() => expect(document.querySelector('[data-focus-key^="home-card:nextUp:"]')
      ?.getAttribute('aria-label')).toContain(next));
    const current = document.querySelector('[data-focus-key^="home-card:resume:"]');
    if (resume) expect(current?.getAttribute('aria-label')).toEqual(expect.stringContaining('Day'));
    else expect(current).toBeNull();
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
  });

  it('refreshes both rails after the second return when a first receipt arrives during playback', async () => {
    const reads:string[] = [];
    const play = startMovies(async path => {
      reads.push(path.split('/').pop()!);
      return Response.json({Items:path.endsWith('/Resume') && reads.length <= 2
        ? [{ Id:'Second', Name:'Second', Type:'Movie', UserData:{PlaybackPositionTicks:20e7} }] : []});
    });
    const first = await play('First');
    first.finish();
    const second = await play('Second');
    first.accept();
    expect(reads.sort()).toEqual(['NextUp','Resume']);
    second.finish();
    await waitFor(() => expect(reads.slice(2).sort()).toEqual(['NextUp','Resume']));
  });

  it('keeps bootstrapping when reactivated before auth returns', async () => {
    let finish!: (result: unknown) => void;
    mockBridge().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(<FocusProvider><App /></FocusProvider>);
    act(() => {
      for (const listener of [...lifecycleListeners]) {
        listener({ type:'host.lifecycle', event:'activated-home' });
      }
    });
    await act(async () => finish(bootstrapResult()));
    expect(loadHomeCatalog).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', {name:'打开 Playback details item anonymous'})).toBeTruthy();
  });

  it('does not resurrect the account when reactivated during logout', async () => {
    let finish!: (result: unknown) => void;
    mockBridge().mockResolvedValueOnce(bootstrapResult())
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(<FocusProvider><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /^账户 ·/ }));
    fireEvent.click(await screen.findByRole('button', { name: '退出登录' }));
    expect(requestBridge).toHaveBeenLastCalledWith('auth.logout');
    act(() => {
      for (const listener of [...lifecycleListeners]) {
        listener({ type:'host.lifecycle', event:'activated-home' });
      }
    });
    await act(async () => finish({}));
    expect(screen.getByRole('textbox', { name: '服务器地址' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^账户 ·/ })).toBeNull();
  });

  it('returns an already-running Details route to Home when the host is launched again', async () => {
    mockBridge().mockResolvedValueOnce(bootstrapResult());

    render(
      <FocusProvider>
        <App />
      </FocusProvider>,
    );
    const card = await screen.findByRole('button', {
      name: '打开 Playback details item anonymous',
    });
    fireEvent.click(card);
    await screen.findByRole('button', { name: '继续播放' });

    act(() => {
      for (const listener of [...lifecycleListeners]) {
        listener({ type: 'host.lifecycle', event: 'activated-home' });
      }
    });

    expect(screen.queryByRole('button', { name: '继续播放' })).toBeNull();
    const restoredCard = screen.getByRole('button', {
      name: '打开 Playback details item anonymous',
    });
    await waitFor(() => expect(document.activeElement).toBe(restoredCard));
  });

  it('resumes across versions before Emby catches up and still honors an explicit restart', async () => {
    const id = 'playback-details-item-anonymous';
    vi.mocked(createEmbyFetchTransport).mockReturnValue(vi.fn(async () => Response.json({
      Id:id, Type:'Movie', Name:'Fixture', RunTimeTicks:1800e7, UserData:{PlaybackPositionTicks:0},
      MediaSources:['A','B'].map((Id, i) => ({Id, Name:'Version '+Id, RunTimeTicks:(1800 + i*60)*1e7,
        MediaStreams:[{Index:i+1, Type:'Audio', Language:'eng'}]})),
    })));
    mockBridge().mockResolvedValueOnce(bootstrapResult()).mockResolvedValue({started:true,surface:'native'});
    render(<FocusProvider policy={createFocusNavigationPolicy()}><App /></FocusProvider>);
    fireEvent.click(await screen.findByRole('button', {name:'打开 Playback details item anonymous'}));
    const play = async (label: string) => {
      const button = await screen.findByRole('button',{name:label});
      await act(async () => { fireEvent.click(button); });
      return mockBridge().mock.calls.at(-1)![1] as {playbackId:string};
    };
    const stop = (playbackId:string, mediaSourceId:string, positionTicks:number) => act(() => {
      for (const listener of lifecycleListeners)
        listener({type:'host.lifecycle', event:'playback-returned', itemId:id, playbackId,
          mediaSourceId, positionTicks, completed:false});
    });
    const first = await play('播放');
    expect(first).toMatchObject({mediaSourceId:'A',startPositionTicks:0,versions:[
      {id:'A',tracks:[{index:1,kind:'Audio'}]}, {id:'B',tracks:[{index:2,kind:'Audio'}]},
    ]});
    stop(first.playbackId,'A',1020e7);
    fireEvent.click(await screen.findByRole('button',{name:/片源/}));
    fireEvent.click(await screen.findByRole('button',{name:/Version B/}));
    const second = await play('继续播放');
    expect(second).toMatchObject({mediaSourceId:'B', startPositionTicks:1020e7, audioStreamIndex:2});
    stop(second.playbackId,'B',300e7);
    fireEvent.click(await screen.findByRole('button',{name:/片源/}));
    fireEvent.click(await screen.findByRole('button',{name:/Version A/}));
    const third = await play('继续播放');
    expect(third).toMatchObject({mediaSourceId:'A', startPositionTicks:300e7, audioStreamIndex:1});

    // The native player switched to the longer cut while the details page still selects A.
    stop(third.playbackId,'B',1810e7);
    fireEvent.click(await screen.findByRole('button',{name:/片源/}));
    fireEvent.click(await screen.findByRole('button',{name:/Version B/}));
    const fourth = await play('继续播放');
    expect(fourth).toMatchObject({mediaSourceId:'B', startPositionTicks:1810e7});
    stop(fourth.playbackId,'B',1811e7);
    expect(await play('从头播放')).toMatchObject({mediaSourceId:'B', startPositionTicks:0});
  });

  it('pauses before sending the exact payload and resumes Details from a host event', async () => {
    let resolvePlayback!: (value: unknown) => void;
    const playback = new Promise((resolve) => {
      resolvePlayback = resolve;
    });
    mockBridge()
      .mockResolvedValueOnce(bootstrapResult())
      .mockReturnValueOnce(playback);
    const policy = createFocusNavigationPolicy();

    render(
      <FocusProvider policy={policy}>
        <App />
      </FocusProvider>,
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: '打开 Playback details item anonymous',
      }),
    );
    const resume = await screen.findByRole('button', { name: '继续播放' });
    fireEvent.click(resume);
    fireEvent.click(resume);
    act(() => {
      for (const listener of [...lifecycleListeners]) {
        listener({ type:'host.lifecycle', event:'activated-home' });
      }
    });

    expect(policy.isPaused()).toBe(true);
    expect(mockBridge()).toHaveBeenCalledTimes(2);
    expect(mockBridge().mock.calls[1]).toEqual([
      'playback.nativePlayItem',
      {
        playbackId: expect.any(String),
        itemId: 'playback-details-item-anonymous',
        itemName: 'Playback details result anonymous',
        subtitleLanguage: 'zh-CN',
        startPositionTicks: 1800000000,
        mediaSourceId: 'media-source-anonymous',
        versions: [{id:'media-source-anonymous', tracks:[]}],
        runtimeTicks: 72000000000,
      },
    ]);

    await act(async () => {
      resolvePlayback({ started: true, surface: 'native' });
      await playback;
    });
    expect(policy.isPaused()).toBe(true);

    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    act(() => {
      for (const listener of [...lifecycleListeners]) {
        listener({ type: 'host.lifecycle', event: 'playback-returned',
          itemId: 'playback-details-item-anonymous', positionTicks: 2200000000 });
      }
    });

    expect(policy.isPaused()).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(resume));
    mockBridge().mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(resume);
    expect(mockBridge()).toHaveBeenCalledTimes(3);
    expect(mockBridge().mock.calls[2][1]).toMatchObject({ startPositionTicks: 2200000000 });
    const prior = mockBridge().mock.calls[1][1] as { playbackId: string };
    const next = mockBridge().mock.calls[2][1] as { playbackId: string };
    expect(next.playbackId).not.toEqual(prior.playbackId);
    act(() => {
      for (const listener of [...lifecycleListeners])
        listener({type:'host.lifecycle', event:'playback-returned', playbackId:prior.playbackId,
          itemId:'playback-details-item-anonymous', positionTicks:999});
    });
    fireEvent.click(resume);
    expect(mockBridge()).toHaveBeenCalledTimes(3);
    outside.remove();
  });

  it('resumes input immediately and restores Resume when native launch rejects', async () => {
    mockBridge()
      .mockResolvedValueOnce(bootstrapResult())
      .mockRejectedValueOnce(new Error('Native launch rejected anonymous'));
    const policy = createFocusNavigationPolicy();

    render(
      <FocusProvider policy={policy}>
        <App />
      </FocusProvider>,
    );
    fireEvent.click(
      await screen.findByRole('button', {
        name: '打开 Playback details item anonymous',
      }),
    );
    const resume = await screen.findByRole('button', { name: '继续播放' });
    fireEvent.click(resume);

    await screen.findByRole('alert');
    expect(policy.isPaused()).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(resume));
    mockBridge().mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(resume);
    expect(mockBridge()).toHaveBeenCalledTimes(3);
  });
});

function bootstrapResult() {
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

// Fixtures include standalone sessions and deliberately malformed or late replies.
function mockBridge() {
  return vi.mocked(requestBridge as (...args: Parameters<typeof requestBridge>) => Promise<unknown>);
}
