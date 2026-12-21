// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ArtworkCache, type DecodedArt } from '../artworkCache';
import { ArtworkContext, ArtworkImage } from './ArtworkImage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('restores a lazy poster before observer delivery and keeps it through a slow revalidation', async () => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 200, 300));
  const cache = new ArtworkCache();
  const old = new Image(200, 300);
  const fresh = new Image(200, 300);
  let finish!: (art: DecodedArt) => void;
  const resolve = vi.spyOn(cache, 'resolve')
    .mockResolvedValueOnce({ image: old, expires: Date.now() + 300_000 })
    .mockImplementationOnce(() => new Promise(done => { finish = done; }));
  const card = (eager: boolean) => render(
    <ArtworkContext.Provider value={cache}>
      <div>
        <ArtworkImage returnSlot="card" portrait candidates={['poster']}
          priority={eager ? 'initial-viewport' : 'deferred'} />
      </div>
    </ArtworkContext.Provider>,
  );
  const first = card(true);
  await act(async () => {});
  expect(first.container.querySelector('img')).toBe(old);
  first.unmount();
  const warm = card(false);
  expect(warm.container.querySelector('img')).toBe(old);
  expect(resolve).toHaveBeenCalledOnce();
  warm.unmount();
  vi.advanceTimersByTime(301_000);
  const stale = card(false);
  expect(resolve).toHaveBeenCalledTimes(2);
  expect(stale.container.querySelector('img')).toBe(old);
  await act(async () => finish({ image: fresh, expires: Date.now() + 300_000 }));
  expect(stale.container.querySelector('img')).toBe(fresh);
});
