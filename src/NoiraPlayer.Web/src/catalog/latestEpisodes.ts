interface EpisodeNumber {
  ParentIndexNumber?: number;
  IndexNumber?: number;
  IndexNumberEnd?: number;
}

export interface EpisodeUpdates {
  count: number;
  seasons: { season: number; ranges: { start: number; end: number }[] }[];
}

// Merge overlapping multi-episode files and alternative versions without
// expanding arbitrary server-provided intervals into individual entries.
export function episodeUpdates(episodes: readonly EpisodeNumber[]): EpisodeUpdates | undefined {
  const groups = new Map<number, { start: number; end: number }[]>();
  for (const { ParentIndexNumber: season, IndexNumber: start, IndexNumberEnd } of episodes) {
    if (season == null || !Number.isSafeInteger(season) || season < 0 ||
        start == null || !Number.isSafeInteger(start) || start < 1) continue;
    const end = IndexNumberEnd != null && Number.isSafeInteger(IndexNumberEnd) && IndexNumberEnd >= start
      ? IndexNumberEnd : start;
    const group = groups.get(season) ?? [];
    group.push({ start, end });
    groups.set(season, group);
  }
  if (!groups.size) return;
  let count = 0;
  const seasons = Array.from(groups, ([season, group]) => {
    const merged: typeof group = [];
    for (const range of group.sort((a,b) => a.start - b.start)) {
      const previous = merged.at(-1);
      if (previous && range.start <= previous.end + 1) previous.end = Math.max(previous.end, range.end);
      else merged.push(range);
    }
    for (const { start, end } of merged) count += end - start + 1;
    return { season, ranges: merged };
  }).sort((a,b) => b.season - a.season);
  return { count, seasons };
}
