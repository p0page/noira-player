import type { ServerAddress } from './serverAddress';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  postNativeBack,
  requestBridge,
  subscribeHostLifecycle,
} from './bridge';
import {
  loadHomeCatalog,
  loadLibraryLatestCatalog,
  type HomeCatalog,
  type HomeRow,
  type LibraryLatestCatalog,
} from './catalog/homeCatalog';
import { coreRowOrder } from './focus/regionNavigation';
import { EmbyRequestError, EmbyWebClient } from './emby';
import { BrowseShell, type BrowseShellProps } from './components/BrowseShell';
import { LoadingSessionView, LoginView } from './components/AuthViews';
import { resolveSection, type ReturnIntent } from './focus/entryPolicy';
import { firstHomeTarget, getHomeRowScopeKey } from './components/MediaRow';
import { guideScopeKey } from './components/Guide';
import { useFocusNavigationPolicy } from './focus/FocusProvider';
import {
  createFocusRestoreRequest,
  type FocusRestoreRequest,
} from './navigation/focusRequests';
import {
  backRoute,
  pushRoute,
  replaceRoute,
  type BrowseRoute,
  type FocusTarget,
} from './navigation/routes';
import { HomePage } from './pages/HomePage';
import {
  DetailsPage,
  getDetailsActionsScopeKey,
  getDetailsPlayFocusKey,
} from './pages/DetailsPage';
import { LibraryPage } from './pages/LibraryPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { SearchPage, type SearchSnapshot } from './pages/SearchPage';
import { createEmbyFetchTransport } from './transport';
import type {
  BootstrapResult,
  LibraryView,
  MediaItem,
  SessionBootstrap,
} from './types';

type AuthState = 'loading' | 'login' | 'browse';

