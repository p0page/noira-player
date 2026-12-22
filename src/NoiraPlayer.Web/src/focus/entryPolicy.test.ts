import { describe, expect, it } from 'vitest';
import { createInteractionClock, editorOwnsKey, formInput, isGuideReturn, pendingMember, resolveEntry, resolveMember, resolveSection } from './entryPolicy';
import { createFocusNavigationPolicy } from './focusPolicy';
import { actionLanes, directions, exitTarget, move, panelEntry, panelLanes, regionFor } from './regionNavigation';
import regions from './regions.json';

const target = (scopeKey: string, focusKey: string) => ({scopeKey, focusKey});

describe('entry ownership', () => {
  it.each(['favorites-results', 'search-results', 'library-grid:movies', 'home-row:resume'])(
    '%s: only the owner may restore, even after async reordering and removal', scope => {
      const policy = createFocusNavigationPolicy();
      const requested = target(scope, 'b');
      policy.remember(scope, 'b', ['a','b','c']);
      const first = target(scope, 'a');
      const recovery = target('error', 'retry');
      expect(resolveEntry({first, requested, pending:true})).toBeNull();
      expect(resolveEntry({first, requested, superseded:true})).toBeNull();
      expect(resolveEntry({requested, recovery})).toEqual(recovery);
      expect(resolveEntry({first, requested, recovery})).toEqual(requested);
      expect(resolveEntry({first, requested:target('unrelated','b')})).toEqual(first);
      expect(resolveMember(policy, requested, ['b','a'])).toBe('b');
      expect(resolveMember(policy, requested, ['a','c'])).toBe('c');
      expect(resolveMember(policy, requested, [])).toBeNull();
    });

  it('keeps a visible card at its slot across route remounts and clamps after content changes', () => {
    const policy = createFocusNavigationPolicy();
    expect(policy.visibleStart('row', 8, 13, 5)).toBe(4);
    expect(policy.visibleStart('row', 6, 13, 5)).toBe(4);
    expect(policy.visibleStart('other', 2, 13, 5)).toBe(0);
    expect(policy.visibleStart('row', 6, 7, 5)).toBe(2);
    policy.clear();
    expect(policy.visibleStart('row', 3, 7, 5)).toBe(0);
  });

  it('retains the surviving section or uses the next neighbour before the previous', () => {
    const rows = ['a','b','c','d'].map(id => target(id, id+'0'));
    const previous = rows.map(row => row.scopeKey);
    const origin = target('b', 'b4');
    expect(resolveSection(origin, previous, rows)).toEqual(origin);
    expect(resolveSection(origin, previous, [rows[0],rows[2]])).toEqual(rows[2]);
    expect(resolveSection(origin, previous, [rows[0],rows[3]])).toEqual(rows[0]);
    expect(resolveSection(origin, previous, [])).toBeNull();
  });

  it('invalidates stale inputs and never treats a partial page as final', () => {
    const clock = createInteractionClock();
    const request = clock.capture(target('grid','late'));
    expect(request.current()).toBe(true);
    expect(pendingMember(request.target!, 'grid', ['a'], false, false)).toBe(true);
    expect(pendingMember(request.target!, 'grid', ['a'], true, false)).toBe(false);
    expect(pendingMember(request.target!, 'grid', ['late'], false, false)).toBe(false);
    clock.advance();
    expect(request.current()).toBe(false);
    expect(pendingMember(request.target!, 'grid', ['a'], false, !request.current())).toBe(false);
  });
});

