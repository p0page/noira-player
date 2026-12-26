type Priority = 'high' | 'auto' | 'low';
export type DecodedArt = { image: HTMLImageElement; expires: number };
type Result = DecodedArt | 'missing' | 'transient';

export const hostArtwork = 'https://art.noira.local/';
const maxBytes = 16 * 1024 * 1024;
const maxEntries = 64;
const freshFor = 300_000;
const maxReturnBytes = 48 * 1024 * 1024;
const maxReturnSlots = 36;

// Compressed bytes are shared by URL. Hand off detached images separately:
// a node has exactly one owner, even for two cards showing the same movie.
export class ArtworkCache {
  constructor(private readonly scope?: string) {}

  private readonly returns = new Map<string, DecodedArt>();
  private readonly pending = new Map<string, Promise<Blob | 'missing' | 'transient'>>();
  private readonly ready = new Map<string, { blob: Blob | 'missing'; expires: number }>();
  private readonly controller = new AbortController();
  private bytes = 0;

  dispose() {
    this.controller.abort();
    this.pending.clear();
    this.trim();
  }

  // Drop reusable images, not the current page's nodes or pending loads.
  trim() {
    this.ready.clear();
    this.returns.clear();
    this.bytes = 0;
  }

  retain(key: string, art: DecodedArt) {
    if (this.controller.signal.aborted || art.image.parentNode) return;
    const size = ({ image }: DecodedArt) => image.naturalWidth * image.naturalHeight * 4;
    if (size(art) > maxReturnBytes) return;
    this.returns.delete(key);
    this.returns.set(key, art);
    let bytes = 0;
    for (const entry of this.returns.values()) bytes += size(entry);
    for (const [oldest, entry] of this.returns) {
      if (this.returns.size <= maxReturnSlots && bytes <= maxReturnBytes) break;
      bytes -= size(entry);
      this.returns.delete(oldest);
    }
  }

  take(key: string) {
    const art = this.returns.get(key);
    this.returns.delete(key);
    // A recently expired image can bridge a refresh, never renew its TTL.
    if (art && art.expires + freshFor > Date.now()) return art;
  }

  private remove(url: string) {
    const entry = this.ready.get(url);
    if (entry && entry.blob !== 'missing') this.bytes -= entry.blob.size;
    this.ready.delete(url);
  }

  private get(url: string, priority: Priority) {
    const cached = this.ready.get(url);
    if (cached && cached.expires > Date.now()) {
      this.ready.delete(url);
      this.ready.set(url, cached);
      return Promise.resolve(cached.blob);
    }
    this.remove(url);
    const pending = this.pending.get(url);
    if (pending) return pending;
    const request = this.download(url, priority).then(blob => {
      this.pending.delete(url);
      if (blob !== 'transient' && !this.controller.signal.aborted) {
        this.ready.set(url, { blob, expires: Date.now() + (blob === 'missing' ? 30000 : freshFor) });
        if (blob !== 'missing') this.bytes += blob.size;
        while (this.ready.size > maxEntries || this.bytes > maxBytes)
          this.remove(this.ready.keys().next().value!);
      }
      return blob;
    });
    this.pending.set(url, request);
    return request;
  }

  private async download(url: string, priority: Priority): Promise<Blob | 'missing' | 'transient'> {
    const { signal } = this.controller;
    for (const delay of [0, 250, 900]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (signal.aborted) break;
      try {
        const response = await fetch(url, { signal, credentials: 'omit', priority });
        if (response.status === 404 || response.status === 410) return 'missing';
        if (response.ok) return await response.blob();
        if (response.status < 500 && ![408, 429].includes(response.status)) break;
      } catch { /* Network failure: retry without changing candidate. */ }
    }
    return 'transient';
  }

  async resolve(urls: string[], portrait: boolean, priority: Priority = 'auto'): Promise<Result> {
    let expires = Infinity;
    for (const candidate of urls) {
      // Cards can outlive a sign-in. Only the current client's cache attaches
      // the session scope, and only to local Emby image paths.
      const url = this.scope && candidate.startsWith(hostArtwork + 'Items/')
        ? hostArtwork + this.scope + '/' + candidate.slice(hostArtwork.length) : candidate;
      const blob = await this.get(url, priority);
      // Fallback art must not prolong the negative cache of a preferred URL.
      expires = Math.min(expires, this.ready.get(url)?.expires ?? Date.now());
      if (blob === 'missing') continue;
      if (blob === 'transient' || this.controller.signal.aborted) return 'transient';
      const image = new Image();
      image.alt = '';
      const src = URL.createObjectURL(blob);
      try {
        image.src = src;
        await image.decode();
      } catch {
        this.remove(url);
        return 'transient';
      } finally {
        URL.revokeObjectURL(src);
      }
      if (this.controller.signal.aborted) return 'transient';
      const aspect = image.naturalWidth / image.naturalHeight;
      const shape = aspect >= .53 && aspect <= .82 ? 'poster' : 'wide';
      if (portrait && shape !== 'poster') continue;
      image.dataset.shape = shape;
      image.dataset.artPath = new URL(url, document.baseURI).pathname;
      return { image, expires };
    }
    return 'missing';
  }
}
