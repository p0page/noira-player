import { t, bilingual } from '../i18n';
import { useLoadingPass } from '../components/LoadingPill';
import { accessDenied } from '../embyError';
import { editWithHost } from '../editorBounds';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  initialGridArtworkPriorityCount,
  MediaCard,
} from '../components/MediaCard';
import {
  useBrowseShellTextInputEngagement,
} from '../components/BrowseShell';
import { useNoiraFocusScope } from '../focus/FocusProvider';
import { CatalogRecovery } from '../components/CatalogRecovery';
import { useFocusableInput } from '../focus/Focusable';
import { restoreProps, useContentFocus } from '../focus/usePageFocus';
import type { ReturnIntent } from '../focus/entryPolicy';
import { FocusScope } from '../focus/FocusScope';
import type { FocusTarget } from '../navigation/routes';
import type { MediaItem } from '../types';

export interface SearchPageClient {
  searchItems(query: string): Promise<readonly MediaItem[]>;
}

export interface SearchSnapshot {
  query: string;
  submittedQuery: string;
  items: MediaItem[];
}

export interface SearchPageProps {
  snapshot?: SearchSnapshot;
  onLeave?: (snapshot: SearchSnapshot) => void;
  client: SearchPageClient;
  nativeTextEntry?: boolean;
  openKeyboard?: boolean;
  onKeyboardOpened?: () => void;
  onOpenMedia: (item: MediaItem, origin: FocusTarget) => void;
}

type SearchStatus = 'error' | 'denied' | 'idle' | 'loading' | 'ready';

const inputScopeKey = 'search-input-scope';
const inputFocusKey = 'search-input';
const resultsScopeKey = 'search-results';
const retryScopeKey = 'search-recovery';
const retryFocusKey = 'search-retry';

export function SearchPage({
  client, nativeTextEntry, openKeyboard, onKeyboardOpened, onOpenMedia, snapshot, onLeave,
}: SearchPageProps) {
  const { request: restoreRequest, restoreFocus } = useContentFocus();
  const [query, setQuery] = useState(snapshot?.query ?? '');
  const [submittedQuery, setSubmittedQuery] = useState(snapshot?.submittedQuery ?? '');
  const [items, setItems] = useState<MediaItem[]>(snapshot?.items ?? []);
  const [status, setStatus] = useState<SearchStatus>(snapshot ? 'ready' : 'idle');
  const showLoading = useLoadingPass();
  const [editorError, setEditorError] = useState(false);
  const editing = useRef(false);
  const requestIdRef = useRef(0);
  const entries = useMemo(() => createEntries(items), [items]);
  const resultKeys = entries.map(({ focusKey }) => focusKey);

  useEffect(
    () => () => {
      requestIdRef.current += 1;
    },
    [],
  );

  async function editQuery(input: HTMLInputElement) {
    if (editing.current) return;
    editing.current = true;
    restoreFocus({ scopeKey: inputScopeKey, focusKey: inputFocusKey });
    setEditorError(false);
    try {
      const { value } = await editWithHost(input, 'search', query);
      if (!input.isConnected || typeof value !== 'string') return;
      setQuery(value);
      if (value.trim()) {
        void runSearch(value);
      } else {
        requestIdRef.current += 1;
        setItems([]);
        setStatus('idle');
      }
    } catch {
      if (input.isConnected) setEditorError(true);
    } finally {
      editing.current = false;
      if (input.isConnected) restoreFocus({ scopeKey: inputScopeKey, focusKey: inputFocusKey });
    }
  }

  async function runSearch(candidate: string, retry?: ReturnIntent) {
    const normalizedQuery = candidate.trim();
    if (!normalizedQuery) {
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setSubmittedQuery(normalizedQuery);
    showLoading();
    setStatus('loading');
    try {
      const result = await client.searchItems(normalizedQuery);
      if (requestIdRef.current !== requestId) {
        return;
      }

      const matches = normalizeItems(result);
      setItems(matches);
      setStatus('ready');
      if (retry?.current()) restoreFocus(matches.length
        ? { scopeKey: resultsScopeKey, focusKey: getSearchResultsFocusKey(matches[0].id) }
        : { scopeKey: inputScopeKey, focusKey: inputFocusKey });
    } catch (cause) {
      if (requestIdRef.current !== requestId) {
        return;
      }

      setItems([]);
      setStatus(accessDenied(cause) ? 'denied' : 'error');
      if (retry?.current()) restoreFocus({ scopeKey: retryScopeKey, focusKey: retryFocusKey });
    }
  }

  return (
    <main className="library-page search-page" aria-busy={status === 'loading' || undefined}>
      <header className="library-page__header search-page__header">
        <h1>{t('搜索')}</h1>
        <FocusScope
          className="search-page__input-scope"
          defaultFocusKey={inputFocusKey}
          orderedKeys={[inputFocusKey]}
          {...restoreProps(inputScopeKey, restoreRequest)}
          scopeKey={inputScopeKey}
        >
          <FocusableSearchInput
            focusKey={inputFocusKey}
            onEdit={nativeTextEntry ? editQuery : undefined}
            openKeyboard={openKeyboard}
            onKeyboardOpened={onKeyboardOpened}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onSubmit={() => void runSearch(query)}
            value={query}
          />
        </FocusScope>
      </header>
      {editorError && <p role="alert">{t('无法打开键盘，请按 A 重试。')}</p>}

      {entries.length > 0 ? (
        <div className="library-page__grid-shell" data-search-results>
          <FocusScope
            className="library-page__grid search-page__grid"
            defaultFocusKey={resultKeys[0]}
            orderedKeys={resultKeys}
            {...restoreProps(resultsScopeKey, restoreRequest)}
            scopeKey={resultsScopeKey}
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
                  onSelect={() => {
                    onLeave?.({ query, submittedQuery, items });
                    onOpenMedia(item, { focusKey, scopeKey: resultsScopeKey });
                  }}
                  variant="poster"
                />
              </div>
            ))}
          </FocusScope>
        </div>
      ) : null}

      {status === 'loading' ? (
        <p className="loading-status" role="status">
          {t('正在搜索…')}
        </p>
      ) : null}
      {status === 'ready' && entries.length === 0 ? (
        <p className="library-page__status" role="status">
          {t('没有匹配的影片。')}
        </p>
      ) : null}
      {status === 'error' || status === 'denied' ? (
        <CatalogRecovery
          error={status === 'denied' ? t('服务器拒绝访问，请检查账户权限。') : t('搜索失败，请重试。')}
          retryLabel={bilingual('重试搜索', 'Retry search')}
          scopeKey={retryScopeKey}
          retryFocusKey={retryFocusKey}
          restoreRequest={restoreRequest}
          onRetry={intent => void runSearch(submittedQuery, intent)}
        />
      ) : null}
    </main>
  );
}

