import type { MediaItem } from '../types';
import type { HostPlaybackReportEvent } from '../bridge';
import { accessDenied, EmbyRequestError } from '../embyError';
import { afterPlayback, type HomeRow } from './homeCatalog';

type Outcome = HostPlaybackReportEvent['outcome'];
// Native FinishAsync waits up to 6500 ms. Allow its receipt to reach the WebView
// before treating a matching (possibly still unwatched) position as confirmation.
const reportWindowMs = 7_000;
interface Stop {
  item: MediaItem;
  position: number;
  revision: number;
  playbackId?: string;
  outcome?: Outcome;
  stoppedAt: number;
  legacyUntil?: number;
  timers: ReturnType<typeof setTimeout>[];
  check?: () => Promise<void>;
  deferred?: boolean;
  nextCheck?: number;
  refresh?: (position: number) => void;
}

// Scoped to a single client. Only this owner reconciles server facts with local stops.
// Page residency and cache eviction do not set the lifetime of a trusted position.
export class PlaybackProgress {
  private readonly stops = new Map<string, Stop>();
  private revision = 0;
  private launch?: { id: string; outcome?: Outcome };

  constructor(private readonly patchLists: (id: string, patch: (item: MediaItem) => MediaItem) => void = () => {}) {}

  begin(id: string) {
    this.launch = { id };
  }

  report({playbackId, outcome}: HostPlaybackReportEvent) {
    if (this.launch?.id === playbackId) {
      this.launch.outcome = outcome;
      return false;
    }
    const stop = [...this.stops.values()].find(s => s.playbackId === playbackId);
    if (!stop || stop.outcome) return false;
    stop.outcome = outcome;
    if (outcome === 'denied') this.deny(stop);
    else if (stop.deferred) void stop.check?.();
    // A successful stop POST can follow the return event and the first read.
    // Only a new acknowledgement for a still-current stop can change Next Up.
    return outcome === 'accepted' && !this.hasNewerStop(stop.item, stop.revision);
  }

  private deny(stop: Stop) {
    this.forget(stop.item.id);
    if (!this.hasNewerStop(stop.item,stop.revision)) stop.refresh?.(0);
  }

  clearItem(id: string) {
    this.forget(id);
  }

  // Missed while a tab was hidden or a player was active. No background polling.
  recheckVisible(ids: ReadonlySet<string>) {
    for (const stop of this.stops.values())
      if (ids.has(stop.item.id) && (stop.deferred || (stop.nextCheck != null && Date.now() >= stop.nextCheck)))
        void stop.check?.();
  }

  private forget(key: string) {
    const stop = this.stops.get(key);
    if (!stop) return;
    this.stops.delete(key);
    stop.timers.forEach(clearTimeout);
    this.patchLists(stop.item.id, item => this.withRecentStop(item));
  }

  clearStops() {
    this.launch = undefined;
    this.clearHistory();
  }

  private clearHistory() {
    for (const key of [...this.stops.keys()]) this.forget(key);
  }

  // A stop belongs to the movie or episode, not to the file used for playback.
  recordStop(item: MediaItem, position: number, correlated = false, playbackId?: string) {
    if (!Number.isSafeInteger(position) || position < 0) return;
    const key = item.id;
    const safe = (url?: string) => url?.startsWith('https://art.noira.local/') ? url : undefined;
    const { id, name, type, mediaSourceId, runtimeTicks, seriesId, seriesName, indexNumber,
      parentIndexNumber, productionYear } = item;
    const summary: MediaItem = { id, name, type, mediaSourceId, runtimeTicks, seriesId, seriesName,
      indexNumber, parentIndexNumber, productionYear, artwork: Object.fromEntries(
        Object.entries(item.artwork).filter(([, url]) => safe(url))) };
    const outcome = playbackId && this.launch?.id === playbackId ? this.launch.outcome : undefined;
    this.launch = undefined;
    this.forget(key);
    if (outcome === 'denied') return;
    const revision = ++this.revision;
    this.stops.set(key, { item:summary, position, revision, timers:[], playbackId, outcome,
      stoppedAt:Date.now(), legacyUntil:correlated ? undefined : Date.now() + 30_000 });
    if (this.stops.size > 24) this.forget(this.stops.keys().next().value!);
    this.patchLists(item.id, card => this.withRecentStop(card));
    return revision;
  }

