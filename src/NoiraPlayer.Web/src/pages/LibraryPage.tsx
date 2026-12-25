import { t, bilingual } from '../i18n';
import { useLoadingPass } from '../components/LoadingPill';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  initialGridArtworkPriorityCount,
  MediaCard,
} from '../components/MediaCard';
import { usePageActive } from '../navigation/pageBoundary';
import { useBrowseFocusOwner } from '../focus/browseOwner';
import { accessDenied } from '../embyError';
import type { EmbyWebClient } from '../emby';
import { Focusable } from '../focus/Focusable';
import { pendingMember } from '../focus/entryPolicy';
import { restoreProps, usePageFocus, useEntryIntent } from '../focus/usePageFocus';
import { FocusScope } from '../focus/FocusScope';
import type { FocusRestoreRequest } from '../navigation/focusRequests';
import type { FocusTarget } from '../navigation/routes';
import type { ItemPage, LibraryView, MediaItem } from '../types';

export type LibraryPageClient = Pick<EmbyWebClient, 'getItemsPage'> & Partial<Pick<EmbyWebClient, 'browse'>>;

export interface LibraryPageProps {
  busy?: boolean;
  client: LibraryPageClient;
  library: LibraryView;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
  restoreRequest?: FocusRestoreRequest | null;
  previewTarget?: FocusTarget | null;
}

interface LibraryLoadContext {
  active: boolean;
  client: LibraryPageClient;
  collectionType: string;
  exhausted: boolean;
  failedStart: number | null;
  identity: string;
  inFlightStart: number | null;
  libraryId: string;
  nextStart: number;
  started: boolean;
}

interface LibraryEntry {
  focusKey: string;
  item: MediaItem;
}

type LoadStatus = 'error' | 'loading' | 'ready';

const libraryPageSize = 50;

// Use the catalog's lifetime and size limit, not a second tab TTL. If the
// snapshot is gone, start clean before any old control can receive focus.
export function LibraryPage(props: LibraryPageProps) {
  const active = usePageActive();
  const identity = createLibraryIdentity(props.library);
  const { browse } = props.client;
  // Only retain the exact snapshot that produced the grid. A different
  // array means a progress patch, replacement or an uncached deep page.
  const [rendered, setRendered] = useState<readonly MediaItem[]>();
  const saved = browse?.library(identity);
  const [visit, setVisit] = useState({ active, epoch: 0 });
  if (visit.active !== active) {
    const reset = active && browse && (!saved || saved.items !== rendered);
    setVisit({ active, epoch: visit.epoch + (reset ? 1 : 0) });
    if (!active && saved?.items !== rendered) setRendered(undefined);
  }
  if (!active && (!saved || saved.items !== rendered)) return null;
  return <LibraryContent key={visit.epoch} {...props} active={active} onSnapshot={setRendered} />;
}

