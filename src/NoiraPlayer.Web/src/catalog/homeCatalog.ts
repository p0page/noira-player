import type { LatestItemsOptions, LibraryView, MediaItem } from '../types';
import { accessDenied } from '../embyError';

export type HomeRowKind = 'resume' | 'nextUp' | 'libraries' | 'latest';

export interface HomeRow {
  key: string;
  title: string;
  kind: HomeRowKind;
  items: readonly (MediaItem | LibraryView)[];
}

export interface HomeCatalog {
  rows: HomeRow[];
  failedKinds: HomeRowKind[];
  deniedKinds?: HomeRowKind[];
  parentalControl?: boolean;
}

export interface LibraryLatestCatalog {
  rows: HomeRow[];
  failedRowKeys: string[];
}

export interface HomeCatalogClient {
  getResumeItems(limit: number): Promise<MediaItem[]>;
  getNextUpItems(limit: number): Promise<MediaItem[]>;
  getViews(): Promise<LibraryView[]>;
  getLatestItems(options?: LatestItemsOptions): Promise<MediaItem[]>;
}

interface CoreRowLoad {
  key: string;
  title: string;
  kind: HomeRowKind;
  request: Promise<readonly (MediaItem | LibraryView)[]>;
}

interface LibraryRowLoad {
  library: LibrarySnapshot;
  request: () => Promise<MediaItem[]>;
}

interface LibrarySnapshot {
  id: string;
  name: string;
  collectionType: string;
}

const rowLimit = 24;
const supplementalConcurrency = 4;

// Unlike Latest's series cards, Resume retains the playable episode, its
// artwork and position. Only its focus identity survives an episode change.
export function resumeSeries(item: MediaItem | LibraryView) {
  return 'type' in item && item.type === 'Episode' ? item.seriesId?.trim() : undefined;
}

function resumeIdentity(item: MediaItem | LibraryView) {
  const series = resumeSeries(item);
  return series ? 'series:' + series : 'item:' + item.id.trim();
}

