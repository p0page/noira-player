import type { FocusNavigationPolicy } from './focusPolicy';
import type { Crossing, Lane } from './regionNavigation';
import { navigate } from './scopeNavigation';

export interface Member {
  key: string;
  scope: Scope;
  node: HTMLElement;
  disabled: boolean;
  accept: () => void;
  adjust?: (step: -1 | 1) => void;
  details?: () => void;
  reserveVertical?: boolean;
}

export class Scope {
  readonly members = new Map<string, Member>();
  private readonly listeners = new Set<() => void>();
  private version = 0;
  orderedKeys: readonly string[];
  lanes?: readonly Lane[];
  onNavigate?: (key: string) => void;
  root?: HTMLElement;

  constructor(readonly scopeKey: string, keys: readonly string[], private runtime: FocusRuntime, readonly memoryKey = scopeKey) {
    assertNonBlankKey(scopeKey, 'scopeKey');
    this.orderedKeys = snapshotOrderedKeys(keys);
  }

  getEnabledKeys(keys = this.orderedKeys) {
    return keys.filter(key => this.runtime.available(key)?.scope === this);
  }

  getSnapshot = () => this.version;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  setOrderedKeys(keys: readonly string[]) {
    if (areEqualKeys(this.orderedKeys, keys)) return;
    this.orderedKeys = snapshotOrderedKeys(keys);
    this.notify();
  }

  notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

// A scope describes layout, never a second focus target. DOM focus and
// data-focused mirror the committed member, including in an inactive WebView.
export class FocusRuntime {
  private readonly scopes = new Map<string, Scope>();
  private readonly listeners = new Set<(node: HTMLElement) => void>();
  private readonly consumedRestoreRequests = new Map<string, {
    focusKey: string; requestId: number | string | undefined;
  }>();
  private current?: Member;
  private previous?: Crossing;
  private repair?: Member;

  constructor(public policy: FocusNavigationPolicy) {}

  private member(key: string) {
    for (const scope of this.scopes.values()) {
      const member = scope.members.get(key);
      if (member) return member;
    }
  }

  private assertFree(key: string) {
    assertNonBlankKey(key, 'focusKey');
    if (this.member(key) || this.scopes.has(key)) {
      throw new Error(`focusKey "${key}" already has a mounted Noira owner.`);
    }
  }

  registerScope(scope: Scope, root: HTMLElement) {
    this.assertFree(scope.scopeKey);
    for (const key of scope.members.keys()) this.assertFree(key);
    scope.root = root;
    this.scopes.set(scope.scopeKey, scope);
    return () => {
      if (this.scopes.get(scope.scopeKey) !== scope) return;
      this.scopes.delete(scope.scopeKey);
      if (this.current?.scope === scope) this.invalidate(this.current);
      scope.root = undefined;
    };
  }

  register(member: Member) {
    const { scope, key } = member;
    assertNonBlankKey(key, 'focusKey');
    if (key === scope.scopeKey || scope.members.has(key)) {
      throw new Error(`focusKey "${key}" already has a mounted Noira owner.`);
    }
    if (this.scopes.get(scope.scopeKey) === scope) this.assertFree(key);
    scope.members.set(key, member);
    member.scope.notify();
    return () => {
      if (scope.members.get(key) !== member) return;
      scope.members.delete(key);
      this.invalidate(member);
      member.scope.notify();
    };
  }

  setDisabled(member: Member, disabled: boolean) {
    if (member.disabled === disabled) return;
    member.disabled = disabled;
    if (disabled) this.invalidate(member);
    member.scope.notify();
  }

  available(key: string) {
    const member = this.member(key);
    return member && !member.disabled && member.node.isConnected &&
      !member.node.closest('[hidden],[inert],:disabled') ? member : undefined;
  }

  get owner() {
    return this.current && this.available(this.current.key) === this.current ? this.current : undefined;
  }

