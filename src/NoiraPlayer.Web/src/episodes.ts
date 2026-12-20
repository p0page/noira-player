import type { EmbyWebClient } from './emby';
import type { MediaItem } from './types';

export function episodeCaption(item: MediaItem) {
  const season = item.parentIndexNumber;
  const episode = item.indexNumber;
  return [
    [season != null && 'S' + season, episode != null && 'E' + episode].filter(Boolean).join(' '),
    item.name !== item.seriesName && item.name,
  ].filter(Boolean).join(' · ');
}

export function playbackTitle(item: MediaItem) {
  return item.type === 'Episode' && item.seriesName
    ? [item.seriesName, episodeCaption(item)].filter(Boolean).join(' · ') : item.name;
}

export function seasonKey(item: MediaItem) {
  return item.seasonId || String(item.parentIndexNumber ?? '?');
}

export function preferredEpisode(episodes: MediaItem[]) {
  return episodes.find(e => !e.played && (e.startPositionTicks ?? 0) > 0 &&
    (!e.runtimeTicks || e.startPositionTicks! < e.runtimeTicks)) ??
    episodes.find(e => !e.played && e.parentIndexNumber !== 0) ??
    episodes.find(e => !e.played) ?? episodes[0];
}

export async function episodeList(client: EmbyWebClient, root: MediaItem, current: () => boolean) {
  const seriesId = root.type === 'Series' ? root.id : root.seriesId;
  const parentId = seriesId || (root.type === 'Season' ? root.id : undefined);
  if (!parentId) return [];
  const seen = new Map<string, MediaItem>();
  for (let start = 0; current();) {
    const page = await client.getItemsPage(parentId, start, 100, { includeItemTypes: 'Episode', episodeIndex: true });
    if (page.startIndex !== start) throw new Error('Unexpected episode offset');
    const previous = seen.size;
    for (const item of page.items) {
      if (item.id && item.type === 'Episode' && (!seriesId || !item.seriesId || item.seriesId === seriesId)) {
        seen.set(item.id, {
          ...item, seriesId: item.seriesId || seriesId,
          seriesName: item.seriesName || (root.type === 'Series' ? root.name : root.seriesName),
        });
      }
    }
    start += page.items.length;
    if (start >= page.totalRecordCount) break;
    if (previous === seen.size) throw new Error('Incomplete episode page');
  }
  if (root.type === 'Episode') seen.set(root.id, root);
  return [...seen.values()].sort((a, b) =>
    (a.parentIndexNumber ?? 1) - (b.parentIndexNumber ?? 1) ||
    (a.indexNumber ?? 0) - (b.indexNumber ?? 0));
}
