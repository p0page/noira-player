// @vitest-environment jsdom

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { useLoadingPill } from './LoadingPill';

// React selects prefixed animation events at import time in jsdom, which
// exposes WebkitAnimation but has no standard AnimationEvent constructor.
vi.hoisted(() => {
  if (!('AnimationEvent' in window)) vi.stubGlobal('AnimationEvent', Event);
});
afterAll(() => vi.unstubAllGlobals());
afterEach(cleanup);

function fixture() {
  let start!: () => void;
  function Screen({ busy = false, list = false }) {
    const loading = useLoadingPill(busy);
    start = loading.start;
    return <div className="app-root">{loading.pill}{list && <p role="status" className="loading-status" />}</div>;
  }
  const view = render(<Screen />);
  return {
    start: () => act(() => start()),
    set: (busy: boolean, list: boolean) => view.rerender(<Screen busy={busy} list={list} />),
    pill: () => view.container.querySelector('.loading-pill'),
    finishPass: () => fireEvent.animationIteration(view.container.querySelector('.loading-pill__wave i')!),
  };
}

it('keeps a full pass when a request resolves before the pending state can paint', () => {
  const page = fixture();
  expect(page.pill()).toBeNull();
  page.start();
  expect(page.pill()?.getAttribute('aria-hidden')).toBe('true');
  expect(page.pill()?.textContent).toBe('正在加载');
  page.finishPass();
  expect(page.pill()).toBeNull();
});

it('shares one pass across overlapping page and list requests, ending only at a pass boundary', () => {
  const page = fixture();
  page.start();
  page.set(true, false);
  const first = page.pill()!;
  page.finishPass();
  expect(page.pill()).toBe(first);
  page.start();
  page.set(true, true);
  page.set(false, true);
  page.finishPass();
  expect(page.pill()).toBe(first);
  page.set(false, false);
  expect(page.pill()).toBe(first);
  page.finishPass();
  expect(page.pill()).toBeNull();
});
