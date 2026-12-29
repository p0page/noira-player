import { Planet } from './Planet';
import { t, bilingual } from '../i18n';
import { restoreProps } from '../focus/usePageFocus';
import { ChevronDown, ChevronRight, LogOut, Search, Settings } from 'lucide-react';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { navigatedTab } from '../focus/globalInputPolicy';
import type { BrowseTab } from '../navigation/browseTabs';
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
  iconSeed?: number;
  activeRoute: GuideActiveRoute;
  defaultFocus?: boolean;
  disabled?: boolean;
  expanded: boolean;
  hidden?: boolean;
  onLibraries?: () => void;
  onNavigateTab?: (tab: BrowseTab) => void;
  onFavorites: () => void;
  onHome: () => void;
  onLogout: () => void;
  onSearch: () => void;
  onSettings: () => void;
  restoreRequest?: FocusRestoreRequest | null;
}

export const guideScopeKey = 'home-guide';

const librariesFocusKey = 'guide:libraries';
const homeFocusKey = 'guide:home';
const searchFocusKey = 'guide:search';
export const settingsFocusKey = 'guide:settings';
const favoritesFocusKey = 'guide:favorites';
const logoutFocusKey = 'guide:logout';

export function Guide({
  userName, iconSeed,
  activeRoute,
  defaultFocus = false,
  disabled,
  expanded,
  hidden,
  onLibraries,
  onNavigateTab,
  onFavorites,
  onHome,
  onLogout,
  onSearch,
  onSettings,
  restoreRequest,
}: GuideProps) {
  const orderedKeys = [homeFocusKey, librariesFocusKey, favoritesFocusKey, searchFocusKey, settingsFocusKey, logoutFocusKey];

  return (
    <aside
      aria-expanded={expanded}
      aria-label={bilingual('主导航', 'Guide')}
      data-focus-guide
      className={`guide${expanded ? ' guide--expanded' : ''}`}
      hidden={hidden}
      role="navigation"
    >
      <FocusScope
        className="guide__scope"
        defaultFocusKey={defaultFocus ? homeFocusKey : undefined}
        orderedKeys={orderedKeys}
        onNavigate={key => {
          const tab = navigatedTab(key, activeRoute.kind);
          if (tab) onNavigateTab?.(tab);
        }}
        {...restoreProps(guideScopeKey, restoreRequest)}
        scopeKey={guideScopeKey}
      >
        <div aria-hidden="true" className="guide__brand"><span className="launch-mark" />NOIRA</div>
        <div className="guide__destinations" data-focus-tabs>
          <Focusable
            aria-current={activeRoute.kind === 'home' ? 'page' : undefined}
            aria-label={t('首页')}
            className="guide__button"
            disabled={disabled}
            focusKey={homeFocusKey}
            onSelect={onHome}
          >{t('首页')}</Focusable>
          {onLibraries && <Focusable
            aria-current={activeRoute.kind === 'library' || activeRoute.kind === 'libraries' ? 'page' : undefined}
            aria-label={t('媒体库')}
            className="guide__button"
            disabled={disabled}
            focusKey={librariesFocusKey}
            onSelect={onLibraries}
          >{t('媒体库')}</Focusable>}
          <Focusable
            aria-current={activeRoute.kind === 'favorites' ? 'page' : undefined}
            aria-label={t('收藏')}
            className="guide__button"
            disabled={disabled}
            focusKey={favoritesFocusKey}
            onSelect={onFavorites}
          >{t('收藏')}</Focusable>
          <span className="guide__lens" aria-hidden="true" />
        </div>
        <Focusable
          aria-current={activeRoute.kind === 'search' ? 'page' : undefined}
          aria-label={t('搜索')}
          className="guide__button guide__button--search"
          disabled={disabled}
          focusKey={searchFocusKey}
          title={t('搜索')}
          onSelect={onSearch}
        >
          <Search aria-hidden="true" strokeWidth={1.8} />
        </Focusable>
        <Focusable
          aria-label={bilingual('设置', 'Settings')}
          aria-haspopup="dialog"
          className="guide__button guide__button--settings"
          disabled={disabled}
          focusKey={settingsFocusKey}
          title={bilingual('设置', 'Settings')}
          onSelect={onSettings}
        >
          <Settings aria-hidden="true" strokeWidth={1.8} />
        </Focusable>
        <Focusable
          aria-label={iconSeed != null ? bilingual(`切换服务器 · ${userName}`, `Switch server · ${userName}`) : userName ? bilingual(`账户 · ${userName}`, `Account · ${userName}`) : t('退出登录')}
          aria-haspopup={userName ? 'dialog' : undefined}
          className="guide__button guide__button--logout"
          disabled={disabled}
          focusKey={logoutFocusKey}
          title={userName || t('退出登录')}
          onSelect={onLogout}
        >
          {userName ? <>
            {iconSeed != null ? <Planet seed={iconSeed} angle={-131} /> : <span className="account-orbit" />}
            <span className="account-name">{userName}</span>
            {iconSeed != null ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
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
