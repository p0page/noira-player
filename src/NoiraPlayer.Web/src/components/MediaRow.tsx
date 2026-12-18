import { useState } from 'react';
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
  preferredFocusKey,
  restoreFocusKey,
  restoreRequestId,
  row,
  rowIndex,
}: MediaRowProps) {
  const [expanded, setExpanded] = useState<string>();
  const entries = createCardEntries(row);
  if (entries.length === 0) {
    return null;
  }

  const orderedKeys = entries.map(({ focusKey }) => focusKey);
  const scopeKey = getHomeRowScopeKey(row.key);
  const headingId = `home-row-title:${encodeFocusSegment(row.key)}`;
  const expandedKey = expanded && orderedKeys.includes(expanded) ? expanded : orderedKeys[0];
  const title = ({
    'Continue Watching': '继续观看', 'Next Up': '接着看', 'My Media': '媒体库', Latest: '最近添加',
  } as Record<string, string>)[row.title] ?? row.title.replace(/^Latest in /, '最近添加 · ');

  return (
    <FocusScope
      className="media-row"
      defaultFocusKey={defaultFocus ? orderedKeys[0] : undefined}
      orderedKeys={orderedKeys}
      preferredFocusKey={preferredFocusKey}
      restoreFocusKey={restoreFocusKey}
      restoreRequestId={restoreRequestId}
      scopeKey={scopeKey}
    >
      <section aria-labelledby={headingId} data-row-key={row.key} data-kind={row.kind}
        onTransitionEnd={event => {
          if (event.propertyName === 'flex-basis' && event.target instanceof HTMLElement &&
              event.target === document.activeElement) {
            event.target.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
          }
        }}
        onFocusCapture={event => {
          if (row.kind !== 'resume') return;
          const card = event.target;
          setExpanded(card.dataset.focusKey);
          // The expanded tile can be wider than the poster that received focus.
          requestAnimationFrame(() => {
            if (document.activeElement === card) card.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
          });
        }}>
        <h2 id={headingId}>{title}</h2>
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
