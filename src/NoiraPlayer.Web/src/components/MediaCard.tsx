import { t, bilingual } from '../i18n';
import { ImageOff, Info, Play } from 'lucide-react';
import { useState } from 'react';
import type { LibraryView, MediaItem } from '../types';
import { Focusable } from '../focus/Focusable';
import { episodeCaption, playbackTitle } from '../episodes';

export type MediaCardItem = MediaItem | LibraryView;
export type MediaCardVariant = 'poster' | 'wide';
export type ArtworkPriority = 'deferred' | 'initial-viewport';
export const initialGridArtworkPriorityCount = 10;

export interface MediaCardProps {
  artworkPriority: ArtworkPriority;
  disabled?: boolean;
  showResumeInfo?: boolean;
  focusKey: string;
  item: MediaCardItem;
  onResume?: () => void;
  onSelect: () => void;
  variant: MediaCardVariant;
}

export function MediaCard({
  artworkPriority,
  disabled,
  showResumeInfo = true,
  focusKey,
  item,
  onResume,
  onSelect,
  variant,
}: MediaCardProps) {
  const images = artworkCandidates(item, variant);
  const episode = !isLibraryView(item) && item.type === 'Episode' ? item : undefined;
  const title = episode?.seriesName || item.name;
  const label = episode ? playbackTitle(episode) : title;
  const caption = !isLibraryView(item) && !item.seriesName && item.genres?.length
    ? [item.productionYear, item.genres.slice(0, variant === 'wide' ? 2 : 1).join(' / ')].filter(Boolean)
        .join(variant === 'wide' ? '　·　' : ' · ')
    : formatMetadata(item);
  const remaining = !isLibraryView(item) && item.runtimeTicks && item.startPositionTicks
    ? Math.ceil((item.runtimeTicks - item.startPositionTicks) / 600_000_000) : 0;
  const progress = isLibraryView(item) ? null : resolveProgress(item);

  const visual = (
    <span className="media-card__visual" data-focus-bounds>
      <span className="media-card__artwork" data-media-artwork data-focus-bounds>
        {images.length ? (
          <ArtworkImage
            key={JSON.stringify([variant, ...images])}
            candidates={images}
            portrait={variant === 'poster'}
            priority={artworkPriority}
          />
        ) : (
          <ArtworkFallback />
        )}
        {progress !== null ? (
          <span
            className="media-card__progress"
            role="progressbar"
            aria-label={bilingual(`${label} 的播放进度`, `${label} progress`)}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={progress}
          >
            <span style={{ width: `${progress}%` }} />
          </span>
        ) : null}
      </span>
      <span className="media-card__copy" data-focus-bounds data-focus-expanded-width={variant === 'wide' || undefined}>
        <span className="media-card__title">{title}</span>
        <span className="media-card__metadata">{episode?.seriesName ? episodeCaption(episode) : caption}</span>
        {remaining > 0 && <span className="media-card__remaining">
          {variant === 'wide' && <span className="resume-meter" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>}
          {bilingual(`剩余 ${remaining} 分钟`, `${remaining} min left`)}
        </span>}
        {onResume && (
          <span className="resume-actions">
            <span className="orbit-action resume-action" aria-hidden="true">
              <span className="play-orbit"><Play fill="currentColor" /></span>
              {t('继续播放')}
            </span>
            {showResumeInfo && variant === 'wide' && (
              <span data-pointer-details className="resume-info" title={t('查看详情 (I)')} aria-hidden="true"><Info /></span>
            )}
          </span>
        )}
      </span>
    </span>
  );

  return (
    <Focusable
      aria-keyshortcuts={onResume ? 'I' : undefined}
      aria-label={onResume
        ? bilingual(`继续播放 ${label}`, `Resume ${label}`)
        : bilingual(`打开 ${label}`, `Open ${label}`)}
      className="media-card"
      data-card-variant={variant}
      data-item-id={item.id}
      disabled={disabled}
      focusKey={focusKey}
      onSelect={onResume ?? onSelect}
      onDetails={onResume ? onSelect : undefined}
    >
      {visual}
    </Focusable>
  );
}

// Primary can be a 16:9 episode still. Keep it invisible until the browser
// decodes its intrinsic dimensions, including when focus changes the slot.
export function ArtworkImage({ candidates, portrait = false, priority }: {
  candidates: string[];
  portrait?: boolean;
  priority: ArtworkPriority;
}) {
  const [index, setIndex] = useState(0);
  const url = candidates[index];
  if (!url) return <ArtworkFallback />;
  return (
    <img
      key={url}
      src={url}
      alt=""
      fetchPriority={priority === 'initial-viewport' ? 'high' : 'auto'}
      loading={priority === 'initial-viewport' ? 'eager' : 'lazy'}
      onLoad={({ currentTarget: image }) => {
        const aspect = image.naturalWidth / image.naturalHeight;
        const isPoster = aspect >= .53 && aspect <= .82;
        if (portrait && !isPoster) setIndex(index + 1);
        else image.dataset.shape = isPoster ? 'poster' : 'wide';
      }}
      onError={() => setIndex(index + 1)}
    />
  );
}

function ArtworkFallback() {
  return (
    <span className="media-card__fallback" aria-hidden="true">
      <ImageOff size={28} strokeWidth={1.7} />
    </span>
  );
}

export function isLibraryView(item: MediaCardItem): item is LibraryView {
  return 'collectionType' in item;
}

export function artworkCandidates(item: MediaCardItem, variant: MediaCardVariant): string[] {
  if (isLibraryView(item)) return item.imageUrl ? [item.imageUrl] : [];
  const { primary, backdrop, thumb, banner, seriesPoster, seasonPoster } = item.artwork;
  const posters = [seriesPoster, seasonPoster, primary, item.imageUrl];
  const urls = variant === 'wide' ? [backdrop, thumb, primary, banner, ...posters] : posters;
  return [...new Set(urls.filter((url): url is string => !!url?.trim()))];
}

function formatMetadata(item: MediaCardItem): string {
  if (isLibraryView(item)) {
    return t('媒体库');
  }

  const metadata: string[] = [];
  if (item.seriesName?.trim()) {
    metadata.push(item.seriesName.trim());
  }

  const episode = formatEpisode(item.parentIndexNumber, item.indexNumber);
  if (episode) {
    metadata.push(episode);
  }

  if (item.productionYear !== undefined) {
    metadata.push(String(item.productionYear));
  }

  if (metadata.length === 0) {
    const types: Record<string, string> = { Movie: t('电影'), Episode: t('单集'), Series: t('剧集'), Video: t('视频') };
    metadata.push(types[item.type] ?? item.type);
  }

  return metadata.join(' · ');
}

function formatEpisode(
  seasonNumber: number | undefined,
  episodeNumber: number | undefined,
): string | null {
  if (seasonNumber !== undefined && episodeNumber !== undefined) {
    return `S${seasonNumber} E${episodeNumber}`;
  }

  if (episodeNumber !== undefined) {
    return `Episode ${episodeNumber}`;
  }

  return null;
}

function resolveProgress(item: MediaItem): number | null {
  const position = item.startPositionTicks ?? 0;
  const runtime = item.runtimeTicks ?? 0;
  if (!Number.isFinite(position) || !Number.isFinite(runtime) || position <= 0 || runtime <= 0) {
    return null;
  }

  return Math.round(Math.min(100, Math.max(0, (position / runtime) * 100)));
}
