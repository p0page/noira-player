import playbackFixture from '../../../tests/contracts/playback-info.json';
import { describe, expect, it, vi } from 'vitest';
import { EmbyRequestError, EmbyWebClient } from './emby';
import type { SessionBootstrap } from './types';

const session: SessionBootstrap = {
  serverUrl: 'https://media.example/emby/',
  userId: 'user 1/slash',
  userName: 'Test User',
  accessToken: 'token +/test',
  authorization:
    'Emby UserId="user 1/slash", Client="Noira", Device="Test", DeviceId="test-device", Version="0.0.0"',
};

const mappedItemFields = [
  'Overview',
  'ProductionYear',
  'RunTimeTicks',
  'SeriesName',
  'IndexNumber',
  'ParentIndexNumber',
  'MediaSources',
  'UserData',
  'ImageTags',
  'BackdropImageTags',
  'PrimaryImageItemId',
  'ParentThumbItemId',
  'ParentBannerItemId',
  'ParentBackdropItemId',
  'ParentThumbImageTag',
];

const fallbackLibraryItemTypes =
  'Movie,Series,Episode,Video,MusicVideo,BoxSet,Playlist,MusicAlbum,Audio,Photo';
const maxStartIndex = 1_000_000;

interface LibraryQueryExpectation {
  label: string;
  collectionType?: string;
  includeItemTypes: string;
  mediaTypes?: string;
  isFolder?: string;
}

const libraryQueryExpectations: LibraryQueryExpectation[] = [
  { label: 'movies', collectionType: 'movies', includeItemTypes: 'Movie' },
  { label: 'TV shows', collectionType: 'tvshows', includeItemTypes: 'Series' },
  {
    label: 'box sets',
    collectionType: 'boxsets',
    includeItemTypes: 'BoxSet',
    isFolder: 'false',
  },
  {
    label: 'playlists',
    collectionType: 'playlists',
    includeItemTypes: 'Playlist',
    isFolder: 'false',
  },
  { label: 'music', collectionType: 'music', includeItemTypes: 'MusicAlbum,Audio' },
  {
    label: 'photos',
    collectionType: 'photos',
    includeItemTypes: 'Photo',
    mediaTypes: 'Photo',
  },
  { label: 'home videos', collectionType: 'homevideos', includeItemTypes: 'Video' },
  {
    label: 'unknown libraries',
    collectionType: 'unknown',
    includeItemTypes: fallbackLibraryItemTypes,
  },
  { label: 'omitted options', includeItemTypes: fallbackLibraryItemTypes },
];

const startIndexExpectations = [
  { label: 'NaN', value: Number.NaN, expected: 0 },
  { label: 'positive infinity', value: Number.POSITIVE_INFINITY, expected: 0 },
  { label: 'negative', value: -12, expected: 0 },
  { label: 'fractional', value: 12.9, expected: 12 },
  { label: 'over the maximum', value: maxStartIndex + 500, expected: maxStartIndex },
];

const invalidResponseStartIndices = [
  { label: 'null', value: null },
  { label: 'NaN', value: Number.NaN },
  { label: 'infinity', value: Number.POSITIVE_INFINITY },
  { label: 'negative', value: -1 },
  { label: 'fractional', value: 1.5 },
  { label: 'over the maximum', value: maxStartIndex + 1 },
];

const invalidTotalRecordCountResponses = [
  { label: 'missing', response: { Items: [] } },
  { label: 'null', response: { Items: [], TotalRecordCount: null } },
  {
    label: 'non-finite',
    response: { Items: [], TotalRecordCount: Number.POSITIVE_INFINITY },
  },
  { label: 'negative', response: { Items: [], TotalRecordCount: -1 } },
  {
    label: 'shorter than the returned page',
    response: {
      Items: [{ Id: 'item-page', Name: 'Page item', Type: 'Video' }],
      StartIndex: 5,
      TotalRecordCount: 5,
    },
  },
];

