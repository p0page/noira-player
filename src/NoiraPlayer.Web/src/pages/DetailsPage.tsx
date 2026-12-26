import { t, bilingual } from '../i18n';
import {
  ArrowLeft, AudioLines, Captions, Check, ChevronDown, ChevronRight, Heart, Info,
  ListVideo, Monitor, RotateCcw, Star,
} from 'lucide-react';
import { useCallback, useLayoutEffect, useState } from 'react';
import { type BrowseShellLayer } from '../components/BrowseShell';
import { OrbitAction } from '../components/OrbitAction';
import { artworkCandidates } from '../components/MediaCard';
import { ArtworkImage } from '../components/ArtworkImage';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { restoreProps, useContentFocus } from '../focus/usePageFocus';
import type { FocusRestoreRequest } from '../navigation/focusRequests';
import type { MediaArtwork, MediaItem } from '../types';
import { CastPanel, castKey, CreditPortrait, creditRole, type CastReturn, type PeopleClient } from './CastPanel';
import { DetailsPanel, type PanelEntry } from './DetailsPanel';
import { episodeCaption, seasonKey } from '../episodes';
import {
  describeTrack, describeVersion, joinFacts, minutes, resolveSelection, timestamp,
  type TrackSelection,
} from './mediaChoices';

import type { LocalPlaybackStop } from '../bridge';

export function localPosition(item: MediaItem, stop?: LocalPlaybackStop, source?: string) {
  if (!stop || stop.itemId !== item.id || stop.completed || item.unavailable ||
      !Number.isSafeInteger(stop.positionTicks) || stop.positionTicks <= 0 ||
      (stop.mediaSourceId && stop.mediaSourceId !== (source || item.mediaSourceId)) ||
      (item.lastPlayedAt && item.lastPlayedAt > stop.stoppedAt) ||
      stop.positionTicks === (item.resumeBase ? item.resumeBase.ticks : item.startPositionTicks)) return;
  return stop.positionTicks;
}

export interface DetailsPageProps {
  localStop?: LocalPlaybackStop;
  peopleClient?: PeopleClient;
  initialCast?: CastReturn & { selection: TrackSelection };
  onWork?: (id: string, snapshot: CastReturn & { selection: TrackSelection }, signal: AbortSignal) => Promise<boolean>;
  episodes?: MediaItem[];
  onEpisode?: (item: MediaItem) => void;
  item: MediaItem;
  busy?: boolean;
  restoreRequest?: FocusRestoreRequest | null;
  onPlay: (item: MediaItem, position?: 'explicit' | 'resume') => void;
  resolvePosition?: (item: MediaItem, source?: string) => number;
  onBack?: () => void;
  onUpdate?: (field: 'favorite' | 'played', value: boolean) => Promise<void>;
  onLayerChange?: (layer?: BrowseShellLayer) => void;
}

const detailsActionsScopeKey = 'details-actions';
const detailsPlayFocusKey = 'details-action:play';
const getPanelTitles = () => ( { cast: bilingual('演职人员', 'Cast & crew'), episodes: t('选集'), seasons: t('选择季'), source: t('片源'), audio: t('音轨'), subtitle: t('字幕'), info: t('媒体信息'), chapters: t('章节') });
type Panel = keyof ReturnType<typeof getPanelTitles>;
const actionKey = (key: string) => `details-action:${key}`;

export function getDetailsActionsScopeKey() {
  return detailsActionsScopeKey;
}

export function getDetailsPlayFocusKey() {
  return detailsPlayFocusKey;
}

export function resolveDetailsAtmosphereUrl(artwork: MediaArtwork) {
  return [artwork.backdrop, artwork.thumb, artwork.banner, artwork.primary].find(
    candidate => candidate?.trim(),
  );
}