function FocusableSearchInput({
  focusKey,
  onEdit,
  openKeyboard,
  onKeyboardOpened,
  onChange,
  onSubmit,
  value,
}: {
  focusKey: string;
  onEdit?: (input: HTMLInputElement) => void;
  openKeyboard?: boolean;
  onKeyboardOpened?: () => void;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onSubmit: () => void;
  value: string;
}) {
  const scope = useNoiraFocusScope();
  const { engageTextInput, releaseTextInput } =
    useBrowseShellTextInputEngagement();
  const [engaged, setEngaged] = useState(false);
  const inputTarget = useMemo(
    () => ({ focusKey, scopeKey: scope.scopeKey }),
    [focusKey, scope.scopeKey],
  );
  const registration = useFocusableInput(focusKey, {
    engaged, onBegin: beginEditing, onCommit: onSubmit,
  });

  useEffect(
    () => () => releaseTextInput(inputTarget),
    [inputTarget, releaseTextInput],
  );

  useEffect(() => {
    if (openKeyboard && onEdit && registration.ref.current) {
      onKeyboardOpened?.();
      onEdit(registration.ref.current);
    }
  }, [openKeyboard, onEdit, onKeyboardOpened, registration.ref]);

  function beginEditing() {
    if (onEdit && registration.ref.current) {
      onEdit(registration.ref.current);
    } else if (!engaged) {
      engageTextInput(inputTarget, () => setEngaged(false));
      setEngaged(true);
    }
  }

  return (
    <label className="search-page__input-wrap">
      <Search aria-hidden="true" size={24} />
      <input
        ref={registration.ref}
        aria-label={bilingual('搜索媒体', 'Search media')}
        className="search-page__input"
        data-focus-key={registration.focusKey}
        enterKeyHint="search"
        onChange={onChange}
        {...registration.inputProps}
        onBlur={() => {
          if (!engaged) return;
          setEngaged(false);
          releaseTextInput(inputTarget);
        }}
        placeholder={t('搜索影片或剧集')}
        type="search"
        value={value}
      />
    </label>
  );
}

export function getSearchInputFocusKey(): string {
  return inputFocusKey;
}

export function getSearchResultsScopeKey(): string {
  return resultsScopeKey;
}

export function getSearchResultsFocusKey(itemId: string): string {
  return `search-card:${encodeURIComponent(itemId.trim())}`;
}

function createEntries(items: readonly MediaItem[]) {
  return items.map((item) => ({
    focusKey: getSearchResultsFocusKey(item.id),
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
