import type { BrowseRoute } from './routes';

export const browseTabs = ['home', 'libraries', 'favorites'] as const;
export type BrowseTab = typeof browseTabs[number];

export function browseTab(route?: BrowseRoute['kind']): BrowseTab | undefined {
  return route === 'library' ? 'libraries' : browseTabs.find(tab => tab === route);
}
