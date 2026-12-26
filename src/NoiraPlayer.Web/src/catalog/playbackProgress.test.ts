import { expect, it, vi } from 'vitest';
import { PlaybackProgress } from './playbackProgress';
import { EmbyRequestError } from '../embyError';
import type { MediaItem } from '../types';

const movie: MediaItem = { id:'id', type:'Movie', name:'Fixture', artwork:{} };

it('reconciles a lagging refresh by show and honors an explicit resume access denial', () => {
  const cache = new PlaybackProgress();
  const day = {...movie, type:'Episode', seriesId:'show', id:'day'};
  const night = {...day, id:'night'};
  const stale = [{kind:'resume' as const,key:'resume',title:'Continue Watching',items:[day,movie]}];
  cache.recordStop(day, 10);
  cache.recordStop(night, 42);
  expect(cache.lastPartialEpisode([day,night])).toBe(night);
  expect(cache.reconcileResume(stale,false)[0].items).toEqual([{...night,startPositionTicks:42},movie]);
  cache.recordStop(night,0);
  expect(cache.reconcileResume(stale,false)[0].items).toEqual([movie]);
  expect(cache.reconcileResume([],true)).toEqual([]);
  expect(cache.reconcileResume([],false)).toEqual([]);
  expect(cache.withRecentStop(day)).toBe(day);
});

it('limits the pending stop override to this item, account and reporting window', () => {
  const cache = new PlaybackProgress();
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    cache.recordStop(movie, 42);
    expect(cache.withRecentStop(movie).startPositionTicks).toBe(42);
    expect(cache.withRecentStop({...movie,id:'another'}).startPositionTicks).toBeUndefined();
    expect(new PlaybackProgress().withRecentStop(movie)).toBe(movie);
    now.mockReturnValue(30_000);
    expect(cache.withRecentStop(movie)).toBe(movie);
    cache.recordStop(movie, 25);
    cache.clearItem(movie.id);
    expect(cache.withRecentStop(movie)).toBe(movie);
  } finally { now.mockRestore(); }
});

it('shares the latest rewind and completion across versions without storing private URLs', () => {
  const c = new PlaybackProgress();
  const a = {...movie, mediaSourceId:'one', startPositionTicks:800,
    artwork:{primary:'https://example.invalid/private'}};
  const b = {...movie, mediaSourceId:'two'};
  c.recordStop(a, 900, true);
  c.recordStop(b, 600, true);
  c.recordStop(a, 200, true);
  expect(c.resolvePosition(a)).toBe(200);
  expect(c.resolvePosition(a,'two')).toBe(200);
  expect(c.resolvePosition(c.withRecentStop(a),'other')).toBe(200);
  expect(c.resolvePosition(c.withRecentStop(b),'other')).toBe(200);
  expect(JSON.stringify(c.reconcileResume([],false))).not.toContain('private');
  c.recordStop(a,0,true);
  expect(c.resolvePosition(a)).toBe(0);
  expect(c.resolvePosition(b)).toBe(0);
  c.clearStops();
  expect(c.resolvePosition(a)).toBe(800);
});

it('projects one stop onto unselected versions and existing cards without changing their playback options', () => {
  const c = new PlaybackProgress();
  const versions = [{id:'short',runtimeTicks:1800e7,tracks:[]}, {id:'long',runtimeTicks:2000e7,tracks:[]}];
  const item = {...movie, versions, runtimeTicks:1800e7, startPositionTicks:40e7};
  const card = {...item, mediaSourceId:'short', audioStreamIndex:3};
  c.recordStop({...item, mediaSourceId:'long'}, 1810e7, true);
  expect(c.withRecentStop(item).startPositionTicks).toBe(1810e7);
  expect(c.resolvePosition(item,'short')).toBe(1799e7);
  expect(c.resolvePosition(item,'long')).toBe(1810e7);
  const rows = (['resume','latest'] as const).map(kind => ({kind,key:kind,title:kind,items:[card]}));
  for (const row of c.reconcileResume(rows,false))
    expect(row.items[0]).toMatchObject({...card, startPositionTicks:1810e7});
  c.clearItem(item.id);
  expect(c.resolvePosition(card,'long')).toBe(40e7);
});

it('never rolls back 17:00 to 02:00 when both checks run on a hidden tab', async () => {
  vi.useFakeTimers();
  try {
    const c = new PlaybackProgress();
    const a = {...movie, runtimeTicks: 3600e7, startPositionTicks:120e7};
    const rev = c.recordStop(a,1020e7,true)!;
    c.monitor(a,rev,() => undefined,vi.fn());
    await vi.advanceTimersByTimeAsync(121000);
    expect(c.resolvePosition(a)).toBe(1020e7);
  } finally { vi.useRealTimers(); }
});

it('rechecks after two minutes without handing control to stale data', async () => {
  vi.useFakeTimers();
  try {
    const c = new PlaybackProgress();
    const a = {...movie, startPositionTicks:90e7};
    const rev = c.recordStop(a,300e7,true)!;
    const old = c.withRecentStop(a);
    const refresh = vi.fn();
    const load = vi.fn(async () => ({...a,startPositionTicks:0}));
    c.monitor(a,rev,load,refresh);
    await vi.advanceTimersByTimeAsync(119999);
    expect(load).toHaveBeenCalledTimes(2);
    expect(c.resolvePosition(old)).toBe(300e7);
    await vi.advanceTimersByTimeAsync(1);
    expect(load).toHaveBeenCalledTimes(3);
    expect(refresh).not.toHaveBeenCalled();
    expect(c.resolvePosition(old)).toBe(300e7);
  } finally { vi.useRealTimers(); }
});

