import { t, bilingual } from '../i18n';
import { restoreProps, useContentFocus } from '../focus/usePageFocus';
import { useMemo } from 'react';
import { useRailNavigation } from '../focus/useRailNavigation';
import type { HomeRow } from '../catalog/homeCatalog';
import {
  getHomeRowScopeKey,
  MediaRow,
  normalizeHomeRow,
} from '../components/MediaRow';
import type { FocusRestoreRequest } from '../navigation/focusRequests';
import type { FocusTarget } from '../navigation/routes';
import type { LibraryView, MediaItem } from '../types';

export interface HomePageProps {
  busy?: boolean;
  showResumeInfo?: boolean;
  onOpenLibrary: (library: LibraryView, origin: FocusTarget) => void;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
  onOpenEpisodes?: (item: MediaItem, origin: FocusTarget) => void;
  onResume?: (item: MediaItem, origin: FocusTarget) => void;
  restoreRequest?: FocusRestoreRequest | null;
  rows: readonly HomeRow[];
}

export function HomePage({
  busy = false,
  showResumeInfo,
  onOpenLibrary,
  onOpenMedia,
  onOpenEpisodes,
  onResume,
  restoreRequest,
  rows,
}: HomePageProps) {
  const navigation = useRailNavigation();
  const { request: effectiveRestoreRequest } = useContentFocus(restoreRequest);
  const visibleRows = useMemo(() => getVisibleRows(rows), [rows]);

  return (
    <main
      aria-busy={busy || undefined}
      className="home-page"
      {...navigation.rootProps}
    >
        <header className="home-page__header">
          <h1 className="home-page__title">{t('首页')}</h1>
        </header>

        <div className="home-page__rows">
          {visibleRows.map((row, index) => {
            const scopeKey = getHomeRowScopeKey(row.key);
            return (
              <MediaRow
                key={row.key}
                defaultFocus={index === 0}
                onOpenLibrary={onOpenLibrary}
                onOpenMedia={(item, origin) => {
                  if (busy) return;
                  if (row.kind === 'latest' && item.type === 'Series' && onOpenEpisodes) onOpenEpisodes(item, origin);
                  else onOpenMedia(item, origin);
                }}
                showResumeInfo={showResumeInfo}
                onResume={row.kind === 'resume' ? onResume : undefined}
                preferredFocusKey={navigation.preferredRowTargets[scopeKey]}
                {...restoreProps(scopeKey, effectiveRestoreRequest)}
                row={row}
                rowIndex={index}
              />
            );
          })}
        </div>

        {!busy && visibleRows.length === 0 ? (
          <p className="home-page__empty" role="status">
            {bilingual('暂无可用媒体。', 'No media available.')}
          </p>
        ) : null}
    </main>
  );
}

function getVisibleRows(rows: readonly HomeRow[]): HomeRow[] {
  const seenKeys = new Set<string>();
  const visibleRows: HomeRow[] = [];

  for (const row of rows) {
    const normalizedRow = normalizeHomeRow(row);
    if (
      !normalizedRow ||
      normalizedRow.items.length === 0 ||
      seenKeys.has(normalizedRow.key)
    ) {
      continue;
    }

    seenKeys.add(normalizedRow.key);
    visibleRows.push(normalizedRow);
  }

  return visibleRows;
}
