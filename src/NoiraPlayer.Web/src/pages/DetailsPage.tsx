import {
  ArrowLeft, AudioLines, Captions, Check, ChevronDown, ChevronRight, Heart, Info,
  ListVideo, Monitor, Play, RotateCcw, Star,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { type BrowseShellLayer, useBrowseShellContentRestoreRequest } from '../components/BrowseShell';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { createFocusRestoreRequest, type FocusRestoreRequest } from '../navigation/focusRequests';
import type { MediaArtwork, MediaItem } from '../types';
import { DetailsPanel, type PanelEntry } from './DetailsPanel';
import {
  describeTrack, describeVersion, joinFacts, minutes, resolveSelection, timestamp,
  type TrackSelection,
} from './mediaChoices';

export interface DetailsPageProps {
  item: MediaItem;
  busy?: boolean;
  restoreRequest?: FocusRestoreRequest | null;
  onPlay: (item: MediaItem) => void;
  onBack?: () => void;
  onUpdate?: (field: 'favorite' | 'played', value: boolean) => Promise<void>;
  onLayerChange?: (layer?: BrowseShellLayer) => void;
}

const detailsActionsScopeKey = 'details-actions';
const detailsPlayFocusKey = 'details-action:play';
const panelTitles = { source: '片源', audio: '音轨', subtitle: '字幕', info: '媒体信息', chapters: '章节' };
type Panel = keyof typeof panelTitles;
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
  item, busy = false, restoreRequest, onPlay, onUpdate, onBack, onLayerChange,
}: DetailsPageProps) {
  const [selection, setSelection] = useState<TrackSelection>({});
  const [panel, setPanel] = useState<Panel | null>(null);
  const [failedPoster, setFailedPoster] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const shellRequest = useBrowseShellContentRestoreRequest();
  const [restore, setRestore] = useState(restoreRequest);
  useEffect(() => { if (restoreRequest) setRestore(restoreRequest); }, [restoreRequest]);
  useEffect(() => {
    if (shellRequest?.target.scopeKey === detailsActionsScopeKey) setRestore(shellRequest);
  }, [shellRequest]);
  const target = restore?.target.scopeKey === detailsActionsScopeKey ? restore.target.focusKey : undefined;

  const { source, audio, subtitles, selectedAudio, selectedSubtitle, runtime, playback } =
    resolveSelection(item, selection);
  const versions = item.versions ?? [];
  const position = item.startPositionTicks ?? 0;
  const resume = position > 0 && (!runtime || position < runtime);
  const atmosphere = resolveDetailsAtmosphereUrl(item.artwork);
  const poster = !failedPoster && item.artwork.primary;
  const metadata = [
    item.productionYear, item.type === 'Movie' ? '电影' : item.type === 'Episode' ? '单集' : item.type,
    runtime && runtime > 0 ? formatRuntime(runtime) : undefined,
    item.genres?.slice(0, 3).join(' / '), item.officialRating,
  ].filter(Boolean);

  const options = [
    source && { key: 'source' as const, Icon: Monitor, ...describeVersion(source, versions.indexOf(source)) },
    selectedAudio && { key: 'audio' as const, Icon: AudioLines, ...describeTrack(selectedAudio) },
    subtitles.length > 0 && {
      key: 'subtitle' as const, Icon: Captions,
      ...(selectedSubtitle ? describeTrack(selectedSubtitle) : { title: '关闭', detail: `${subtitles.length} 条字幕` }),
    },
  ].filter(option => !!option);
  const hasChapters = !!item.chapters?.length && !item.unavailable;
  const keys = [
    'play', ...(resume ? ['restart'] : []), ...(onUpdate ? ['favorite', 'played'] : []),
    ...(hasChapters ? ['chapters'] : []), ...options.map(option => option.key), 'info',
    ...(onBack ? ['back'] : []),
  ].map(actionKey);

  useEffect(() => {
    if (!panel) return;
    onLayerChange?.({
      returnTarget: { scopeKey: detailsActionsScopeKey, focusKey: actionKey(panel) },
      onClose: () => setPanel(null),
    });
    return () => onLayerChange?.(undefined);
  }, [panel, onLayerChange]);

  function close() {
    if (!panel) return;
    setPanel(null);
    setRestore(createFocusRestoreRequest({ scopeKey: detailsActionsScopeKey, focusKey: actionKey(panel) }));
  }

  async function update(field: 'favorite' | 'played') {
    if (!onUpdate || saving) return;
    setFailure('');
    setSaving(true);
    try {
      await onUpdate(field, !item[field]);
    } catch {
      setFailure('未能保存到 Emby，请重试。');
    } finally {
      setSaving(false);
    }
  }

  function entries(): PanelEntry[] {
    switch (panel) {
      case 'source':
        return versions.map((version, index) => ({
          ...describeVersion(version, index), selected: version.id === source?.id,
          choose: () => { if (source !== version) setSelection({ sourceId: version.id }); },
        }));
      case 'audio':
        return audio.map(track => ({
          ...describeTrack(track), selected: selectedAudio === track,
          choose: () => setSelection({ ...selection, sourceId: source?.id, audio: track.index }),
        }));
      case 'subtitle':
        return [
          { title: '关闭', selected: !selectedSubtitle,
            choose: () => setSelection({ ...selection, sourceId: source?.id, subtitle: -1 }) },
          ...subtitles.map(track => ({
            ...describeTrack(track), selected: selectedSubtitle === track,
            choose: () => setSelection({ ...selection, sourceId: source?.id, subtitle: track.index }),
          })),
        ];
      case 'chapters':
        return (item.chapters ?? []).map((chapter, i) => ({
          title: chapter.name || `第 ${i + 1} 章`, detail: timestamp(chapter.ticks),
          choose: () => onPlay(playback(chapter.ticks)),
        }));
      default: return [];
    }
  }

  return (
    <main className="details-page" aria-busy={busy || undefined}>
      <div aria-hidden="true" className="details-page__atmosphere"
        data-has-artwork={!!atmosphere} data-testid="details-atmosphere"
        style={atmosphere ? { backgroundImage: `url(${JSON.stringify(atmosphere)})` } : undefined} />
      <div className="details-layout" inert={!!panel}>
        {poster && <img alt="" className="details-poster" src={poster} onError={() => setFailedPoster(true)} />}
        <section className="details-page__content" aria-labelledby="details-title">
          <h1 id="details-title">{item.name}</h1>
          {item.originalTitle && item.originalTitle !== item.name &&
            <div className="details-original">{item.originalTitle}</div>}
          {item.seriesName && <div className="details-original">{joinFacts(item.seriesName,
            item.parentIndexNumber != null && `第 ${item.parentIndexNumber} 季`,
            item.indexNumber != null && `第 ${item.indexNumber} 集`)}</div>}
          <div className="details-page__metadata" aria-label="媒体概况">
            {metadata.map((fact, index) => <span key={index}>{fact}</span>)}
            {item.communityRating != null && <span><Star fill="currentColor" />{item.communityRating}</span>}
          </div>
          {item.overview?.trim() && <p className="details-page__overview">{item.overview.trim()}</p>}
          {!!item.directors?.length && <div className="details-credit"><span>导演</span>{item.directors.join('、')}</div>}
          {!!item.cast?.length && <div className="details-credit"><span>主演</span>{item.cast.slice(0, 4).join('、')}</div>}
          {resume && !!runtime && <div className="details-progress">
            <progress value={position} max={runtime} />
            已看 {minutes(position)} 分钟　/　剩余 {minutes(runtime - position)} 分钟
          </div>}
          <FocusScope scopeKey={detailsActionsScopeKey} orderedKeys={keys}
            defaultFocusKey={detailsPlayFocusKey} restoreFocusKey={target} restoreRequestId={restore?.requestId}
            boundaryDirections={['left', 'right', 'up', 'down']}>
            <div className="details-page__actions">
              <Focusable className="details-page__play" focusKey={detailsPlayFocusKey}
                disabled={busy || item.unavailable} onSelect={() => onPlay(playback(resume ? position : 0))}>
                <Play fill="currentColor" />{item.unavailable ? '暂无片源' : resume ? '继续播放' : '播放'}
              </Focusable>
              {resume && <Focusable className="details-restart" focusKey={actionKey('restart')} aria-label="从头播放"
                disabled={busy || item.unavailable} onSelect={() => onPlay(playback(0))}><RotateCcw /></Focusable>}
              {onUpdate && <>
                <Focusable focusKey={actionKey('favorite')} onSelect={() => void update('favorite')}
                  aria-pressed={!!item.favorite} aria-disabled={saving}>
                  <Heart fill={item.favorite ? 'currentColor' : 'none'} />{item.favorite ? '已收藏' : '收藏'}
                </Focusable>
                <Focusable focusKey={actionKey('played')} onSelect={() => void update('played')}
                  aria-pressed={!!item.played} aria-disabled={saving}>
                  <Check />{item.played ? '标记未看' : '标记已看'}
                </Focusable>
              </>}
              {hasChapters && <Focusable focusKey={actionKey('chapters')} onSelect={() => setPanel('chapters')}>
                <ListVideo />章节
              </Focusable>}
            </div>
            {failure && <p role="alert">{failure}</p>}
            {!!options.length && <div className="details-options">
              {options.map(({ key, Icon, title, detail }) => (
                <Focusable key={key} focusKey={actionKey(key)} aria-haspopup="dialog" onSelect={() => setPanel(key)}>
                  <small><Icon />{panelTitles[key]}{key === 'source' && versions.length > 1 && <b>{versions.length}</b>}</small>
                  <strong>{title}</strong><span>{detail}</span><ChevronDown />
                </Focusable>
              ))}
            </div>}
            <Focusable focusKey={actionKey('info')} className="details-info" onSelect={() => setPanel('info')}>
              <Info />媒体信息<ChevronRight />
            </Focusable>
            {onBack && <Focusable focusKey={actionKey('back')} className="details-back" aria-label="返回"
              onSelect={onBack}><ArrowLeft /></Focusable>}
          </FocusScope>
        </section>
      </div>
      {panel && <DetailsPanel title={panelTitles[panel]} entries={entries()} close={close}>
        {panel === 'info' && <>
          <h3>{item.name}</h3>
          <p>{metadata.join(' · ')}</p>
          {source && <>
            <h3>{describeVersion(source, versions.indexOf(source)).title}</h3>
            <p>{joinFacts(describeVersion(source, versions.indexOf(source)).detail,
              source.bitrate ? `${(source.bitrate / 1e6).toFixed(1)} Mbps` : undefined)}</p>
            {source.tracks.map(track => <p key={track.index}>
              {{ Video: '视频', Audio: '音轨', Subtitle: '字幕' }[track.kind]} #{track.index}　　
              {joinFacts(track.title || track.language, track.codec?.toUpperCase(),
                !!track.width && !!track.height && `${track.width} × ${track.height}`, track.external && '外挂')}
            </p>)}
          </>}
          <p>{item.overview}</p>
          {!!item.cast?.length && <p>主演　{item.cast.join('、')}</p>}
        </>}
      </DetailsPanel>}
    </main>
  );
}

function formatRuntime(ticks: number) {
  const total = minutes(ticks);
  return [total >= 60 && `${Math.floor(total / 60)} 小时`, total % 60 > 0 && `${total % 60} 分钟`]
    .filter(Boolean).join(' ') || '不足 1 分钟';
}
