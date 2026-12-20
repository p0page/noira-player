import { t, bilingual } from '../i18n';
import type { MediaItem, MediaTrack, MediaVersion } from '../types';

export interface TrackSelection {
  sourceId?: string;
  audio?: number;
  subtitle?: number;
}

function supportedSubtitle(track: MediaTrack) {
  return track.kind === 'Subtitle' && (!track.external ||
    (track.isText ?? /^(srt|subrip|ass|ssa|webvtt|vtt)$/i.test(track.codec ?? '')));
}

// Preview the same ordering as SubtitleSelection.Choose in the native player.
function languageMatch(track: MediaTrack, language: string) {
  const code = track.language?.trim().toLowerCase() ?? '';
  const primary = (s: string) => s.toLowerCase().split(/[-_]/)[0];
  const aliases: Record<string, string> = {
    eng: 'en', jpn: 'ja', kor: 'ko', fra: 'fr', fre: 'fr', ger: 'de', deu: 'de',
    spa: 'es', rus: 'ru', por: 'pt',
  };
  if (primary(language) !== 'zh') return Number((aliases[primary(code)] ?? primary(code)) === primary(language));
  const description = code + ' ' + (track.title ?? '');
  const simplified = /\b(chs|hans|gb2312|simplified)\b|简体|简中|简英|中简/i.test(description) || /[-_](cn|sg|hans)\b/.test(code);
  const traditional = /\b(cht|hant|big5|traditional)\b|繁体|繁體|繁中|繁英|中繁/i.test(description) || /[-_](tw|hk|mo|hant)\b/.test(code);
  if (/\b(hant|tw|hk|mo)\b/i.test(language) ? traditional : simplified) return 3;
  if (simplified || traditional) return 1;
  return /^(zh|chi|zho|cmn)$/.test(primary(code)) || /中文|中英|英中|汉语|漢語|\bchinese\b/i.test(description) ? 2 : 0;
}

export function resolveSelection(item: MediaItem, selection: TrackSelection,
  language = globalThis.document?.documentElement.lang || 'zh-CN') {
  const versions = item.versions ?? [];
  const source = versions.find(v => v.id === (selection.sourceId ?? item.mediaSourceId)) ?? versions[0];
  const audio = source?.tracks.filter(track => track.kind === 'Audio') ?? [];
  const subtitles = source?.tracks.filter(supportedSubtitle) ?? [];
  const local = source && selection.sourceId === source.id ? selection : {};
  const selectedAudio = audio.find(t => t.index === (local.audio ?? source?.defaultAudio))
    ?? audio.find(t => t.isDefault) ?? audio[0];
  const rank = (t: MediaTrack) => {
    const match = languageMatch(t, language);
    return Number(match > 0) * 32 + Number(!t.isForced) * 16 + match * 4 +
      Number(t.index === source?.defaultSubtitle) * 2 + Number(!!t.isDefault);
  };
  const manualSubtitle = subtitles.find(t => t.index === local.subtitle);
  const selectedSubtitle = selection.subtitle === -1 ? undefined :
    manualSubtitle ?? [...subtitles].sort((a, b) => rank(b) - rank(a))[0];
  const runtime = source?.runtimeTicks || item.runtimeTicks;

  function playback(ticks = item.startPositionTicks) {
    if (!source && ticks === (item.startPositionTicks ?? 0)) return item;
    return {
      ...item,
      mediaSourceId: source?.id ?? item.mediaSourceId,
      runtimeTicks: runtime,
      startPositionTicks: ticks ?? 0,
      audioStreamIndex: selectedAudio?.index,
      // Only pin manual choices. PlaybackInfo may contain tracks absent from item details.
      subtitleStreamIndex: selection.subtitle === -1 ? -1 : manualSubtitle?.index,
    };
  }
  return { source, audio, subtitles, selectedAudio, selectedSubtitle, runtime, playback };
}

export function joinFacts(...parts: (string | undefined | false)[]) {
  return parts.filter(Boolean).join(' · ');
}

function languages(): Record<string, string> { return {
  chi: t('中文'), zho: t('中文'), zh: t('中文'), chs: t('简体中文'), cht: t('繁体中文'),
  eng: t('英语'), en: t('英语'), jpn: t('日语'), ja: t('日语'), kor: t('韩语'), ko: t('韩语'),
  fre: t('法语'), fra: t('法语'), spa: t('西班牙语'), deu: t('德语'), ger: t('德语'),
}; }

export function describeTrack(track: MediaTrack) {
  const code = track.language?.toLowerCase();
  const language = code && code !== 'und' ? languages()[code] ?? track.language : undefined;
  const format = joinFacts(track.external && t('外挂'), track.codec?.toUpperCase(),
    track.channels ? bilingual(`${track.channels} 声道`, `${track.channels} channels`) : undefined);
  const title = language || track.title || bilingual(`轨道 ${track.index}`, `Track ${track.index}`);
  const detail = track.title !== title && track.title ? track.title : format;
  return { title, detail };
}

export function describeVersion(source: MediaVersion, index: number) {
  const video = source.tracks.find(track => track.kind === 'Video');
  const dimensions = video?.height ? `${video.height}p` : undefined;
  const title = source.name || dimensions || bilingual(`版本 ${index + 1}`, `Version ${index + 1}`);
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