export function resumeCards(items: HomeRow['items']) {
  const seen = new Set<string>();
  return items.filter(item => {
    const key = resumeIdentity(item);
    if (!item.id.trim() || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function afterPlayback(rows: readonly HomeRow[], item: MediaItem, position: number,
  { scope = 'series', priorStops = [] }: { scope?: 'series' | 'item'; priorStops?: readonly string[] } = {},
): HomeRow[] {
  const updated: MediaItem = { ...item, startPositionTicks: position };
  // Share only the position. Existing cards keep their own source, tracks and artwork.
  const updateCard = (card: MediaItem): MediaItem => ({
    ...card, startPositionTicks:position,
    resumeBase:item.resumeBase ? card.resumeBase ?? { ticks:card.startPositionTicks } : undefined,
  });
  const result: HomeRow[] = [];
  let hasResume = false;
  for (const row of rows) {
    if (row.kind !== 'resume') {
      result.push(row.kind === 'libraries' ? row : { ...row, items:row.items.map(e =>
        e.id === item.id && 'type' in e ? updateCard(e) : e) });
      continue;
    }
    hasResume = true;
    const items = resumeCards(row.items);
    // Finishing an episode may advance its series. Editing watched state only
    // resets the selected item, even if the series has another partial episode.
    const index = items.findIndex(e => scope === 'item' ? e.id === item.id : resumeIdentity(e) === resumeIdentity(item));
    if (position === 0) {
      if (index >= 0) {
        const prior = items[index];
        // Don't erase a different next episode already offered by the server.
        if (prior.id === item.id || priorStops.includes(prior.id) || ('indexNumber' in prior && prior.indexNumber != null &&
          item.indexNumber != null && prior.parentIndexNumber === item.parentIndexNumber &&
          prior.indexNumber < item.indexNumber)) items.splice(index, 1);
      }
    } else if (index >= 0) {
      const prior = items[index];
      items[index] = prior.id === item.id && 'type' in prior ? updateCard(prior) : updated;
    } else items.unshift(updated);
    if (items.length) result.push({ ...row, items:items.slice(0,rowLimit) });
  }
  if (!hasResume && position > 0)
    result.unshift({ key:'resume', kind:'resume', title:'Continue Watching', items:[updated] });
  return result;
}

function watchingRows(client: HomeCatalogClient): CoreRowLoad[] {
  return [
    {
      key: 'resume',
      title: 'Continue Watching',
      kind: 'resume',
      request: startRequest(() => client.getResumeItems(rowLimit)),
    },
    {
      key: 'nextUp',
      title: 'Next Up',
      kind: 'nextUp',
      request: startRequest(() => client.getNextUpItems(rowLimit)),
    },
  ];
}

export function loadWatchingCatalog(client: HomeCatalogClient): Promise<HomeCatalog> {
  return settleRows(watchingRows(client));
}

export function loadHomeCatalog(client: HomeCatalogClient): Promise<HomeCatalog> {
  return settleRows([
    ...watchingRows(client),
    {
      key: 'libraries',
      title: 'My Media',
      kind: 'libraries',
      request: startRequest(() => client.getViews()),
    },
    {
      key: 'latest',
      title: 'Latest',
      kind: 'latest',
      request: startRequest(() => client.getLatestItems({ limit: rowLimit })),
    },
  ]);
}

async function settleRows(loads: CoreRowLoad[]): Promise<HomeCatalog> {
  const results = await Promise.allSettled(loads.map((load) => load.request));
  const rows: HomeRow[] = [];
  const failedKinds: HomeRowKind[] = [];
  const deniedKinds: HomeRowKind[] = [];
  let parentalControl = false;

  for (let index = 0; index < loads.length; index += 1) {
    const load = loads[index];
    const result = results[index];
    if (result.status === 'rejected') {
      if (accessDenied(result.reason)) {
        deniedKinds.push(load.kind);
        if (result.reason?.code === 'parental-control') parentalControl = true;
      } else failedKinds.push(load.kind);
    } else if (result.value.length > 0) {
      rows.push({
        key: load.key,
        title: load.title,
        kind: load.kind,
        items: load.kind === 'resume' ? resumeCards(result.value) : result.value,
      });
    }
  }

  if (parentalControl) return { rows, failedKinds, deniedKinds, parentalControl };
  return deniedKinds.length ? { rows, failedKinds, deniedKinds } : { rows, failedKinds };
}

export async function loadLibraryLatestRows(
  client: HomeCatalogClient,
  libraries: readonly LibraryView[],
): Promise<HomeRow[]> {
  const catalog = await loadLibraryLatestCatalog(client, libraries);
  return catalog.rows;
}

export async function loadLibraryLatestCatalog(
  client: HomeCatalogClient,
  libraries: readonly LibraryView[],
  current: () => boolean = () => true,
): Promise<LibraryLatestCatalog> {
  const snapshots: LibrarySnapshot[] = libraries.map(({ id, name, collectionType }) => ({
    id: id.trim(),
    name,
    collectionType,
  }));
  const loads: LibraryRowLoad[] = [];
  const seenIds = new Set<string>();
  for (const library of snapshots) {
    if (!library.id || seenIds.has(library.id)) {
      continue;
    }
    seenIds.add(library.id);
    const includeItemTypes = getLatestItemTypes(library.collectionType);
    if (!includeItemTypes) {
      continue;
    }

    loads.push({
      library,
      request: () => startRequest(() =>
        client.getLatestItems({
          parentId: library.id,
          includeItemTypes,
          limit: rowLimit,
        }),
      ),
    });
  }

  const results = await settleWithConcurrency(loads, supplementalConcurrency, current);
  const rows: HomeRow[] = [];
  const failedRowKeys: string[] = [];
  if (!current()) return { rows, failedRowKeys };
  for (let index = 0; index < loads.length; index += 1) {
    const result = results[index];
    const library = loads[index].library;
    if (result.status === 'rejected') {
      if (!accessDenied(result.reason)) failedRowKeys.push(`latest:${library.id}`);
      continue;
    }
    if (result.value.length === 0) {
      continue;
    }

    rows.push({
      key: `latest:${library.id}`,
      title: `Latest in ${library.name}`,
      kind: 'latest',
      items: result.value,
    });
  }

  return { rows, failedRowKeys };
}

async function settleWithConcurrency(
  loads: readonly LibraryRowLoad[],
  concurrency: number,
  current: () => boolean,
): Promise<PromiseSettledResult<MediaItem[]>[]> {
  const results = new Array<PromiseSettledResult<MediaItem[]>>(loads.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (current() && nextIndex < loads.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: 'fulfilled', value: await loads[index].request() };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, loads.length) }, () => runWorker()),
  );
  return results;
}

function getLatestItemTypes(collectionType: string): string | undefined {
  switch (collectionType.trim().toLowerCase()) {
    case 'movies':
      return 'Movie';
    case 'tvshows':
      return 'Series,Episode';
    case 'boxsets':
      return 'BoxSet';
    case 'playlists':
      return 'Playlist';
    case 'music':
      return 'MusicAlbum,Audio';
    case 'photos':
      return 'Photo';
    case 'homevideos':
      return 'Video';
    default:
      return undefined;
  }
}

function startRequest<T>(request: () => Promise<T>): Promise<T> {
  try {
    return request();
  } catch (error) {
    return Promise.reject(error);
  }
}
