import type { BrowseRoute } from './routes';

export const browseTabs = ['home', 'libraries', 'favorites'] as const;
export type BrowseTab = typeof browseTabs[number];

// Retain at most one page per root. Search and details are always transient.
export const keepAlive: Record<BrowseTab, boolean> = {
  home: true,
  libraries: true,
  favorites: true,
};

export function browseTab(route?: BrowseRoute['kind']): BrowseTab | undefined {
  return route === 'library' ? 'libraries' : browseTabs.find(tab => tab === route);
}