export function DetailsPage({
  episodes = [], onEpisode, peopleClient, initialCast, onWork,
  item, localStop, busy = false, restoreRequest, onPlay, resolvePosition, onUpdate, onBack, onLayerChange,
}: DetailsPageProps) {
  const panelTitles = getPanelTitles();
  const [selection, setSelection] = useState<TrackSelection>(initialCast?.selection ?? {});
  const [panel, setPanel] = useState<Panel | null>(initialCast ? 'cast' : null);
  const [castReturn, setCastReturn] = useState(initialCast);
  const [castIndex, setCastIndex] = useState(initialCast?.index ?? 0);
  const credits = peopleClient && onWork ? item.credits ?? [] : [];
  const person = credits[castIndex];
  const [portraits, setPortraits] = useState(() => new Map<string, string>());
  const rememberPortrait = useCallback((id: string, url: string) => {
    setPortraits(previous => previous.get(id) === url ? previous : new Map(previous).set(id, url));
  }, []);
  const [season, setSeason] = useState(seasonKey(item));
  const seasons = [...new Map(episodes.map(e => [seasonKey(e), e])).values()];
  const showEpisodes = item.type === 'Episode' && !!onEpisode && !!episodes.length;
  const panelOrigin = panel === 'seasons' ? 'episodes' : panel;
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const { request, restoreFocus } = useContentFocus(restoreRequest);

  const { source, audio, subtitles, selectedAudio, selectedSubtitle, runtime, playback } =
    resolveSelection(item, selection);
  const versions = item.versions ?? [];
  const position = resolvePosition?.(item, source?.id) ?? item.startPositionTicks ?? 0;
  const local = localPosition(item, localStop, source?.id);
  const resume = position > 0 && (!runtime || position < runtime);
  const atmosphere = resolveDetailsAtmosphereUrl(item.artwork);
  const images = artworkCandidates(item, 'wide');
  const metadata = [
    item.productionYear, item.type === 'Movie' ? t('电影') : item.type === 'Episode' ? t('单集') : item.type,
    runtime && runtime > 0 ? formatRuntime(runtime) : undefined,
    item.genres?.slice(0, 3).join(' / '), item.officialRating,
  ].filter(Boolean);

  const options = [
    source && { key: 'source' as const, Icon: Monitor, ...describeVersion(source, versions.indexOf(source)) },
    selectedAudio && { key: 'audio' as const, Icon: AudioLines, ...describeTrack(selectedAudio) },
    subtitles.length > 0 && {
      key: 'subtitle' as const, Icon: Captions,
      ...(selectedSubtitle ? describeTrack(selectedSubtitle) : { title: bilingual('关闭', 'Off'), detail: bilingual(`${subtitles.length} 条字幕`, `${subtitles.length} subtitles`) }),
    },
  ].filter(option => !!option);
  const hasChapters = !!item.chapters?.length && !item.unavailable;
  const keys = [
    'play', ...(local ? ['local'] : []), ...(showEpisodes ? ['episodes'] : []), ...(resume ? ['restart'] : []), ...(onUpdate ? ['favorite', 'played'] : []),
    ...(hasChapters ? ['chapters'] : []), ...options.map(option => option.key), 'info',
    ...(onBack ? ['back'] : []),
  ].map(actionKey).concat(credits.map((_, index) => castKey(index)));

  useLayoutEffect(() => {
    if (!panelOrigin || panelOrigin === 'cast') return;
    onLayerChange?.({
      returnTarget: { scopeKey: detailsActionsScopeKey, focusKey: actionKey(panelOrigin) },
      onClose: () => setPanel(null),
    });
    return () => onLayerChange?.(undefined);
  }, [panelOrigin, onLayerChange]);

  function close() {
    if (!panelOrigin) return;
    setPanel(null);
    restoreFocus({ scopeKey: detailsActionsScopeKey, focusKey: panelOrigin === 'cast' ? castKey(castIndex) : actionKey(panelOrigin) });
  }

  async function update(field: 'favorite' | 'played') {
    if (!onUpdate || saving) return;
    setFailure('');
    setSaving(true);
    try {
      await onUpdate(field, !item[field]);
    } catch {
      setFailure(t('未能保存到 Emby，请重试。'));
    } finally {
      setSaving(false);
    }
  }

  function entries(): PanelEntry[] {
    switch (panel) {
      case 'seasons':
        return seasons.map((e, index) => ({
          title: e.parentIndexNumber === 0 ? t('特别篇') : bilingual(`第 ${e.parentIndexNumber ?? index + 1} 季`, `Season ${e.parentIndexNumber ?? index + 1}`),
          selected: seasonKey(e) === season,
          keepOpen: true,
          choose: () => { setSeason(seasonKey(e)); setPanel('episodes'); },
        }));
      case 'episodes': {
        const rows = episodes.filter(e => seasonKey(e) === season);
        return [
          ...(seasons.length > 1 ? [{ title: t('切换季'), keepOpen: true, choose: () => setPanel('seasons') }] : []),
          ...rows.map(e => ({
            title: episodeCaption(e) || e.name,
            detail: joinFacts(e.played ? t('已看') : (e.startPositionTicks ?? 0) > 0 ? t('继续播放') : '',
              e.runtimeTicks ? formatRuntime(e.runtimeTicks) : undefined),
            selected: e.id === item.id,
            choose: () => onEpisode?.(e),
          })),
        ];
      }
      case 'source':
        return versions.map((version, index) => ({
          ...describeVersion(version, index), sourceId: version.id, selected: version.id === source?.id,
          choose: () => { if (source !== version) setSelection({ sourceId: version.id, subtitle: selection.subtitle === -1 ? -1 : undefined }); },
        }));
      case 'audio':
        return audio.map(track => ({
          ...describeTrack(track), selected: selectedAudio === track,
          choose: () => setSelection({ ...selection, sourceId: source?.id, audio: track.index }),
        }));
      case 'subtitle':
        return [
          { title: bilingual('关闭', 'Off'), selected: !selectedSubtitle,
            choose: () => setSelection({ ...selection, sourceId: source?.id, subtitle: -1 }) },
          ...subtitles.map(track => ({
            ...describeTrack(track), selected: selectedSubtitle === track,
            choose: () => setSelection({ ...selection, sourceId: source?.id, subtitle: track.index }),
          })),
        ];
      case 'chapters':
        return (item.chapters ?? []).map((chapter, i) => ({
          title: chapter.name || bilingual(`第 ${i + 1} 章`, `Chapter ${i + 1}`), detail: timestamp(chapter.ticks),
          choose: () => onPlay(playback(chapter.ticks), 'explicit'),
        }));
      default: return [];
    }
  }

  return (
    <main className="details-page" aria-busy={busy || undefined}>
      <div aria-hidden="true" className="details-page__atmosphere"
        data-has-artwork={!!atmosphere} data-testid="details-atmosphere"
      >
        {!!images.length && <ArtworkImage key={item.id} candidates={images} priority="initial-viewport" />}
      </div>
      <div className="details-layout" inert={!!panel}>
        <section className="details-page__content" aria-labelledby="details-title">
          {item.originalTitle && item.originalTitle !== item.name &&
            <div className="details-original">{item.originalTitle}</div>}
          <h1 id="details-title">{item.seriesName || item.name}</h1>
          {item.seriesName && <div className="details-original">{episodeCaption(item)}</div>}
          <div className="details-page__metadata" aria-label={t('媒体概况')}>
            {metadata.map((fact, index) => <span key={index}>{fact}</span>)}
            {item.communityRating != null && <span><Star fill="currentColor" />{item.communityRating}</span>}
          </div>
          {item.overview?.trim() && <p className="details-page__overview">{item.overview.trim()}</p>}
          {!!item.directors?.length && <div className="details-credit"><span>{t('导演')}</span>{item.directors.join('、')}</div>}
          {!credits.length && !!item.cast?.length && <div className="details-credit"><span>{t('主演')}</span>{item.cast.slice(0, 4).join('、')}</div>}
          {resume && !!runtime && <div className="details-progress">
            <progress value={position} max={runtime} />
            {bilingual(`已看 ${minutes(position)} 分钟　/　剩余 ${minutes(runtime - position)} 分钟`, `${minutes(position)} min watched · ${minutes(runtime - position)} min left`)}
          </div>}
          <FocusScope scopeKey={detailsActionsScopeKey} orderedKeys={keys}
            defaultFocusKey={panel ? undefined : detailsPlayFocusKey} {...restoreProps(detailsActionsScopeKey, request)}>
            <div className="details-page__actions">
              <OrbitAction className="details-page__play" focusKey={detailsPlayFocusKey} data-source-id={source?.id}
                disabled={busy || item.unavailable} onSelect={() => onPlay(playback(resume ? position : 0))}>
                {item.unavailable ? t('暂无片源') : resume ? t('继续播放') : t('播放')}
              </OrbitAction>
              {local && <Focusable focusKey={actionKey('local')} disabled={busy}
                onSelect={() => onPlay(playback(local), localStop?.mediaSourceId ? 'resume' : 'explicit')}>
                {bilingual('从本机 ' + minutes(local) + ' 分钟继续', 'Resume locally at ' + minutes(local) + ' min')}
              </Focusable>}
              {showEpisodes && <Focusable focusKey={actionKey('episodes')} aria-haspopup="dialog"
                onSelect={() => { setSeason(seasonKey(item)); setPanel('episodes'); }}>
                <ListVideo />{t('选集')}
              </Focusable>}
              {resume && <Focusable className="details-restart" focusKey={actionKey('restart')} aria-label={t('从头播放')}
                disabled={busy || item.unavailable} onSelect={() => onPlay(playback(0), 'explicit')}><RotateCcw /></Focusable>}
              {onUpdate && <>
                <Focusable focusKey={actionKey('favorite')} onSelect={() => void update('favorite')}
                  aria-pressed={!!item.favorite} aria-disabled={saving}>
                  <Heart fill={item.favorite ? 'currentColor' : 'none'} />{item.favorite ? t('已收藏') : t('收藏')}
                </Focusable>
                <Focusable focusKey={actionKey('played')} onSelect={() => void update('played')}
                  aria-pressed={!!item.played} aria-disabled={saving}>
                  <Check />{item.played ? t('标记未看') : t('标记已看')}
                </Focusable>
              </>}
              {hasChapters && <Focusable focusKey={actionKey('chapters')} onSelect={() => setPanel('chapters')}>
                <ListVideo />{t('章节')}
              </Focusable>}
            </div>
            {failure && <p role="alert">{failure}</p>}
            <div className="details-options">
              {options.map(({ key, Icon, title, detail }) => (
                <Focusable key={key} focusKey={actionKey(key)} aria-haspopup="dialog" onSelect={() => setPanel(key)}>
                  <small><Icon />{panelTitles[key]}{key === 'source' && versions.length > 1 && <b>{versions.length}</b>}</small>
                  <strong>{title}</strong><span>{detail}</span><ChevronDown />
                </Focusable>
              ))}
              <Focusable focusKey={actionKey('info')} className="details-info" onSelect={() => setPanel('info')}>
                <Info />{t('媒体信息')}<ChevronRight />
              </Focusable>
            </div>
            {!!credits.length && <section className="cast-row" aria-labelledby="cast-title">
              <h2 id="cast-title" data-focus-heading>{panelTitles.cast}</h2>
              <div className="cast-track" data-focus-track>
                {credits.map((credit, index) => (
                  <Focusable key={castKey(index)} focusKey={castKey(index)} aria-haspopup="dialog"
                    onSelect={() => { setCastIndex(index); setCastReturn(undefined); setPanel('cast'); }}>
                    <CreditPortrait person={credit.portrait || !credit.id ? credit : { ...credit, portrait: portraits.get(credit.id) }} />
                    <span className="cast-name">{credit.name}</span>
                    <small>{creditRole(credit)}</small>
                  </Focusable>
                ))}
              </div>
            </section>}
            {onBack && <Focusable focusKey={actionKey('back')} className="details-back" aria-label={t('返回')}
              onSelect={onBack}><ArrowLeft /></Focusable>}
          </FocusScope>
        </section>
      </div>
      {panel === 'cast' && person && peopleClient && onWork && <CastPanel onPortrait={rememberPortrait} index={castIndex} person={person}
        item={item} client={peopleClient} initial={castReturn} close={close} onLayerChange={onLayerChange}
        onWork={(id, snapshot, signal) => onWork(id, { ...snapshot, selection }, signal)} />}
      {panel && panel !== 'cast' && <DetailsPanel key={panel} title={panelTitles[panel]} entries={entries()} close={close}>
        {panel === 'info' && <>
          <h3>{item.name}</h3>
          <p>{metadata.join(' · ')}</p>
          {source && <>
            <h3>{describeVersion(source, versions.indexOf(source)).title}</h3>
            <p>{joinFacts(describeVersion(source, versions.indexOf(source)).detail,
              source.bitrate ? `${(source.bitrate / 1e6).toFixed(1)} Mbps` : undefined)}</p>
            {source.tracks.map(track => <p key={track.index}>
              {{ Video: t('视频'), Audio: t('音轨'), Subtitle: t('字幕') }[track.kind]} #{track.index}　　
              {joinFacts(track.title || track.language, track.codec?.toUpperCase(),
                !!track.width && !!track.height && `${track.width} × ${track.height}`, track.external && t('外挂'))}
            </p>)}
          </>}
          <p>{item.overview}</p>
          {!!item.cast?.length && <p>{t('主演')}　{item.cast.join('、')}</p>}
        </>}
      </DetailsPanel>}
    </main>
  );
}

function formatRuntime(ticks: number) {
  const total = minutes(ticks);
  return [total >= 60 && bilingual(`${Math.floor(total / 60)} 小时`, `${Math.floor(total / 60)} hr`), total % 60 > 0 && bilingual(`${total % 60} 分钟`, `${total % 60} min`)]
    .filter(Boolean).join(' ') || t('不足 1 分钟');
}