  monitor(item: MediaItem, revision: number, read: () => Promise<MediaItem> | undefined,
    refresh: (position: number) => void) {
    const key = item.id;
    const stop = this.stops.get(key);
    if (!stop || stop.revision !== revision) return;
    const current = () => this.stops.get(key) === stop;
    stop.refresh = refresh;
    const finish = (position: number) => {
      if (!current()) return;
      // Preserve prior episode IDs for stale resume rows until the newer stop is confirmed.
      if (item.seriesId) {
        for (const [other, earlier] of this.stops)
          if (earlier.revision < revision && earlier.item.seriesId === item.seriesId &&
              earlier.item.id !== item.id) this.forget(other);
      }
      this.forget(key);
      this.patchLists(item.id, card => card.id === key
        ? { ...card, startPositionTicks:position, resumeBase:undefined } : card);
      refresh(position);
    };
    if (stop.legacyUntil != null) {
      stop.timers.push(setTimeout(() => finish((item.resumeBase ? item.resumeBase.ticks : item.startPositionTicks) ?? 0), 30_000));
      return;
    }
    let pending = false;
    stop.check = async () => {
      if (!current() || pending || this.hasNewerStop(item, revision)) return;
      pending = true;
      stop.deferred = false;
      stop.nextCheck = Date.now() + 120_000;
      try {
        const request = read();
        if (!request) { stop.deferred = true; return; }
        const card = await request;
        if (!current() || this.hasNewerStop(item, revision) || card.id !== key) return;
        // Never acknowledge our own projected UI value as if it came from Emby.
        const raw = card.resumeBase ? card.resumeBase.ticks : card.startPositionTicks;
        // A delayed stop POST can itself change LastPlayedDate. Wait past the
        // report deadline and never treat the old launch value alone as a new action.
        const prior = item.resumeBase ? item.resumeBase.ticks : item.startPositionTicks;
        const later = raw !== prior && card.lastPlayedAt != null && card.lastPlayedAt > stop.stoppedAt + reportWindowMs &&
          card.lastPlayedAt <= Date.now() && card.lastPlayedAt > (item.lastPlayedAt ?? 0);
        if (raw != null && Number.isSafeInteger(raw) && raw >= 0 &&
            (later || (stop.position === 0 ? raw === 0 : raw > 0 && Math.abs(raw - stop.position) <= 20_000_000)))
          finish(raw);
        else if (raw == null && card.played && (stop.position === 0 || later)) finish(0);
      } catch (cause) {
        if (current() && (accessDenied(cause) || (cause instanceof EmbyRequestError && cause.status === 401)))
          this.deny(stop);
      } finally {
        pending = false;
      }
    };
    const first = stop.playbackId && !stop.outcome ? reportWindowMs : 5_000;
    for (const ms of [first, 30_000, 120_000]) stop.timers.push(setTimeout(stop.check, ms));
  }

  reconcileResume(rows: HomeRow[], denied: boolean) {
    if (denied) {
      // This read owns the history, never an independent, later native launch.
      this.clearHistory();
      return rows;
    }
    const recent = this.pendingStops();
    for (const [i, stop] of recent.entries()) {
      if (recent.slice(i + 1).some(later => later.item.id === stop.item.id ||
        (stop.item.seriesId && later.item.seriesId === stop.item.seriesId))) continue;
      const previous = recent.slice(0, i).filter(e => stop.item.seriesId && e.item.seriesId === stop.item.seriesId);
      rows = afterPlayback(rows, stop.item, stop.position, { priorStops:previous.map(e => e.item.id) });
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
    for (const [key,stop] of this.stops) if (stop.legacyUntil != null && stop.legacyUntil <= now) this.forget(key);
    return [...this.stops.values()];
  }

  resolvePosition(item: MediaItem, source = item.mediaSourceId) {
    const ticks = this.withRecentStop(item).startPositionTicks;
    if (!ticks || !Number.isSafeInteger(ticks) || ticks < 0) return 0;
    // A shorter cut limits only this launch, never the shared stop or a later switch back.
    const runtime = item.versions?.find(v => v.id === source)?.runtimeTicks || item.runtimeTicks;
    if (runtime && Number.isSafeInteger(runtime) && runtime > 0 && ticks >= runtime)
      return Math.max(Math.floor(runtime / 2), runtime - 10_000_000);
    return ticks;
  }

  withRecentStop(item: MediaItem): MediaItem {
    const stop = this.stops.get(item.id);
    if (!stop || (stop.legacyUntil != null && stop.legacyUntil <= Date.now()))
      return item.resumeBase ? { ...item, startPositionTicks:item.resumeBase.ticks, resumeBase:undefined } : item;
    return { ...item, startPositionTicks:stop.position, resumeBase:item.resumeBase ?? { ticks:item.startPositionTicks } };
  }
}