describe('cross-region contracts', () => {
  it.each(regions.filter(region => region.type === 'grid'))('$id never exits a row horizontally', region => {
    const scope = region.id.replace('*', 'movies');
    for (const direction of ['ArrowLeft', 'ArrowRight'] as const) {
      expect(exitTarget(scope, direction, id => id)).toBeUndefined();
    }
  });

  it.each(regions)('$id: all open edges resolve to registered peers; closed edges never escape', declaration => {
    const scope = declaration.id.replace('*','films');
    for (const direction of directions) {
      const candidates = Object.entries(declaration.exits ?? {}).find(([edge]) =>
        'arrow'+edge === direction.toLowerCase())?.[1] ?? [];
      for (const id of candidates) {
        const peer = id.replace('*','films');
        expect(regionFor(peer === '$guide' ? 'home-guide' : peer)).toBeDefined();
        expect(exitTarget(scope, direction, key => key === peer ? 'ok' : null)).toBe('ok');
      }
      expect(exitTarget(scope, direction, () => null)).toBeUndefined();
      if (!candidates.length) expect(exitTarget(scope, direction, () => 'escape')).toBeUndefined();
    }
  });

  it('prefers results to recovery and isolates dynamic libraries', () => {
    expect(exitTarget('search-input-scope','ArrowDown', id => id)).toBe('search-results');
    expect(exitTarget('search-recovery','ArrowUp', id => id)).toBe('search-input-scope');
    expect(exitTarget('library-grid:movies','ArrowDown', id => id)).toBe('library-recovery:movies');
    expect(exitTarget('library-grid:other','ArrowDown', id => id.endsWith(':movies') ? id : null)).toBeUndefined();
  });

  it('modal stays closed at edges and opens on the selected item or Close', () => {
    const keys = ['choice:0','choice:1'];
    expect(panelEntry(1, keys)).toBe('choice:1');
    expect(panelEntry(-1, [])).toBe('choice:close');
    const list = panelLanes(['choice:close',...keys]);
    expect(move(list, keys[0], 'ArrowUp').target).toBe('choice:close');
    expect(move(list, keys[1], 'ArrowDown').target).toBe(keys[1]);
    const header = panelLanes(['choice:up','choice:down','choice:close']);
    expect(move(header,'choice:close','ArrowLeft').target).toBe('choice:down');
  });

  it('groups responsive actions by position including a separate Back and a wrapped action', () => {
    const rows = actionLanes([['info',130,190],['favorite',140,91],['back',10,20],
      ['play',20,90],['source',20,190],['subtitle',20,270]].map(([key,x,y]) =>
      ({key:String(key),x:Number(x),y:Number(y),height:46})));
    expect(move(rows,'play','ArrowUp').target).toBe('back');
    expect(move(rows,'play','ArrowRight').target).toBe('favorite');
    expect(move(rows,'favorite','ArrowDown').target).toBe('info');
    expect(move(rows,'source','ArrowDown').target).toBe('subtitle');
  });
});

describe('transient input owners', () => {
  it('recovers the form only on a fresh press outside the form and never while editing', () => {
    const outside = { inside: false, editing: false, blocked: false };
    const press = { command: 'accept', phase: 'pressed' } as const;
    expect(formInput(press, outside)).toBe('enter');
    expect(formInput({ ...press, phase: 'released' }, outside)).toBe('spatial');
    expect(formInput(press, { ...outside, inside: true })).toBe('spatial');
    expect(formInput(press, { ...outside, blocked: true })).toBe('consume');
    expect(formInput(press, { ...outside, editing: true })).toBe('consume');
    expect(formInput({ ...press, command: 'back' }, { ...outside, editing: true })).toBe('cancel');
    expect(formInput(press, { ...outside, modal: true })).toBe('spatial');
    expect(formInput({ ...press, command: 'back' }, { ...outside, modal: true })).toBe('closeModal');
  });

  it('reserves composition and caret movement without swallowing search result navigation', () => {
    expect(editorOwnsKey('Enter', false, true)).toBe(true);
    expect(editorOwnsKey('ArrowLeft', true, false)).toBe(true);
    expect(editorOwnsKey('ArrowDown', true, false)).toBe(false);
    expect(editorOwnsKey('ArrowDown', true, false, true)).toBe(true);
    expect(editorOwnsKey('ArrowLeft', false, false)).toBe(false);
  });

  it('returns from the guide by Down or Back only', () => {
    expect((['back', 'moveDown', 'moveUp', 'moveLeft', 'moveRight', 'accept'] as const).filter(isGuideReturn))
      .toEqual(['back', 'moveDown']);
  });
});
