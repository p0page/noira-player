import { useEffect, useRef, useState } from 'react';
import type { EmbyWebClient } from '../emby';
import type { LibraryView, MediaItem } from '../types';
import { coreRowOrder } from '../focus/regionNavigation';
import { bilingual, t } from '../i18n';
import {
  afterPlayback, loadHomeCatalog, loadLibraryLatestCatalog, loadWatchingCatalog,
  type HomeCatalog, type HomeRow, type HomeRowKind, type LibraryLatestCatalog,
} from './homeCatalog';

type CoreReady = (previous: readonly HomeRow[], current: readonly HomeRow[]) => void;
type ReadError = 'network' | 'denied' | 'parental';
type WatchingRead = { confirmed: { item: MediaItem; position: number; scope:'item' | 'series' }[] };

function watching(kind: HomeRowKind) {
  return kind === 'resume' || kind === 'nextUp';
}

// A catalog belongs to a signed-in client, not to the currently visible page.
// A full read includes the two watching rails. A later stop, acknowledgement or
// manual edit supersedes only those rails, never the rest of the catalog.
export function useHomeCatalog() {
  const [rows, setRows] = useState<HomeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [watchingRequest, requestWatching] = useState<WatchingRead | null>(null);
  const latest = useRef<readonly HomeRow[]>([]);
  const supplemental = useRef<readonly HomeRow[] | null>(null);
  // A route change can start before a read fails and finish after it fails.
  // Decisions at commit time must use the current state, not the opening render.
  const reads = useRef({ full:0, watching:null as WatchingRead | null, incomplete:false,
    errors:new Map<HomeRowKind, ReadError>() }).current;

  useEffect(() => () => { ++reads.full; reads.watching = null; }, []);

  function replace(next: HomeRow[]) {
    latest.current = next;
    setRows(next);
  }

  function invalidate(clear = false) {
    ++reads.full;
    reads.watching = null;
    reads.incomplete = true;
    setLoading(false);
    requestWatching(null);
    if (clear) {
      reads.errors.clear();
      replace([]);
      supplemental.current = null;
    }
  }

  function commitCore(owner: EmbyWebClient, catalog: HomeCatalog, watch: WatchingRead, full: boolean) {
    const previous = latest.current;
    let core: HomeRow[] = [];
    const current = watch === reads.watching;
    for (const {key, kind} of coreRowOrder) {
      const covered = watching(kind) ? current : full;
      const failed = catalog.failedKinds.includes(kind);
      const denied = catalog.deniedKinds?.includes(kind);
      if (covered) {
        if (failed) reads.errors.set(kind, 'network');
        else if (denied) reads.errors.set(kind, catalog.parentalControl ? 'parental' : 'denied');
        else reads.errors.delete(kind);
      }
      // Transient failures keep the last usable row. Permission errors must drop it.
      const source = !covered || failed ? previous : catalog.rows;
      const row = source.find(row => row.key === key);
      if (row) core.push(row);
    }
    const denied = current && catalog.deniedKinds?.includes('resume') === true;
    if (current) {
      reads.watching = null;
      // A more recent item position wins only for that item. The list still
      // owns permissions, unrelated cards, and series advances.
      if (!denied) for (const {item, position, scope} of watch.confirmed)
        core = afterPlayback(core, item, position, {scope});
    }
    const reconciled = owner.progress.reconcileResume(core, denied);
    const libraries = extractLibraries(reconciled);
    const retained = new Set(libraries.map(library => 'latest:' + library.id));
    const next = mergeRows(reconciled, previous.filter(row => retained.has(row.key)));
    replace(next);
    return { previous, next, libraries };
  }

  async function load(owner: EmbyWebClient, onReady?: CoreReady) {
    const id = ++reads.full;
    const watch = reads.watching = {confirmed:[]};
    const current = () => id === reads.full;
    reads.incomplete = true;
    requestWatching(null);
    setLoading(true);
    try {
      const catalog = await loadHomeCatalog(owner);
      if (!current()) return;
      const { previous, next, libraries } = commitCore(owner, catalog, watch, true);
      setLoading(false);
      onReady?.(previous, next);

      const extra = await loadLibraryLatestCatalog(owner, libraries, current);
      if (!current()) return;
      const supplementalRows = resolveSupplementalRows(libraries, extra, latest.current.filter(isSupplementalRow));
      replace(mergeRows(latest.current.filter(row => !isSupplementalRow(row)), supplementalRows));
      supplemental.current = latest.current;
      reads.incomplete = !!extra.failedRowKeys.length;
    } finally {
      if (current()) setLoading(false);
    }
  }

  function invalidateWatching() {
    reads.watching = {confirmed:reads.watching?.confirmed ?? []};
    requestWatching(reads.watching);
  }

  function applyPosition(item: MediaItem, position: number, source: 'stop' | 'confirmed' | 'manual') {
    const scope = source === 'manual' ? 'item' : 'series';
    if (source !== 'confirmed') invalidateWatching();
    // Pending native stops are already reconciled by PlaybackProgress.
    if (source !== 'stop') reads.watching?.confirmed.push({item, position, scope});
    replace(afterPlayback(latest.current, item, position, {scope}));
  }

  async function refreshWatching(owner: EmbyWebClient) {
    if (!watchingRequest || watchingRequest !== reads.watching) return;
    requestWatching(null);
    const catalog = await loadWatchingCatalog(owner);
    if (watchingRequest === reads.watching) commitCore(owner, catalog, watchingRequest, false);
  }

  const offline = reads.errors.size === coreRowOrder.length && [...reads.errors.values()].every(cause => cause === 'network');
  const failure = offline ? bilingual('无法连接媒体库', 'Cannot connect to the library') : describeCatalogFailures(reads.errors);
  return { rows, latest, supplemental, offline, failure, loading,
    needsReload: () => reads.incomplete || !!reads.watching || reads.errors.size > 0,
    invalidate, load, watchingRequest, invalidateWatching, applyPosition, refreshWatching };
}