  ownerNode = () => this.owner?.node ?? null;
  observeOwner = (listener: (node: HTMLElement) => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private commit(key: string, crossing?: Crossing) {
    const member = this.available(key);
    if (!member || this.policy.isPaused() || !member.scope.orderedKeys.includes(key)) return false;
    const reattaching = this.repair?.key === key && this.repair.scope.memoryKey === member.scope.memoryKey;
    this.repair = undefined;
    this.previous = crossing;
    const changed = member !== this.current;
    if (changed && this.current) delete this.current.node.dataset.focused;
    this.current = member;
    if (!reattaching) this.policy.remember(member.scope.memoryKey, key, member.scope.orderedKeys);
    member.node.dataset.focused = 'true';
    if (document.activeElement !== member.node) member.node.focus({ preventScroll: true });
    if (changed) {
      for (const listener of this.listeners) {
        if (this.current !== member) break;
        listener(member.node);
      }
    }
    return this.current === member;
  }

  adopt(node: HTMLElement) {
    const member = this.available(node.dataset.focusKey ?? '');
    if (member?.node === node && member !== this.current) this.commit(member.key);
  }

  resolveScope = (id: string) => {
    const scope = this.scopes.get(id);
    return scope ? this.policy.resolve(scope.memoryKey, scope.getEnabledKeys()) : null;
  };

  move(direction: Crossing['direction']) {
    const member = this.owner;
    const previous = this.previous;
    this.previous = undefined;
    if (!member || this.policy.isPaused()) return;
    // A focused slider owns horizontal input, including at its limits. All
    // other movement still goes through the registered region and lanes.
    if (member.adjust && (direction === 'ArrowLeft' || direction === 'ArrowRight')) {
      member.adjust(direction === 'ArrowLeft' ? -1 : 1);
      return;
    }
    const { target, crossing } = navigate(member.scope, member.key, direction, previous, this.resolveScope);
    if (target !== member.key && this.commit(target, crossing) && this.owner?.scope === member.scope) {
      member.scope.onNavigate?.(target);
    }
  }

  requestMoveFocus(key: string) { this.commit(key); }

  requestInitialFocus(key: string) {
    if (!this.owner && !this.repair) this.commit(key);
  }

  requestRestoreFocus({ requestId, requestedFocusKey, scopeKey, targetFocusKey }: {
    requestId?: number | string; requestedFocusKey: string; scopeKey: string; targetFocusKey: string;
  }) {
    if (!this.policy.isPaused() && this.available(targetFocusKey)?.scope.scopeKey === scopeKey &&
        this.consumeRestoreRequest(scopeKey, requestedFocusKey, requestId)) this.commit(targetFocusKey);
  }

  private invalidate(member: Member) {
    if (member !== this.current) return;
    delete member.node.dataset.focused;
    this.current = undefined;
    this.previous = undefined;
    this.repair = member;
    // React may replace the same key or commit an explicit restore in this batch.
    queueMicrotask(() => this.repairOwner());
  }

  repairOwner() {
    const origin = this.repair;
    if (!origin || this.policy.isPaused()) return;
    const id = origin.scope.scopeKey;
    const sameScope = this.scopes.get(id)?.memoryKey === origin.scope.memoryKey && this.resolveScope(id);
    if (sameScope && this.commit(sameScope)) return;
    for (const id of this.scopes.keys()) {
      const key = this.resolveScope(id);
      if (key && this.commit(key)) return;
    }
    this.repair = undefined;
  }

  private consumeRestoreRequest(
    scopeKey: string,
    focusKey: string,
    requestId: number | string | undefined,
  ): boolean {
    const previous = this.consumedRestoreRequests.get(scopeKey);
    if (
      previous?.focusKey === focusKey &&
      Object.is(previous.requestId, requestId)
    ) {
      this.consumedRestoreRequests.delete(scopeKey);
      this.consumedRestoreRequests.set(scopeKey, previous);
      return false;
    }

    this.consumedRestoreRequests.delete(scopeKey);
    this.consumedRestoreRequests.set(scopeKey, { focusKey, requestId });
    if (this.consumedRestoreRequests.size > MAX_CONSUMED_RESTORE_SCOPES) {
      const oldestScopeKey = this.consumedRestoreRequests.keys().next().value;
      if (typeof oldestScopeKey === 'string') {
        this.consumedRestoreRequests.delete(oldestScopeKey);
      }
    }

    return true;
  }
}

const MAX_CONSUMED_RESTORE_SCOPES = 256;

function snapshotOrderedKeys(orderedKeys: readonly string[]): readonly string[] {
  const snapshot = [...orderedKeys];
  if (snapshot.some((focusKey) => typeof focusKey !== 'string' || focusKey.trim() === '')) {
    throw new Error('orderedKeys must contain only non-blank keys.');
  }
  if (new Set(snapshot).size !== snapshot.length) {
    throw new Error('orderedKeys must contain unique keys.');
  }
  return snapshot;
}

function assertNonBlankKey(candidate: string, label: string): void {
  if (candidate.trim() === '') {
    throw new Error(`${label} must be a non-blank string.`);
  }
}

function areEqualKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}
