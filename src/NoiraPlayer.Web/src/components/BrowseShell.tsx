import { flushSync } from 'react-dom';
import { t, bilingual } from '../i18n';
import { useLanguagePicker } from './LanguagePicker';
import { SettingsPanel } from './SettingsPanel';
import { useOwnerChange, useOwnerReader } from '../focus/spatialOwner';
import { useGridRowFeedback } from './useGridRowFeedback';
import { BrowseShellContext, useBrowseFocusOwner } from '../focus/browseOwner';
import { createInteractionClock, type ReturnIntent } from '../focus/entryPolicy';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { DetailsPanel } from '../pages/DetailsPanel';
import { isTextInput, useBrowseInput } from '../focus/useBrowseInput';
import { browseTab, type BrowseTab } from '../navigation/browseTabs';
import {
  createFocusRestoreRequest,
  type FocusRestoreRequest,
} from '../navigation/focusRequests';
import type { BrowseRoute, FocusTarget } from '../navigation/routes';
import {
  getGuideFocusTarget,
  Guide,
  guideScopeKey,
  settingsFocusKey,
  type GuideActiveRoute,
} from './Guide';

export interface BrowseShellLayer {
  onClose: () => void;
  returnTarget: FocusTarget;
}

interface TextInputEngagement {
  inputTarget: FocusTarget;
  onExit: () => void;
  returnTarget: FocusTarget;
}

export interface BrowseShellProps {
  userName?: string;
  serverName?: string;
  iconSeed?: number;
  serversOpen?: boolean;
  onServers?: () => void;
  showAccount?: boolean;
  onAccountClosed?: () => void;
  activeRoute: GuideActiveRoute;
  children: ReactNode;
  defaultGuideFocus?: boolean;
  guideHidden?: boolean;
  guideOverlayOnly?: boolean;
  modalLayer?: BrowseShellLayer;
  previewEntry?: FocusTarget | null;
  onSwitchTab?: (tab: BrowseTab, entry: 'guide' | 'content') => void;
  onLibraries?: () => void;
  onFavorites: () => void;
  onHome: (intent: ReturnIntent) => void;
  onLogout: () => void;
  onNavigateBack: (restoreTarget: FocusTarget) => void;
  onNativeBack: () => void;
  onSearch: () => void;
  overlayLayer?: BrowseShellLayer;
  restoreRequest?: FocusRestoreRequest | null;
  routeStack: readonly BrowseRoute[];
}

