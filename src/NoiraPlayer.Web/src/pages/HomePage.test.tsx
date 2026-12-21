// @vitest-environment jsdom
import {
  setFocus,
  updateAllLayouts,
} from '@noriginmedia/norigin-spatial-navigation';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { BrowseShell } from '../components/BrowseShell';
import { FocusProvider } from '../focus/FocusProvider';
import { HomePage as HomePageContent } from './HomePage';
import homePageSource from './HomePage.tsx?raw';

type HomePageTestProps = ComponentProps<typeof HomePageContent> & {
  contentKey?: string;
  onFavorites?: () => void;
  onHome: () => void;
  onLogout: () => void;
  onSearch?: () => void;
};

function HomePage({
  contentKey,
  onFavorites = () => undefined,
  onHome,
  onLogout,
  onSearch = () => undefined,
  rows,
  ...contentProps
}: HomePageTestProps) {
  const hasContent = rows.some((row) => row.items.some((item) => item.id.trim()));
  return (
    <BrowseShell
      activeRoute={{ kind: 'home' }}
      defaultGuideFocus={!hasContent}
      onFavorites={onFavorites}
      onHome={onHome}
      onLogout={onLogout}
      onNavigateBack={() => undefined}
      onNativeBack={() => undefined}
      onSearch={onSearch}
      restoreRequest={contentProps.restoreRequest}
      routeStack={[{ kind: 'home' }]}
    >
      <HomePageContent key={contentKey} {...contentProps} rows={rows} />
    </BrowseShell>
  );
}

afterEach(async () => {
  cleanup();
  await setFocus('unmounted-test-root');
  vi.restoreAllMocks();
});