export function App() {
  const focusPolicy = useFocusNavigationPolicy();
  const [isXbox, setIsXbox] = useState(false);
  const searchSnapshot = useRef<SearchSnapshot | undefined>(undefined);
  const [openSearchKeyboard, setOpenSearchKeyboard] = useState(false);
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [client, setClient] = useState<EmbyWebClient | null>(null);
  const [homeRows, setHomeRows] = useState<HomeRow[]>([]);
  const [routeStack, setRouteStack] = useState<readonly BrowseRoute[]>([
    { kind: 'home' },
  ]);
  const [activeLibrary, setActiveLibrary] = useState<LibraryView | null>(null);
  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(null);
  const [restoreRequest, setRestoreRequest] =
    useState<FocusRestoreRequest | null>(null);
  const [detailsLayer, setDetailsLayer] = useState<BrowseShellProps['modalLayer']>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [credentialError, setCredentialError] = useState(false);
  const [loginErrorRequestId, setLoginErrorRequestId] = useState(0);
  const bootstrapStartedRef = useRef(false);
  const mountedRef = useRef(false);
  const operationGenerationRef = useRef(0);
  const logoutPendingRef = useRef(false);
  const playbackLaunchInFlightRef = useRef(false);
  const playbackOriginRef = useRef<FocusTarget | null>(null);
  const homeRowsRef = useRef<readonly HomeRow[]>([]);
  const currentRoute: BrowseRoute = routeStack[routeStack.length - 1] ?? {
    kind: 'home',
  };
  const guideActiveRoute = resolveGuideActiveRoute(routeStack);

  useEffect(() => {
    if (!routeStack.some(route => route.kind === 'search')) searchSnapshot.current = undefined;
  }, [routeStack]);

  useEffect(() => {
    mountedRef.current = true;
    if (!bootstrapStartedRef.current) {
      bootstrapStartedRef.current = true;
      void bootstrap();
    }

    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return subscribeHostLifecycle((event) => {
      if (event.event === 'activated-home') {
        const activationRestoreTarget =
          currentRoute.kind === 'home' ? null : currentRoute.origin;
        beginOperation();
        playbackLaunchInFlightRef.current = false;
        playbackOriginRef.current = null;
        focusPolicy.resume();
        setBusy(false);
        setRouteStack([{ kind: 'home' }]);
        setActiveLibrary(null);
        setSelectedItem(null);
        setRestoreRequest(
          activationRestoreTarget
            ? createFocusRestoreRequest(activationRestoreTarget)
            : null,
        );
        return;
      }

      if (event.event !== 'playback-returned') {
        return;
      }

      playbackLaunchInFlightRef.current = false;
      const origin = playbackOriginRef.current;
      playbackOriginRef.current = null;
      if (currentRoute.kind === 'home' && origin) {
        setBusy(false);
        setRestoreRequest(createFocusRestoreRequest(origin));
        return;
      }
      if (currentRoute.kind !== 'details') return;

      setBusy(false);
      setRestoreRequest(
        createFocusRestoreRequest({
          scopeKey: getDetailsActionsScopeKey(),
          focusKey: getDetailsPlayFocusKey(),
        }),
      );
    });
  }, [currentRoute.kind, currentRoute.kind === 'details' ? currentRoute.itemId : '']);

  async function bootstrap() {
    const generation = beginOperation();
    setBusy(true);
    setError('');
    setAuthState('loading');

    try {
      const result = await requestBridge<BootstrapResult>('auth.bootstrap');
      if (!isCurrentOperation(generation)) {
        return;
      }

      setIsXbox(result.isXbox === true);
      if (!result.session) {
        resetAuthenticatedState();
        setAuthState('login');
        return;
      }

      const nextClient = createClient(result.session);
      setClient(nextClient);
      await loadHome(nextClient, generation);
    } catch (cause) {
      if (isCurrentOperation(generation)) {
        setError(describeError(cause));
      }
    } finally {
      if (isCurrentOperation(generation)) {
        setBusy(false);
      }
    }
  }

  async function login(event: FormEvent<HTMLFormElement>, address: ServerAddress | null) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const serverUrl = String(data.get('serverUrl') || '').trim();
    const username = String(data.get('username') || '').trim();
    const password = String(data.get('password') || '');
    if (!serverUrl || !username) {
      showLoginError('请填写服务器地址和用户名。');
      return;
    }
    if (!address) {
      showLoginError('请输入有效的 IP 或域名，端口范围为 1–65535。');
      return;
    }

    const generation = beginOperation();
    setBusy(true);
    setError('');

    try {
      const result = await requestBridge<BootstrapResult>(
        'auth.login',
        {
          serverUrl: address.url,
          username,
          password,
        },
        { timeoutMs: 45000 },
      );
      if (!isCurrentOperation(generation)) {
        return;
      }
      if (!result.session) {
        throw new Error('Native login completed without a saved Emby session.');
      }

      const nextClient = createClient(result.session);
      setClient(nextClient);
      await loadHome(nextClient, generation);
    } catch (cause) {
      if (isCurrentOperation(generation)) {
        setCredentialError(loginErrorCode(cause) === 'login-credentials');
        showLoginError(describeLoginError(cause));
      }
    } finally {
      if (isCurrentOperation(generation)) {
        setBusy(false);
      }
    }
  }

  function showLoginError(message: string) {
    setError(message);
    setLoginErrorRequestId((current) => current + 1);
  }

  async function loadHome(nextClient: EmbyWebClient, generation: number, intent?: ReturnIntent) {
    const catalog = await loadHomeCatalog(nextClient);
    if (!isCurrentOperation(generation)) {
      return;
    }

    const coreRows = resolveCoreRows(catalog, homeRowsRef.current);
    const retainedSupplementalRows = homeRowsRef.current.filter(isSupplementalRow);
    const initialRows = mergeRows(coreRows, retainedSupplementalRows);
    const previousScopes = homeRowsRef.current.map(row => getHomeRowScopeKey(row.key));
    const destinations = initialRows.map(firstHomeTarget).filter((t): t is FocusTarget => !!t);
    const entry = intent?.current() ? resolveSection(intent.target, previousScopes, destinations)
      : authState === 'login' ? destinations[0] : null;
    replaceHomeRows(initialRows);
    setRouteStack([{ kind: 'home' }]);
    setActiveLibrary(null);
    setSelectedItem(null);
    setRestoreRequest(entry ? createFocusRestoreRequest(entry) : null);
    setAuthState('browse');
    setError(describeCatalogFailures(catalog));
    setBusy(false);

    const libraries = extractLibraries(coreRows);
    const supplementalCatalog = await loadLibraryLatestCatalog(
      nextClient,
      libraries,
    );
    if (!isCurrentOperation(generation)) {
      return;
    }

    const supplementalRows = resolveSupplementalRows(
      libraries,
      supplementalCatalog,
      homeRowsRef.current.filter(isSupplementalRow),
    );
    replaceHomeRows(mergeRows(coreRows, supplementalRows));
    setError(
      describeCatalogFailures(catalog),
    );
  }

  async function reloadHome(intent: ReturnIntent) {
    if (logoutPendingRef.current) {
      return;
    }
    if (!client) {
      setAuthState('login');
      return;
    }

    const generation = beginOperation();
    setBusy(true);
    setError('');
    try {
      await loadHome(client, generation, intent);
    } catch (cause) {
      if (isCurrentOperation(generation)) {
        setError(describeError(cause));
      }
    } finally {
      if (isCurrentOperation(generation)) {
        setBusy(false);
      }
    }
  }

  function openLibrary(library: LibraryView, origin: FocusTarget) {
    if (logoutPendingRef.current) {
      return;
    }
    if (!client) {
      setAuthState('login');
      return;
    }

    const normalizedLibrary = {
      ...library,
      id: library.id.trim(),
      collectionType: library.collectionType.trim() || 'mixed',
    };
    const libraryOrigin =
      currentRoute.kind === 'library' ? currentRoute.origin : origin;
    const nextRoute: BrowseRoute = {
      kind: 'library',
      libraryId: normalizedLibrary.id,
      collectionType: normalizedLibrary.collectionType,
      origin: libraryOrigin,
    };
    const nextStack =
      currentRoute.kind === 'home' || currentRoute.kind === 'libraries'
        ? pushRoute(routeStack, nextRoute)
        : currentRoute.kind === 'library'
          ? replaceRoute(routeStack, nextRoute)
          : routeStack;
    if (nextStack === routeStack) {
      return;
    }

    beginOperation();
    setBusy(false);
    setError('');
    setActiveLibrary(normalizedLibrary);
    setSelectedItem(null);
    setRestoreRequest(null);
    setRouteStack(nextStack);
  }

  function openShellDestination(kind: 'home' | 'search' | 'favorites' | 'libraries', keepGuide = false) {
    if (logoutPendingRef.current || !client) {
      return;
    }

    const origin: FocusTarget = {
      scopeKey: guideScopeKey,
      focusKey: `guide:${kind}`,
    };
    const nextStack: readonly BrowseRoute[] = kind === 'home'
      ? [{ kind: 'home' }]
      : pushRoute([{ kind: 'home' }], { kind, origin });
    beginOperation();
    setBusy(false);
    setError('');
    setActiveLibrary(null);
    setSelectedItem(null);
    const first = keepGuide || kind === 'favorites' ? origin
      : kind === 'home' ? firstHomeTarget(homeRows[0])
      : kind === 'libraries' ? firstHomeTarget(homeRows.find(row => row.kind === 'libraries')) : null;
    setRestoreRequest(first ? createFocusRestoreRequest(first) : null);
    setRouteStack(nextStack);
  }

  async function loadDetails(itemId: string, origin: FocusTarget) {
    if (logoutPendingRef.current) {
      return;
    }
    if (!client) {
      setAuthState('login');
      return;
    }

    const sourceStack = routeStack;
    const generation = beginOperation();
    setBusy(true);
    setError('');
    try {
      const item = await client.getItem(itemId);
      if (!isCurrentOperation(generation)) {
        return;
      }

      const nextStack = pushRoute(sourceStack, {
        kind: 'details',
        itemId: item.id,
        origin,
      });
      if (nextStack === sourceStack) {
        return;
      }

      setSelectedItem(item);
      // Let details open immediately, even on servers that omit streams from the item.
      if (!item.versions?.length || item.versions.some(version => !version.tracks.length)) {
        void client.getPlaybackVersions(item.id).then(versions => {
          if (!isCurrentOperation(generation) || !versions) return;
          setSelectedItem(current => {
            if (current?.id !== item.id) return current;
            const merged = new Map(versions.map(version => [version.id, version]));
            for (const version of current.versions ?? []) {
              if (!merged.has(version.id) || version.tracks.length) merged.set(version.id, version);
            }
            return { ...current, versions: [...merged.values()], unavailable: !merged.size };
          });
        }).catch(() => {
          // Native playback can still resolve a default source at launch.
        });
      }
      setRestoreRequest(null);
      setRouteStack(nextStack);
    } catch (cause) {
      if (isCurrentOperation(generation)) {
        setError(describeError(cause));
      }
    } finally {
      if (isCurrentOperation(generation)) {
        setBusy(false);
      }
    }
  }

  function browseBack(restoreTarget?: FocusTarget) {
    const decision = focusPolicy.decideBack(routeStack);
    if (decision.kind !== 'navigate') {
      return;
    }

    const nextStack = backRoute(routeStack);
    if (nextStack === routeStack) {
      return;
    }

    beginOperation();
    setBusy(false);
    setError('');
    setRestoreRequest(
      createFocusRestoreRequest(restoreTarget ?? decision.restoreTarget),
    );
    setRouteStack(nextStack);
    setSelectedItem(null);
    if (decision.route.kind === 'home' || decision.route.kind === 'libraries') {
      setActiveLibrary(null);
    }
  }

  async function updateUserData(field: 'favorite' | 'played', value: boolean) {
    if (!selectedItem) return;
    const itemId = selectedItem.id;
    const updated = await requestBridge<Pick<MediaItem, 'favorite' | 'played' | 'startPositionTicks'>>(
      'emby.setUserData', { itemId, field, value },
    );
    if (!mountedRef.current) return;
    setSelectedItem(current => current?.id === itemId ? { ...current, ...updated } : current);
    if (field === 'played') {
      replaceHomeRows(homeRowsRef.current.map(row => row.kind === 'resume'
        ? { ...row, items: row.items.filter(item => item.id !== itemId) } : row));
    }
  }

  async function playNatively(item: MediaItem, origin?: FocusTarget) {
    if (logoutPendingRef.current || playbackLaunchInFlightRef.current) {
      return;
    }

    playbackLaunchInFlightRef.current = true;
    playbackOriginRef.current = origin ?? null;
    const generation = beginOperation();
    focusPolicy.pause();
    setBusy(true);
    setError('');
    setRestoreRequest(null);
    try {
      await requestBridge('playback.nativePlayItem', {
        itemId: item.id,
        itemName: item.name,
        startPositionTicks: item.startPositionTicks ?? 0,
        mediaSourceId: item.mediaSourceId ?? '',
        ...(item.audioStreamIndex != null && { audioStreamIndex: item.audioStreamIndex }),
        subtitleLanguage: document.documentElement.lang || 'zh-CN',
        ...(item.subtitleStreamIndex != null && { subtitleStreamIndex: item.subtitleStreamIndex }),
        runtimeTicks: item.runtimeTicks ?? 0,
      });
    } catch (cause) {
      playbackLaunchInFlightRef.current = false;
      playbackOriginRef.current = null;
      focusPolicy.resume();
      if (isCurrentOperation(generation)) {
        setError(describeError(cause));
        setRestoreRequest(
          createFocusRestoreRequest(origin ?? {
            scopeKey: getDetailsActionsScopeKey(),
            focusKey: getDetailsPlayFocusKey(),
          }),
        );
      }
    } finally {
      if (isCurrentOperation(generation)) {
        setBusy(false);
      }
    }
  }

  async function logout() {
    if (logoutPendingRef.current) {
      return;
    }

    logoutPendingRef.current = true;
    const generation = beginOperation();
    setBusy(true);
    setError('');
    try {
      await requestBridge('auth.logout');
      if (!isCurrentOperation(generation)) {
        return;
      }

      focusPolicy.clear();
      resetAuthenticatedState();
      setAuthState('login');
    } catch (cause) {
      if (isCurrentOperation(generation)) {
        setError(describeError(cause));
      }
    } finally {
      logoutPendingRef.current = false;
      if (isCurrentOperation(generation)) {
        setBusy(false);
      }
    }
  }

  function requireAuthentication() {
    beginOperation();
    window.setTimeout(() => {
      if (!mountedRef.current) {
        return;
      }

      focusPolicy.clear();
      resetAuthenticatedState();
      setBusy(false);
      setError('');
      setAuthState('login');
    }, 0);
  }

  function beginOperation(): number {
    operationGenerationRef.current += 1;
    return operationGenerationRef.current;
  }

  function isCurrentOperation(generation: number): boolean {
    return mountedRef.current && operationGenerationRef.current === generation;
  }

  function replaceHomeRows(rows: readonly HomeRow[]) {
    const snapshot = [...rows];
    homeRowsRef.current = snapshot;
    setHomeRows(snapshot);
  }

  function resetAuthenticatedState() {
    searchSnapshot.current = undefined;
    setOpenSearchKeyboard(false);
    playbackLaunchInFlightRef.current = false;
    playbackOriginRef.current = null;
    setClient(null);
    replaceHomeRows([]);
    setRouteStack([{ kind: 'home' }]);
    setActiveLibrary(null);
    setSelectedItem(null);
    setRestoreRequest(null);
  }

  return (
    <div className="app-root" data-device={isXbox ? 'xbox' : 'desktop'} data-auth={authState}>
      {authState === 'browse' && (error || busy) ? (
        <div className="app-notices">
          {error ? <p role="alert">{error}</p> : null}
          {busy ? <p aria-live="polite">Working…</p> : null}
        </div>
      ) : null}

      {authState === 'loading' ? (
        <LoadingSessionView
          busy={busy}
          error={error}
          onRetry={() => void bootstrap()}
        />
      ) : null}

      {authState === 'login' ? (
        <LoginView
          busy={busy}
          error={error}
          errorRequestId={loginErrorRequestId}
          credentialError={credentialError}
          onClearError={() => setError('')}
          nativeTextEntry={isXbox}
          onSubmit={login}
        />
      ) : null}

      {authState === 'browse' ? (
        <BrowseShell
          userName={client?.userName || '我的账户'}
          activeRoute={guideActiveRoute}
          defaultGuideFocus={
            currentRoute.kind === 'home' && !hasFocusableHomeContent(homeRows)
          }
          guideOverlayOnly={currentRoute.kind === 'details'}
          modalLayer={detailsLayer}
          onSwitchTab={openShellDestination}
          onNavigateTab={tab => openShellDestination(tab, true)}
          onLibraries={() => openShellDestination('libraries')}
          onFavorites={() => {
            if (currentRoute.kind !== 'favorites') {
              openShellDestination('favorites');
            }
          }}
          onHome={intent => void reloadHome(intent)}
          onLogout={() => void logout()}
          onNavigateBack={(target) => browseBack(target)}
          onNativeBack={() => void postNativeBack()}
          onSearch={() => {
            if (isXbox) setOpenSearchKeyboard(true);
            if (currentRoute.kind !== 'search') {
              openShellDestination('search');
            }
          }}
          restoreRequest={restoreRequest}
          routeStack={routeStack}
        >
          {currentRoute.kind === 'home' || currentRoute.kind === 'libraries' ? (
            <HomePage
              key={currentRoute.kind}
              showResumeInfo={!isXbox}
              busy={busy}
              restoreRequest={restoreRequest}
              rows={currentRoute.kind === 'libraries'
                ? homeRows.filter(row => row.kind === 'libraries')
                : homeRows}
              onOpenLibrary={openLibrary}
              onResume={(item, origin) => void playNatively(item, origin)}
              onOpenMedia={(item, origin) => void loadDetails(item.id, origin)}
            />
          ) : null}

          {currentRoute.kind === 'library' && client && activeLibrary ? (
            <LibraryPage
              busy={busy}
              client={client}
              library={activeLibrary}
              onAuthenticationRequired={requireAuthentication}
              restoreRequest={restoreRequest}
              onOpenMedia={(item, origin) => void loadDetails(item.id, origin)}
            />
          ) : null}

          {currentRoute.kind === 'search' && client ? (
          <SearchPage
            snapshot={searchSnapshot.current}
            onLeave={state => { searchSnapshot.current = state; }}
            client={client}
            nativeTextEntry={isXbox}
            openKeyboard={openSearchKeyboard}
            onKeyboardOpened={() => setOpenSearchKeyboard(false)}
            onOpenMedia={(item, origin) => void loadDetails(item.id, origin)}
          />
          ) : null}

          {currentRoute.kind === 'favorites' && client ? (
          <FavoritesPage
            client={client}
            onOpenMedia={(item, origin) => void loadDetails(item.id, origin)}
          />
          ) : null}

          {currentRoute.kind === 'details' && selectedItem ? (
            <DetailsPage
              key={selectedItem.id}
              onLayerChange={setDetailsLayer}
              onBack={() => browseBack()}
              onUpdate={updateUserData}
              busy={busy}
              item={selectedItem}
              restoreRequest={restoreRequest}
              onPlay={(item) => void playNatively(item)}
            />
          ) : null}
        </BrowseShell>
      ) : null}
    </div>
  );
}

