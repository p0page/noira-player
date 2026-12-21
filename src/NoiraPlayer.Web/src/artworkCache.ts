type Priority = 'high' | 'auto' | 'low';
export type DecodedArt = { image: HTMLImageElement };
type Result = DecodedArt | 'missing' | 'transient';

const maxBytes = 16 * 1024 * 1024;
const maxEntries = 64;

// Retain compressed blobs, not a whole library of decoded bitmaps. Each
// visible slot owns its own decoded node; overlapping requests share bytes.
export class ArtworkCache {
  private readonly pending = new Map<string, Promise<Blob | 'missing' | 'transient'>>();
  private readonly ready = new Map<string, { blob: Blob | 'missing'; expires: number }>();
  private readonly controller = new AbortController();
  private bytes = 0;

  dispose() {
    this.controller.abort();
    this.pending.clear();
    this.ready.clear();
    this.bytes = 0;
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
        this.ready.set(url, { blob, expires: Date.now() + (blob === 'missing' ? 30000 : 300000) });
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
    for (const url of urls) {
      const blob = await this.get(url, priority);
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
      return { image };
    }
    return 'missing';
  }
}