export function BrowseShell({
  userName, serverName, iconSeed, serversOpen, onServers, showAccount, onAccountClosed,
  activeRoute,
  children,
  defaultGuideFocus,
  guideHidden,
  guideOverlayOnly,
  modalLayer: pageModal,
  previewEntry,
  onSwitchTab,
  onLibraries,
  onFavorites,
  onHome,
  onLogout,
  onNavigateBack,
  onNativeBack,
  onSearch,
  overlayLayer,
  restoreRequest,
  routeStack,
}: BrowseShellProps) {
  const { ownerNode: spatialOwner } = useOwnerReader();
  const shell = useRef<HTMLDivElement>(null);
  useGridRowFeedback(shell);
  const clock = useRef(createInteractionClock()).current;
  const contentTargetRef = useRef<FocusTarget | null>(null);
  const guideReturnTargetRef = useRef<FocusTarget | null>(null);
  const textInputOriginRef = useRef<FocusTarget | null>(null);
  const [guideExpanded, setGuideExpanded] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsSaving = useRef(false);
  const settingsOrigin = { scopeKey: guideScopeKey, focusKey: settingsFocusKey };
  const modalLayer = settingsOpen
    ? { onClose: () => setSettingsOpen(false), returnTarget: settingsOrigin } : pageModal;
  const [tabPreview, setTabPreview] = useState<BrowseTab | null>(null);
  const previewing = tabPreview !== null && tabPreview === browseTab(activeRoute.kind);
  const [localRequest, setLocalRequest] = useState<{
    route: readonly BrowseRoute[]; parent?: FocusRestoreRequest | null; request: FocusRestoreRequest;
  } | null>(null);
  const contentRestoreRequest = localRequest?.route === routeStack && localRequest.parent === restoreRequest
    ? localRequest.request : null;
  const [guideRestoreRequest, setGuideRestoreRequest] =
    useState<FocusRestoreRequest | null>(null);
  const [textInputEngagement, setTextInputEngagement] =
    useState<TextInputEngagement | null>(null);
  // The returning page must measure its final safe area on the first layout.
  const guideUnavailable = guideHidden === true || (guideOverlayOnly === true && !guideExpanded);

  const restoreFocus = useCallback((target: FocusTarget) => {
    const request = createFocusRestoreRequest(target);
    if (target.scopeKey === 'home-guide') {
      setGuideRestoreRequest(request);
    } else {
      setLocalRequest({ route: routeStack, parent: restoreRequest, request });
    }
  }, [routeStack, restoreRequest]);

  const engageTextInput = useCallback(
    (inputTarget: FocusTarget, onExit: () => void) => {
      const currentRoute = routeStack[routeStack.length - 1];
      const routeOrigin =
        currentRoute && currentRoute.kind !== 'home'
          ? currentRoute.origin
          : null;
      const returnTarget =
        textInputOriginRef.current ??
        contentTargetRef.current ??
        routeOrigin ??
        inputTarget;
      setTextInputEngagement({ inputTarget, onExit, returnTarget });
    },
    [routeStack],
  );

  const releaseTextInput = useCallback((inputTarget: FocusTarget) => {
    setTextInputEngagement((current) =>
      current && targetsEqual(current.inputTarget, inputTarget) ? null : current,
    );
  }, []);

  const openGuide = useCallback(() => {
    if (textInputEngagement) {
      textInputEngagement.onExit();
      setTextInputEngagement(null);
      guideReturnTargetRef.current = textInputEngagement.inputTarget;
    } else {
      guideReturnTargetRef.current =
        readFocusTarget(spatialOwner()) ?? contentTargetRef.current;
    }
    setGuideExpanded(true);
    const guideRoute = !onLibraries && activeRoute.kind === 'library' ? { kind: 'home' as const } : activeRoute;
    setGuideRestoreRequest(createFocusRestoreRequest(getGuideFocusTarget(guideRoute)));
  }, [activeRoute, onLibraries, textInputEngagement, spatialOwner]);

  useEffect(() => {
    guideReturnTargetRef.current = null;
    // A child can already have requested entry for the new route (native search).
    setLocalRequest(current => current?.route === routeStack ? current : null);
  }, [routeStack]);

  const closeActiveLayer = useCallback(
    (layer: 'guide' | 'modal' | 'overlay' | 'textInput') => {
      switch (layer) {
        case 'guide':
          setGuideExpanded(false);
          setGuideRestoreRequest(null);
          break;
        case 'modal':
          modalLayer?.onClose();
          break;
        case 'overlay':
          overlayLayer?.onClose();
          break;
        case 'textInput':
          textInputEngagement?.onExit();
          setTextInputEngagement(null);
          break;
      }
    },
    [modalLayer, overlayLayer, textInputEngagement],
  );

  const [accountOpen, setAccountOpen] = useState(false);
  const [about, setAbout] = useState(false);
  const [accountIndex, setAccountIndex] = useState(0);
  const language = useLanguagePicker(() => setAccountIndex(1), () => window.location.reload());
  const aboutTitle = bilingual('隐私与许可', 'Privacy and licenses');
  const closeAccount = useCallback(() => {
    if (about) { setAbout(false); setAccountIndex(2); return; }
    if (language.open) { language.close(); return; }
    setAccountIndex(0);
    setAccountOpen(false);
    onAccountClosed?.();
    setGuideExpanded(true);
    restoreFocus({ scopeKey: 'home-guide', focusKey: 'guide:logout' });
  }, [restoreFocus, about, language.open, language.close, onAccountClosed]);

  // Guide travel and shoulders are two entry intents for the same route change.
  function switchTab(tab: BrowseTab, entry: 'guide' | 'content') {
    // Host messages are not discrete React events. Give the handoff the
    // same commit boundary as a key press, before the next paint/input.
    flushSync(() => {
      contentTargetRef.current = null;
      guideReturnTargetRef.current = null;
      setGuideRestoreRequest(null);
      setGuideExpanded(entry === 'guide');
      setTabPreview(entry === 'guide' ? tab : null);
      onSwitchTab?.(tab, entry);
    });
  }

  useEffect(() => {
    if (showAccount) setAccountOpen(true);
  }, [showAccount]);
  const inputProps = useBrowseInput({
    suspended: serversOpen,
    interact: clock.advance,
    state: () => {
      const returnTarget = previewing ? previewEntry : guideReturnTargetRef.current ?? contentTargetRef.current;
      return {
        routeStack,
        accountOpen,
        awaitingTabEntry: previewing,
        tabsDisabled: !onSwitchTab || guideHidden || isTextInput(spatialOwner()),
        layers: {
          // Owner commits synchronously. React may still be rendering the new
          // highlight when a quick Back immediately follows Up.
          guide: returnTarget && spatialOwner()?.closest('[data-focus-region="guide"]')
            ? { returnTarget } : undefined,
          modal: modalLayer,
          overlay: overlayLayer,
          textInput: textInputEngagement ?? undefined,
        },
      };
    },
    apply(decision) {
      switch (decision.kind) {
        case 'closeAccount':
          return closeAccount();
        case 'switchTab':
          return switchTab(decision.tab, 'content');
        case 'openGuide':
          if (!guideHidden) openGuide();
          return;
        case 'navigate':
          return onNavigateBack(decision.restoreTarget);
        case 'nativeBack':
          return onNativeBack();
        case 'closeLayer':
          if (decision.layer === 'modal' && settingsSaving.current) return;
          closeActiveLayer(decision.layer);
          return restoreFocus(decision.restoreTarget);
      }
    },
  });

  useOwnerChange(node => {
    const target = readFocusTarget(node);
    if (!target) return;
    if (target.scopeKey === 'home-guide') {
      if (!guideExpanded) guideReturnTargetRef.current = contentTargetRef.current;
      setGuideExpanded(true);
      return;
    }
    if (node.closest('[role=dialog]')) return;
    setGuideExpanded(false);
    setTabPreview(null);
    if (isTextInput(node)) {
      textInputOriginRef.current = contentTargetRef.current;
      return;
    }
    contentTargetRef.current = target;
    textInputOriginRef.current = null;
  });

  return (
    <div ref={shell} inert={serversOpen} className="tv-shell" data-focus-shell {...inputProps}>
      <div className="browse-content" inert={accountOpen || settingsOpen}>
        <Guide
          userName={serverName || userName} iconSeed={iconSeed}
          activeRoute={activeRoute}
          defaultFocus={defaultGuideFocus}
          disabled={guideUnavailable}
          expanded={!guideHidden && guideExpanded}
          hidden={guideUnavailable}
          onLibraries={onLibraries}
          onNavigateTab={onSwitchTab && (tab => switchTab(tab, 'guide'))}
          onFavorites={onFavorites}
          onHome={() => {
            const here = routeStack.at(-1)?.kind === 'home';
            onHome(clock.capture(here ? guideReturnTargetRef.current ?? contentTargetRef.current ??
              (previewing ? previewEntry ?? null : null) : null));
          }}
          onLogout={() => {
            if (onServers) onServers();
            else if (userName) setAccountOpen(true);
            else onLogout();
          }}
          onSearch={onSearch}
          onSettings={() => setSettingsOpen(true)}
          restoreRequest={
            guideRestoreRequest ??
            (restoreRequest?.target.scopeKey === 'home-guide'
              ? restoreRequest
              : null)
          }
        />
        <BrowseShellContext.Provider
          value={{
            contentRestoreRequest,
            holdEntry: previewing && (guideExpanded || accountOpen || settingsOpen),
            routeRequest: restoreRequest?.target.scopeKey === 'home-guide' ? null : restoreRequest ?? null,
            engageTextInput,
            clock,
            restoreFocus,
            releaseTextInput,
          }}
        >
          {children}
        </BrowseShellContext.Provider>
      </div>
      {language.panel}
      {settingsOpen && <SettingsPanel saving={settingsSaving} close={() => {
        setSettingsOpen(false);
        restoreFocus(settingsOrigin);
      }} />}
      {accountOpen && !language.open && <div className="account-panel">
        <DetailsPanel key={about ? 'about' : 'account'}
          initialIndex={accountIndex}
          title={about ? aboutTitle : userName || t('我的账户')} close={closeAccount}
          entries={about ? [] : [
            { title: t('退出登录'), choose: onLogout },
            { title: t('语言') + ' · ' + language.current.name, keepOpen: true, choose: language.show },
            { title: aboutTitle, keepOpen: true, choose: () => setAbout(true) },
          ]}>
          {about && <>
            <h3>Noira</h3>
            <p>{bilingual('登录信息、搜索、收藏和播放进度会发送至你选择的 Emby 服务器。请只连接你信任的服务器。',
              'Sign-in information, searches, favorites and playback progress go to your chosen Emby server. Only connect to a server you trust.')}</p>
            <p>{bilingual('本机保存语言、服务器和账户信息。访问令牌由 Windows 凭据保管库保存。退出登录可清除本机登录信息，不会删除服务器上的播放记录。',
              'Language, server and account details are stored locally. Windows Credential Locker stores your access token. Signing out clears the saved sign-in, not your history on the server.')}</p>
            <h3>FFmpeg</h3>
            <p>{bilingual('本应用使用 LGPL 2.1 或更高版本许可的 FFmpeg 库。第三方许可文件位于安装包的 Licenses 目录。',
              'This app uses FFmpeg libraries licensed under LGPL 2.1 or later. See Licenses in the app package for third-party notices.')}</p>
          </>}
        </DetailsPanel>
      </div>}
    </div>
  );
}

export function useBrowseShellContentRestoreRequest() {
  return useBrowseFocusOwner().contentRestoreRequest;
}

export function useBrowseShellTextInputEngagement() {
  const { engageTextInput, releaseTextInput } = useBrowseFocusOwner();
  return { engageTextInput, releaseTextInput };
}

function readFocusTarget(candidate: Element | null): FocusTarget | null {
  if (!(candidate instanceof HTMLElement)) {
    return null;
  }

  const focusKey = candidate.dataset.focusKey;
  const scopeKey = candidate
    .closest<HTMLElement>('[data-focus-scope]')
    ?.dataset.focusScope;
  return focusKey && scopeKey ? { focusKey, scopeKey } : null;
}

function targetsEqual(left: FocusTarget, right: FocusTarget): boolean {
  return left.scopeKey === right.scopeKey && left.focusKey === right.focusKey;
}
