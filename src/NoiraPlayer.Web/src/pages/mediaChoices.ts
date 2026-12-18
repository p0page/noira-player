import type { MediaItem, MediaTrack, MediaVersion } from '../types';

export interface TrackSelection {
  sourceId?: string;
  audio?: number;
  subtitle?: number;
}

export function resolveSelection(item: MediaItem, selection: TrackSelection) {
  const versions = item.versions ?? [];
  const source = versions.find(v => v.id === (selection.sourceId ?? item.mediaSourceId)) ?? versions[0];
  const audio = source?.tracks.filter(track => track.kind === 'Audio') ?? [];
  const subtitles = source?.tracks.filter(track => track.kind === 'Subtitle') ?? [];
  const local = source && selection.sourceId === source.id ? selection : {};
  const selectedAudio = audio.find(t => t.index === (local.audio ?? source?.defaultAudio))
    ?? audio.find(t => t.isDefault) ?? audio[0];
  const selectedSubtitle = subtitles.find(t => t.index === (local.subtitle ?? source?.defaultSubtitle));
  const runtime = source?.runtimeTicks || item.runtimeTicks;

  function playback(ticks = item.startPositionTicks) {
    if (!source && ticks === (item.startPositionTicks ?? 0)) return item;
    return {
      ...item,
      mediaSourceId: source?.id ?? item.mediaSourceId,
      runtimeTicks: runtime,
      startPositionTicks: ticks ?? 0,
      audioStreamIndex: selectedAudio?.index,
      subtitleStreamIndex: selectedSubtitle?.index ?? (subtitles.length ? -1 : undefined),
    };
  }
  return { source, audio, subtitles, selectedAudio, selectedSubtitle, runtime, playback };
}

export function joinFacts(...parts: (string | undefined | false)[]) {
  return parts.filter(Boolean).join(' · ');
}

const languages: Record<string, string> = {
  chi: '中文', zho: '中文', zh: '中文', chs: '简体中文', cht: '繁体中文',
  eng: '英语', en: '英语', jpn: '日语', ja: '日语', kor: '韩语', ko: '韩语',
  fre: '法语', fra: '法语', spa: '西班牙语', deu: '德语', ger: '德语',
};

export function describeTrack(track: MediaTrack) {
  const code = track.language?.toLowerCase();
  const language = code && code !== 'und' ? languages[code] ?? track.language : undefined;
  const format = joinFacts(track.external && '外挂', track.codec?.toUpperCase(),
    track.channels ? `${track.channels} 声道` : undefined);
  const title = language || track.title || `轨道 ${track.index}`;
  const detail = track.title !== title && track.title ? track.title : format;
  return { title, detail };
}

export function describeVersion(source: MediaVersion, index: number) {
  const video = source.tracks.find(track => track.kind === 'Video');
  const dimensions = video?.height ? `${video.height}p` : undefined;
  const title = source.name || dimensions || `版本 ${index + 1}`;
  const detail = joinFacts(dimensions && !title.includes(dimensions) && dimensions,
    video?.codec?.toUpperCase(), source.container?.toUpperCase(),
    source.size ? `${(source.size / 1e9).toFixed(1)} GB` : undefined);
  return { title, detail };
}

export function minutes(ticks: number) {
  return Math.round(ticks / 600_000_000);
}

export function timestamp(ticks: number) {
  const seconds = Math.floor(ticks / 10_000_000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
}