function mergeRows(
  primaryRows: readonly HomeRow[],
  appendedRows: readonly HomeRow[],
): HomeRow[] {
  const seenKeys = new Set<string>();
  const result: HomeRow[] = [];

  for (const row of [...primaryRows, ...appendedRows]) {
    const key = row.key.trim();
    if (!key || row.items.length === 0 || seenKeys.has(key)) {
      continue;
    }

    seenKeys.add(key);
    result.push(row);
  }

  return result;
}

function isSupplementalRow(row: HomeRow): boolean {
  return row.key.startsWith('latest:');
}

export function extractLibraries(rows: readonly HomeRow[]): LibraryView[] {
  const seenIds = new Set<string>();
  const libraries: LibraryView[] = [];

  for (const row of rows) {
    if (row.kind !== 'libraries') {
      continue;
    }

    for (const item of row.items) {
      if (!('collectionType' in item)) {
        continue;
      }

      const id = item.id.trim();
      if (!id || seenIds.has(id)) {
        continue;
      }

      seenIds.add(id);
      libraries.push({ ...item, id });
    }
  }

  return libraries;
}

function resolveSupplementalRows(
  libraries: readonly LibraryView[],
  catalog: LibraryLatestCatalog,
  previousRows: readonly HomeRow[],
): HomeRow[] {
  const nextRowsByKey = new Map(catalog.rows.map((row) => [row.key.trim(), row]));
  const previousRowsByKey = new Map(
    previousRows.map((row) => [row.key.trim(), row]),
  );
  const failedRowKeys = new Set(catalog.failedRowKeys.map((key) => key.trim()));
  const result: HomeRow[] = [];

  for (const library of libraries) {
    const key = `latest:${library.id}`;
    const nextRow = nextRowsByKey.get(key);
    if (nextRow) {
      result.push(nextRow);
      continue;
    }

    if (failedRowKeys.has(key)) {
      const previousRow = previousRowsByKey.get(key);
      if (previousRow) {
        result.push(previousRow);
      }
    }
  }

  return result;
}

function describeCatalogFailures(errors: ReadonlyMap<HomeRowKind, ReadError>): string {
  if (!errors.size) return '';
  const causes = [...errors.values()];
  if (causes.includes('parental')) return bilingual('家长控制限制了访问。', 'Access restricted by parental controls.');
  if (causes.includes('denied')) return t('服务器拒绝访问，请检查账户权限。');
  return t('部分首页内容暂时无法加载。');
}