function createClient(session: SessionBootstrap): EmbyWebClient {
  return new EmbyWebClient(session, createEmbyFetchTransport(session));
}

function resolveGuideActiveRoute(
  routeStack: readonly BrowseRoute[],
): BrowseShellProps['activeRoute'] {
  for (let index = routeStack.length - 1; index >= 0; index -= 1) {
    const route = routeStack[index];
    if (route.kind === 'libraries' || route.kind === 'search' || route.kind === 'favorites') {
      return { kind: route.kind };
    }
    if (route.kind === 'library') {
      return { kind: 'library', libraryId: route.libraryId };
    }
    if (route.kind === 'home') {
      return { kind: 'home' };
    }
  }
  return { kind: 'home' };
}

function hasFocusableHomeContent(rows: readonly HomeRow[]): boolean {
  return rows.some((row) =>
    row.items.some((item) => typeof item.id === 'string' && item.id.trim().length > 0),
  );
}

function resolveCoreRows(
  catalog: HomeCatalog,
  previousRows: readonly HomeRow[],
): HomeRow[] {
  const nextRowsByKey = new Map(catalog.rows.map((row) => [row.key, row]));
  const previousRowsByKey = new Map(previousRows.map((row) => [row.key, row]));
  const failedKinds = new Set(catalog.failedKinds);
  const result: HomeRow[] = [];

  for (const identity of coreRowOrder) {
    const nextRow = nextRowsByKey.get(identity.key);
    if (nextRow) {
      result.push(nextRow);
      continue;
    }

    if (failedKinds.has(identity.kind)) {
      const previousRow = previousRowsByKey.get(identity.key);
      if (previousRow) {
        result.push(previousRow);
      }
    }
  }

  return result;
}