function LibraryContent({
  active, onSnapshot, previewTarget,
  busy = false,
  client,
  library,
  onOpenMedia,
  restoreRequest: externalRestoreRequest,
}: LibraryPageProps & { active: boolean; onSnapshot: (items: readonly MediaItem[]) => void }) {
  const { restoreFocus, holdEntry } = useBrowseFocusOwner();
  const { begin, superseded: interrupted } = useEntryIntent();
  const identity = createLibraryIdentity(library);
  const [initial] = useState(() => client.browse?.library(identity));
  const [renderedIdentity, setRenderedIdentity] = useState(initial ? identity : '');
  const [items, setItems] = useState<MediaItem[]>(initial?.items ?? []);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>(initial ? 'ready' : 'loading');
  const showLoading = useLoadingPass();
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [exhausted, setExhausted] = useState(initial?.exhausted ?? false);
  const [returnTarget, setReturnTarget] = useState<FocusTarget | null>(null);
  const contextRef = useRef<LibraryLoadContext | null>(null);
  const itemsRef = useRef<readonly MediaItem[]>([]);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const visibleItems = renderedIdentity === identity ? items : [];
  const entries = useMemo(
    () => createLibraryEntries(library.id, visibleItems),
    [library.id, visibleItems],
  );
  const scopeKey = getLibraryGridScopeKey(library.id);
  const recoveryScopeKey = getLibraryRecoveryScopeKey(library.id);
  const retryFocusKey = getLibraryRetryFocusKey(library.id);
  const orderedKeys = entries.map(({ focusKey }) => focusKey);
  const superseded = interrupted();
  const requested = holdEntry ? previewTarget ?? undefined : externalRestoreRequest?.target;
  const awaitingMember = pendingMember(requested, scopeKey, orderedKeys, exhausted, superseded);
  const currentLoadSettled =
    renderedIdentity === identity && loadStatus !== 'loading';
  const restoreRequest = usePageFocus({
    route: externalRestoreRequest,
    pending: !currentLoadSettled || (awaitingMember && orderedKeys.length > 0),
    superseded,
    first: orderedKeys.length ? { scopeKey, focusKey: orderedKeys[0] } : null,
    recovery: loadError ? { scopeKey: recoveryScopeKey, focusKey: retryFocusKey } : null,
  });

  useEffect(() => {
    if (!active) return;
    const previous = contextRef.current;
    const reusesContext =
      previous !== null &&
      previous.client === client &&
      previous.identity === identity;
    const context = reusesContext
      ? previous
      : {
          active: true,
          client,
          collectionType: library.collectionType,
          exhausted: false,
          failedStart: null,
          identity,
          inFlightStart: null,
          libraryId: library.id,
          nextStart: 0,
          started: false,
        };

    if (!reusesContext) {
      if (previous) {
        previous.active = false;
      }
      begin();
      contextRef.current = context;
      const saved = client.browse?.library(identity);
      context.started = !!saved;
      context.nextStart = saved?.nextStart ?? 0;
      context.exhausted = saved?.exhausted ?? false;
      itemsRef.current = saved?.items ?? [];
      setRenderedIdentity(identity);
      if (saved) onSnapshot(saved.items);
      setItems(saved?.items ?? []);
      setLoadStatus(saved ? 'ready' : 'loading');
      setLoadingMore(false);
      setLoadError('');
      setExhausted(context.exhausted);
      setReturnTarget(null);
    }

    context.active = true;
    if (reusesContext && context.inFlightStart === null) setLoadingMore(false);
    if (!context.started) {
      context.started = true;
      void requestPage(context, 0);
    } else if (awaitingMember && !context.exhausted) {
      void requestPage(context, context.nextStart);
    }

    return () => {
      context.active = false;
    };
  }, [active, begin, client, identity, library.collectionType, library.id]);

  async function requestPage(
    context: LibraryLoadContext,
    startIndex: number,
  ): Promise<void> {
    if (
      !isCurrentContext(context) ||
      context.exhausted ||
      context.inFlightStart !== null
    ) {
      return;
    }

    context.inFlightStart = startIndex;
    if (startIndex === 0) {
      showLoading();
      setLoadStatus('loading');
    } else {
      setLoadingMore(true);
    }

    let continueWithoutFocus = false;
    try {
      const fetch = () => context.client.getItemsPage(
        context.libraryId,
        startIndex,
        libraryPageSize,
        { collectionType: context.collectionType },
      );
      const page = await (context.client.browse?.page(context.identity, startIndex, fetch) ?? fetch());
      if (!isCurrentContext(context)) {
        return;
      }

      const previousItems = itemsRef.current;
      const mergedItems = appendUniqueItems(previousItems, page.items);
      const addedItemCount = mergedItems.length - previousItems.length;
      itemsRef.current = mergedItems;
      setItems(mergedItems);
      onSnapshot(mergedItems);

      const returnedItemCount = page.items.length;
      const pageStartIndex = normalizePageStart(page, startIndex);
      const nextStart = pageStartIndex + returnedItemCount;
      const totalRecordCount = normalizeTotalRecordCount(
        page.totalRecordCount,
        nextStart,
      );
      context.nextStart = nextStart;
      context.exhausted =
        returnedItemCount === 0 ||
        nextStart <= startIndex ||
        nextStart >= totalRecordCount;
      context.failedStart = null;
      context.client.browse?.saveLibrary(context.identity, {
        items: mergedItems, nextStart, exhausted: context.exhausted,
      });
      setLoadStatus('ready');
      setLoadError('');

      setExhausted(context.exhausted);
      const cancelled = interrupted();
      const keys = mergedItems.map(item => getLibraryGridFocusKey(context.libraryId, item.id));
      continueWithoutFocus = !cancelled && !context.exhausted &&
        (addedItemCount === 0 || pendingMember(requested, scopeKey, keys, context.exhausted, cancelled));
    } catch (cause) {
      if (!isCurrentContext(context)) {
        return;
      }

      const denied = accessDenied(cause);
      if (denied) {
        itemsRef.current = [];
        setItems([]);
        setReturnTarget(null);
      }
      context.failedStart = denied ? 0 : startIndex;
      setLoadStatus('error');
      setLoadError(denied
        ? t('服务器拒绝访问，请检查账户权限。')
        : bilingual('无法加载媒体库，请重试。', 'Unable to load this library from Emby.'));
    } finally {
      if (context.inFlightStart === startIndex) {
        context.inFlightStart = null;
      }
      if (isCurrentContext(context)) {
        setLoadingMore(false);
      }
    }

    if (continueWithoutFocus && isCurrentContext(context)) {
      queueMicrotask(() => {
        if (isCurrentContext(context)) {
          void requestPage(context, context.nextStart);
        }
      });
    }
  }

  function isCurrentContext(context: LibraryLoadContext): boolean {
    return context.active && contextRef.current === context;
  }

  function requestNextPage() {
    const context = contextRef.current;
    if (
      !context ||
      !isCurrentContext(context) ||
      context.failedStart !== null
    ) {
      return;
    }

    void requestPage(context, context.nextStart);
  }

  function retryFailedPage() {
    const context = contextRef.current;
    if (
      !context ||
      !isCurrentContext(context) ||
      context.failedStart === null ||
      context.inFlightStart !== null
    ) {
      return;
    }

    const failedStart = context.failedStart;
    context.failedStart = null;
    if (failedStart > 0 && returnTarget) {
      restoreFocus(returnTarget);
    } else {
      begin();
    }
    setLoadError('');
    void requestPage(context, failedStart);
  }

  function handleContentFocus(focusKey: string) {
    const itemIndex = orderedKeys.indexOf(focusKey);
    if (itemIndex < 0) return;
    const target = { focusKey, scopeKey };
    setReturnTarget((current) =>
      current?.focusKey === focusKey && current.scopeKey === scopeKey
        ? current
        : target,
    );

    const grid = gridRef.current;
    if (
      grid &&
      isInFinalVisualRows(itemIndex, entries.length, getVisualColumnCount(grid))
    ) {
      requestNextPage();
    }
  }

  return (
    <main
      aria-busy={busy || loadStatus === 'loading' || loadingMore || undefined}
      className="library-page"
    >
        <header className="library-page__header">
          <h1>{library.name}</h1>
        </header>

        {entries.length > 0 ? (
          <div ref={gridRef} className="library-page__grid-shell" data-library-grid>
            <FocusScope
              key={scopeKey}
              onMemberFocus={handleContentFocus}
              className="library-page__grid"
              defaultFocusKey={orderedKeys[0]}
              orderedKeys={orderedKeys}
              {...restoreProps(scopeKey, restoreRequest)}
              scopeKey={scopeKey}
            >
              {entries.map(({ focusKey, item }, index) => (
                <div
                  key={focusKey}
                  className="library-page__item"
                  data-library-grid-index={index}
                >
                  <MediaCard
                    artworkPriority={
                      index < initialGridArtworkPriorityCount
                        ? 'initial-viewport'
                        : 'deferred'
                    }
                    focusKey={focusKey}
                    item={item}
                    onSelect={() =>
                      onOpenMedia(item, { focusKey, scopeKey })
                    }
                    variant="poster"
                  />
                </div>
              ))}
            </FocusScope>
          </div>
        ) : null}

        {loadStatus === 'loading' && renderedIdentity === identity ? (
          <p className="loading-status" role="status">
            {t('正在加载媒体库…')}
          </p>
        ) : null}
        {loadError && renderedIdentity === identity ? (
          <div className="library-page__recovery">
            <p className="library-page__status" role="alert">
              {loadError}
            </p>
            <FocusScope
              className="library-page__recovery-scope"
              defaultFocusKey={retryFocusKey}
              {...restoreProps(recoveryScopeKey, restoreRequest)}
              orderedKeys={[retryFocusKey]}
              scopeKey={recoveryScopeKey}
            >
              <Focusable
                aria-label={bilingual('重试加载媒体库', 'Retry loading library')}
                className="library-page__retry"
                focusKey={retryFocusKey}
                onSelect={retryFailedPage}
              >
                {bilingual('重试', 'Retry')}
              </Focusable>
            </FocusScope>
          </div>
        ) : null}
        {currentLoadSettled && entries.length === 0 && !loadError ? (
          <p className="library-page__status" role="status">
            {bilingual(`${library.name} 中暂无内容。`, `${library.name} is empty.`)}
          </p>
        ) : null}
        {loadingMore ? (
          <p className="library-page__loading-more" aria-live="polite">
            {t('正在加载更多…')}
          </p>
        ) : null}
    </main>
  );
}