describe('HomePage', () => {
  it.each(['latest', 'latest:shows'])(
    'opens normal details from a %s series poster', async key => {
      const openMedia = vi.fn();
      const item = { id: 'show', name: 'North', type: 'Series', artwork: {} };
      render(<FocusProvider>
        <HomePage rows={[{ key, kind: 'latest', title: 'Latest', items: [item] }]}
          onHome={vi.fn()} onLogout={vi.fn()} onOpenLibrary={vi.fn()} onOpenMedia={openMedia} />
      </FocusProvider>);
      const card = screen.getByRole('button', { name: '打开 North' });
      await waitFor(() => expect(document.activeElement).toBe(card));
      fireEvent.keyDown(card, { key: 'Enter' });
      expect(openMedia).toHaveBeenCalledWith(item, expect.objectContaining({focusKey: card.dataset.focusKey}));
    });

  it('waits for a completed request before announcing an empty catalog', () => {
    const home = (busy: boolean) => <FocusProvider>
      <HomePage rows={[]} busy={busy} onHome={vi.fn()} onLogout={vi.fn()}
        onOpenLibrary={vi.fn()} onOpenMedia={vi.fn()} onResume={vi.fn()} />
    </FocusProvider>;
    const { rerender } = render(home(true));
    expect(screen.queryByText('暂无可用媒体。')).toBeNull();
    rerender(home(false));
    expect(screen.getByText('暂无可用媒体。').getAttribute('role')).toBe('status');
  });

  it('binds pointer and secondary commands to the same rail member without another focus stop', async () => {
    const open = vi.fn(), resume = vi.fn();
    render(<FocusProvider>
      <HomePage rows={[{ key: 'resume', kind: 'resume', title: 'Continue Watching',
        items: ['a','b'].map(id => ({ id, name: id, type: 'Movie', artwork: {} })) }]}
        onHome={vi.fn()} onLogout={vi.fn()} onOpenLibrary={vi.fn()} onOpenMedia={open} onResume={resume} />
    </FocusProvider>);
    const first = screen.getByRole('button', { name: '继续播放 a' });
    const second = screen.getByRole('button', { name: '继续播放 b' });
    const next = screen.getByRole('button', { name: '下一部' });
    await waitFor(() => expect(document.activeElement).toBe(first));
    expect(next.tabIndex).toBe(-1);
    expect(fireEvent.mouseDown(next)).toBe(false);
    fireEvent.click(next);
    await waitFor(() => expect(document.activeElement).toBe(second));
    expect(next).toHaveProperty('disabled', true);
    fireEvent.keyDown(second, { key: 'i', repeat: true });
    fireEvent.keyDown(second, { key: 'i', ctrlKey: true });
    fireEvent.keyDown(second, { key: 'i' });
    expect(second.matches('.media-card')).toBe(true);
    expect(second.querySelector('button,[tabindex],[data-focus-key]')).toBeNull();
    fireEvent.click(screen.getByTitle('查看详情 (I)'));
    expect(open.mock.calls.map(([, origin]) => origin.focusKey)).toEqual([
      'home-card:resume:media:b', 'home-card:resume:media:b',
    ]);
    expect(resume).not.toHaveBeenCalled();
    fireEvent.click(second.querySelector('.resume-action')!);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('gives default focus to the first card in the first non-empty row', async () => {
    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'empty-anonymous',
              title: 'Empty anonymous row',
              kind: 'resume',
              items: [],
            },
            {
              key: 'first-visible-anonymous',
              title: 'First visible anonymous row',
              kind: 'latest',
              items: [
                {
                  id: 'first-visible-item-anonymous',
                  name: 'First visible item anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const firstCard = screen.getByRole('button', {
      name: '打开 First visible item anonymous',
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(firstCard);
    });
  });

  it('keeps the semantic Home heading while visually receding it above dense rails', () => {
    render(
      <FocusProvider>
        <HomePage
          rows={[]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const heading = screen.getByRole('heading', { name: '首页', level: 1 });
    expect(heading.classList.contains('home-page__title')).toBe(true);
    expect(homePageSource).toContain('<h1 className="home-page__title">{t(\'首页\')}</h1>');
  });

  it('keeps title and metadata below artwork while resume progress stays inside it', () => {
    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'resume-anonymous',
              title: 'Resume anonymous row',
              kind: 'resume',
              items: [
                {
                  id: 'resume-item-anonymous',
                  name: 'Resume item anonymous',
                  type: 'Movie',
                  productionYear: 2031,
                  runtimeTicks: 100,
                  startPositionTicks: 25,
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const card = screen.getByRole('button', { name: '打开 Resume item anonymous' });
    const artwork = card.querySelector<HTMLElement>('[data-media-artwork]');
    const title = within(card).getByText('Resume item anonymous');
    const metadata = within(card).getByText(/2031/);
    if (!artwork) {
      throw new Error('Media artwork was not rendered.');
    }
    const progress = within(artwork).getByRole('progressbar', { name: 'Resume item anonymous 的播放进度' });

    expect(artwork.contains(title)).toBe(false);
    expect(artwork.contains(metadata)).toBe(false);
    expect(artwork.contains(progress)).toBe(true);
    expect(artwork.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING)
      .not.toBe(0);
    expect(progress.getAttribute('aria-valuenow')).toBe('25');
    expect(card.getAttribute('data-card-variant')).toBe('wide');
  });

  it('replaces a missing image with the matte fallback and retries when its URL changes', async () => {
    const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 404 }));
    const view = render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'image-row-anonymous',
              title: 'Image row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'image-item-anonymous',
                  name: 'Image item anonymous',
                  type: 'Movie',
                  artwork: { primary: '/anonymous-one.jpg' },
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const card = screen.getByRole('button', { name: '打开 Image item anonymous' });
    await waitFor(() => expect(card.querySelector('.media-card__fallback')).not.toBeNull());
    expect(requests).toHaveBeenCalledWith('/anonymous-one.jpg', expect.anything());
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.media-card__fallback')).not.toBeNull();

    view.rerender(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'image-row-anonymous',
              title: 'Image row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'image-item-anonymous',
                  name: 'Image item anonymous',
                  type: 'Movie',
                  artwork: { primary: '/anonymous-two.jpg' },
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    await waitFor(() => expect(requests).toHaveBeenCalledWith('/anonymous-two.jpg', expect.anything()));
  });

  it('omits empty rows and defaults an empty Home page to the Guide', async () => {
    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'omitted-anonymous',
              title: 'Omitted anonymous row',
              kind: 'nextUp',
              items: [
                {
                  id: '   ',
                  name: 'Invalid anonymous item',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    expect(screen.queryByRole('heading', { name: 'Omitted anonymous row' })).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '首页' }));
    });
  });

  it('normalizes blank and colliding item identities before focus and callbacks', () => {
    const onOpenLibrary = vi.fn();
    const onOpenMedia = vi.fn();

    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'normalized-media-row-anonymous',
              title: 'Normalized media row anonymous',
              kind: 'latest',
              items: [
                {
                  id: '  shared-anonymous-id  ',
                  name: 'Original media anonymous',
                  type: 'Movie',
                  artwork: {},
                },
                {
                  id: 'shared-anonymous-id',
                  name: 'Duplicate media anonymous',
                  type: 'Movie',
                  artwork: {},
                },
                {
                  id: ' ',
                  name: 'Blank media anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
            {
              key: 'normalized-library-row-anonymous',
              title: 'Normalized library row anonymous',
              kind: 'libraries',
              items: [
                {
                  id: '  shared-anonymous-id  ',
                  name: 'Original library anonymous',
                  collectionType: 'movies',
                },
                {
                  id: 'shared-anonymous-id',
                  name: 'Duplicate library anonymous',
                  collectionType: 'tvshows',
                },
                {
                  id: '\t',
                  name: 'Blank library anonymous',
                  collectionType: 'music',
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={onOpenLibrary}
          onOpenMedia={onOpenMedia}
        />
      </FocusProvider>,
    );

    const mediaCard = screen.getByRole('button', {
      name: '打开 Original media anonymous',
    });
    const libraryCard = screen.getByRole('button', {
      name: '打开 Original library anonymous',
    });
    const guide = screen.getByRole('navigation', { name: '主导航' });
    expect(within(guide).getAllByRole('button').map((button) => button.getAttribute('aria-label')))
      .toEqual(['首页', '收藏', '搜索', '退出登录']);
    expect(within(guide).queryByRole('button', {
      name: 'Original library anonymous',
    })).toBeNull();

    expect(screen.queryByText('Duplicate media anonymous')).toBeNull();
    expect(screen.queryByText('Blank media anonymous')).toBeNull();
    expect(screen.queryByText('Duplicate library anonymous')).toBeNull();
    expect(screen.queryByText('Blank library anonymous')).toBeNull();
    expect(mediaCard.getAttribute('data-item-id')).toBe('shared-anonymous-id');
    expect(libraryCard.getAttribute('data-item-id')).toBe('shared-anonymous-id');
    expect(mediaCard.getAttribute('data-focus-key')).not.toBe(
      libraryCard.getAttribute('data-focus-key'),
    );

    fireEvent.click(mediaCard);
    fireEvent.click(libraryCard);

    expect(onOpenMedia).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'shared-anonymous-id' }),
      {
        scopeKey: 'home-row:normalized-media-row-anonymous',
        focusKey:
          'home-card:normalized-media-row-anonymous:media:shared-anonymous-id',
      },
    );
    expect(onOpenLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'shared-anonymous-id' }),
      {
        scopeKey: 'home-row:normalized-library-row-anonymous',
        focusKey:
          'home-card:normalized-library-row-anonymous:library:shared-anonymous-id',
      },
    );
  });

  it('preserves row-scoped card keys, DOM identity, and focus when supplemental rows append', async () => {
    const { rerender } = render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'core-row-anonymous',
              title: 'Core row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'shared-item-anonymous',
                  name: 'Core item anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const coreCard = screen.getByRole('button', { name: '打开 Core item anonymous' });
    const coreFocusKey = coreCard.getAttribute('data-focus-key');
    expect(coreFocusKey).toContain('core-row-anonymous');

    await updateLayoutsAndFocus(coreFocusKey as string);
    expect(document.activeElement).toBe(coreCard);

    rerender(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'core-row-anonymous',
              title: 'Core row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'shared-item-anonymous',
                  name: 'Core item anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
            {
              key: 'supplemental-row-anonymous',
              title: 'Supplemental row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'shared-item-anonymous',
                  name: 'Supplemental item anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const supplementalCard = screen.getByRole('button', {
      name: '打开 Supplemental item anonymous',
    });

    expect(screen.getByRole('button', { name: '打开 Core item anonymous' })).toBe(coreCard);
    expect(document.activeElement).toBe(coreCard);
    expect(supplementalCard.getAttribute('data-focus-key')).toContain(
      'supplemental-row-anonymous',
    );
    expect(supplementalCard.getAttribute('data-focus-key')).not.toBe(coreFocusKey);
  });

  it('preserves the nearest screen column across different card widths and row scroll positions', async () => {
    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'column-row-one-anonymous',
              title: 'Column row one anonymous',
              kind: 'resume',
              items: Array.from({ length: 3 }, (_, index) => ({
                id: `column-one-${index}-anonymous`,
                name: `Column one ${index} anonymous`,
                type: 'Movie',
                artwork: {},
              })),
            },
            {
              key: 'column-row-two-anonymous',
              title: 'Column row two anonymous',
              kind: 'latest',
              items: Array.from({ length: 3 }, (_, index) => ({
                id: `column-two-${index}-anonymous`,
                name: `Column two ${index} anonymous`,
                type: 'Movie',
                artwork: {},
              })),
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const firstRow = Array.from({ length: 3 }, (_, index) =>
      screen.getByRole('button', { name: `打开 Column one ${index} anonymous` }),
    );
    const secondRow = Array.from({ length: 3 }, (_, index) =>
      screen.getByRole('button', { name: `打开 Column two ${index} anonymous` }),
    );
    mockRect(getScopeElement('home-row:column-row-one-anonymous'), 128, 0, 760, 170);
    mockRect(getScopeElement('home-row:column-row-two-anonymous'), 128, 220, 760, 170);
    firstRow.forEach((card, index) => mockRect(card, 136 + index * 250, 20, 230, 130));
    secondRow.forEach((card, index) => mockRect(card, 30 + index * 175, 240, 100, 130));

    await updateLayoutsAndFocus(
      firstRow[1].getAttribute('data-focus-key') as string,
    );
    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowDown', 40);

    await waitFor(() => expect(document.activeElement).toBe(secondRow[2]));

    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowUp', 38);

    await waitFor(() => expect(document.activeElement).toBe(firstRow[1]));
  });

  it('enters the Guide from the first card and restores that exact target by Down or Escape', async () => {
    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'geometry-row-anonymous',
              title: 'Geometry row anonymous',
              kind: 'resume',
              items: [
                {
                  id: 'geometry-item-anonymous',
                  name: 'Geometry item anonymous',
                  type: 'Episode',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const card = screen.getByRole('button', { name: '打开 Geometry item anonymous' });
    const home = screen.getByRole('button', { name: '首页' });
    const logout = screen.getByRole('button', { name: '退出登录' });
    const guide = screen.getByRole('navigation', { name: '主导航' });
    const guideScope = getScopeElement('home-guide');
    const rowScope = getScopeElement('home-row:geometry-row-anonymous');

    mockRect(guideScope, 0, 0, 800, 64);
    mockRect(home, 120, 4, 96, 52);
    mockRect(logout, 700, 4, 80, 52);
    mockRect(rowScope, 56, 80, 600, 240);
    mockRect(card, 64, 90, 240, 135);

    await updateLayoutsAndFocus(card.getAttribute('data-focus-key') as string);
    expect(document.activeElement).toBe(card);

    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowUp', 38);
    await waitFor(() => {
      expect(document.activeElement).toBe(home);
      expect(guide.getAttribute('aria-expanded')).toBe('true');
    });
    expect(guideScope.getBoundingClientRect()).toMatchObject({ left: 0, width: 800 });
    expect(home.getBoundingClientRect().left).toBeGreaterThanOrEqual(8);
    expect(rowScope.getBoundingClientRect().left).toBe(56);

    await waitForThrottleWindow();
    dispatchKey(home, 'ArrowDown', 40);
    await waitFor(() => {
      expect(document.activeElement).toBe(card);
      expect(guide.getAttribute('aria-expanded')).toBe('false');
    });

    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowUp', 38);
    await waitFor(() => {
      expect(document.activeElement).toBe(home);
    });

    dispatchKey(home, 'Escape', 27);
    await waitFor(() => {
      expect(document.activeElement).toBe(card);
      expect(guide.getAttribute('aria-expanded')).toBe('false');
    });

    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowUp', 38);
    await waitFor(() => {
      expect(document.activeElement).toBe(home);
    });

    dispatchKey(home, 'Escape', 27);
    await waitFor(() => {
      expect(document.activeElement).toBe(card);
      expect(guide.getAttribute('aria-expanded')).toBe('false');
    });
  });

  it('restores the same target after Home remounts under the same Provider', async () => {
    const view = render(
      <FocusProvider>
        <HomePage
          contentKey="first-home-mount-anonymous"
          rows={[
            {
              key: 'remount-row-anonymous',
              title: 'Remount row anonymous',
              kind: 'resume',
              items: [
                {
                  id: 'remount-item-anonymous',
                  name: 'Remount item anonymous',
                  type: 'Episode',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const firstCard = screen.getByRole('button', { name: '打开 Remount item anonymous' });
    const firstHome = screen.getByRole('button', { name: '首页' });
    const firstLogout = screen.getByRole('button', { name: '退出登录' });
    mockRect(getScopeElement('home-guide'), 0, 0, 800, 64);
    mockRect(firstHome, 120, 4, 96, 52);
    mockRect(firstLogout, 700, 4, 80, 52);
    mockRect(getScopeElement('home-row:remount-row-anonymous'), 56, 80, 600, 240);
    mockRect(firstCard, 64, 90, 240, 135);

    await updateLayoutsAndFocus(firstCard.getAttribute('data-focus-key') as string);
    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowUp', 38);
    await waitFor(() => {
      expect(document.activeElement).toBe(firstHome);
    });

    dispatchKey(firstHome, 'Escape', 27);
    await waitFor(() => {
      expect(document.activeElement).toBe(firstCard);
    });

    view.rerender(
      <FocusProvider>
        <HomePage
          contentKey="second-home-mount-anonymous"
          rows={[
            {
              key: 'remount-row-anonymous',
              title: 'Remount row anonymous',
              kind: 'resume',
              items: [
                {
                  id: 'remount-item-anonymous',
                  name: 'Remount item anonymous',
                  type: 'Episode',
                  artwork: {},
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const remountedCard = screen.getByRole('button', {
      name: '打开 Remount item anonymous',
    });
    const remountedHome = screen.getByRole('button', { name: '首页' });
    const remountedLogout = screen.getByRole('button', { name: '退出登录' });
    expect(remountedCard).not.toBe(firstCard);
    mockRect(getScopeElement('home-guide'), 0, 0, 800, 64);
    mockRect(remountedHome, 120, 4, 96, 52);
    mockRect(remountedLogout, 700, 4, 80, 52);
    mockRect(getScopeElement('home-row:remount-row-anonymous'), 56, 80, 600, 240);
    mockRect(remountedCard, 64, 90, 240, 135);

    await updateLayoutsAndFocus(remountedCard.getAttribute('data-focus-key') as string);
    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowUp', 38);
    await waitFor(() => {
      expect(document.activeElement).toBe(remountedHome);
    });

    dispatchKey(remountedHome, 'Escape', 27);
    await waitFor(() => {
      expect(document.activeElement).toBe(remountedCard);
    });
  });

  it('accepts external restore requests for exact Home-card and Guide origins', async () => {
    const view = render(
      <FocusProvider>
        <HomePage
          contentKey="external-home-card-anonymous"
          restoreRequest={{
            requestId: 'external-home-card-event-anonymous',
            target: {
              scopeKey: 'home-row:external-row-anonymous',
              focusKey:
                'home-card:external-row-anonymous:media:external-b-anonymous',
            },
          }}
          rows={[
            {
              key: 'external-row-anonymous',
              title: 'External row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'external-a-anonymous',
                  name: 'External A anonymous',
                  type: 'Movie',
                  artwork: {},
                },
                {
                  id: 'external-b-anonymous',
                  name: 'External B anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
            {
              key: 'external-libraries-anonymous',
              title: 'External libraries anonymous',
              kind: 'libraries',
              items: [
                {
                  id: 'external-library-anonymous',
                  name: 'External library anonymous',
                  collectionType: 'movies',
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const card = await screen.findByRole('button', {
      name: '打开 External B anonymous',
    });
    await waitFor(() => expect(document.activeElement).toBe(card));

    view.rerender(
      <FocusProvider>
        <HomePage
          contentKey="external-guide-anonymous"
          restoreRequest={{
            requestId: 'external-guide-event-anonymous',
            target: {
              scopeKey: 'home-guide',
              focusKey: 'guide:favorites',
            },
          }}
          rows={[
            {
              key: 'external-row-anonymous',
              title: 'External row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'external-a-anonymous',
                  name: 'External A anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
            {
              key: 'external-libraries-anonymous',
              title: 'External libraries anonymous',
              kind: 'libraries',
              items: [
                {
                  id: 'external-library-anonymous',
                  name: 'External library anonymous',
                  collectionType: 'movies',
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    const favorites = screen.getByRole('button', { name: '收藏' });
    await waitFor(() => expect(document.activeElement).toBe(favorites));
  });

  it('wires Home, real library, media, and logout selections to callbacks', () => {
    const onHome = vi.fn();
    const onFavorites = vi.fn();
    const onLogout = vi.fn();
    const onOpenLibrary = vi.fn();
    const onOpenMedia = vi.fn();
    const onSearch = vi.fn();

    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'media-row-anonymous',
              title: 'Media row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'media-item-anonymous',
                  name: 'Media item anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
            {
              key: 'library-row-anonymous',
              title: 'Library row anonymous',
              kind: 'libraries',
              items: [
                {
                  id: 'library-item-anonymous',
                  name: 'Library item anonymous',
                  collectionType: 'movies',
                },
              ],
            },
          ]}
          onHome={onHome}
          onFavorites={onFavorites}
          onLogout={onLogout}
          onOpenLibrary={onOpenLibrary}
          onOpenMedia={onOpenMedia}
          onSearch={onSearch}
        />
      </FocusProvider>,
    );

    const home = screen.getByRole('button', { name: '首页' });
    const guide = screen.getByRole('navigation', { name: '主导航' });

    expect(home.getAttribute('aria-current')).toBe('page');
    expect(document.activeElement).not.toBe(home);
    expect(within(guide).getAllByRole('button')).toHaveLength(4);

    fireEvent.click(home);
    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    fireEvent.click(screen.getByRole('button', { name: '收藏' }));
    fireEvent.click(screen.getByRole('button', { name: '打开 Library item anonymous' }));
    fireEvent.click(screen.getByRole('button', { name: '打开 Media item anonymous' }));
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));

    expect(onHome).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onFavorites).toHaveBeenCalledTimes(1);
    expect(onOpenLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'library-item-anonymous' }),
      {
        scopeKey: 'home-row:library-row-anonymous',
        focusKey: 'home-card:library-row-anonymous:library:library-item-anonymous',
      },
    );
    expect(onOpenMedia).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'media-item-anonymous' }),
      {
        scopeKey: 'home-row:media-row-anonymous',
        focusKey: 'home-card:media-row-anonymous:media:media-item-anonymous',
      },
    );
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it('uses the selected content library as the library navigation origin', async () => {
    const onOpenLibrary = vi.fn();

    render(
      <FocusProvider>
        <HomePage
          rows={[
            {
              key: 'guide-origin-media-row-anonymous',
              title: 'Guide origin media row anonymous',
              kind: 'latest',
              items: [
                {
                  id: 'guide-origin-media-anonymous',
                  name: 'Guide origin media anonymous',
                  type: 'Movie',
                  artwork: {},
                },
              ],
            },
            {
              key: 'guide-origin-library-row-anonymous',
              title: 'Guide origin library row anonymous',
              kind: 'libraries',
              items: [
                {
                  id: 'guide-origin-library-anonymous',
                  name: 'Guide origin library anonymous',
                  collectionType: 'movies',
                },
              ],
            },
          ]}
          onHome={() => undefined}
          onLogout={() => undefined}
          onOpenLibrary={onOpenLibrary}
          onOpenMedia={() => undefined}
        />
      </FocusProvider>,
    );

    fireEvent.click(
      screen.getByRole('button', { name: '打开 Guide origin library anonymous' }),
    );

    expect(onOpenLibrary).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'guide-origin-library-anonymous' }),
      {
        scopeKey: 'home-row:guide-origin-library-row-anonymous',
        focusKey:
          'home-card:guide-origin-library-row-anonymous:library:guide-origin-library-anonymous',
      },
    );
  });

  it('keeps page code on the Noira focus API boundary', () => {
    expect(homePageSource).not.toContain('@noriginmedia/norigin-spatial-navigation');
    expect(homePageSource).not.toMatch(
      /\b(?:navigateByDirection|setFocus|useFocusable)\b/,
    );
  });

  it('keeps focused Home targets inside the TV safe area by CSS contract', async () => {
    const { readFileSync } = await vi.importActual<{
      readFileSync(path: string, encoding: 'utf8'): string;
    }>('node:fs');
    const { resolve } = await vi.importActual<{
      resolve(...paths: string[]): string;
    }>('node:path');
    const { cwd } = await vi.importActual<{ cwd(): string }>('node:process');
    const stylesSource = readFileSync(resolve(cwd(), 'src/styles.css'), 'utf8');

    expect(stylesSource).toMatch(
      /html,\s*body,\s*#root\s*{[^}]*scroll-padding-block:\s*var\(--tv-safe\)/s,
    );
    expect(stylesSource).toMatch(
      /\.media-row\s*{[^}]*scroll-margin-block:\s*var\(--tv-safe\)/s,
    );
    expect(stylesSource).toMatch(
      /\.media-card\s*{[^}]*scroll-margin-block:\s*\.48em/s,
    );
    expect(stylesSource).toContain(
      'scroll-padding-block: 8.1vw 5vh;',
    );
    expect(stylesSource).toContain('height: var(--bar-height);');
    expect(stylesSource).toContain('padding: var(--bar-height) 0 var(--tv-safe);');
  });
});

function getScopeElement(scopeKey: string): HTMLElement {
  const scope = document.querySelector<HTMLElement>(
    `[data-focus-scope="${scopeKey}"]`,
  );
  if (!scope) {
    throw new Error(`Focus scope ${scopeKey} was not rendered.`);
  }

  return scope;
}

function mockRect(
  element: HTMLElement,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  mockRectResolver(element, () => createRect(left, top, width, height));
}

function mockRectResolver(
  element: HTMLElement,
  resolve: () => DOMRect,
): void {
  vi.spyOn(element, 'getBoundingClientRect').mockImplementation(resolve);
}

function createRect(
  left: number,
  top: number,
  width: number,
  height: number,
): DOMRect {
  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    toJSON: () => ({}),
    top,
    width,
    x: left,
    y: top,
  };
}

async function updateLayoutsAndFocus(focusKey: string): Promise<void> {
  await act(async () => {
    await updateAllLayouts();
    await setFocus(focusKey);
  });
}

async function waitForThrottleWindow(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => window.setTimeout(resolve, 110));
  });
}

function dispatchKey(target: Window | HTMLElement, key: string, keyCode: number): void {
  fireEvent.keyDown(target, { code: key, key, keyCode, which: keyCode });
  fireEvent.keyUp(target, { code: key, key, keyCode, which: keyCode });
}
