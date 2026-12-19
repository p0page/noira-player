import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useRef, useState } from 'react';
import { FocusScope } from '../focus/FocusScope';
import type { HomeRow } from '../catalog/homeCatalog';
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
  onOpenLibrary: (library: LibraryView, origin: FocusTarget) => void;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
  onResume?: (item: MediaItem, origin: FocusTarget) => void;
  preferredFocusKey?: string;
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
  onOpenLibrary,
  onOpenMedia,
  onResume,
  preferredFocusKey,
  restoreFocusKey,
  restoreRequestId,
  row,
  rowIndex,
}: MediaRowProps) {
  const [expanded, setExpanded] = useState<string>();
  const firstVisible = useRef(0);
  const entries = createCardEntries(row);
  if (entries.length === 0) {
    return null;
  }

  const orderedKeys = entries.map(({ focusKey }) => focusKey);
  const scopeKey = getHomeRowScopeKey(row.key);
  const headingId = `home-row-title:${encodeFocusSegment(row.key)}`;
  const expandedKey = expanded && orderedKeys.includes(expanded) ? expanded : orderedKeys[0];
  const current = orderedKeys.indexOf(expandedKey);
  const title = ({
    'Continue Watching': '继续观看', 'Next Up': '接着看', 'My Media': '媒体库', Latest: '最近添加',
  } as Record<string, string>)[row.title] ?? row.title.replace(/^Latest in /, '最近添加 · ');

  return (
    <FocusScope
      className="media-row"
      defaultFocusKey={defaultFocus ? orderedKeys[0] : undefined}
      orderedKeys={onResume ? orderedKeys.flatMap(key => [key, key + ':info']) : orderedKeys}
      preferredFocusKey={preferredFocusKey}
      restoreFocusKey={restoreFocusKey}
      restoreRequestId={restoreRequestId}
      scopeKey={scopeKey}
    >
      <section aria-labelledby={headingId} data-row-key={row.key} data-kind={row.kind}
        onFocusCapture={event => {
          const card = event.target.closest<HTMLElement>('.media-card');
          if (!card) return;
          const index = orderedKeys.indexOf(card.dataset.cardKey ?? card.dataset.focusKey ?? '');
          if (index < 0) return;
          if (row.kind === 'resume') setExpanded(orderedKeys[index]);
          const track = card.parentElement;
          if (!track) return;
          // Native focus scrolling centers offscreen children. Align on a complete
          // poster pitch instead, independent of the expanding card's animation.
          if (track.closest('[data-device="xbox"]') && (row.kind === 'resume' || row.kind === 'latest')) {
            const count = row.kind === 'resume' ? 5 : 9;
            const start = Math.min(index, Math.max(firstVisible.current, index - count + 1));
            firstVisible.current = Math.min(start, Math.max(0, entries.length - count));
            const pitch = row.kind === 'resume'
              ? card.getBoundingClientRect().height * 2 / 3 : card.getBoundingClientRect().width;
            const gap = parseFloat(getComputedStyle(track).columnGap);
            track.scrollLeft = firstVisible.current * (pitch + gap);
          }
        }}
        onTransitionEnd={event => {
          if (event.propertyName === 'flex-basis' && event.target instanceof HTMLElement &&
              event.target.contains(document.activeElement) && !event.target.closest('[data-device="xbox"]')) {
            event.target.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
          }
        }}>
        <div className="media-row__heading">
          <h2 id={headingId}>{title}</h2>
          {row.kind === 'resume' && entries.length > 1 && <>
            <span className="media-row__position"><b>{String(current + 1).padStart(2, '0')}</b> / {String(entries.length).padStart(2, '0')}</span>
            {[-1, 1].map(step => (
              <button key={step} tabIndex={-1} disabled={!orderedKeys[current + step]}
                aria-label={step < 0 ? '上一部' : '下一部'}
                onClick={event => {
                  event.currentTarget.closest('section')?.querySelectorAll<HTMLButtonElement>('button.media-card, .resume-action')[current + step]?.focus();
                }}>
                {step < 0 ? <ChevronLeft /> : <ChevronRight />}
              </button>
            ))}
          </>}
        </div>
        <div className="media-row__track">
          {entries.map(({ focusKey, item }, itemIndex) => (
            <MediaCard
              key={focusKey}
              artworkPriority={
                rowIndex === 0 && itemIndex < initialHomeArtworkPriorityCount
                  ? 'initial-viewport'
                  : 'deferred'
              }
              disabled={disabled}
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
  const first = row && createCardEntries(row)[0];
  return row && first ? { scopeKey: getHomeRowScopeKey(row.key), focusKey: first.focusKey } : null;
}

function createCardEntries(row: HomeRow): CardEntry[] {
  return row.items.map((item) => {
    const itemKind = isLibraryView(item) ? 'library' : 'media';

    return {
      focusKey: [
        'home-card',
        encodeFocusSegment(row.key),
        itemKind,
        encodeFocusSegment(item.id),
      ].join(':'),
      item,
    };
  });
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
    const identity = `${itemKind}:${id}`;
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
