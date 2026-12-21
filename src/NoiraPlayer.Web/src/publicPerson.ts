import type { ItemDto } from './generated/emby.generated';

export interface PublicProfile {
  biography?: string;
  portrait?: string;
  sources: string[];
}

type Providers = ItemDto['ProviderIds'];
type Language = 'zh' | 'en';

function match(ids: Providers) {
  const imdb = ids?.Imdb ?? ids?.IMDb;
  const tmdb = ids?.Tmdb ?? ids?.TMDb;
  if ((imdb && (typeof imdb !== 'string' || !/^nm\d{7,10}$/.test(imdb))) ||
      (tmdb && (typeof tmdb !== 'string' || !/^[1-9]\d{0,9}$/.test(tmdb)))) return '';
  return [imdb && 'wdt:P345 "' + imdb + '"', tmdb && 'wdt:P4985 "' + tmdb + '"'].filter(Boolean).join('; ');
}

const identity = 'NoiraPlayer/1.0 (https://github.com/p0page/noira-player)';
const policy = { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' } as const;
let cooldown = 0;

async function request(url: string, signal: AbortSignal, image = false) {
  const response = await fetch(url, {
    ...policy, signal, headers: image ? {} : { 'Api-User-Agent': identity },
  });
  if (response.status === 429) cooldown = Date.now() + 60_000;
  if (Number(response.headers?.get('content-length')) > (image ? 512 : 128) * 1024) {
    await response.body?.cancel();
    throw new Error('Oversize public resource');
  }
  if (!response.ok) throw new Error('Public metadata unavailable');
  return response;
}

async function article(url: string, entity: string, signal: AbortSignal) {
  const parts = /^https:\/\/(zh|en)\.wikipedia\.org\/wiki\/([^?#]+)$/.exec(url);
  if (!parts) return;
  const title = encodeURIComponent(decodeURIComponent(parts[2]));
  if (!title || title === '.' || title === '..') return;
  const data = await (await request('https://' + parts[1] + '.wikipedia.org/api/rest_v1/page/summary/' + title, signal)).json();
  if (data?.wikibase_item !== entity || data.type !== 'standard' || typeof data.extract !== 'string') return;
  const biography = data.extract.trim();
  if (biography) return { biography, source: 'Wikipedia · CC BY-SA 4.0 · https://creativecommons.org/licenses/by-sa/4.0/\n' + decodeURI(url) };
}

async function photo(url: string, signal: AbortSignal) {
  const file = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/([^?#]+)$/.exec(url);
  if (!file) return;
  const filename = decodeURIComponent(file[1]);
  if (!/^[^|/\\]+\.(jpe?g|png|webp)$/i.test(filename)) return;
  const params = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', origin: '*', prop: 'imageinfo',
    iiprop: 'url|extmetadata', iiurlwidth: '330', titles: 'File:' + filename,
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|Attribution',
  });
  const data = await (await request('https://commons.wikimedia.org/w/api.php?' + params, signal)).json();
  const info = data?.query?.pages?.[0]?.imageinfo?.[0];
  const meta = info?.extmetadata;
  const license = meta?.LicenseShortName?.value;
  const author = String(meta?.Attribution?.value || meta?.Artist?.value || '')
    .replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim();
  if (typeof license !== 'string' || !author || author.length > 500 || !/^(CC BY(-SA)? [1-4]\.0|CC BY(-SA)? 2\.5|CC0|Public domain)$/.test(license)) return;
  const licenseUrl = String(meta.LicenseUrl?.value ?? '').replace(/\/?$/, '/');
  if (license.startsWith('CC BY') && !/^https?:\/\/creativecommons\.org\/licenses\/by(-sa)?\/[\d.]+\/$/.test(licenseUrl)) return;
  const image = new URL(info.thumburl);
  if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//.test(image.href)) return;
  const response = await request(image.origin + image.pathname, signal, true);
  const blob = await response.blob();
  if (!/^image\/(jpeg|png|webp)$/.test(blob.type) || !blob.size || blob.size > 512 * 1024) return;
  const portrait = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
  const source = 'Wikimedia Commons · ' + author + ' · ' + license +
    (license.startsWith('CC BY') ? ' · ' + licenseUrl : '') + '\nhttps://commons.wikimedia.org/wiki/File:' + encodeURIComponent(filename);
  return { portrait, source };
}

async function lookup(filter: string, lang: Language, bio: boolean, face: boolean, signal: AbortSignal): Promise<PublicProfile | undefined> {
  const query = 'SELECT DISTINCT ?p ?zh ?en ?photo WHERE { ?p wdt:P31 wd:Q5; ' + filter +
    '. OPTIONAL { ?zh schema:about ?p; schema:isPartOf <https://zh.wikipedia.org/>. }' +
    ' OPTIONAL { ?en schema:about ?p; schema:isPartOf <https://en.wikipedia.org/>. }' +
    ' OPTIONAL { ?p wdt:P18 ?photo. } } LIMIT 2';
  const data = await (await request('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(query), signal)).json();
  const rows = data?.results?.bindings;
  if (!Array.isArray(rows) || rows.length !== 1) return;
  const row = rows[0];
  const entity = /^https?:\/\/www\.wikidata\.org\/entity\/(Q\d+)$/.exec(row?.p?.value)?.[1];
  if (!entity) return;
  const page = row[lang]?.value ?? row.en?.value ?? row.zh?.value;
  const [text, image] = await Promise.all([
    bio && page ? article(page, entity, signal).catch(() => undefined) : undefined,
    face && row.photo?.value ? photo(row.photo.value, signal).catch(() => undefined) : undefined,
  ]);
  if (text || image) return {
    biography: text?.biography, portrait: image?.portrait,
    sources: [text?.source, image?.source].filter((s): s is string => !!s),
  };
}

// One cache per signed-in client. One lookup at a time, with at most two
// independent Wikimedia requests in flight. Never pass the Emby fetcher here.
export class PersonLookup {
  private cache = new Map<string, { until: number; value: Promise<PublicProfile | undefined> }>();
  private active?: { key: string; controller: AbortController };

  get(ids: Providers, lang: Language, bio: boolean, face: boolean) {
    const filter = match(ids);
    if (!filter || (!bio && !face)) return;
    const key = [filter, lang, bio, face].join('/');
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    if (cooldown > Date.now()) return;
    if (this.active) {
      this.active.controller.abort();
      this.cache.delete(this.active.key);
    }
    const controller = new AbortController();
    this.active = { key, controller };
    const timer = setTimeout(() => controller.abort(), 10000);
    const value = lookup(filter, lang, bio, face, controller.signal)
      .catch(() => undefined).finally(() => {
        clearTimeout(timer);
        if (this.active?.controller === controller) this.active = undefined;
      });
    this.cache.delete(key);
    if (this.cache.size >= 16) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { until: Date.now() + 300_000, value });
    return value;
  }
}