describe('EmbyWebClient', () => {
  it('v1 skips streams with no Index on Web and preserves explicit zero', async () => {
    const client = new EmbyWebClient(session, async () => jsonResponse(playbackFixture));
    const versions = await client.getPlaybackVersions('movie');
    expect(versions?.[0].tracks).toEqual([expect.objectContaining({ kind: 'Subtitle', index: 0 })]);
  });

  it('queries real search and favorite catalogs without a synthetic parent library', async () => {
    const requestedUrls: URL[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(new URL(String(input)));
      return new Response(JSON.stringify({ Items: [], TotalRecordCount: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    const client = new EmbyWebClient(session, fetcher);

    await client.searchItems('  anonymous query  ');
    await client.getFavoriteItems();

    expect(requestedUrls[0].searchParams.get('SearchTerm')).toBe('anonymous query');
    expect(requestedUrls[0].searchParams.has('ParentId')).toBe(false);
    expect(requestedUrls[0].searchParams.get('Recursive')).toBe('true');
    expect(requestedUrls[1].searchParams.get('Filters')).toBe('IsFavorite');
    expect(requestedUrls[1].searchParams.has('ParentId')).toBe(false);
  });
  it('does not rebind the browser fetch function to the client instance', async () => {
    let receiver: unknown;
    const fetcher = vi.fn(function (
      this: unknown,
      _input: RequestInfo | URL,
      _init?: RequestInit,
    ) {
      receiver = this;
      if (this instanceof EmbyWebClient) {
        throw new TypeError('Illegal invocation');
      }

      return Promise.resolve(jsonResponse({ Items: [] }));
    });
    const client = new EmbyWebClient(session, fetcher);

    await expect(client.getViews()).resolves.toEqual([]);
    expect(receiver).not.toBe(client);
  });

  it('loads user views directly with the native bootstrap identity', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        Items: [
          {
            Id: 'view-1',
            Name: 'Library',
            Type: 'CollectionFolder',
            CollectionType: 'movies',
            ImageTags: { Primary: 'test-tag' },
          },
        ],
      }),
    );
    const client = new EmbyWebClient(session, fetcher);

    const views = await client.getViews();

    expect(views).toEqual([
      {
        id: 'view-1',
        name: 'Library',
        collectionType: 'movies',
        imageUrl:
          'https://media.example/emby/Items/view-1/Images/Primary?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
      },
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe(
      'https://media.example/emby/Users/user%201%2Fslash/Views?Fields=PrimaryImageAspectRatio%2CImageTags',
    );
    expect(init).toMatchObject({
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: session.authorization,
        'X-Emby-Token': session.accessToken,
      },
    });
  });

  it('loads resume items and maps playback, episode, and parent-owned artwork fields', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        Items: [
          {
            Id: 'item-1',
            Name: 'Item',
            Type: 'Episode',
            ProductionYear: 2026,
            RunTimeTicks: 900,
            SeriesName: 'Series',
            IndexNumber: 4,
            ParentIndexNumber: 2,
            Overview: 'Summary',
            UserData: { PlaybackPositionTicks: 123 },
            MediaSources: [{ Id: 'source-1' }],
            ImageTags: {
              Primary: 'primary-tag',
              Thumb: 'thumb-tag',
              Banner: 'banner-tag',
            },
            BackdropImageTags: ['backdrop-tag'],
            PrimaryImageItemId: 'primary owner',
            ParentThumbItemId: 'thumb/owner',
            ParentBannerItemId: 'banner owner',
            ParentBackdropItemId: 'backdrop owner',
          },
        ],
        TotalRecordCount: 1,
      }),
    );
    const client = new EmbyWebClient(session, fetcher);

    const items = await client.getResumeItems(24);

    expect(items).toEqual([
      {
        id: 'item-1',
        name: 'Item',
        type: 'Episode',
        productionYear: 2026,
        runtimeTicks: 900,
        seriesName: 'Series',
        indexNumber: 4,
        parentIndexNumber: 2,
        overview: 'Summary',
        startPositionTicks: 123,
        mediaSourceId: 'source-1',
        artwork: {
          primary:
            'https://media.example/emby/Items/primary%20owner/Images/Primary?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
          thumb:
            'https://media.example/emby/Items/thumb%2Fowner/Images/Thumb?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
          banner:
            'https://media.example/emby/Items/banner%20owner/Images/Banner?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
          backdrop:
            'https://media.example/emby/Items/backdrop%20owner/Images/Backdrop?maxWidth=1440&quality=90&api_key=token+%2B%2Ftest',
        },
        imageUrl:
          'https://media.example/emby/Items/primary%20owner/Images/Primary?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
      },
    ]);

    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe('/emby/Users/user%201%2Fslash/Items/Resume');
    expect(url.searchParams.get('IncludeItemTypes')).toBe('Movie,Episode');
    expect(url.searchParams.get('Fields')).toBe([...mappedItemFields, 'Genres'].join(','));
    expect(url.searchParams.get('Limit')).toBe('24');
    expectImageQuery(url);
  });

  it('loads next-up items from the global endpoint with exactly one user identity', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        Items: [{ Id: 'item-next', Name: 'Next item', Type: 'Episode' }],
        TotalRecordCount: 1,
      }),
    );
    const client = new EmbyWebClient(session, fetcher);

    const items = await client.getNextUpItems(24);

    expect(items[0]).toMatchObject({ id: 'item-next', name: 'Next item', type: 'Episode' });
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe('/emby/Shows/NextUp');
    expect(url.searchParams.getAll('UserId')).toEqual([session.userId]);
    expect(url.searchParams.get('Fields')).toBe(mappedItemFields.join(','));
    expect(url.searchParams.get('Limit')).toBe('24');
    expectImageQuery(url);
  });

  it('treats a server that requires SeriesId for global NextUp as unsupported', async () => {
    const client = new EmbyWebClient(
      session,
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'SeriesId is required' }), {
          status: 400,
          statusText: 'Bad Request',
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(client.getNextUpItems(24)).resolves.toEqual([]);
  });

  it('does not hide unrelated NextUp bad requests', async () => {
    const client = new EmbyWebClient(
      session,
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'Different validation failure' }), {
          status: 400,
          statusText: 'Bad Request',
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(client.getNextUpItems(24)).rejects.toMatchObject({
      name: 'EmbyRequestError',
      status: 400,
      serverError: 'Different validation failure',
    });
  });

  it('loads latest items from a top-level array with library options', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse([{ Id: 'item-latest', Name: 'Latest item', Type: 'Movie' }]),
    );
    const client = new EmbyWebClient(session, fetcher);

    const items = await client.getLatestItems({
      parentId: 'view /1',
      includeItemTypes: 'Movie,Episode',
      limit: 16,
    });

    expect(items[0]).toMatchObject({ id: 'item-latest', name: 'Latest item', type: 'Movie' });
    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe('/emby/Users/user%201%2Fslash/Items/Latest');
    expect(url.searchParams.get('ParentId')).toBe('view /1');
    expect(url.searchParams.get('IncludeItemTypes')).toBe('Movie,Episode');
    expect(url.searchParams.get('GroupItems')).toBe('true');
    expect(url.searchParams.get('Fields')).toBe([...mappedItemFields, 'ParentId'].join(','));
    expect(url.searchParams.get('Limit')).toBe('16');
    expectImageQuery(url);
  });

  it.each([false, true])('groups the first latest page by series and fills with other shows, tv library: %s', async tv => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/Latest')) return jsonResponse([19, 17, 18, 16, 15, 17].map((n,i) => ({
        Id: 'e'+i, Type:'Episode', SeriesId:'s', SeriesName:'North', ParentIndexNumber:3, IndexNumber:n,
      })));
      return jsonResponse({Items:[{Id:'s',Type:'Series'}, {Id:'t',Type:'Series',ChildCount:100}]});
    });
    const cards = await new EmbyWebClient(session, fetcher).getLatestItems({
      limit:6, ...(tv ? {parentId:'tv',includeItemTypes:'Series,Episode'} : {}),
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    const queries = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(queries[0].get('GroupItems')).toBe('false');
    expect(queries[1].get('IncludeItemTypes')).toBe(tv ? 'Series' : 'Movie,Series');
    expect(queries.every(q => !q.has('StartIndex') && q.get('ParentId') === (tv ? 'tv' : null))).toBe(true);
    expect(cards.map(card => card.id)).toEqual(['s', 't']);
  });

  it('deduplicates episodes across seasons without merging shows with the same name', async () => {
    const client = new EmbyWebClient(session, async () => jsonResponse([
      {Id:'s',Type:'Series',Name:'North',ChildCount:89},
      ...[1,2].map(season => ({
        Id:'e'+season, Type:'Episode',SeriesId:'s',ParentIndexNumber:season,IndexNumber:1,
      })),
      {Id:'a',Type:'Episode',SeriesId:'other',SeriesName:'North',ParentIndexNumber:2,IndexNumber:1},
    ]));
    const cards = await client.getLatestItems({limit:2});
    expect(cards.map(card => card.id)).toEqual(['s', 'other']);
  });

  it('keeps first appearance order, not episode progress, without conflating same-name shows or films', async () => {
    const fetcher = vi.fn(async () => jsonResponse([
      { Id:'e2', Type:'Episode', SeriesId:'s', SeriesName:'North', UserData:{ PlaybackPositionTicks:42 } },
      { Id:'m', Type:'Movie', Name:'North' },
      { Id:'e1', Type:'Episode', SeriesId:'s', SeriesName:'North' },
      { Id:'s2', Type:'Series', Name:'North' },
      { Id:'s', Type:'Series', Name:'North', ProductionYear:2020 },
    ]));
    const cards = await new EmbyWebClient(session, fetcher).getLatestItems({limit:3});
    expect(cards.map(c => c.id)).toEqual(['s','m','s2']);
    expect(cards[0]).toMatchObject({ type:'Series', name:'North', productionYear:2020 });
    expect(cards[0].startPositionTicks).toBeUndefined();
    expect(cards[0].artwork.primary).toContain('/Items/s/Images/Primary');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('recovers missing shows from series, season and episode IDs in a single unordered batch', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/Latest')) return jsonResponse([
        { Id:'a', Type:'Episode', SeriesId:'s' }, { Id:'b', Type:'Episode', SeriesId:'s' },
        { Id:'c', Type:'Episode', ParentId:'season' }, { Id:'d', Type:'Episode', Name:'第 19 集' },
      ]);
      return jsonResponse({Items:[
        { Id:'d', Type:'Episode', SeriesId:'east', SeriesName:'East' },
        { Id:'season', Type:'Season', SeriesId:'west', SeriesName:'West' },
        { Id:'s', Type:'Series', Name:'North' },
      ]});
    });
    const cards = await new EmbyWebClient(session, fetcher).getLatestItems({limit:3});
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('Ids')).toBe('s,season,d');
    expect(cards.map(c => [c.id,c.name])).toEqual([['s','North'],['west','West'],['east','East']]);
    expect(cards[1].artwork.seasonPoster).toContain('/Items/season/Images/Primary');
  });

  it('backfills a full batch of episodes once without duplicating the show or reordering the row', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) =>
      new URL(String(input)).searchParams.get('IncludeItemTypes') === 'Movie,Series'
        ? jsonResponse({Items:[{Id:'m',Type:'Movie'}, {Id:'s',Type:'Series'}, {Id:'t',Type:'Series'}]})
        : jsonResponse(Array.from({length:24}, (_,i)=>({
          Id:'e'+i, Type:'Episode', SeriesId:'s', SeriesName:'North', Name:'Episode '+i,
        }))));
    const cards = await new EmbyWebClient(session, fetcher).getLatestItems({limit:24});
    expect(cards.map(c=>c.id)).toEqual(['s','m','t']);
    expect(cards[0]).toMatchObject({type:'Series',name:'North'});
    expect(fetcher).toHaveBeenCalledTimes(2);
    const fill = new URL(String(fetcher.mock.calls[1][0]));
    expect(fill.pathname).toBe('/emby/Users/user%201%2Fslash/Items');
    expect(Object.fromEntries(fill.searchParams)).toMatchObject({
      IncludeItemTypes:'Movie,Series', SortBy:'DateCreated', SortOrder:'Descending', Recursive:'true', Limit:'24',
    });
  });

  it('fills a single server-grouped result without switching to individual episodes', async () => {
    const series = {Id:'s', Type:'Series', Name:'North', ChildCount:24};
    const client = new EmbyWebClient(session, async input =>
      new URL(String(input)).pathname.endsWith('/Latest') ? jsonResponse([series])
        : jsonResponse({Items:[series, {Id:'m',Type:'Movie',Name:'Next'}]}));
    const cards = await client.getLatestItems({limit:24});
    expect(cards.map(c=>c.id)).toEqual(['s','m']);
  });

  it.each(['repeat','error','same-show'])('never switches to episode cards when backfill returns %s', async mode => {
    const episodes = Array.from({length:24}, (_,i)=>({
      Id:'e'+i, Type:'Episode', SeriesId:'s', Name:'第 '+(101-i)+' 集', IndexNumber:101-i, ParentIndexNumber:1,
    }));
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const query = new URL(String(input)).searchParams;
      const series = {Id:'s', Type:'Series', Name:'North'};
      if (query.has('Ids')) return jsonResponse({Items:[series]});
      if (query.get('IncludeItemTypes') === 'Movie,Series') {
        if (mode === 'error') return new Response(null, {status:400});
        return jsonResponse({Items:mode === 'same-show' ? [series] : episodes});
      }
      return jsonResponse(episodes);
    });
    const cards = await new EmbyWebClient(session, fetcher).getLatestItems({limit:24});
    expect(cards).toMatchObject([{id:'s',type:'Series',name:'North'}]);
    expect(cards[0].artwork.primary).toContain('/Items/s/Images/Primary');
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('replaces unidentifiable episodes with available containers when lookup is unsupported', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const query = new URL(String(input)).searchParams;
      if (query.has('Ids')) return new Response(null, {status:400});
      return jsonResponse(query.get('IncludeItemTypes') === 'Movie,Series'
        ? {Items:[{Id:'s', Type:'Series', Name:'North'}]}
        : [{Id:'a', Type:'Episode', Name:'第 19 集'}, {Id:'b', Type:'Episode', SeriesName:'East'}]);
    });
    const cards = await new EmbyWebClient(session, fetcher).getLatestItems();
    expect(cards).toMatchObject([{id:'s',type:'Series',name:'North'}]);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it.each(['access-denied','parental-control','server-expired'])('propagates %s during optional latest lookups', async code => {
    const problem = Object.assign(new Error('refused'), {code});
    const client = new EmbyWebClient(session, async input => {
      if (new URL(String(input)).searchParams.has('Ids')) throw problem;
      return jsonResponse([{Id:'a', Type:'Episode'}]);
    });
    await expect(client.getLatestItems()).rejects.toBe(problem);
  });

  it.each([401,403])('propagates %i during optional latest lookups', async status => {
    const client = new EmbyWebClient(session, async input =>
      new URL(String(input)).searchParams.has('Ids')
        ? new Response(null, {status}) : jsonResponse([{Id:'a', Type:'Episode'}]));
    await expect(client.getLatestItems()).rejects.toMatchObject({status});
  });

  it('maps a null latest response to an empty list', async () => {
    const client = new EmbyWebClient(
      session,
      vi.fn(async () => jsonResponse(null)),
    );

    await expect(client.getLatestItems()).resolves.toEqual([]);
  });

  it('normalizes every catalog limit to a finite integer from 1 through 100', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = new URL(String(input));
      return url.pathname.endsWith('/Latest')
        ? objectResponse([])
        : objectResponse({ Items: [], TotalRecordCount: 0 });
    });
    const client = new EmbyWebClient(session, fetcher);

    await client.getResumeItems(Number.NaN);
    await client.getNextUpItems(Number.POSITIVE_INFINITY);
    await client.getLatestItems({ limit: -3 });
    await client.getItemsPage('view-1', 0, 12.9);
    await client.getLatestItems({ limit: 10_000 });

    const limits = fetcher.mock.calls.map(([input]) =>
      new URL(String(input)).searchParams.get('Limit'),
    );
    expect(limits).toEqual(['20', '20', '1', '12', '100']);
  });

  it('loads a page of library items and preserves server paging metadata', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        Items: [{ Id: 'item-page', Name: 'Page item', Type: 'Video' }],
        StartIndex: 25,
        TotalRecordCount: 81,
      }),
    );
    const client = new EmbyWebClient(session, fetcher);

    const page = await client.getItemsPage('folder /1', 25, 20);

    expect(page).toMatchObject({
      items: [{ id: 'item-page', name: 'Page item', type: 'Video' }],
      startIndex: 25,
      totalRecordCount: 81,
    });
    expect(page.items[0].artwork).toEqual({
      primary: undefined,
      thumb: undefined,
      banner: undefined,
      backdrop: undefined,
    });
    expect(page.items[0].imageUrl).toBeUndefined();

    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe('/emby/Users/user%201%2Fslash/Items');
    expect(url.searchParams.get('ParentId')).toBe('folder /1');
    expect(url.searchParams.get('IncludeItemTypes')).toBe(fallbackLibraryItemTypes);
    expect(url.searchParams.get('Recursive')).toBe('true');
    expect(url.searchParams.get('SortBy')).toBe('SortName');
    expect(url.searchParams.get('SortOrder')).toBe('Ascending');
    expect(url.searchParams.get('StartIndex')).toBe('25');
    expect(url.searchParams.get('Limit')).toBe('20');
    expect(url.searchParams.get('Fields')).toBe(mappedItemFields.join(','));
    expectImageQuery(url);
  });

  it('accepts an empty page beyond the current total record count', async () => {
    const client = new EmbyWebClient(
      session,
      vi.fn(async () =>
        objectResponse({
          Items: [],
          StartIndex: 100,
          TotalRecordCount: 50,
        }),
      ),
    );

    await expect(client.getItemsPage('view-1', 100, 20)).resolves.toEqual({
      items: [],
      startIndex: 100,
      totalRecordCount: 50,
    });
  });

  it.each(startIndexExpectations)(
    'normalizes a $label start index without sending an invalid number',
    async ({ value, expected }) => {
      const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        objectResponse({ Items: [], TotalRecordCount: maxStartIndex }),
      );
      const client = new EmbyWebClient(session, fetcher);

      const page = await client.getItemsPage('view-1', value, 20);

      const url = new URL(String(fetcher.mock.calls[0][0]));
      expect(url.searchParams.get('StartIndex')).toBe(String(expected));
      expect(page.startIndex).toBe(expected);
    },
  );

  it.each(invalidResponseStartIndices)(
    'rejects a $label response StartIndex as a protocol error',
    async ({ value }) => {
      const client = new EmbyWebClient(
        session,
        vi.fn(async () =>
          objectResponse({
            Items: [],
            StartIndex: value,
            TotalRecordCount: maxStartIndex + 1,
          }),
        ),
      );

      await expect(client.getItemsPage('view-1', 0, 20)).rejects.toMatchObject({
        name: 'EmbyProtocolError',
        message: expect.stringContaining('StartIndex'),
      });
    },
  );

  it.each(invalidTotalRecordCountResponses)(
    'rejects a $label TotalRecordCount as a protocol error',
    async ({ response }) => {
      const client = new EmbyWebClient(
        session,
        vi.fn(async () => objectResponse(response)),
      );

      await expect(client.getItemsPage('view-1', 0, 20)).rejects.toMatchObject({
        name: 'EmbyProtocolError',
        message: expect.stringContaining('TotalRecordCount'),
      });
    },
  );

  it.each(libraryQueryExpectations)(
    'uses the native library item strategy for $label',
    async ({ collectionType, includeItemTypes, mediaTypes, isFolder }) => {
      const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse({ Items: [], StartIndex: 0, TotalRecordCount: 0 }),
      );
      const client = new EmbyWebClient(session, fetcher);

      if (collectionType === undefined) {
        await client.getItemsPage('view-1', 0, 20);
      } else {
        await client.getItemsPage('view-1', 0, 20, { collectionType });
      }

      const url = new URL(String(fetcher.mock.calls[0][0]));
      expect(url.searchParams.get('IncludeItemTypes')).toBe(includeItemTypes);
      expect(url.searchParams.get('MediaTypes')).toBe(mediaTypes ?? null);
      expect(url.searchParams.get('IsFolder')).toBe(isFolder ?? null);
      if (collectionType === 'tvshows') {
        expect(url.searchParams.get('IncludeItemTypes')).not.toContain('Episode');
      }
    },
  );

  it('lets an explicit include-item-types option override the collection mapping', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      objectResponse({ Items: [], StartIndex: 0, TotalRecordCount: 0 }),
    );
    const client = new EmbyWebClient(session, fetcher);

    await client.getItemsPage('view-1', 0, 20, {
      collectionType: 'tvshows',
      includeItemTypes: 'Episode',
    });

    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.searchParams.get('IncludeItemTypes')).toBe('Episode');
  });

  it('keeps getItems as a temporary wrapper over the first paged result', async () => {
    const client = new EmbyWebClient(
      session,
      vi.fn(async () => {
        throw new Error('getItems should delegate without fetching directly');
      }),
    );
    const itemsPage = {
      items: [],
      startIndex: 0,
      totalRecordCount: 0,
    };
    const getItemsPage = vi.spyOn(client, 'getItemsPage').mockResolvedValue(itemsPage);

    await expect(client.getItems('view-1')).resolves.toBe(itemsPage.items);
    expect(getItemsPage).toHaveBeenCalledWith('view-1', 0, 50, {
      includeItemTypes: 'Movie,Episode,Video',
    });
  });

  it('requests only public provider identifiers alongside the library profile fields', async () => {
    const client = new EmbyWebClient(session, async input => {
      expect(new URL(String(input)).searchParams.get('Fields')).toBe('Overview,ImageTags,ProviderIds');
      return jsonResponse({ Id: 'person', Overview: '  Library text  ', ProviderIds: { Imdb: 'nm0000001' } });
    });
    expect(await client.getPerson('person')).toMatchObject({
      biography: 'Library text', providers: { Imdb: 'nm0000001' },
    });
  });

  it('uses the same host-approved artwork request for cast and profile photos', async () => {
    const person = { Id: 'p2', Name: 'Actor', PrimaryImageTag: 'photo' };
    const client = new EmbyWebClient({ ...session, nativeTransport: true }, async () =>
      jsonResponse({ Id: 'film', Name: 'Title', People: [person], ImageTags: { Primary: 'photo' } }));
    const credit = (await client.getItem('film')).credits?.[0];
    expect(credit?.portrait).toBe('https://art.noira.local/Items/p2/Images/Primary?maxWidth=480&quality=90');
    expect((await client.getPerson('p2')).portrait).toBe(credit?.portrait);
  });

  it('loads one item with image metadata and maps own and parent-owned artwork', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      jsonResponse({
        Id: 'item 2',
        Name: 'Item details',
        Type: 'Episode',
        ImageTags: {
          Primary: 'primary-tag',
          Thumb: 'thumb-tag',
          Banner: 'banner-tag',
        },
        BackdropImageTags: ['backdrop-tag'],
        ParentThumbItemId: 'thumb owner',
        ParentBannerItemId: 'banner owner',
        ParentBackdropItemId: 'backdrop owner',
      }),
    );
    const client = new EmbyWebClient(session, fetcher);

    const item = await client.getItem('item 2');

    expect(item.id).toBe('item 2');
    expect(item.artwork).toEqual({
      primary:
        'https://media.example/emby/Items/item%202/Images/Primary?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
      thumb:
        'https://media.example/emby/Items/thumb%20owner/Images/Thumb?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
      banner:
        'https://media.example/emby/Items/banner%20owner/Images/Banner?maxWidth=480&quality=90&api_key=token+%2B%2Ftest',
      backdrop:
        'https://media.example/emby/Items/backdrop%20owner/Images/Backdrop?maxWidth=1440&quality=90&api_key=token+%2B%2Ftest',
    });

    const url = new URL(String(fetcher.mock.calls[0][0]));
    expect(url.pathname).toBe('/emby/Users/user%201%2Fslash/Items/item%202');
    expect(url.searchParams.get('Fields')).toBe(
      [...mappedItemFields, 'OriginalTitle', 'Genres', 'People', 'Chapters', 'MediaStreams'].join(','),
    );
    expectImageQuery(url);
  });

  it('reports Emby HTTP failures without returning fabricated data', async () => {
    const client = new EmbyWebClient(
      session,
      vi.fn(async () => new Response('', { status: 401, statusText: 'Unauthorized' })),
    );

    await expect(client.getViews()).rejects.toEqual(
      new EmbyRequestError(401, 'Emby request failed: 401 Unauthorized'),
    );
  });
});

function expectImageQuery(url: URL): void {
  expect(url.searchParams.get('EnableImages')).toBe('true');
  expect(url.searchParams.get('EnableImageTypes')).toBe('Primary,Backdrop,Thumb,Banner,Logo');
  expect(url.searchParams.get('ImageTypeLimit')).toBe('1');
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function objectResponse(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: async () => body,
  } as Response;
}
