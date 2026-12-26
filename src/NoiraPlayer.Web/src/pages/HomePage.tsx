import { t, bilingual } from '../i18n';
import { restoreProps, useContentFocus } from '../focus/usePageFocus';
import type { ReturnIntent } from '../focus/entryPolicy';
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import type { HomeRow } from '../catalog/homeCatalog';
import { CatalogRecovery } from '../components/CatalogRecovery';
import {
  getHomeRowScopeKey,
  MediaRow,
  normalizeHomeRow,
} from '../components/MediaRow';
import type { FocusRestoreRequest } from '../navigation/focusRequests';
import type { FocusTarget } from '../navigation/routes';
import type { LibraryView, MediaItem } from '../types';

const Rail = memo(MediaRow);

export interface HomePageProps {
  busy?: boolean;
  error?: string;
  errorHint?: string;
  onRetry?: (intent: ReturnIntent) => void;
  showResumeInfo?: boolean;
  onOpenLibrary: (library: LibraryView, origin: FocusTarget) => void;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
  onResume?: (item: MediaItem, origin: FocusTarget) => void;
  restoreRequest?: FocusRestoreRequest | null;
  rows: readonly HomeRow[];
}

export function HomePage({
  busy = false,
  error,
  errorHint,
  onRetry,
  showResumeInfo,
  onOpenLibrary,
  onOpenMedia,
  onResume,
  restoreRequest,
  rows,
}: HomePageProps) {
  const { request: effectiveRestoreRequest } = useContentFocus(restoreRequest);
  const visibleRows = useMemo(() => getVisibleRows(rows), [rows]);
  // Re-entering a tab changes the shell callbacks, not every card in every rail.
  const actions = useRef({ busy, onOpenLibrary, onOpenMedia, onResume });
  useLayoutEffect(() => { actions.current = { busy, onOpenLibrary, onOpenMedia, onResume }; });
  const handlers = useMemo<Pick<HomePageProps, 'onOpenLibrary' | 'onOpenMedia' | 'onResume'>>(() => ({
    onOpenLibrary: (item, origin) => actions.current.onOpenLibrary(item, origin),
    onOpenMedia: (item, origin) => {
      if (!actions.current.busy) actions.current.onOpenMedia(item, origin);
    },
    onResume: (item, origin) => actions.current.onResume?.(item, origin),
  }), []);

  return (
    <main
      aria-busy={busy || undefined}
      className="home-page"
    >
        <header className="home-page__header">
          <h1 className="home-page__title">{t('首页')}</h1>
        </header>

        <div className="home-page__rows">
          {visibleRows.map((row, index) => {
            const scopeKey = getHomeRowScopeKey(row.key);
            return (
              <Rail
                key={row.key}
                defaultFocus={index === 0}
                onOpenLibrary={handlers.onOpenLibrary}
                onOpenMedia={handlers.onOpenMedia}
                showResumeInfo={showResumeInfo}
                onResume={row.kind === 'resume' && onResume ? handlers.onResume : undefined}
                {...restoreProps(scopeKey, effectiveRestoreRequest)}
                row={row}
                rowIndex={index}
              />
            );
          })}
        </div>

        {!busy && visibleRows.length === 0 && error && onRetry ? (
          <CatalogRecovery
            error={error}
            hint={errorHint}
            retryLabel={bilingual('重试加载首页', 'Retry home')}
            scopeKey="home-recovery"
            retryFocusKey="home-retry"
            restoreRequest={effectiveRestoreRequest}
            onRetry={onRetry}
          />
        ) : !busy && visibleRows.length === 0 ? (
          <p className="home-page__empty" role="status">
            {bilingual('暂无可用媒体。', 'No media available.')}
          </p>
        ) : null}
    </main>
  );
}

export function getVisibleRows(rows: readonly HomeRow[]): HomeRow[] {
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
