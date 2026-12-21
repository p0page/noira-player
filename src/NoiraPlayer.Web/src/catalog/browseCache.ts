import type { ItemPage, MediaItem } from '../types';
import { accessDenied } from '../embyError';
import { afterPlayback, type HomeRow } from './homeCatalog';

export interface LibrarySnapshot {
  items: MediaItem[];
  nextStart: number;
  exhausted: boolean;
}

const freshFor = 5 * 60_000;
const maxLibraries = 6;
const maxLibraryItems = 500;

// One instance per signed-in client, never shared by accounts or persisted.
// Cache data only: hidden pages must not register duplicate focus scopes.
export class BrowseCache {
  private favorites?: { items: MediaItem[]; time: number };
  private loading?: Promise<MediaItem[]>;
  private libraries = new Map<string, { snapshot: LibrarySnapshot; time: number }>();
  private pages = new Map<string, Promise<ItemPage>>();
  private stops = new Map<string, {
    item: MediaItem; position: number; expires: number; revision: number;
    timers: ReturnType<typeof setTimeout>[]; server?: number;
  }>();
  private revision = 0;

  private key(item: MediaItem) {
    return JSON.stringify([item.id, item.mediaSourceId || '']);
  }

  private forget(key: string) {
    const stop = this.stops.get(key);
    if (!stop) return;
    this.stops.delete(key);
    stop.timers.forEach(clearTimeout);
    this.patchLists(stop.item.id, item => this.withRecentStop(item));
  }

  clearStops() {
    for (const key of [...this.stops.keys()]) this.forget(key);
  }

  // Old hosts have neither a playback id nor an authoritative version.
  recordStop(item: MediaItem, position: number, correlated = false) {
    if (!Number.isSafeInteger(position) || position < 0) return;
    const key = this.key(item);
    const safe = (url?: string) => url?.startsWith('https://art.noira.local/') ? url : undefined;
    const { id, name, type, mediaSourceId, runtimeTicks, seriesId, seriesName, indexNumber,
      parentIndexNumber, productionYear } = item;
    const summary: MediaItem = { id, name, type, mediaSourceId, runtimeTicks, seriesId, seriesName,
      indexNumber, parentIndexNumber, productionYear, artwork: Object.fromEntries(
        Object.entries(item.artwork).filter(([, url]) => safe(url))) };
    const prior = this.stops.get(key);
    const server = prior ? prior.server : item.resumeBase ? item.resumeBase.ticks : item.startPositionTicks;
    this.forget(key);
    const revision = ++this.revision;
    this.stops.set(key, { item:summary, position, server, revision, timers:[],
      expires: Date.now() + (correlated ? 120_000 : 30_000) });
    if (this.stops.size > 24) this.forget(this.stops.keys().next().value!);
    this.patchLists(item.id, card => this.withRecentStop(card));
    return revision;
  }

  // A read started for an earlier stop can never acknowledge a later rewind.
  monitor(item: MediaItem, revision: number, read: () => Promise<MediaItem> | undefined,
    refresh: (position: number) => void) {
    const key = this.key(item);
    const stop = this.stops.get(key);
    if (!stop || stop.revision !== revision) return;
    const current = () => this.stops.get(key) === stop;
    const finish = (position: number) => {
      if (!current()) return;
      this.forget(key);
      this.patchLists(item.id, card => this.key(card) === key
        ? { ...card, startPositionTicks:position, resumeBase:undefined } : card);
      refresh(position);
    };
    let pending = false;
    const check = async () => {
      if (!current() || pending || stop.expires <= Date.now()) return;
      pending = true;
      try {
        const card = await read();
        if (!current() || !card || this.key(card) !== key || stop.expires <= Date.now()) return;
        const raw = card.resumeBase ? card.resumeBase.ticks : card.startPositionTicks;
        if (raw != null && Number.isSafeInteger(raw) && raw >= 0) {
          stop.server = raw;
          if (stop.position === 0 ? raw === 0 : raw > 0 && Math.abs(raw - stop.position) <= 20_000_000)
            finish(raw);
        } else if (stop.position === 0 && card.played) finish(0);
      } catch (cause) {
        if (accessDenied(cause)) finish(0);
      } finally { pending = false; }
    };
    const delay = stop.expires - Date.now();
    if (delay > 30_000) for (const ms of [5_000, 30_000]) stop.timers.push(setTimeout(check, ms));
    stop.timers.push(setTimeout(() => finish(stop.server ?? 0), Math.max(0, delay)));
  }

  reconcileResume(rows: HomeRow[], denied: boolean) {
    if (denied) {
      this.clearStops();
      return rows;
    }
    const recent = this.pendingStops();
    for (const [i, stop] of recent.entries()) {
      if (recent.slice(i + 1).some(later => later.item.id === stop.item.id ||
        (stop.item.seriesId && later.item.seriesId === stop.item.seriesId))) continue;
      const cards = rows.find(row => row.kind === 'resume')?.items ?? [];
      if (cards.some(e => 'type' in e && e.id === stop.item.id && e.mediaSourceId &&
        stop.item.mediaSourceId && e.mediaSourceId !== stop.item.mediaSourceId)) continue;
      const previous = recent.slice(0, i).filter(e => stop.item.seriesId && e.item.seriesId === stop.item.seriesId);
      rows = afterPlayback(rows, stop.item, stop.position, previous.map(e => e.item.id));
    }
    return rows;
  }