it('ignores an old confirmation and cancels checks after matching the new stop', async () => {
  vi.useFakeTimers();
  try {
    const c = new PlaybackProgress(), done = vi.fn();
    let resolve!: (item:MediaItem) => void;
    const read = new Promise<MediaItem>(r => { resolve = r; });
    const a = {...movie,mediaSourceId:'a'}, b = {...movie,mediaSourceId:'b'};
    c.monitor(a,c.recordStop(a,900,true)!,() => read,done);
    await vi.advanceTimersByTimeAsync(5000);
    c.monitor(b,c.recordStop(b,200,true)!,async () => ({...a,startPositionTicks:200}),done);
    resolve({...a,startPositionTicks:900});
    await vi.advanceTimersByTimeAsync(1);
    expect(c.resolvePosition(movie)).toBe(200);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(125000);
    expect(done).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledWith(200);
  } finally { vi.useRealTimers(); }
});

it('keeps the next episode after completion and bounds history to 24 entries', () => {
  const c = new PlaybackProgress();
  const episode = {...movie, type:'Episode', seriesId:'show', indexNumber:2};
  const next = {...episode,id:'next',indexNumber:3};
  c.recordStop(episode,0,true);
  const rows = [{kind:'resume' as const,key:'resume',title:'Continue Watching',items:[next]}];
  expect(c.reconcileResume(rows,false)).toEqual(rows);
  for(let i=0;i<25;i++) c.recordStop({...movie,id:String(i)},30,true);
  expect(c.resolvePosition({...movie,id:'0'})).toBe(0);
  expect(c.resolvePosition({...movie,id:'1'})).toBe(30);
});
it.each(['accepted','unknown','rejected'] as const)('reconciles a deferred read after %s, not by receipt alone', async outcome => {
  vi.useFakeTimers();
  try {
    const c = new PlaybackProgress(), done = vi.fn();
    let visible = false;
    c.begin('launch');
    const rev = c.recordStop(movie,1020e7,true,'launch')!;
    c.monitor(movie, rev, () => visible ? Promise.resolve({...movie,startPositionTicks:1020e7}) : undefined, done);
    c.report({type:'host.lifecycle', event:'playback-report-result',playbackId:'launch',outcome});
    await vi.advanceTimersByTimeAsync(125000);
    expect(c.resolvePosition(movie)).toBe(1020e7);
    visible = true;
    c.recheckVisible(new Set(['id']));
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith(1020e7);
  } finally { vi.useRealTimers(); }
});

it('keeps the ongoing launch receipt when an earlier Resume read is denied', () => {
  const progress = new PlaybackProgress();
  progress.begin('next');
  progress.reconcileResume([], true);
  progress.report({type:'host.lifecycle', event:'playback-report-result', playbackId:'next', outcome:'denied'});
  expect(progress.recordStop(movie,20e7,true,'next')).toBeUndefined();
});

it('still accepts a late report when the first read returns the same unwatched zero', async () => {
  vi.useFakeTimers();
  try {
    const progress = new PlaybackProgress();
    const episode = {...movie, type:'Episode', seriesId:'series', startPositionTicks:0};
    progress.begin('finished');
    const id = progress.recordStop(episode, 0, true, 'finished')!;
    progress.monitor(episode, id, async () => ({...episode, played:false}), vi.fn());
    await vi.advanceTimersByTimeAsync(5500);
    const report = {type:'host.lifecycle', event:'playback-report-result', playbackId:'finished', outcome:'accepted'} as const;
    expect(progress.report(report)).toBe(true);
    expect(progress.report(report)).toBe(false);
  } finally { vi.useRealTimers(); }
});

it('honors early denial, isolates late receipts, and accepts a newer cross-device rewind', async () => {
  vi.useFakeTimers();
  try {
    const progress = new PlaybackProgress(), done = vi.fn();
    const denied = {type:'host.lifecycle',event:'playback-report-result',playbackId:'old',outcome:'denied'} as const;
    progress.begin('old');
    progress.report(denied);
    expect(progress.recordStop(movie, 500e7,true,'old')).toBeUndefined();
    const rev = progress.recordStop(movie,500e7,true,'new')!;
    progress.report(denied);
    expect(progress.resolvePosition(movie)).toBe(500e7);
    progress.monitor(movie,rev,async () => ({...movie,startPositionTicks:120e7,lastPlayedAt:Date.now()}),done);
    await vi.advanceTimersByTimeAsync(5100);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(25000);
    expect(done).toHaveBeenCalledWith(120e7);
  } finally { vi.useRealTimers(); }
});

it.each([401,403,503])('handles server rejection %s without fabricating a new position', async status => {
  vi.useFakeTimers();
  try {
    const c = new PlaybackProgress();
    c.monitor(movie,c.recordStop(movie,900,true)!,async () => { throw new EmbyRequestError(status,''); },vi.fn());
    await vi.advanceTimersByTimeAsync(5100);
    expect(c.resolvePosition(movie)).toBe(status === 503 ? 900 : 0);
  } finally { vi.useRealTimers(); }
});

it('does not revive an older episode once the newer stop is confirmed', async () => {
  vi.useFakeTimers();
  try {
    const cache = new PlaybackProgress();
    const old = {...movie, type:'Episode', seriesId:'series', id:'old'};
    const next = {...old, id:'next'};
    cache.recordStop(old, 100, true);
    const revision = cache.recordStop(next, 200, true)!;
    cache.monitor(next, revision, async () => ({...next, startPositionTicks:200}), vi.fn());
    await vi.advanceTimersByTimeAsync(5000);
    expect(cache.reconcileResume([], false)).toEqual([]);
  } finally { vi.useRealTimers(); }
});
