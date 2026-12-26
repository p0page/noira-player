// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BrowseShell } from '../components/BrowseShell';
import { FocusProvider } from '../focus/FocusProvider';
import type { MediaItem } from '../types';
import {
  DetailsPage,
  getDetailsActionsScopeKey,
  getDetailsPlayFocusKey,
  resolveDetailsAtmosphereUrl,
} from './DetailsPage';
import detailsPageSource from './DetailsPage.tsx?raw';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('DetailsPage focus and actions', () => {
  it('gives default DOM focus to the Play action in a stable scope', async () => {
    renderDetails(createItem());

    const play = await screen.findByRole('button', { name: '播放' });
    await waitFor(() => expect(document.activeElement).toBe(play));

    expect(play.getAttribute('data-focus-key')).toBe(getDetailsPlayFocusKey());
    expect(play.closest('[data-focus-scope]')?.getAttribute('data-focus-scope')).toBe(
      getDetailsActionsScopeKey(),
    );
  });

  it('shows Resume when playback has started', async () => {
    renderDetails(createItem({ startPositionTicks: 120_000_000 }));

    expect(await screen.findByRole('button', { name: '继续播放' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '播放' })).toBeNull();
  });

  it('keeps Resume in the stable Play focus target', async () => {
    renderDetails(createItem({ startPositionTicks: 120_000_000 }));

    const resume = await screen.findByRole('button', { name: '继续播放' });
    expect(resume.classList.contains('details-page__play')).toBe(true);
    expect(resume.getAttribute('data-focus-key')).toBe(getDetailsPlayFocusKey());
    expect(resume.closest('[data-focus-scope]')?.getAttribute('data-focus-scope')).toBe(
      getDetailsActionsScopeKey(),
    );
  });

  it('explicitly restores Play focus for each matching restore request', async () => {
    const item = createItem();
    const view = renderDetails(item);
    const play = await screen.findByRole('button', { name: '播放' });
    await waitFor(() => expect(document.activeElement).toBe(play));

    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);

    view.rerender(page(item, 'details-restore-one-anonymous'));
    await waitFor(() => expect(document.activeElement).toBe(play));

    outside.focus();
    view.rerender(page(item, 'details-restore-two-anonymous'));
    await waitFor(() => expect(document.activeElement).toBe(play));
    outside.remove();
  });

  it('delegates Escape to BrowseShell and has no page-level Back handler', async () => {
    const onBack = vi.fn();
    renderDetails(createItem(), { onBack });
    const play = await screen.findByRole('button', { name: '播放' });

    fireEvent.keyDown(play, { key: 'Escape' });

    expect(onBack).toHaveBeenCalledTimes(1);
    expect(detailsPageSource).not.toContain('onKeyDownCapture');
    expect(detailsPageSource).not.toMatch(/event\.key\s*!==\s*['"]Escape['"]/);
  });

  it('passes the original item object to onPlay', async () => {
    const item = createItem();
    const onPlay = vi.fn();
    renderDetails(item, { onPlay });

    fireEvent.click(await screen.findByRole('button', { name: '播放' }));

    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onPlay.mock.calls[0]?.[0]).toBe(item);
  });

  it('selects the pinned second source by ID even after reopening with reordered versions', () => {
    const first = { id: 'default', name: 'Same label', tracks: [] };
    const second = { id: 'second-"[cut]"\\2', name: first.name, tracks: [] };
    const onPlay = vi.fn();
    for (const versions of [[first, second], [second, first]]) {
      const view = renderDetails(createItem({ mediaSourceId: first.id, versions }), { onPlay });
      const play = screen.getByRole('button', { name: '播放' });
      expect(play.dataset.sourceId).toBe(first.id);
      fireEvent.click(document.querySelector('[data-focus-key="details-action:source"]')!);
      const choices = [...screen.getByRole('dialog').querySelectorAll<HTMLElement>('.details-choice:enabled')]
        .filter(choice => choice.dataset.sourceId === second.id);
      expect(choices).toHaveLength(1);
      fireEvent.click(choices[0]!);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(play.dataset.sourceId).toBe(second.id);
      fireEvent.click(play);
      expect(onPlay).toHaveBeenLastCalledWith(expect.objectContaining({ mediaSourceId: second.id }));
      view.unmount();
    }
    expect(onPlay).toHaveBeenCalledTimes(2);
  });
});