export function getLibraryGridScopeKey(libraryId: string): string {
  return `library-grid:${encodeFocusSegment(libraryId)}`;
}

export function getLibraryGridFocusKey(
  libraryId: string,
  itemId: string,
): string {
  return [
    'library-card',
    encodeFocusSegment(libraryId),
    'media',
    encodeFocusSegment(itemId),
  ].join(':');
}

function createLibraryEntries(
  libraryId: string,
  items: readonly MediaItem[],
): LibraryEntry[] {
  return items.map((item) => ({
    focusKey: getLibraryGridFocusKey(libraryId, item.id),
    item,
  }));
}

function appendUniqueItems(
  existing: readonly MediaItem[],
  incoming: readonly MediaItem[],
): MediaItem[] {
  const result = [...existing];
  const seenIds = new Set(existing.map(({ id }) => id));
  for (const item of incoming) {
    const id = item.id.trim();
    if (!id || seenIds.has(id)) {
      continue;
    }

    seenIds.add(id);
    result.push({ ...item, id });
  }

  return result;
}

function normalizePageStart(page: ItemPage, requestedStart: number): number {
  return Number.isSafeInteger(page.startIndex) && page.startIndex >= 0
    ? page.startIndex
    : requestedStart;
}

function normalizeTotalRecordCount(total: number, minimum: number): number {
  return Number.isSafeInteger(total) && total >= 0
    ? Math.max(total, minimum)
    : minimum;
}

