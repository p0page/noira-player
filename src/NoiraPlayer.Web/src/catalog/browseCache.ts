import type { ItemPage, MediaItem } from '../types';
import { accessDenied } from '../embyError';

export interface LibrarySnapshot {
  items: MediaItem[];
  nextStart: number;
  exhausted: boolean;
}

const freshFor = 5 * 60_000;
const maxLibraries = 6;
const maxLibraryItems = 500;

// One instance per signed-in client, never shared by accounts or persisted.
// Data lifetime is independent of page residency. Replacing an items array
// also invalidates a parked grid's snapshot; do not patch arrays in place.
export class BrowseCache {
  private favorites?: { items: MediaItem[]; time: number };
  private loading?: Promise<MediaItem[]>;
  private libraries = new Map<string, { snapshot: LibrarySnapshot; time: number }>();
  private pages = new Map<string, Promise<ItemPage>>();

  patchLists(id: string, patch: (item: MediaItem) => MediaItem) {
    const apply = (items: MediaItem[]) => items.some(item => item.id === id)
      ? items.map(item => item.id === id ? patch(item) : item) : items;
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
    this.patchLists(itemId, item => ({ ...item, ...patch }));
    if (patch.favorite !== undefined) {
      // Membership and sort order belong to Emby. Ignore older in-flight results.
      this.clearFavorites();
    }
  }
}
