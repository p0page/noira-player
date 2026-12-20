import { expect, it, vi } from 'vitest';
import { BrowseCache } from './browseCache';
import { EmbyRequestError } from '../embyError';
import type { MediaItem } from '../types';

const movie: MediaItem = { id:'id', type:'Movie', name:'Fixture', artwork:{} };

it('reconciles a lagging refresh by show and honors an explicit resume access denial', () => {
  const cache = new BrowseCache();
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
  const cache = new BrowseCache();
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    cache.recordStop(movie, 42);
    expect(cache.withRecentStop(movie).startPositionTicks).toBe(42);
    expect(cache.withRecentStop({...movie,id:'another'}).startPositionTicks).toBeUndefined();
    expect(new BrowseCache().withRecentStop(movie)).toBe(movie);
    now.mockReturnValue(30_000);
    expect(cache.withRecentStop(movie)).toBe(movie);
    cache.recordStop(movie, 25);
    cache.update(movie.id, {played:true});
    expect(cache.withRecentStop(movie)).toBe(movie);
  } finally { now.mockRestore(); }
});

it.each([403,503])('handles %s after leaving a tab without relying on mounted pages', async status => {
  const cache = new BrowseCache();
  const snapshot = { items:[movie], nextStart:50, exhausted:false };
  cache.saveLibrary('restricted', snapshot);
  cache.saveLibrary('other', snapshot);
  await cache.loadFavorites(async () => [movie]);
  const fail = async () => { throw new EmbyRequestError(status, 'private'); };
  await expect(cache.loadFavorites(fail)).rejects.toMatchObject({ status });
  await expect(cache.page('restricted',50,fail)).rejects.toMatchObject({ status });
  expect(cache.favoriteItems).toEqual(status === 403 ? undefined : [movie]);
  expect(cache.library('restricted')).toEqual(status === 403 ? undefined : snapshot);
  expect(cache.library('other')).toEqual(snapshot);
});

it('joins fast tab switches and keeps successful empty favorites, not failed requests', async () => {
  const cache = new BrowseCache();
  const load = vi.fn(async () => [] as MediaItem[]);
  await expect(cache.loadFavorites(async () => { throw Error('offline'); })).rejects.toThrow('offline');
  expect(cache.favoriteItems).toBeUndefined();
  await Promise.all([cache.loadFavorites(load),cache.loadFavorites(load)]);
  expect(load).toHaveBeenCalledTimes(1);
  expect(cache.favoriteItems).toEqual([]);
  expect(cache.favoritesFresh).toBe(true);
  expect(new BrowseCache().favoriteItems).toBeUndefined();
});

it('cannot resurrect stale favorites after changing membership while a request is pending', async () => {
  const cache = new BrowseCache();
  const pending = cache.loadFavorites(async () => [movie]);
  cache.update(movie.id, {favorite:false});
  await pending;
  expect(cache.favoriteItems).toBeUndefined();
});

it('keeps paging state with the correct library, patches progress and limits memory', async () => {
  const cache = new BrowseCache();
  const saved = { items:[movie], nextStart:50, exhausted:false };
  cache.saveLibrary('movies', saved);
  const fetch = vi.fn(async () => ({items:[movie], totalRecordCount:51, startIndex:50}));
  await Promise.all([cache.page('movies',50,fetch),cache.page('movies',50,fetch)]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(cache.library('movies')).toEqual(saved);
  expect(cache.library('tv')).toBeUndefined();
  await cache.loadFavorites(async () => [movie]);
  cache.update(movie.id, {startPositionTicks:42});
  expect(cache.favoriteItems?.[0].startPositionTicks).toBe(42);
  expect(cache.library('movies')?.items[0].startPositionTicks).toBe(42);
  for(let i=0;i<6;i++) cache.saveLibrary(String(i),saved);
  expect(cache.library('movies')).toBeUndefined();
});

it('expires library data and allows stale favorites to display while revalidating', async () => {
  const cache = new BrowseCache();
  const now = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    cache.saveLibrary('movies', {items:[movie],nextStart:1,exhausted:true});
    await cache.loadFavorites(async () => [movie]);
    now.mockReturnValue(301_000);
    expect(cache.favoritesFresh).toBe(false);
    expect(cache.favoriteItems).toEqual([movie]);
    expect(cache.library('movies')).toBeUndefined();
  } finally { now.mockRestore(); }
});
