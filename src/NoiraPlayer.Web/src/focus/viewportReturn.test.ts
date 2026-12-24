// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { captureViewport, restoreViewport } from './focusViewport';
import { FocusRuntime, Scope } from './focusRuntime';
import { createFocusNavigationPolicy } from './focusPolicy';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('scrollBy', vi.fn());
  vi.stubGlobal('scrollTo', vi.fn());
  const runtime = new FocusRuntime(createFocusNavigationPolicy());
  document.body.innerHTML = '<div data-focus-shell><main aria-busy="true"><div data-focus-scope="grid"></div></main></div>';
  const root = document.querySelector<HTMLElement>('[data-focus-scope]')!;
  const page = root.closest('main')!;
  page.scrollTop = 100;
  const scope = new Scope('grid', ['film','neighbor'], runtime);
  runtime.registerScope(scope, root);
  function add(key: string, top: number) {
    const node = document.createElement('button');
    node.dataset.focusKey = key;
    node.getBoundingClientRect = () => new DOMRect(0, top, 120, 180);
    root.appendChild(node);
    const remove = runtime.register({ scope, key, node, disabled:false, accept() {} });
    return () => { remove(); node.remove(); };
  }
  const remove = add('film', 215);
  runtime.requestMoveFocus('film');
  const saved = captureViewport(runtime);
  remove();
  return { add, runtime, saved, page };
}

it('preserves the card position when a preceding row changes height', async () => {
  const { add, runtime, saved, page } = setup();
  add('film', 525);
  const cancel = restoreViewport(saved, runtime);
  await Promise.resolve();
  expect(page.scrollTop).toBe(410);
  expect(window.scrollBy).not.toHaveBeenCalled();
  expect(window.scrollTo).not.toHaveBeenCalled();
  cancel?.();
});

it.each(['film','neighbor'])('only the first async owner can consume the saved position: %s', async first => {
  const { add, runtime, saved, page } = setup();
  await Promise.resolve();
  const cancel = restoreViewport(saved, runtime);
  await Promise.resolve();
  add('neighbor', 100);
  add('film', 625);
  runtime.requestMoveFocus(first);
  runtime.requestMoveFocus('neighbor');
  runtime.requestMoveFocus('film');
  expect(page.scrollTop).toBe(first === 'film' ? 510 : 100);
  expect(window.scrollBy).not.toHaveBeenCalled();
  expect(window.scrollTo).not.toHaveBeenCalled();
  cancel?.();
});

it.each(['resize','leave'])('discards obsolete geometry on %s', async reason => {
  const { add, runtime, saved, page } = setup();
  add('film', 400);
  const cancel = restoreViewport(saved, runtime);
  if (reason === 'resize') vi.stubGlobal('innerWidth', innerWidth + 80);
  else cancel?.();
  await Promise.resolve();
  expect(page.scrollTop).toBe(100);
  expect(window.scrollBy).not.toHaveBeenCalled();
  expect(window.scrollTo).not.toHaveBeenCalled();
  cancel?.();
});
