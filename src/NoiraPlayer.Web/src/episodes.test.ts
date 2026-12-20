import { expect, it, vi } from 'vitest';
import { EmbyWebClient } from './emby';
import { episodeList, preferredEpisode, playbackTitle } from './episodes';

const show = { id: 'series', type: 'Series', name: 'North', artwork: {} };
const session = { serverUrl: 'https://media.test', userId: 'u', userName: 'u',
  accessToken: 'fixture', authorization: 'fixture' };

it('uses the series container only for listing, sorts pages, and prefers partial over unseen', async () => {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const query = new URL(String(input)).searchParams;
    expect(query.get('ParentId')).toBe(show.id);
    expect(query.get('IncludeItemTypes')).toBe('Episode');
    const n = Number(query.get('StartIndex'));
    return Response.json({ Items: [{ Id: 'id'+n, Type: 'Episode', Name: 'Day', ParentIndexNumber: 2-n,
      IndexNumber: 1, UserData: { PlaybackPositionTicks: n ? 0 : 10 } }], TotalRecordCount: 3 });
  });
  const list = await episodeList(new EmbyWebClient(session, fetcher), show, () => true);
  expect(list.map(e => e.id)).toEqual(['id2', 'id1', 'id0']);
  expect(playbackTitle(preferredEpisode(list))).toBe('North · S2 E1 · Day');
  expect(preferredEpisode(list.slice(0, 2)).id).toBe('id1');
});

it('stops on cancellation or a server repeating the same page', async () => {
  const client = new EmbyWebClient(session, async () => Response.json({
    Items: [{ Id: 'id', Type: 'Episode' }], TotalRecordCount: 50,
  }));
  expect(await episodeList(client, show, () => false)).toEqual([]);
  await expect(episodeList(client, show, () => true)).rejects.toThrow('Incomplete');
});