  lastPartialEpisode(episodes: MediaItem[]) {
    for (const stop of this.pendingStops().reverse()) {
      const match = episodes.find(e => e.id === stop.item.id);
      if (match) return stop.position > 0 ? match : undefined;
    }
  }

  hasNewerStop(item: MediaItem, revision: number) {
    return this.pendingStops().some(stop => stop.revision > revision &&
      (stop.item.id === item.id || (item.seriesId && item.seriesId === stop.item.seriesId)));
  }

  private pendingStops() {
    const now = Date.now();
    for (const [key,stop] of this.stops) if (stop.expires <= now) this.forget(key);
    return [...this.stops.values()];
  }

  resolvePosition(item: MediaItem, source = item.mediaSourceId) {
    const different = !!source && !!item.mediaSourceId && source !== item.mediaSourceId;
    // Emby UserData is item-wide. Keep the server position across versions;
    // a pending local stop may override only the version that produced it.
    const server = item.resumeBase ? item.resumeBase.ticks : item.startPositionTicks;
    const resolved = this.withRecentStop(different
      ? { ...item, mediaSourceId:source, startPositionTicks:server, resumeBase:undefined } : item);
    const ticks = resolved.startPositionTicks;
    return ticks && Number.isSafeInteger(ticks) && ticks > 0 &&
      (!item.runtimeTicks || ticks < item.runtimeTicks) ? ticks : 0;
  }

  withRecentStop(item: MediaItem): MediaItem {
    const source = item.mediaSourceId || (item.versions?.length === 1 ? item.versions[0].id : undefined);
    const base = item.resumeBase;
    const server = base ? base.ticks : item.startPositionTicks;
    const clean = base ? { ...item, resumeBase:undefined,
      startPositionTicks:base.source === source ? server : undefined } : item;
    if (!source && (item.versions?.length ?? 0) > 1) return clean;
    const key = this.key({ ...item, mediaSourceId:source });
    const stop = this.stops.get(key);
    if (!stop || stop.expires <= Date.now()) return clean;
    return { ...item, startPositionTicks:stop.position, resumeBase:{ ticks:server, source } };
  }

  private patchLists(id: string, patch: (item: MediaItem) => MediaItem) {
    const apply = (items: MediaItem[]) => items.map(item => item.id === id ? patch(item) : item);
    for (const { snapshot } of this.libraries.values()) snapshot.items = apply(snapshot.items);
    if (this.favorites) this.favorites.items = apply(this.favorites.items);
  }

  get favoriteItems() { return this.favorites?.items; }

  private clearFavorites() {
    this.loading = undefined;
    this.favorites = undefined;
  }

  get favoritesFresh() {
    return !!this.favorites && Date.now() - this.favorites.time < freshFor;
  }

  loadFavorites(fetch: () => Promise<readonly MediaItem[]>) {
    if (!this.loading) {
      const request = fetch().then(items => {
        const snapshot = [...items];
        if (this.loading === request) this.favorites = { items: snapshot, time: Date.now() };
        return snapshot;
      }).catch(cause => {
        if (accessDenied(cause) && this.loading === request) this.clearFavorites();
        throw cause;
      }).finally(() => {
        if (this.loading === request) this.loading = undefined;
      });
      this.loading = request;
    }
    return this.loading;
  }

  library(key: string) {
    const saved = this.libraries.get(key);
    return saved && Date.now() - saved.time < freshFor ? saved.snapshot : undefined;
  }

  saveLibrary(key: string, value: LibrarySnapshot) {
    if (value.items.length > maxLibraryItems) return;
    const saved = this.libraries.get(key);
    const time = saved && Date.now() - saved.time < freshFor ? saved.time : Date.now();
    this.libraries.delete(key);
    this.libraries.set(key, { snapshot: { ...value }, time });
    if (this.libraries.size > maxLibraries) this.libraries.delete(this.libraries.keys().next().value!);
  }

  page(key: string, start: number, fetch: () => Promise<ItemPage>) {
    const id = JSON.stringify([key, start]);
    const pending = this.pages.get(id);
    if (pending) return pending;
    const request = fetch().catch(cause => {
      if (accessDenied(cause)) this.libraries.delete(key);
      throw cause;
    }).finally(() => this.pages.delete(id));
    this.pages.set(id, request);
    return request;
  }

  update(itemId: string, patch: Partial<MediaItem>) {
    if (patch.played !== undefined) {
      patch = { ...patch, resumeBase:undefined };
      for (const [key,stop] of this.stops) if (stop.item.id === itemId) this.forget(key);
    }
    const apply = (items: MediaItem[]) => items.map(item => item.id === itemId ? { ...item, ...patch } : item);
    for (const { snapshot } of this.libraries.values()) snapshot.items = apply(snapshot.items);
    if (patch.favorite !== undefined) {
      // Membership and sort order belong to Emby. Ignore older in-flight results.
      this.clearFavorites();
    } else if (this.favorites) this.favorites.items = apply(this.favorites.items);
  }
}
