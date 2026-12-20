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
  private stops = new Map<string, { item: MediaItem; position: number; expires: number }>();

  // Stop reports are queued by the native host. Bridge only the short interval
  // before Emby catches up; never override a different account or item.
  recordStop(item: MediaItem, position: number) {
    this.stops.delete(item.id);
    this.stops.set(item.id, { item, position, expires:Date.now() + 30_000 });
    if (this.stops.size > 24) this.stops.delete(this.stops.keys().next().value!);
    this.update(item.id, { startPositionTicks:position });
  }

  reconcileResume(rows: HomeRow[], denied: boolean) {
    if (denied) {
      this.stops.clear();
      return rows;
    }
    for (const stop of this.pendingStops()) rows = afterPlayback(rows, stop.item, stop.position);
    return rows;
  }

  lastPartialEpisode(episodes: MediaItem[]) {
    for (const stop of this.pendingStops().reverse()) {
      const match = episodes.find(e => e.id === stop.item.id);
      if (match) return stop.position > 0 ? match : undefined;
    }
  }

  private pendingStops() {
    const now = Date.now();
    for (const [key,stop] of this.stops) if (stop.expires <= now) this.stops.delete(key);
    return [...this.stops.values()];
  }

  withRecentStop(item: MediaItem): MediaItem {
    const stop = this.stops.get(item.id);
    if (!stop) return item;
    if (stop.expires <= Date.now()) {
      this.stops.delete(item.id);
      return item;
    }
    return { ...item, startPositionTicks:stop.position };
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
    if (patch.played !== undefined) this.stops.delete(itemId);
    const apply = (items: MediaItem[]) => items.map(item => item.id === itemId ? { ...item, ...patch } : item);
    for (const { snapshot } of this.libraries.values()) snapshot.items = apply(snapshot.items);
    if (patch.favorite !== undefined) {
      // Membership and sort order belong to Emby. Ignore older in-flight results.
      this.clearFavorites();
    } else if (this.favorites) this.favorites.items = apply(this.favorites.items);
  }
}