describe('DetailsPage content and atmosphere', () => {
  it('renders only available media facts and formats runtime', async () => {
    renderDetails(
      createItem({
        productionYear: 2031,
        runtimeTicks: 75_000_000_000,
        overview: 'Anonymous overview used only by this unit test.',
      }),
    );

    expect(await screen.findByRole('heading', { name: 'Anonymous detail title' })).toBeTruthy();
    expect(screen.getByText('2031')).toBeTruthy();
    expect(screen.getByText('电影')).toBeTruthy();
    expect(screen.getByText('2 小时 5 分钟')).toBeTruthy();
    expect(screen.getByText('Anonymous overview used only by this unit test.')).toBeTruthy();
  });

  it('does not invent missing year, runtime, or overview content', async () => {
    renderDetails(createItem());

    const metadata = await screen.findByLabelText('媒体概况');
    expect(metadata.textContent).toBe('电影');
    expect(document.querySelector('.details-page__overview')).toBeNull();
  });

  it('resolves atmosphere in backdrop, thumb, banner, primary order', () => {
    expect(
      resolveDetailsAtmosphereUrl({
        backdrop: 'backdrop-anonymous.jpg',
        thumb: 'thumb-anonymous.jpg',
        banner: 'banner-anonymous.jpg',
        primary: 'primary-anonymous.jpg',
      }),
    ).toBe('backdrop-anonymous.jpg');
    expect(
      resolveDetailsAtmosphereUrl({
        thumb: 'thumb-anonymous.jpg',
        banner: 'banner-anonymous.jpg',
        primary: 'primary-anonymous.jpg',
      }),
    ).toBe('thumb-anonymous.jpg');
    expect(
      resolveDetailsAtmosphereUrl({
        banner: 'banner-anonymous.jpg',
        primary: 'primary-anonymous.jpg',
      }),
    ).toBe('banner-anonymous.jpg');
    expect(resolveDetailsAtmosphereUrl({ primary: 'primary-anonymous.jpg' })).toBe(
      'primary-anonymous.jpg',
    );
  });

  it('uses a matte fallback without an image when artwork is unavailable', async () => {
    renderDetails(createItem({ artwork: {} }));

    const atmosphere = await screen.findByTestId('details-atmosphere');
    expect(atmosphere.getAttribute('data-has-artwork')).toBe('false');
    expect(atmosphere.style.backgroundImage).toBe('');
    expect(atmosphere.querySelector('img')).toBeNull();
    expect(resolveDetailsAtmosphereUrl({})).toBeUndefined();
  });
});

function createItem(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: 'details-item-anonymous',
    name: 'Anonymous detail title',
    type: 'Movie',
    artwork: { backdrop: 'details-backdrop-anonymous.jpg' },
    ...overrides,
  };
}

function page(item: MediaItem, restoreRequestId?: string) {
  const restoreRequest = restoreRequestId
    ? {
        requestId: restoreRequestId,
        target: {
          scopeKey: getDetailsActionsScopeKey(),
          focusKey: getDetailsPlayFocusKey(),
        },
      }
    : null;
  return (
    <FocusProvider>
      <DetailsShell item={item} restoreRequest={restoreRequest} />
    </FocusProvider>
  );
}

function renderDetails(
  item: MediaItem,
  callbacks: {
    onBack?: () => void;
    onPlay?: (item: MediaItem) => void;
  } = {},
) {
  return render(
    <FocusProvider>
      <DetailsShell
        item={item}
        onBack={callbacks.onBack ?? (() => undefined)}
        onPlay={callbacks.onPlay ?? (() => undefined)}
      />
    </FocusProvider>,
  );
}

function DetailsShell({
  item,
  onBack = () => undefined,
  onPlay = () => undefined,
  restoreRequest = null,
}: {
  item: MediaItem;
  onBack?: () => void;
  onPlay?: (item: MediaItem) => void;
  restoreRequest?: Parameters<typeof DetailsPage>[0]['restoreRequest'];
}) {
  return (
    <BrowseShell
      activeRoute={{ kind: 'home' }}
      guideHidden
      onFavorites={() => undefined}
      onHome={() => undefined}
      onLogout={() => undefined}
      onNavigateBack={onBack}
      onNativeBack={() => undefined}
      onSearch={() => undefined}
      restoreRequest={restoreRequest}
      routeStack={[
        { kind: 'home' },
        {
          kind: 'details',
          itemId: item.id,
          origin: { scopeKey: 'home-row:test', focusKey: 'home-card:test' },
        },
      ]}
    >
      <DetailsPage
        item={item}
        restoreRequest={restoreRequest}
        onPlay={onPlay}
      />
    </BrowseShell>
  );
}