function mergeRows(
  primaryRows: readonly HomeRow[],
  appendedRows: readonly HomeRow[],
): HomeRow[] {
  const seenKeys = new Set<string>();
  const result: HomeRow[] = [];

  for (const row of [...primaryRows, ...appendedRows]) {
    const key = row.key.trim();
    if (!key || row.items.length === 0 || seenKeys.has(key)) {
      continue;
    }

    seenKeys.add(key);
    result.push(row);
  }

  return result;
}

function isSupplementalRow(row: HomeRow): boolean {
  return row.key.startsWith('latest:');
}

function extractLibraries(rows: readonly HomeRow[]): LibraryView[] {
  const seenIds = new Set<string>();
  const libraries: LibraryView[] = [];

  for (const row of rows) {
    if (row.kind !== 'libraries') {
      continue;
    }

    for (const item of row.items) {
      if (!('collectionType' in item)) {
        continue;
      }

      const id = item.id.trim();
      if (!id || seenIds.has(id)) {
        continue;
      }

      seenIds.add(id);
      libraries.push({ ...item, id });
    }
  }

  return libraries;
}

function resolveSupplementalRows(
  libraries: readonly LibraryView[],
  catalog: LibraryLatestCatalog,
  previousRows: readonly HomeRow[],
): HomeRow[] {
  const nextRowsByKey = new Map(catalog.rows.map((row) => [row.key.trim(), row]));
  const previousRowsByKey = new Map(
    previousRows.map((row) => [row.key.trim(), row]),
  );
  const failedRowKeys = new Set(catalog.failedRowKeys.map((key) => key.trim()));
  const result: HomeRow[] = [];

  for (const library of libraries) {
    const key = `latest:${library.id}`;
    const nextRow = nextRowsByKey.get(key);
    if (nextRow) {
      result.push(nextRow);
      continue;
    }

    if (failedRowKeys.has(key)) {
      const previousRow = previousRowsByKey.get(key);
      if (previousRow) {
        result.push(previousRow);
      }
    }
  }

  return result;
}