function isInFinalVisualRows(
  itemIndex: number,
  itemCount: number,
  columnCount: number,
): boolean {
  const columns = Math.max(1, columnCount);
  const rowCount = Math.ceil(itemCount / columns);
  const itemRow = Math.floor(itemIndex / columns);
  return itemRow >= Math.max(0, rowCount - 2);
}

function getVisualColumnCount(grid: HTMLElement): number {
  const cards = Array.from(
    grid.querySelectorAll<HTMLElement>(
      '[data-library-grid-index] .media-card[data-focus-key]',
    ),
  );
  const firstRect = cards[0]?.getBoundingClientRect();
  if (firstRect && firstRect.width > 0 && firstRect.height > 0) {
    const rowTolerance = Math.max(2, firstRect.height * 0.05);
    let columns = 0;
    for (const card of cards) {
      const rect = card.getBoundingClientRect();
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        Math.abs(rect.top - firstRect.top) > rowTolerance
      ) {
        break;
      }
      columns += 1;
    }

    if (columns > 0) {
      return columns;
    }
  }

  const styles = getComputedStyle(grid);
  const gridWidth = grid.getBoundingClientRect().width;
  const cardWidth = parseCssPixels(
    styles.getPropertyValue('--library-grid-card-width'),
  );
  const columnGap = parseCssPixels(
    styles.getPropertyValue('--library-grid-column-gap'),
  );
  if (gridWidth > 0 && cardWidth > 0) {
    return Math.max(1, Math.floor((gridWidth + columnGap) / (cardWidth + columnGap)));
  }

  return 1;
}

function parseCssPixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function createLibraryIdentity(library: LibraryView): string {
  return `${library.id.trim()}\u0000${library.collectionType.trim()}`;
}

function getLibraryRecoveryScopeKey(libraryId: string): string {
  return `library-recovery:${encodeFocusSegment(libraryId)}`;
}

function getLibraryRetryFocusKey(libraryId: string): string {
  return `library-retry:${encodeFocusSegment(libraryId)}`;
}

function encodeFocusSegment(value: string): string {
  return encodeURIComponent(value.trim() || 'anonymous');
}
