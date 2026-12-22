import { usePageKey } from '../navigation/pageBoundary';
import { t } from '../i18n';
import { PointerShortcut } from '../focus/PointerShortcut';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { FocusScope } from '../focus/FocusScope';
import { useFocusNavigationPolicy } from '../focus/FocusProvider';
import { resumeSeries, type HomeRow } from '../catalog/homeCatalog';
import type { FocusTarget } from '../navigation/routes';
import type { LibraryView, MediaItem } from '../types';
import {
  isLibraryView,
  MediaCard,
  type MediaCardItem,
  type MediaCardVariant,
} from './MediaCard';

export interface MediaRowProps {
  defaultFocus?: boolean;
  disabled?: boolean;
  showResumeInfo?: boolean;
  onOpenLibrary: (library: LibraryView, origin: FocusTarget) => void;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
  onResume?: (item: MediaItem, origin: FocusTarget) => void;
  restoreFocusKey?: string;
  restoreRequestId?: number | string;
  row: HomeRow;
  rowIndex: number;
}

export const initialHomeArtworkPriorityCount = 6;

interface CardEntry {
  focusKey: string;
  item: MediaCardItem;
}

export function MediaRow({
  defaultFocus = false,
  disabled,
  showResumeInfo,
  onOpenLibrary,
  onOpenMedia,
  onResume,
  restoreFocusKey,
  restoreRequestId,
  row,
  rowIndex,
}: MediaRowProps) {
  const entries = createCardEntries(row);
  const policy = useFocusNavigationPolicy();
  const memoryKey = usePageKey(getHomeRowScopeKey(row.key));
  const [expanded, setExpanded] = useState(() => row.kind === 'resume'
    ? restoreFocusKey ?? policy.resolve(memoryKey, entries.map(e => e.focusKey))
    : undefined);
  if (entries.length === 0) {
    return null;
  }

  const orderedKeys = entries.map(({ focusKey }) => focusKey);
  const scopeKey = getHomeRowScopeKey(row.key);
  const headingId = `home-row-title:${encodeFocusSegment(row.key)}`;
  const expandedKey = expanded && orderedKeys.includes(expanded) ? expanded : orderedKeys[0];
  const current = orderedKeys.indexOf(expandedKey);
  const title = ({
    'Continue Watching': t('继续观看'), 'Next Up': t('接着看'), 'My Media': t('媒体库'), Latest: t('最近添加'),
  } as Record<string, string>)[row.title] ?? row.title.replace(/^Latest in /, t('最近添加 · '));

  return (
    <FocusScope
      className="media-row"
      defaultFocusKey={defaultFocus ? orderedKeys[0] : undefined}
      orderedKeys={orderedKeys}
      onMemberFocus={row.kind === 'resume' ? setExpanded : undefined}
      restoreFocusKey={restoreFocusKey}
      restoreRequestId={restoreRequestId}
      scopeKey={scopeKey}
    >
      <section aria-labelledby={headingId} data-row-key={row.key} data-kind={row.kind}>
        <div className="media-row__heading" data-focus-heading>
          <h2 id={headingId}>{title}</h2>
          {row.kind === 'resume' && entries.length > 1 && <>
            <span className="media-row__position"><b>{String(current + 1).padStart(2, '0')}</b> / {String(entries.length).padStart(2, '0')}</span>
            {(['previous', 'next'] as const).map(action => (
              <PointerShortcut key={action} action={action} ownerKey={expandedKey}
                label={action === 'previous' ? t('上一部') : t('下一部')}>
                {action === 'previous' ? <ChevronLeft /> : <ChevronRight />}
              </PointerShortcut>
            ))}
          </>}
          {onResume && <span className="media-row__details-hint">
            <kbd>X</kbd> {t('详情')}
          </span>}
        </div>
        <div className="media-row__track" data-focus-track
          data-focus-collapsed-ratio={row.kind === 'resume' ? 2 / 3 : undefined}>
          {entries.map(({ focusKey, item }, itemIndex) => (
            <MediaCard
              key={focusKey}
              preloadWide={row.kind === 'resume' && Math.abs(itemIndex - current) === 1}
              artworkPriority={
                rowIndex === 0 && itemIndex < initialHomeArtworkPriorityCount
                  ? 'initial-viewport'
                  : 'deferred'
              }
              disabled={disabled}
              showResumeInfo={showResumeInfo}
              focusKey={focusKey}
              item={item}
              onResume={onResume && !isLibraryView(item)
                ? () => onResume(item, { focusKey, scopeKey }) : undefined}
              onSelect={() => {
                const origin = { focusKey, scopeKey };
                if (isLibraryView(item)) {
                  onOpenLibrary(item, origin);
                } else {
                  onOpenMedia(item, origin);
                }
              }}
              variant={row.kind === 'resume'
                ? focusKey === expandedKey ? 'wide' : 'poster'
                : resolveVariant(row)}
            />
          ))}
        </div>
      </section>
    </FocusScope>
  );
}

export function getHomeRowScopeKey(rowKey: string): string {
  return `home-row:${encodeFocusSegment(rowKey)}`;
}

export function firstHomeTarget(row?: HomeRow): FocusTarget | null {
  const first = row?.items[0] && cardEntry(row, row.items[0]);
  return row && first ? { scopeKey: getHomeRowScopeKey(row.key), focusKey: first.focusKey } : null;
}

function createCardEntries(row: HomeRow): CardEntry[] {
  return row.items.map(item => cardEntry(row, item));
}

function cardEntry(row: HomeRow, item: MediaCardItem): CardEntry {
  const itemKind = isLibraryView(item) ? 'library' : 'media';
  const series = row.kind === 'resume' ? resumeSeries(item) : undefined;

  return {
    focusKey: [
      'home-card',
      encodeFocusSegment(row.key),
      itemKind,
      series ? 'series:' + encodeFocusSegment(series) : encodeFocusSegment(item.id),
    ].join(':'),
    item,
  };
}

export function normalizeHomeRow(row: HomeRow): HomeRow | null {
  const key = row.key.trim();
  if (!key) {
    return null;
  }

  const seenItems = new Set<string>();
  const items: MediaCardItem[] = [];
  for (const item of row.items) {
    const id = item.id.trim();
    const itemKind = isLibraryView(item) ? 'library' : 'media';
    const series = row.kind === 'resume' ? resumeSeries(item) : undefined;
    const identity = series ? 'series:' + series : `${itemKind}:${id}`;
    if (!id || seenItems.has(identity)) {
      continue;
    }

    seenItems.add(identity);
    items.push({ ...item, id });
  }

  return { ...row, key, items };
}

function resolveVariant(row: HomeRow): MediaCardVariant {
  return row.kind === 'latest' ? 'poster' : 'wide';
}

function encodeFocusSegment(value: string): string {
  return encodeURIComponent(value.trim() || 'anonymous');
}
