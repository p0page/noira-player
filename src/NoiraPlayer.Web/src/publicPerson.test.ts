// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { PersonLookup } from './publicPerson';

const row = {
  p: { value: 'http://www.wikidata.org/entity/Q123' },
  en: { value: 'https://en.wikipedia.org/wiki/Example' },
  photo: { value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Example.jpg' },
};
const result = (bindings = [row]) => Response.json({ results: { bindings } });
const article = (id = 'Q123') => Response.json({ type: 'standard', wikibase_item: id, extract: 'Public biography' });
const ids = { Imdb: 'nm0000001', Tmdb: '123', Private: 'private.invalid' };

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('does not look up full profiles, names or malformed identifiers', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const client = new PersonLookup();
  client.get(ids, 'zh', false, false);
  const inputs: Array<Record<string, string> | undefined> = [undefined, {}, { Name: 'Example' }, { Tmdb: '1" }' }, { Imdb: 'nm1', Tmdb: '2' }];
  for (const input of inputs) client.get(input, 'en', true, true);
  expect(fetcher).not.toHaveBeenCalled();
});

it('requires all supplied IDs, coalesces and only requests missing information', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(result()).mockResolvedValueOnce(article());
  vi.stubGlobal('fetch', fetcher);
  const client = new PersonLookup();
  const lookup = client.get(ids, 'zh', true, false);
  expect(client.get(ids, 'zh', true, false)).toBe(lookup);
  expect(await lookup).toMatchObject({ biography: 'Public biography', portrait: undefined });
  expect(fetcher).toHaveBeenCalledTimes(2);
  const query = new URL(fetcher.mock.calls[0][0]).searchParams.get('query');
  expect(query).toContain('wdt:P345 "nm0000001"; wdt:P4985 "123"');
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).not.toContain('private.invalid');
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
    expect(Object.keys(init.headers)).toEqual(['Api-User-Agent']);
  }
});

it('rejects ambiguous matches, wrong article identities and non-Wikimedia paths', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(result([row, row])).mockResolvedValueOnce(result())
    .mockResolvedValueOnce(article('Q456')).mockResolvedValueOnce(result([{ ...row, en: { value: 'https://other.invalid/wiki/Example' } }]));
  vi.stubGlobal('fetch', fetcher);
  for (const id of ['1', '2', '3']) expect(await new PersonLookup().get({ Tmdb: id }, 'en', true, false)).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it('preserves a credited portrait independently of biography availability', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(result()).mockResolvedValueOnce(Response.json({
    query: { pages: [{ imageinfo: [{ thumburl: 'https://upload.wikimedia.org/wikipedia/commons/sample.jpg?tracking=1',
      extmetadata: { Artist: { value: '<b>Author</b>' }, LicenseShortName: { value: 'CC BY-SA 2.0' },
        LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/2.0' } } }] }] },
  })).mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) });
  vi.stubGlobal('fetch', fetcher);
  const extra = await new PersonLookup().get(ids, 'en', false, true);
  expect(extra?.portrait).toMatch(/^data:image\/jpeg/);
  expect(extra?.sources[0]).toContain('Author · CC BY-SA 2.0');
  expect(fetcher.mock.calls[2][0]).toBe('https://upload.wikimedia.org/wikipedia/commons/sample.jpg');
});

it('cancels stalled requests and respects rate limiting', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockImplementationOnce((_, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')))))
    .mockResolvedValueOnce(new Response(null, { status: 429 }));
  vi.stubGlobal('fetch', fetcher);
  const client = new PersonLookup();
  const lookup = client.get(ids, 'zh', true, true);
  await vi.advanceTimersByTimeAsync(10001);
  expect(await lookup).toBeUndefined();
  expect(await client.get({ Tmdb: '1' }, 'zh', true, true)).toBeUndefined();
  expect(await client.get({ Tmdb: '2' }, 'zh', true, true)).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