function describeCatalogFailures(catalog: HomeCatalog): string {
  if (catalog.failedKinds.length === 0) {
    return '';
  }

  return catalog.failedKinds.length === coreRowOrder.length
    ? '无法加载 Emby 首页。'
    : '部分首页内容暂时无法加载。';
}

function describeError(cause: unknown): string {
  if (cause instanceof EmbyRequestError) {
    if (cause.status === 401 || cause.status === 403) {
      return '登录已过期，请重新登录。';
    }
    if (cause.status === 404) {
      return '该项目已不可用。';
    }
    if (cause.status >= 500) {
      return 'Emby 服务器暂时没有响应，请稍后重试。';
    }
    return '请求失败，请重试。';
  }

  if (cause instanceof TypeError) {
    return '无法连接到 Emby，请检查网络和服务器状态。';
  }

  if (cause instanceof Error && /timed?\s*out/i.test(cause.message)) {
    return '连接超时，请重试。';
  }

  return '请求失败，请重试。';
}

function loginErrorCode(cause: unknown) {
  return cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
}

function describeLoginError(cause: unknown): string {
  switch (loginErrorCode(cause)) {
    case 'login-credentials': return '登录被拒绝，请检查用户名、密码或账号权限。';
    case 'login-connection': return '无法连接，请检查地址、协议和端口。';
    case 'login-tls': return '安全连接失败，请检查 HTTPS 设置和服务器证书。';
    case 'login-timeout': return '连接超时，请检查服务器地址后重试。';
  }
  if (cause instanceof Error && /timed?\s*out/i.test(cause.message)) {
    return '连接超时，请检查服务器地址后重试。';
  }

  return '登录失败，请检查服务器地址、用户名和密码。';
}
