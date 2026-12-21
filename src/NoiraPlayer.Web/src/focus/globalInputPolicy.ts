import type { HostInputEvent } from '../bridge';
import type { BrowseRoute, FocusTarget } from '../navigation/routes';
import { createFocusNavigationPolicy } from './focusPolicy';

export type GlobalInputLayerKind = 'guide' | 'modal' | 'overlay' | 'textInput';

export interface GlobalInputLayer {
  returnTarget: FocusTarget;
}

export interface GlobalInputLayerState {
  guide?: GlobalInputLayer;
  modal?: GlobalInputLayer;
  overlay?: GlobalInputLayer;
  textInput?: GlobalInputLayer;
}

export interface GlobalInputState {
  layers: GlobalInputLayerState;
  routeStack: readonly BrowseRoute[];
  tabsDisabled?: boolean;
  awaitingTabEntry?: boolean;
  accountOpen?: boolean;
}

const browseTabs = ['home', 'libraries', 'favorites'] as const;
export type BrowseTab = typeof browseTabs[number];

export function browseTab(route?: BrowseRoute['kind']): BrowseTab | undefined {
  return route === 'library' ? 'libraries' : browseTabs.find(tab => tab === route);
}

// Directional travel selects a tab. Search and account are commands, not
// tabs: crossing either must never launch an editor or open a dialog.
export function navigatedTab(key: string, current: string) {
  return browseTabs.find(tab => key === 'guide:' + tab && tab !== current);
}

export type GlobalInputDecision =
  | { kind: 'closeAccount' }
  | { kind: 'switchTab'; tab: BrowseTab }
  | { kind: 'closeLayer'; layer: GlobalInputLayerKind; restoreTarget: FocusTarget }
  | { kind: 'consume' }
  | { kind: 'navigate'; route: BrowseRoute; restoreTarget: FocusTarget }
  | { kind: 'nativeBack' }
  | { kind: 'openGuide' }
  | { kind: 'spatial' };

export interface GlobalInputPolicy {
  decide(input: HostInputEvent, state: GlobalInputState): GlobalInputDecision;
}

export function createGlobalInputPolicy(): GlobalInputPolicy {
  const focusPolicy = createFocusNavigationPolicy();
  return {
    decide(input, state) {
      if (isSpatialCommand(input.command)) {
        return { kind: 'spatial' };
      }

      if (input.phase !== 'pressed') {
        return { kind: 'consume' };
      }

      if (state.accountOpen) {
        return input.command === 'leftShoulder' || input.command === 'rightShoulder'
          ? { kind: 'consume' } : { kind: 'closeAccount' };
      }
      if (input.command === 'leftShoulder' || input.command === 'rightShoulder') {
        const route = state.routeStack[state.routeStack.length - 1]?.kind;
        const activeTab = browseTab(route);
        const current = browseTabs.findIndex(tab => tab === activeTab);
        if (current < 0 || state.tabsDisabled || state.layers.modal || state.layers.overlay || state.layers.textInput) {
          return { kind: 'consume' };
        }
        const step = input.command === 'leftShoulder' ? -1 : 1;
        return { kind: 'switchTab', tab: browseTabs[(current + step + browseTabs.length) % browseTabs.length] };
      }

      if (input.command === 'menu' || input.command === 'view') {
        if (state.layers.modal) {
          return { kind: 'consume' };
        }

        return state.layers.guide
          ? closeLayer('guide', state.layers.guide)
          : { kind: 'openGuide' };
      }

      const activeLayer = getHighestPriorityLayer(state.layers);
      if (activeLayer) {
        return closeLayer(activeLayer.kind, activeLayer.layer);
      }

      const backDecision = focusPolicy.decideBack(state.routeStack);
      if (backDecision.kind === 'navigate') {
        return backDecision;
      }

      return { kind: 'nativeBack' };
    },
  };
}

function isSpatialCommand(command: HostInputEvent['command']): boolean {
  return (
    command === 'accept' ||
    command === 'details' ||
    command === 'moveDown' ||
    command === 'moveLeft' ||
    command === 'moveRight' ||
    command === 'moveUp'
  );
}

function getHighestPriorityLayer(layers: GlobalInputLayerState):
  | { kind: GlobalInputLayerKind; layer: GlobalInputLayer }
  | undefined {
  if (layers.modal) {
    return { kind: 'modal', layer: layers.modal };
  }
  if (layers.textInput) {
    return { kind: 'textInput', layer: layers.textInput };
  }
  if (layers.overlay) {
    return { kind: 'overlay', layer: layers.overlay };
  }
  if (layers.guide) {
    return { kind: 'guide', layer: layers.guide };
  }
  return undefined;
}

function closeLayer(
  kind: GlobalInputLayerKind,
  layer: GlobalInputLayer,
): GlobalInputDecision {
  return {
    kind: 'closeLayer',
    layer: kind,
    restoreTarget: layer.returnTarget,
  };
}
