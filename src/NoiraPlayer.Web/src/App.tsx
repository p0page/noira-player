import { enterFromOrbit } from './components/serverOrbit';
import { ServerPicker } from './components/ServerPicker';
import { ServerRoutes, serverName } from './components/ServerRoutes';
import type { BootstrapResult } from './bridge';
import type { HostSessionExpiredEvent } from './generated/bridge.generated';
import { t, bilingual, useLanguage } from './i18n';
import type { ServerAddress } from './serverAddress';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  postNativeBack,
  requestBridge,
  subscribeHostLifecycle,
} from './bridge';
import {
  afterPlayback,
  loadHomeCatalog,
  loadLibraryLatestCatalog,
  type HomeCatalog,
  type HomeRow,
  type LibraryLatestCatalog,
} from './catalog/homeCatalog';
import { coreRowOrder } from './focus/regionNavigation';
import { accessDenied } from './embyError';
import { EmbyRequestError, EmbyWebClient } from './emby';
import { episodeList, playbackTitle, preferredEpisode } from './episodes';
import { BrowseTabHost } from './components/BrowseTabHost';
import { StartLoadingPass, useLoadingPill } from './components/LoadingPill';
import { browseTab } from './navigation/browseTabs';
import { BrowseShell, type BrowseShellProps } from './components/BrowseShell';
import { ArtworkContext } from './components/ArtworkImage';
import { LoadingSessionView, LoginView } from './components/AuthViews';
import { resolveSection, type ReturnIntent } from './focus/entryPolicy';
import { firstHomeTarget, getHomeRowScopeKey } from './components/MediaRow';
import { guideScopeKey } from './components/Guide';
import { useFocusNavigationPolicy } from './focus/FocusProvider';
import { useNavigationHistory } from './focus/navigationHistory';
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
import { HomePage, getVisibleRows } from './pages/HomePage';
import {
  DetailsPage,
  getDetailsActionsScopeKey,
  getDetailsPlayFocusKey,
} from './pages/DetailsPage';
import type { CastReturn } from './pages/CastPanel';
import type { TrackSelection } from './pages/mediaChoices';

import { LibraryPage } from './pages/LibraryPage';
import { FavoritesPage } from './pages/FavoritesPage';
import { SearchPage, type SearchSnapshot } from './pages/SearchPage';
import { createEmbyFetchTransport } from './transport';
import type {
  LibraryView,
  MediaItem,
  SessionBootstrap,
} from './types';

type CastSnapshot = CastReturn & { selection: TrackSelection };
type AuthState = 'loading' | 'login' | 'browse';

