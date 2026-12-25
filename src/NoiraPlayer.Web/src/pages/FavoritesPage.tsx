import { t, bilingual } from '../i18n';
import { useLoadingPass } from '../components/LoadingPill';
import { usePageActive } from '../navigation/pageBoundary';
import { accessDenied } from '../embyError';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  initialGridArtworkPriorityCount,
  MediaCard,
} from '../components/MediaCard';
import { restoreProps, usePageFocus, useEntryIntent } from '../focus/usePageFocus';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import type { FocusTarget } from '../navigation/routes';
import type { MediaItem } from '../types';
import type { BrowseCache } from '../catalog/browseCache';

export interface FavoritesPageClient {
  browse?: BrowseCache;
  getFavoriteItems(): Promise<readonly MediaItem[]>;
}

export interface FavoritesPageProps {
  client: FavoritesPageClient;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
}

type FavoritesStatus = 'error' | 'denied' | 'loading' | 'ready';

const favoritesScopeKey = 'favorites-results';
const recoveryScopeKey = 'favorites-recovery';
const retryFocusKey = 'favorites-retry';

export function FavoritesPage({ client, onOpenMedia }: FavoritesPageProps) {
  const active = usePageActive();
  const { begin, superseded } = useEntryIntent();
  const [result, setResult] = useState<readonly MediaItem[]>([]);
  const [status, setStatus] = useState<FavoritesStatus>(client.browse?.favoriteItems ? 'ready' : 'loading');
  const showLoading = useLoadingPass();
  const requestIdRef = useRef(0);
  // Re-entry reads the current catalog synchronously, including background
  // membership changes and denials. Never register a superseded snapshot.
  const items = client.browse ? client.browse.favoriteItems : result;
  const entries = useMemo(() => createEntries(normalizeItems(items ?? [])), [items]);
  const orderedKeys = entries.map(({ focusKey }) => focusKey);

  const restoreRequest = usePageFocus({
    superseded: superseded(),
    pending: status === 'loading' && !client.browse?.favoritesFresh,
    first: orderedKeys.length ? { scopeKey: favoritesScopeKey, focusKey: orderedKeys[0] } : null,
    recovery: status === 'error' || status === 'denied' ? { scopeKey: recoveryScopeKey, focusKey: retryFocusKey } : null,
  });

  const loadFavorites = useCallback(async () => {
    begin();
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const cached = client.browse?.favoriteItems;
    if (!cached) {
      showLoading();
      setResult([]);
      setStatus('loading');
    }
    try {
      const result = await (client.browse
        ? client.browse.loadFavorites(() => client.getFavoriteItems())
        : client.getFavoriteItems());
      if (requestIdRef.current !== requestId) {
        return;
      }

      setResult(result);
      setStatus('ready');
    } catch (cause) {
      if (requestIdRef.current !== requestId) {
        return;
      }

      const denied = accessDenied(cause);
      if (cached && !denied) return;
      setResult([]);
      setStatus(denied ? 'denied' : 'error');
    }
  }, [client, begin, showLoading]);

  useEffect(() => {
    if (!active) return;
    if (!client.browse?.favoritesFresh) void loadFavorites();
    else setStatus('ready');
    return () => {
      requestIdRef.current += 1;
    };
  }, [active, client, loadFavorites]);

  return (
    <main
      className="library-page favorites-page"
      aria-busy={status === 'loading' || undefined}
    >
      <header className="library-page__header">
        <h1>{t('收藏')}</h1>
      </header>

      {entries.length > 0 ? (
        <div className="library-page__grid-shell" data-favorites-grid>
          <FocusScope
            className="library-page__grid favorites-page__grid"
            defaultFocusKey={orderedKeys[0]}
            orderedKeys={orderedKeys}
            {...restoreProps(favoritesScopeKey, restoreRequest)}
            scopeKey={favoritesScopeKey}
          >
            {entries.map(({ focusKey, item }, index) => (
              <div key={focusKey} className="library-page__item">
                <MediaCard
                  artworkPriority={
                    index < initialGridArtworkPriorityCount
                      ? 'initial-viewport'
                      : 'deferred'
                  }
                  focusKey={focusKey}
                  item={item}
                  onSelect={() =>
                    onOpenMedia(item, { focusKey, scopeKey: favoritesScopeKey })
                  }
                  variant="poster"
                />
              </div>
            ))}
          </FocusScope>
        </div>
      ) : null}

      {status === 'loading' ? (
        <p className="loading-status" role="status">
          {t('正在加载收藏…')}
        </p>
      ) : null}
      {status === 'ready' && entries.length === 0 ? (
        <p className="library-page__status" role="status">
          {t('还没有收藏。')}
        </p>
      ) : null}
      {status === 'error' || status === 'denied' ? (
        <div className="library-page__recovery">
          <p className="library-page__status" role="alert">
            {status === 'denied' ? t('服务器拒绝访问，请检查账户权限。') : t('暂时无法加载收藏。')}
          </p>
          <FocusScope
            className="library-page__recovery-scope"
            defaultFocusKey={retryFocusKey}
            {...restoreProps(recoveryScopeKey, restoreRequest)}
            orderedKeys={[retryFocusKey]}
            scopeKey={recoveryScopeKey}
          >
            <Focusable
              aria-label={bilingual('重试加载收藏', 'Retry favorites')}
              className="library-page__retry"
              focusKey={retryFocusKey}
              onSelect={() => void loadFavorites()}
            >
              {bilingual('重试', 'Retry')}
            </Focusable>
          </FocusScope>
        </div>
      ) : null}
    </main>
  );
}

export function getFavoritesScopeKey(): string {
  return favoritesScopeKey;
}

export function getFavoritesFocusKey(itemId: string): string {
  return `favorite-card:${encodeURIComponent(itemId.trim())}`;
}

function createEntries(items: readonly MediaItem[]) {
  return items.map((item) => ({
    focusKey: getFavoritesFocusKey(item.id),
    item,
  }));
}

function normalizeItems(items: readonly MediaItem[]): MediaItem[] {
  const normalized: MediaItem[] = [];
  const seenIds = new Set<string>();
  for (const item of items) {
    const id = item.id.trim();
    if (!id || seenIds.has(id)) {
      continue;
    }

    seenIds.add(id);
    normalized.push(id === item.id ? item : { ...item, id });
  }
  return normalized;
}
