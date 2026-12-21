import { afterEach, expect, it, vi } from 'vitest';
import { ArtworkCache } from './artworkCache';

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

it('does not retry authorization failures or treat them as missing images', async () => {
  const request = vi.fn(async () => new Response(null, { status: 401 }));
  vi.stubGlobal('fetch', request);
  expect(await new ArtworkCache().resolve(['wide', 'poster'], false)).toBe('transient');
  expect(request).toHaveBeenCalledOnce();
});
