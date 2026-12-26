import { afterEach, expect, it, vi } from 'vitest';
import { ArtworkCache, type DecodedArt } from './artworkCache';

function detached(width = 480, height = 720): DecodedArt {
  const image = { naturalWidth: width, naturalHeight: height } as HTMLImageElement;
  return { image, expires: Date.now() + 300_000 };
}

it('hands off each detached node once, without renewing freshness or crossing logout', () => {
  vi.useFakeTimers();
  const cache = new ArtworkCache();
  const art = detached();
  cache.retain('row1', art);
  cache.retain('row2', detached());
  vi.advanceTimersByTime(301_000);
  expect(cache.take('row1')).toBe(art);
  expect(art.expires).toBeLessThan(Date.now());
  expect(cache.take('row1')).toBeUndefined();
  cache.retain('row1', art);
  vi.advanceTimersByTime(300_000);
  expect(cache.take('row1')).toBeUndefined();
  cache.retain('row2', detached());
  cache.dispose();
  cache.retain('late', detached());
  expect(cache.take('row2')).toBeUndefined();
  expect(cache.take('late')).toBeUndefined();
});

it('discards detached images under pressure while the session remains usable', () => {
  const cache = new ArtworkCache();
  cache.retain('old', detached());
  cache.trim();
  expect(cache.take('old')).toBeUndefined();
  cache.retain('new', detached());
  expect(cache.take('new')).toBeDefined();
});

it('bounds detached artwork by both pixel cost and slot count', () => {
  const cache = new ArtworkCache();
  for (let i = 0; i < 37; i++) cache.retain(String(i), detached(1, 1));
  expect(cache.take('0')).toBeUndefined();
  expect(cache.take('1')).toBeDefined();
  cache.retain('a', detached(3840, 2160));
  cache.retain('b', detached(3840, 2160));
  expect(cache.take('a')).toBeUndefined();
  expect(cache.take('b')).toBeDefined();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('coalesces simultaneous requests, never swapping in the poster on persistent outage', async () => {
  vi.useFakeTimers();
  const request = vi.fn(async (_url: string) => new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', request);
  const cache = new ArtworkCache();
  const load = () => cache.resolve(['wide', 'poster'], false);
  const both = Promise.all([load(), load()]);
  await vi.runAllTimersAsync();
  expect(await both).toEqual(['transient', 'transient']);
  expect(request.mock.calls.map(call => call[0])).toEqual(['wide', 'wide', 'wide']);
  request.mockImplementation(async () => new Response(null, { status: 404 }));
  expect(await load()).toBe('missing');
  expect(request.mock.calls.slice(3).map(call => call[0])).toEqual(['wide', 'poster']);
  expect(await load()).toBe('missing');
  expect(request).toHaveBeenCalledTimes(5);
  vi.advanceTimersByTime(31000);
  expect(await load()).toBe('missing');
  expect(request).toHaveBeenCalledTimes(7);
});

it('cancels on logout and discards a late success even if the next user requests the same path', async () => {
  let complete!: (response: Response) => void;
  const request = vi.fn((_url: string, _init: RequestInit) =>
    new Promise<Response>(resolve => { complete = resolve; }));
  vi.stubGlobal('fetch', request);
  const oldCache = new ArtworkCache();
  const late = oldCache.resolve(['same-url'], false);
  oldCache.dispose();
  expect(request.mock.calls[0][1].signal?.aborted).toBe(true);
  complete(new Response('old'));
  expect(await late).toBe('transient');
  request.mockResolvedValue(new Response(null, { status: 410 }));
  expect(await new ArtworkCache().resolve(['same-url'], false)).toBe('missing');
  expect(request).toHaveBeenCalledTimes(2);
});

it('scopes retained Emby cards on each sign-in and leaves other origins and scoped URLs alone', async () => {
  const request = vi.fn(async (_input: string) => new Response(null, {status:404}));
  vi.stubGlobal('fetch', request);
  const root = 'https://art.noira.local/';
  const path = 'Items/a/Images/Primary?maxWidth=480';
  const foreign = 'https://example.invalid/' + path;
  const scoped = root + 'other/' + path;
  await new ArtworkCache('original').resolve([root + path], false);
  await new ArtworkCache('renewed').resolve([root + path, foreign, scoped], false);
  expect(request.mock.calls.map(args => args[0])).toEqual([
    root + 'original/' + path, root + 'renewed/' + path, foreign, scoped,
  ]);
});

it('does not retry authorization failures or treat them as missing images', async () => {
  const request = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', request);
  expect(await new ArtworkCache().resolve(['wide', 'poster'], false)).toBe('transient');
  expect(request).toHaveBeenCalledOnce();
});
