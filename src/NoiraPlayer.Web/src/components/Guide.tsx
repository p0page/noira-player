import { ChevronRight, LogOut, Search } from 'lucide-react';
import type { FocusEvent, KeyboardEvent } from 'react';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import type { FocusRestoreRequest } from '../navigation/focusRequests';
import type { FocusTarget } from '../navigation/routes';

export type GuideActiveRoute =
  | { kind: 'home' }
  | { kind: 'libraries' }
  | { kind: 'search' }
  | { kind: 'favorites' }
  | { kind: 'library'; libraryId: string };

export interface GuideProps {
  userName?: string;
  activeRoute: GuideActiveRoute;
  defaultFocus?: boolean;
  disabled?: boolean;
  expanded: boolean;
  hidden?: boolean;
  onLibraries?: () => void;
  onFavorites: () => void;
  onHome: () => void;
  onLogout: () => void;
  onExpandedChange: (expanded: boolean) => void;
  onExitToContent: () => boolean;
  onKeyInteraction?: () => void;
  onSearch: () => void;
  restoreRequest?: FocusRestoreRequest | null;
}

export const guideScopeKey = 'home-guide';

const librariesFocusKey = 'guide:libraries';
const homeFocusKey = 'guide:home';
const searchFocusKey = 'guide:search';
const favoritesFocusKey = 'guide:favorites';
const logoutFocusKey = 'guide:logout';

export function Guide({
  userName,
  activeRoute,
  defaultFocus = false,
  disabled,
  expanded,
  hidden,
  onLibraries,
  onFavorites,
  onHome,
  onLogout,
  onExpandedChange,
  onExitToContent,
  onKeyInteraction,
  onSearch,
  restoreRequest,
}: GuideProps) {
  const orderedKeys = [homeFocusKey, librariesFocusKey, favoritesFocusKey, searchFocusKey, logoutFocusKey];

  function handleBlur(event: FocusEvent<HTMLElement>) {
    const nextTarget = event.relatedTarget;
    if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
      onExpandedChange(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    onKeyInteraction?.();
    const exitsToContent = event.key === 'Escape' || event.key === 'ArrowDown';
    if (!expanded || !exitsToContent) {
      return;
    }

    const restored = onExitToContent();
    if (restored || event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  return (
    <aside
      aria-expanded={expanded}
      aria-label="Guide"
      className={`guide${expanded ? ' guide--expanded' : ''}`}
      hidden={hidden}
      role="navigation"
      onBlurCapture={handleBlur}
      onFocusCapture={() => onExpandedChange(true)}
      onKeyDownCapture={handleKeyDown}
    >
      <FocusScope
        boundaryDirections={['left', 'right', 'up']}
        className="guide__scope"
        defaultFocusKey={defaultFocus ? homeFocusKey : undefined}
        orderedKeys={orderedKeys}
        restoreFocusKey={
          restoreRequest?.target.scopeKey === guideScopeKey
            ? restoreRequest.target.focusKey
            : undefined
        }
        restoreRequestId={
          restoreRequest?.target.scopeKey === guideScopeKey
            ? restoreRequest.requestId
            : undefined
        }
        scopeKey={guideScopeKey}
      >
        <div aria-hidden="true" className="guide__brand"><span className="launch-mark" />NOIRA</div>
        <div className="guide__destinations">
          <Focusable
            aria-current={activeRoute.kind === 'home' ? 'page' : undefined}
            aria-label="首页"
            className="guide__button"
            disabled={disabled}
            focusKey={homeFocusKey}
            onSelect={onHome}
          >首页</Focusable>
          {onLibraries && <Focusable
            aria-current={activeRoute.kind === 'library' || activeRoute.kind === 'libraries' ? 'page' : undefined}
            aria-label="媒体库"
            className="guide__button"
            disabled={disabled}
            focusKey={librariesFocusKey}
            onSelect={onLibraries}
          >媒体库</Focusable>}
          <Focusable
            aria-current={activeRoute.kind === 'favorites' ? 'page' : undefined}
            aria-label="收藏"
            className="guide__button"
            disabled={disabled}
            focusKey={favoritesFocusKey}
            onSelect={onFavorites}
          >收藏</Focusable>
          <span className="guide__lens" aria-hidden="true" />
        </div>
        <Focusable
          aria-current={activeRoute.kind === 'search' ? 'page' : undefined}
          aria-label="搜索"
          className="guide__button guide__button--search"
          disabled={disabled}
          focusKey={searchFocusKey}
          title="搜索"
          onSelect={onSearch}
        >
          <Search aria-hidden="true" strokeWidth={1.8} />
        </Focusable>
        <Focusable
          aria-label={userName ? `账户 · ${userName}` : '退出登录'}
          aria-haspopup={userName ? 'dialog' : undefined}
          className="guide__button guide__button--logout"
          disabled={disabled}
          focusKey={logoutFocusKey}
          title={userName || '退出登录'}
          onSelect={onLogout}
        >
          {userName ? <>
            <span className="account-orbit" />
            <span className="account-name">{userName}</span>
            <ChevronRight aria-hidden="true" />
          </> : <LogOut aria-hidden="true" size={24} strokeWidth={1.8} />}
        </Focusable>
      </FocusScope>
    </aside>
  );
}

export function getGuideFocusTarget(activeRoute: GuideActiveRoute): FocusTarget {
  const keys = {
    home: homeFocusKey,
    library: librariesFocusKey,
    libraries: librariesFocusKey,
    search: searchFocusKey,
    favorites: favoritesFocusKey,
  };
  return { scopeKey: guideScopeKey, focusKey: keys[activeRoute.kind] };
}