export function App() {
  const focusPolicy = useFocusNavigationPolicy();
  const [directory, setDirectory] = useState<BootstrapResult>();
  const [localStop, setLocalStop] = useState<SessionBootstrap['localStop']>();
  const [renewal, setRenewal] = useState<{id: string; snapshot: BootstrapResult}>();
  const pendingRenewal = useRef('');
  const [editingLogin, setEditingLogin] = useState(false);
  const [deferredExpiry, deferExpiry] = useState<HostSessionExpiredEvent>();
  const restoringScope = useRef('');
  const resumeRequest = useRef<{id:string; source?:string; ticks?:number; serverId:string; scope:string} | null>(null);
  const [routeMenu, setRouteMenu] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [accountRequested, setAccountRequested] = useState(false);
  const currentServer = directory?.servers?.find(s => s.id === directory.activeServerId);
  const [isXbox, setIsXbox] = useState(false);
  const searchSnapshot = useRef<SearchSnapshot | undefined>(undefined);
  const [openSearchKeyboard, setOpenSearchKeyboard] = useState(false);
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [client, setClient] = useState<EmbyWebClient | null>(null);
  const activeClient = useRef<EmbyWebClient | null>(null);
  const [homeRows, setHomeRows] = useState<HomeRow[]>([]);
  const navigation = useNavigationHistory();
  const deck = useRef<React.ComponentRef<typeof BrowseTabHost>>(null);
  const routeStack = navigation.stack;
  const [activeLibrary, setActiveLibrary] = useState<LibraryView | null>(null);
  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(null);
  const detailHistory = useRef<{ item: MediaItem; episodes: MediaItem[]; snapshot: CastSnapshot }[]>([]);
  const [initialCast, setInitialCast] = useState<CastSnapshot>();
  const [episodes, setEpisodes] = useState<MediaItem[]>([]);
  const [restoreRequest, setRestoreRequest] =
    useState<FocusRestoreRequest | null>(null);
  const [detailsLayer, setDetailsLayer] = useState<BrowseShellProps['modalLayer']>();
  const [busy, setBusy] = useState(false);
  const { start: showLoading, pill } = useLoadingPill(busy);
  const [error, setError] = useState('');
  const [credentialError, setCredentialError] = useState(false);
  const [reauth, setReauth] = useState<Pick<SessionBootstrap, 'serverUrl' | 'userName'>>();
  const [loginErrorRequestId, setLoginErrorRequestId] = useState(0);
  const bootstrapStartedRef = useRef(false);
  const mountedRef = useRef(false);
  const operationGenerationRef = useRef(0);
  const logoutPendingRef = useRef(false);
  const playbackLaunchInFlightRef = useRef(false);
  const playbackOriginRef = useRef<FocusTarget | null>(null);
  const launchSequence = useRef(0);
  const playbackId = useRef('');
  const playbackItem = useRef<MediaItem | null>(null);
  const homeRowsRef = useRef<readonly HomeRow[]>([]);
  const homeGeneration = useRef(0);
  const visibleResumeIds = useRef(new Set<string>());
  useEffect(() => {
    const route = routeStack[routeStack.length - 1];
    visibleResumeIds.current = new Set(route?.kind === 'details' && selectedItem
      ? [selectedItem.id] : route?.kind === 'home' ? homeRows.flatMap(row => row.items.map(i => i.id)) : []);
    activeClient.current?.progress.recheckVisible(visibleResumeIds.current);
  }, [routeStack, selectedItem, homeRows]);
  const verifyHome = useRef(false);
  const supplemental = useRef<readonly HomeRow[] | null>(null);
  const currentRoute: BrowseRoute = routeStack[routeStack.length - 1] ?? {
    kind: 'home',
  };
  const guideActiveRoute = resolveGuideActiveRoute(routeStack);
  const tab = browseTab(currentRoute.kind);
  const [previewEntry, setPreviewEntry] = useState<FocusTarget | null>(null);

  useEffect(() => {
    if (!verifyHome.current || authState !== 'browse' || currentRoute.kind !== 'home' ||
        supplemental.current !== homeRows) return;
    // Only a committed supplemental Home render can satisfy the Windows package check.
    verifyHome.current = false;
    supplemental.current = null;
    const rows = getVisibleRows(homeRows);
    const items = (kind: HomeRow['kind']) => rows.filter(row => row.kind === kind).flatMap(row => row.items);
    const libraries = items('libraries');
    void requestBridge('diagnostics.homeRendered', {
      page: 'Home', renderStage: 'supplemental', rowCount: rows.length,
      libraryCount: libraries.length, libraryWithIdCount: libraries.filter(library => library.id.trim()).length,
      continueItemCount: items('resume').length, nextUpItemCount: items('nextUp').length,
      latestItemCount: items('latest').length,
    }).catch(() => { /* The external verifier fails closed if the report is missing. */ });
  }, [homeRows, authState, currentRoute.kind]);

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
      activeClient.current?.progress.clearStops();
      activeClient.current?.artwork.dispose();
    };
  }, []);

  useEffect(() => {
    return subscribeHostLifecycle((event) => {
      if (event.event === 'session-expired') {
        if (event.scope && event.scope === activeClient.current?.scope && event.serverId !== pendingRenewal.current)
          deferExpiry(event);
        return;
      }
      if (event.event === 'memory-pressure') {
        deck.current?.releaseParked();
        activeClient.current?.artwork.trim();
        return;
      }
      if (event.event === 'activated-home') {
        // A second launch is navigation, not cancellation of session work.
        if (routeMenu || pickerOpen || authState !== 'browse' || !activeClient.current || logoutPendingRef.current ||
            playbackLaunchInFlightRef.current) return;
        const activationRestoreTarget =
          currentRoute.kind === 'home' ? null : currentRoute.origin;
        beginOperation();
        playbackLaunchInFlightRef.current = false;
        playbackOriginRef.current = null;
        focusPolicy.resume();
        setBusy(false);
        navigation.reset();
        setActiveLibrary(null);
        clearDetails();
        setRestoreRequest(
          activationRestoreTarget
            ? createFocusRestoreRequest(activationRestoreTarget)
            : null,
        );
        return;
      }

      if (event.event === 'playback-report-result') {
        activeClient.current?.progress.report(event);
        return;
      }
      if (event.event !== 'playback-returned') {
        return;
      }

      if (event.playbackId && event.playbackId !== playbackId.current) return;
      if (!playbackLaunchInFlightRef.current) return;
      if (event.routeDirectory?.session?.scope && event.routeDirectory.session.scope === activeClient.current?.scope &&
          event.routeDirectory.activeServerId === directory?.activeServerId)
        setDirectory(event.routeDirectory);
      const launched = playbackItem.current;
      if (event.itemId && event.positionTicks != null) setLocalStop(undefined);
      const ticks = event.positionTicks;
      resumeRequest.current = event.resumeAfterLogin && launched && directory?.activeServerId && activeClient.current?.scope
        ? { id: launched.id, serverId:directory.activeServerId, scope:activeClient.current.scope,
            source: event.mediaSourceId || launched.mediaSourceId,
            ticks: ticks ?? launched.startPositionTicks } : null;
      const owner = activeClient.current;
      const correlated = !!event.playbackId && typeof event.completed === 'boolean';
      playbackItem.current = null;
      playbackId.current = '';
      if (owner && launched && event.itemId === launched.id && typeof ticks === 'number' &&
          Number.isSafeInteger(ticks) && (ticks > 0 || (correlated && ticks === 0))) {
        const source = event.mediaSourceId || launched.mediaSourceId;
        // A native source switch can outlive the duration of the originally launched cut.
        const item = source === launched.mediaSourceId ? launched : {
          ...launched, mediaSourceId:source, audioStreamIndex:undefined, subtitleStreamIndex:undefined,
          runtimeTicks:launched.versions?.find(v => v.id === source)?.runtimeTicks,
        };
        const position = event.completed ? 0 : ticks;
        const revision = owner.progress.recordStop(item, position, correlated, event.playbackId);
        const apply = (value: number, local: boolean) => {
          if (!mountedRef.current || activeClient.current !== owner) return;
          const patch = (card: MediaItem) => {
            if (card.id !== item.id) return card;
            return local ? owner.progress.withRecentStop(card) :
              { ...card, startPositionTicks:value, resumeBase:undefined };
          };
          setSelectedItem(current => current && patch(current));
          setEpisodes(list => list.map(patch));
          const search = searchSnapshot.current;
          if (search) searchSnapshot.current = { ...search, items:search.items.map(patch) };
          if (!local && revision && owner.progress.hasNewerStop(item, revision)) return;
          replaceHomeRows(afterPlayback(homeRowsRef.current, local ? patch(item) : {
            ...item, resumeBase:undefined }, value));
        };
        if (revision) apply(position, true);
        if (revision) owner.progress.monitor(item, revision, () => {
          if (activeClient.current !== owner || playbackLaunchInFlightRef.current ||
              !visibleResumeIds.current.has(item.id)) return;
          return owner.getItem(item.id);
        }, value => apply(value, false));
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
  }, [directory, routeMenu, pickerOpen, authState, currentRoute.kind, currentRoute.kind === 'details' ? currentRoute.itemId : '']);

  // A scoped notice can arrive just before a launch is rejected. The host
  // sends it only once. Consume it after playback or another form releases
  // the UI, and discard it if the user has signed in elsewhere in the meantime.
  useEffect(() => {
    if (!deferredExpiry || editingLogin || pendingRenewal.current ||
        playbackLaunchInFlightRef.current || logoutPendingRef.current) return;
    deferExpiry(undefined);
    if (activeClient.current?.scope === deferredExpiry.scope &&
        directory?.activeServerId === deferredExpiry.serverId)
      void renew(deferredExpiry.serverId);
  });

  async function renew(id: string) {
    if (pendingRenewal.current || playbackLaunchInFlightRef.current || logoutPendingRef.current) return;
    const owner = activeClient.current;
    if (restoringScope.current && owner?.scope === restoringScope.current) {
      setError(bilingual('登录后仍无法访问。请从服务器菜单重试。', 'Still denied. Retry from the server menu.'));
      return;
    }
    pendingRenewal.current = id;
    let presented = false;
    try {
      const snapshot = await requestBridge('auth.bootstrap');
      if (!mountedRef.current || activeClient.current !== owner || logoutPendingRef.current ||
          !snapshot.servers?.some(s => s.id === id && s.expired)) return;
      if (id === directory?.activeServerId) {
        beginOperation();
        setBusy(false);
      }
      presented = true;
      setRenewal({id, snapshot});
      return;
    } catch (cause) { setError(describeError(cause)); }
    finally {
      if (!presented && pendingRenewal.current === id) {
        pendingRenewal.current = '';
        if (resumeRequest.current?.serverId === id) resumeRequest.current = null;
      }
    }
  }

  function cancelRenewal(_enter?: boolean, snapshot?: BootstrapResult) {
    if (!renewal) return;
    // Back always abandons the pending operation, even if login already won
    // the race. Rebind a committed session without launching playback.
    resumeRequest.current = null;
    if (snapshot?.session && snapshot.revision !== renewal.snapshot.revision) {
      void signedIn(snapshot);
      return;
    }
    const latest = snapshot ?? renewal.snapshot;
    pendingRenewal.current = '';
    setRenewal(undefined);
    if (routeMenu || pickerOpen) {
      // Keep the mounted editor and its unsaved draft. Never retry it on Back.
      setDirectory(previous => previous && ({...previous, revision: latest.revision,
        servers: latest.servers}));
      return;
    }
    void applyServers(latest);
  }

  async function signedIn(result: BootstrapResult) {
    if (!renewal || pendingRenewal.current !== renewal.id || !mountedRef.current) return;
    const previous = directory?.session;
    const request = resumeRequest.current;
    const resume = request?.serverId === renewal.id && request.scope === previous?.scope ? request : null;
    pendingRenewal.current = '';
    resumeRequest.current = null;
    setRenewal(undefined);
    if (renewal.id !== directory?.activeServerId) {
      // Renewing a saved account can coincide with expiry of the account
      // currently being browsed. Preserve that scope for its pending notice.
      setDirectory(previous => !result.session && previous?.session
        ? {...previous, servers:result.servers, revision:result.revision} : result);
      return;
    }
    if (!result.session || result.activeServerId !== renewal.id || result.session.userId !== previous?.userId) {
      await applyServers(result);
      return;
    }
    setDirectory(result);
    setError('');
    const generation = beginOperation();
    const owner = bindSession(result.session);
    if (currentRoute.kind === 'details') setLocalStop(undefined);
    restoringScope.current = owner.scope ?? '';
    try {
      if (resume) {
        const item = await owner.getItem(resume.id);
        if (!isCurrentOperation(generation)) return;
        if (item.id !== resume.id || (resume.source && item.versions?.length &&
            !item.versions.some(version => version.id === resume.source))) {
          if (item.id === resume.id && currentRoute.kind === 'details' && currentRoute.itemId === item.id)
            setSelectedItem(item);
          setError(bilingual('原片源已不可用，请重新选择片源。', 'The original version is unavailable. Choose a version again.'));
          return;
        }
        // Item details can omit versions. The native open must still verify
        // the exact cut against PlaybackInfo before applying its timestamp.
        await playNatively({...item, mediaSourceId: resume.source, startPositionTicks: resume.ticks}, undefined, 'resume');
      } else if (!routeMenu && !pickerOpen && currentRoute.kind === 'home') {
        await loadHome(owner, generation);
      } else if (!routeMenu && !pickerOpen && currentRoute.kind === 'details') {
        const item = await owner.getItem(currentRoute.itemId);
        if (isCurrentOperation(generation)) {
          setSelectedItem(item);
          setLocalStop(result.session.localStop);
        }
      }
    } catch (cause) {
      if (isCurrentOperation(generation)) setError(describeError(cause));
    } finally {
      if (restoringScope.current === owner.scope) restoringScope.current = '';
      if (isCurrentOperation(generation)) setBusy(false);
    }
  }

  async function bootstrap() {
    const generation = beginOperation();
    setBusy(true);
    setError('');
    setAuthState('loading');

    try {
      const result = await requestBridge('auth.bootstrap');
      if (!isCurrentOperation(generation)) {
        return;
      }

      setDirectory(result);
      setPickerOpen(!result.session && !!result.servers?.length);
      verifyHome.current = result.reportHome === true;
      if (result.language) useLanguage(result.language);
      setIsXbox(result.isXbox === true);
      if (!result.session) {
        resetAuthenticatedState();
        setAuthState('login');
        return;
      }

      const nextClient = bindSession(result.session);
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
      showLoginError(t('请填写服务器地址和用户名。'));
      return;
    }
    if (!address) {
      showLoginError(t('请输入有效的 IP 或域名，端口范围为 1–65535。'));
      return;
    }

    const generation = beginOperation();
    setBusy(true);
    setError('');

    try {
      const result = await requestBridge(
        'auth.login',
        {
          serverUrl: address.url,
          ...(directory?.revision && { revision: directory.revision }),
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

      setDirectory(result);
      setAuthState('loading');
      const nextClient = bindSession(result.session);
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
    showLoading();
    const revision = ++homeGeneration.current;
    const catalog = await loadHomeCatalog(nextClient);
    if (!isCurrentOperation(generation)) {
      return;
    }

    const coreRows = nextClient.progress.reconcileResume(resolveCoreRows(catalog, homeRowsRef.current),
      catalog.deniedKinds?.includes('resume') === true);
    const libraries = extractLibraries(coreRows);
    const libraryRows = new Set(libraries.map(library => 'latest:' + library.id));
    const retainedSupplementalRows = homeRowsRef.current.filter(row => libraryRows.has(row.key));
    const initialRows = mergeRows(coreRows, retainedSupplementalRows);
    const previousScopes = homeRowsRef.current.map(row => getHomeRowScopeKey(row.key));
    const destinations = initialRows.map(firstHomeTarget).filter((t): t is FocusTarget => !!t);
    const entry = intent?.current() ? resolveSection(intent.target, previousScopes, destinations)
      : authState === 'login' || (nextClient.scope && client !== nextClient) ? destinations[0] : null;
    replaceHomeRows(initialRows);
    navigation.reset();
    setActiveLibrary(null);
    clearDetails();
    setRestoreRequest(entry ? createFocusRestoreRequest(entry) : null);
    setAuthState('browse');
    setError(describeCatalogFailures(catalog));
    setBusy(false);

    const supplementalCatalog = await loadLibraryLatestCatalog(
      nextClient,
      libraries,
    );
    if (!mountedRef.current || activeClient.current !== nextClient || revision !== homeGeneration.current) {
      return;
    }

    const supplementalRows = resolveSupplementalRows(
      libraries,
      supplementalCatalog,
      homeRowsRef.current.filter(isSupplementalRow),
    );
    // A tab change cancels navigation, not the remaining catalog downloads.
    // Do not roll back progress written while these requests were in flight.
    replaceHomeRows(mergeRows(homeRowsRef.current.filter(row => !isSupplementalRow(row)), supplementalRows));
    if (verifyHome.current) supplemental.current = homeRowsRef.current;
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
    clearDetails();
    setRestoreRequest(null);
    navigation.forward(nextStack);
  }

  function openShellDestination(kind: 'home' | 'search' | 'favorites' | 'libraries', entry: 'guide' | 'content' = 'content') {
    if (logoutPendingRef.current || !client) {
      return;
    }

    const origin: FocusTarget = {
      scopeKey: guideScopeKey,
      focusKey: `guide:${kind}`,
    };
    const homeTargets = homeRows.map(firstHomeTarget).filter((t): t is FocusTarget => !!t);
    navigation.leave(homeTargets);
    const libraries = homeRows.find(row => row.kind === 'libraries');
    const available = kind === 'home' ? homeTargets : [firstHomeTarget(libraries)].filter((t): t is FocusTarget => !!t);
    const visit = kind === 'search' ? undefined : navigation.destination(kind, available);
    const saved = visit?.stack?.at(-1);
    const library = saved?.kind === 'library'
      ? extractLibraries(homeRows).find(l => l.id === saved.libraryId && l.collectionType === saved.collectionType)
      : undefined;
    const nextStack: readonly BrowseRoute[] = library && visit?.stack ? visit.stack : kind === 'home'
      ? [{ kind: 'home' }]
      : pushRoute([{ kind: 'home' }], { kind, origin });
    beginOperation();
    setBusy(false);
    setError('');
    setActiveLibrary(library ?? null);
    clearDetails();
    const target = saved?.kind === 'library' && !library ? firstHomeTarget(libraries) : visit?.target;
    setPreviewEntry(entry === 'guide' ? target ?? null : null);
    const first = entry === 'guide' ? origin : target ?? (kind === 'search' ? null : origin);
    setRestoreRequest(first ? createFocusRestoreRequest(first) : null);
    navigation.switchTo(nextStack, visit);
  }

  function clearDetails() {
    detailHistory.current = [];
    setInitialCast(undefined);
    setSelectedItem(null);
  }

  async function loadDetails(itemId: string, origin: FocusTarget, chosen?: MediaItem,
    work?: { snapshot: CastSnapshot; signal: AbortSignal }) {
    if (logoutPendingRef.current) {
      return;
    }
    if (!client) {
      setAuthState('login');
      return;
    }

    const sourceStack = routeStack;
    const generation = beginOperation();
    const cancel = () => {
      if (!isCurrentOperation(generation)) return;
      beginOperation();
      setBusy(false);
    };
    work?.signal.addEventListener('abort', cancel);
    showLoading();
    setBusy(true);
    setError('');
    try {
      const current = () => isCurrentOperation(generation);
      const root = await client.getItem(itemId);
      if (!current()) return;
      let list = chosen ? episodes : [];
      let item = root;
      if (root.type === 'Series' || root.type === 'Season') {
        list = await episodeList(client, root, current);
        if (!current()) return;
        const candidates = root.type === 'Season'
          ? list.filter(e => e.seasonId ? e.seasonId === root.id : e.parentIndexNumber === root.indexNumber)
          : list;
        const target = client.progress.lastPartialEpisode(candidates) ?? preferredEpisode(candidates);
        if (!target) {
          setError(t('该剧暂无可播放的单集，请检查媒体库。'));
          return;
        }
        item = await client.getItem(target.id);
        if (!item.credits?.length && root.credits?.length) item = { ...item, credits: root.credits };
        chosen = target;
      }
      if (chosen) {
        if (item.type !== 'Episode' || item.id !== chosen.id) throw new Error('Unexpected episode');
        item = { ...item, seriesName: item.seriesName || chosen.seriesName,
          seriesId: item.seriesId || chosen.seriesId, seasonId: item.seasonId || chosen.seasonId,
          parentIndexNumber: item.parentIndexNumber ?? chosen.parentIndexNumber,
          indexNumber: item.indexNumber ?? chosen.indexNumber,
          startPositionTicks: item.startPositionTicks ?? chosen.startPositionTicks };
      }
      if (!isCurrentOperation(generation)) {
        return;
      }

      const nextStack = (currentRoute.kind === 'details' ? replaceRoute : pushRoute)(sourceStack, {
        kind: 'details',
        itemId: item.id,
        origin,
      });
      if (nextStack === sourceStack) {
        return;
      }

      if (work && selectedItem) {
        detailHistory.current.push({ item: selectedItem, episodes, snapshot: work.snapshot });
      }
      setInitialCast(undefined);
      setEpisodes(list);
      setSelectedItem(item);
      if (item.type === 'Episode' && item.seriesId && !list.length) {
        void episodeList(client, item, current).then(result => {
          if (current()) setEpisodes(result.map(e => client.progress.withRecentStop(e)));
        }).catch(() => {
          if (current()) setError(t('未能加载选集，请返回后重试。'));
        });
      }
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
      setRestoreRequest(chosen || work ? createFocusRestoreRequest({
        scopeKey: getDetailsActionsScopeKey(), focusKey: getDetailsPlayFocusKey(),
      }) : null);
      navigation.forward(nextStack);
      return true;
    } catch (cause) {
      if (!work && isCurrentOperation(generation)) setError(describeError(cause));
    } finally {
      work?.signal.removeEventListener('abort', cancel);
      if (isCurrentOperation(generation)) setBusy(false);
    }
  }

  function browseBack(restoreTarget?: FocusTarget) {
    if (currentRoute.kind === 'details' && detailHistory.current.length) {
      const previous = detailHistory.current.pop()!;
      beginOperation();
      setBusy(false);
      setError('');
      setRestoreRequest(null);
      setSelectedItem(previous.item);
      setEpisodes(previous.episodes);
      setInitialCast(previous.snapshot);
      navigation.forward(replaceRoute(routeStack, { ...currentRoute, itemId: previous.item.id }));
      return;
    }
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
    navigation.back(nextStack);
    clearDetails();
    if (decision.route.kind === 'home' || decision.route.kind === 'libraries') {
      setActiveLibrary(null);
    }
  }

  async function updateUserData(field: 'favorite' | 'played', value: boolean) {
    if (!selectedItem) return;
    const itemId = selectedItem.id;
    const updated = await requestBridge(
      'emby.setUserData', { itemId, field, value, ...(client?.scope && { scope: client.scope }) },
    );
    if (!mountedRef.current || activeClient.current !== client) return;
    const patch = field === 'played' ? { ...updated, resumeBase:undefined } : updated;
    if (field === 'played') {
      client?.progress.clearItem(itemId);
      if (localStop?.itemId === itemId) setLocalStop(undefined);
    }
    client?.browse.update(itemId, patch);
    setEpisodes(list => list.map(e => e.id === itemId ? { ...e, ...patch } : e));
    setSelectedItem(current => current?.id === itemId ? { ...current, ...patch } : current);
    if (field === 'played') {
      replaceHomeRows(homeRowsRef.current.map(row => row.kind === 'resume'
        ? { ...row, items: row.items.filter(item => item.id !== itemId) } : row));
    }
  }

  async function playNatively(item: MediaItem, origin?: FocusTarget, position?: 'explicit' | 'resume') {
    if (item.type === 'Series' || item.type === 'Season') {
      if (origin) await loadDetails(item.id, origin);
      return;
    }
    if (logoutPendingRef.current || playbackLaunchInFlightRef.current) {
      return;
    }

    playbackLaunchInFlightRef.current = true;
    const launchingId = playbackId.current = String(++launchSequence.current);
    activeClient.current?.progress.begin(playbackId.current);
    playbackItem.current = item;
    playbackOriginRef.current = origin ?? null;
    // Playback covers the existing details page, it does not replace it.
    // Keep its pending episode and track loads until navigation invalidates them.
    const generation = currentRoute.kind === 'details' ? operationGenerationRef.current : beginOperation();
    focusPolicy.pause();
    showLoading();
    setBusy(true);
    setError('');
    setRestoreRequest(null);
    try {
      await requestBridge('playback.nativePlayItem', {
        ...(activeClient.current?.scope && { scope: activeClient.current.scope }),
        itemId: item.id,
        itemName: playbackTitle(item),
        playbackId: playbackId.current,
        startPositionTicks: position ? item.startPositionTicks ?? 0 :
          activeClient.current?.progress.resolvePosition(item) ?? 0,
        mediaSourceId: item.mediaSourceId ?? '',
        ...(position === 'resume' && item.mediaSourceId && { requireMediaSource: true }),
        ...(item.versions?.length && { versions: item.versions }),
        ...(item.audioStreamIndex != null && { audioStreamIndex: item.audioStreamIndex }),
        subtitleLanguage: document.documentElement.lang || 'zh-CN',
        ...(item.subtitleStreamIndex != null && { subtitleStreamIndex: item.subtitleStreamIndex }),
        runtimeTicks: item.runtimeTicks ?? 0,
      });
    } catch (cause) {
      if (playbackId.current !== launchingId) return;
      playbackLaunchInFlightRef.current = false;
      playbackId.current = '';
      playbackItem.current = null;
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
      if (isCurrentOperation(generation) && (!playbackId.current || playbackId.current === launchingId)) {
        setBusy(false);
      }
    }
  }

  async function applyServers(result: BootstrapResult) {
    if (!mountedRef.current) return;
    setDirectory(result);
    if (result.session && result.session.scope === activeClient.current?.scope) return;
    const generation = beginOperation();
    focusPolicy.clear();
    resetAuthenticatedState();
    setError('');
    setAccountRequested(false);
    setPickerOpen(!result.session && !!result.servers?.length);
    if (!result.session) {
      setBusy(false);
      setAuthState('login');
      return;
    }
    setAuthState('loading');
    setBusy(true);
    try {
      await loadHome(bindSession(result.session), generation);
    } catch (cause) {
      if (isCurrentOperation(generation)) setError(describeError(cause));
    } finally {
      if (isCurrentOperation(generation)) setBusy(false);
    }
  }

  async function logout() {
    if (logoutPendingRef.current) {
      return;
    }

    logoutPendingRef.current = true;
    const generation = beginOperation();
    showLoading();
    setBusy(true);
    setError('');
    try {
      if (currentServer && directory?.revision) {
        const result = await requestBridge('servers.change', {
          action:'remove', serverId:currentServer.id, revision:directory.revision,
        });
        logoutPendingRef.current=false;
        await applyServers(result);
        return;
      }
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

  function bindSession(session: SessionBootstrap) {
    resumeRequest.current = null;
    setReauth(undefined);
    setCredentialError(false);
    setLocalStop(session.localStop);
    const transport = createEmbyFetchTransport(session);
    const nextClient: EmbyWebClient = new EmbyWebClient(session, async (input, init) => {
      const response = await transport(input, init).catch(cause => {
        if (accessDenied(cause) && activeClient.current === nextClient) nextClient.progress.clearStops();
        throw cause;
      });
      if (response.status === 403 && activeClient.current === nextClient) nextClient.progress.clearStops();
      // Directory sessions get a scoped host notice. Only legacy clients handle 401 directly.
      if (response.status === 401 && !nextClient.scope && activeClient.current === nextClient && !logoutPendingRef.current)
        requireAuthentication();
      return response;
    });
    activeClient.current?.progress.clearStops();
    activeClient.current?.artwork.dispose();
    activeClient.current = nextClient;
    setClient(nextClient);
    return nextClient;
  }

  function requireAuthentication() {
    if (!activeClient.current) return;
    const previous = activeClient.current.loginHint;
    activeClient.current.progress.clearStops();
    activeClient.current.artwork.dispose();
    activeClient.current = null;
    const generation = beginOperation();
    window.setTimeout(() => {
      if (!isCurrentOperation(generation)) {
        return;
      }

      focusPolicy.clear();
      resetAuthenticatedState();
      setReauth(previous);
      setCredentialError(!!previous?.userName);
      setBusy(false);
      setError(t('登录已过期，请重新登录。'));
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
    resumeRequest.current = null;
    playbackId.current = '';
    navigation.clear();
    setPreviewEntry(null);
    activeClient.current?.progress.clearStops();
    activeClient.current?.artwork.dispose();
    activeClient.current = null;
    setReauth(undefined);
    setCredentialError(false);
    playbackItem.current = null;
    setEpisodes([]);
    searchSnapshot.current = undefined;
    setOpenSearchKeyboard(false);
    playbackLaunchInFlightRef.current = false;
    playbackOriginRef.current = null;
    setClient(null);
    setLocalStop(undefined);
    replaceHomeRows([]);
    navigation.reset();
    setActiveLibrary(null);
    clearDetails();
    setRestoreRequest(null);
  }

  return (
    <div className="app-root" data-device={isXbox ? 'xbox' : 'desktop'} data-auth={authState}>
      <div className="session-background" inert={!!renewal && !editingLogin}>
      {pill}
      {authState === 'browse' && busy ? (
        <span className="loading-status" role="status">{bilingual('正在加载…', 'Loading…')}</span>
      ) : null}
      {authState === 'browse' && error ? (
        <div className="app-notices">
          <p role="alert">{error}</p>
        </div>
      ) : null}

      {authState === 'loading' ? (
        <LoadingSessionView
          busy={busy}
          error={error}
          onRetry={() => void bootstrap()}
        />
      ) : null}

      {authState === 'login' && !pickerOpen ? (
        <LoginView
          initialAccount={reauth}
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
          key={client?.scope}
          userName={client?.userName || t('我的账户')}
          serverName={currentServer && serverName(currentServer, directory?.servers)}
          iconSeed={currentServer?.iconSeed}
          serversOpen={pickerOpen || routeMenu}
          showAccount={accountRequested}
          onAccountClosed={() => setAccountRequested(false)}
          onServers={currentServer ? () => {
            if (!playbackLaunchInFlightRef.current && !logoutPendingRef.current) {
              if (currentServer.routes?.length) setRouteMenu(true);
              else setPickerOpen(true);
            }
          } : undefined}
          activeRoute={guideActiveRoute}
          defaultGuideFocus={
            currentRoute.kind === 'home' && !hasFocusableHomeContent(homeRows)
          }
          guideOverlayOnly={currentRoute.kind === 'details'}
          modalLayer={detailsLayer}
          previewEntry={previewEntry}
          onSwitchTab={openShellDestination}
          onLibraries={() => openShellDestination('libraries')}
          onFavorites={() => {
            if (currentRoute.kind !== 'favorites') {
              openShellDestination('favorites');
            }
          }}
          onHome={intent => currentRoute.kind === 'home' ? void reloadHome(intent) : openShellDestination('home')}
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
          <ArtworkContext.Provider value={client?.artwork}>
          <StartLoadingPass.Provider value={showLoading}>
          {client && <BrowseTabHost ref={deck} tab={tab}>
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

            {currentRoute.kind === 'library' && activeLibrary ? (
              <LibraryPage
                busy={busy}
                client={client}
                library={activeLibrary}
                previewTarget={previewEntry}
                restoreRequest={restoreRequest}
                onOpenMedia={(item, origin) => void loadDetails(item.id, origin)}
              />
            ) : null}

            {currentRoute.kind === 'favorites' ? (
              <FavoritesPage
                client={client}
                onOpenMedia={(item, origin) => void loadDetails(item.id, origin)}
              />
            ) : null}
          </BrowseTabHost>}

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

          {currentRoute.kind === 'details' && selectedItem ? (
            <DetailsPage
              key={selectedItem.id}
              peopleClient={client ?? undefined}
              initialCast={initialCast}
              onWork={async (id, snapshot, signal) => !busy &&
                !!(await loadDetails(id, currentRoute.origin, undefined, { snapshot, signal }))}
              episodes={episodes}
              onEpisode={episode => {
                if (episode.id !== selectedItem.id && !busy)
                  void loadDetails(episode.id, currentRoute.origin, episode);
              }}
              onLayerChange={setDetailsLayer}
              onBack={() => browseBack()}
              onUpdate={updateUserData}
              busy={busy}
              item={selectedItem}
              localStop={localStop}
              restoreRequest={restoreRequest}
              resolvePosition={(item, source) => client?.progress.resolvePosition(item, source) ?? 0}
              onPlay={(item, position) => void playNatively(item, undefined, position)}
            />
          ) : null}
          </StartLoadingPass.Provider>
          </ArtworkContext.Provider>
        </BrowseShell>
      ) : null}
      {routeMenu && currentServer && directory && <ServerRoutes onExpired={renew} initial="home" server={currentServer}
        directory={directory} xbox={isXbox} openServers={() => { setRouteMenu(false); setPickerOpen(true); }}
        onResult={applyServers} close={() => {
          setRouteMenu(false);
          if (currentServer.expired) { void bootstrap(); return; }
          setRestoreRequest(createFocusRestoreRequest({scopeKey:guideScopeKey,focusKey:'guide:logout'}));
        }} />}
      {pickerOpen && directory?.servers?.length ? (
        <ServerPicker directory={directory} xbox={isXbox} onExpired={renew} onFormChange={setEditingLogin}
          onResult={(result, enter) => enter && result.session
            ? enterFromOrbit(() => applyServers(result)) : applyServers(result)}
          onClose={enter => {
            if (currentServer?.expired) { void bootstrap(); return; }
            if (!currentServer) { void postNativeBack(); return; }
            const close = () => {
              setPickerOpen(false);
              setRestoreRequest(createFocusRestoreRequest({scopeKey:guideScopeKey,focusKey:'guide:logout'}));
            };
            if (enter) void enterFromOrbit(close);
            else close();
          }}
          onSettings={() => { setPickerOpen(false); setAccountRequested(true); }}
        />
      ) : null}
      </div>
      {renewal && !editingLogin && <ServerPicker key={renewal.id} renewId={renewal.id} directory={renewal.snapshot}
        saveRenewalOnly={renewal.id !== directory?.activeServerId} xbox={isXbox}
        onSettings={() => {}} onResult={signedIn} onClose={cancelRenewal} />}
    </div>
  );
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
  if (catalog.parentalControl) return bilingual('家长控制限制了访问。', 'Access restricted by parental controls.');
  if (catalog.deniedKinds?.length) return t('服务器拒绝访问，请检查账户权限。');
  if (catalog.failedKinds.length === 0) {
    return '';
  }

  return catalog.failedKinds.length === coreRowOrder.length
    ? t('无法加载 Emby 首页。')
    : t('部分首页内容暂时无法加载。');
}

function describeError(cause: unknown): string {
  switch (loginErrorCode(cause)) {
    case 'parental-control': return bilingual('家长控制限制了访问。', 'Access restricted by parental controls.');
    case 'access-denied': return t('服务器拒绝访问，请检查账户权限。');
    case 'session-tls': return t('安全连接失败，请检查 HTTPS 设置和服务器证书。');
    case 'session-timeout': return t('连接超时，请重试。');
    case 'session-unavailable': return bilingual('暂时无法验证账号，请重试。', 'Cannot verify this account. Try again.');
    case 'server-expired': return t('登录已过期，请重新登录。');
  }
  if (loginErrorCode(cause) === 'logout-incomplete') return t('未能清除登录信息，请重试退出登录。');
  if (cause instanceof EmbyRequestError) {
    if (cause.status === 403) return t('服务器拒绝访问，请检查账户权限。');
    if (cause.status === 401) {
      return t('登录已过期，请重新登录。');
    }
    if (cause.status === 404) {
      return t('该项目已不可用。');
    }
    if (cause.status >= 500) {
      return t('Emby 服务器暂时没有响应，请稍后重试。');
    }
    return t('请求失败，请重试。');
  }

  if (cause instanceof TypeError) {
    return t('无法连接到 Emby，请检查网络和服务器状态。');
  }

  if (cause instanceof Error && /timed?\s*out/i.test(cause.message)) {
    return t('连接超时，请重试。');
  }

  return t('请求失败，请重试。');
}

function loginErrorCode(cause: unknown) {
  return cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
}

function describeLoginError(cause: unknown): string {
  switch (loginErrorCode(cause)) {
    case 'session-unavailable': return t('无法保存登录信息，请重试。');
    case 'parental-control':
    case 'access-denied': return describeError(cause);
    case 'login-credentials': return t('登录被拒绝，请检查用户名、密码或账号权限。');
    case 'login-connection': return t('无法连接，请检查地址、协议和端口。');
    case 'login-tls': return t('安全连接失败，请检查 HTTPS 设置和服务器证书。');
    case 'login-timeout': return t('连接超时，请检查服务器地址后重试。');
  }
  if (cause instanceof Error && /timed?\s*out/i.test(cause.message)) {
    return t('连接超时，请检查服务器地址后重试。');
  }

  return t('登录失败，请检查服务器地址、用户名和密码。');
}
