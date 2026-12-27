// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useMemo, useState } from 'react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as bridge from '../bridge';
import { Focusable, useFocusableInput } from '../focus/Focusable';
import { FocusProvider } from '../focus/FocusProvider';
import { FocusScope } from '../focus/FocusScope';
import {
  BrowseShell,
  useBrowseShellContentRestoreRequest,
  useBrowseShellTextInputEngagement,
} from './BrowseShell';

afterEach(async () => {
  cleanup();
  // This is a process-global spatial engine; an owner left by one shell
  // must not attach to a matching key in the next isolated test.
  Reflect.deleteProperty(window, 'chrome');
  vi.restoreAllMocks();
});

describe('BrowseShell', () => {
  it('adjusts each local output independently, restores the gear and never saves on Back', async () => {
    const request = vi.spyOn(bridge, 'requestBridge');
    request.mockResolvedValue({sdrMs: 0, hdrMs: 125});
    renderShell({onLibraries: () => undefined});
    const byKey = (key: string) => document.querySelector<HTMLElement>('[data-focus-key="' + key + '"]')!;
    const focused = async (key: string) => waitFor(() => expect(document.activeElement).toBe(byKey(key)));
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(byKey('guide:settings'));
    await focused('settings:sdr');
    press('ArrowLeft');
    expect(byKey('settings:sdr').getAttribute('aria-valuenow')).toBe('-5');
    press('ArrowDown');
    await focused('settings:hdr');
    for (let i = 0; i < 28; ++i) press('ArrowRight');
    expect(byKey('settings:hdr').getAttribute('aria-valuenow')).toBe('250');
    press('Enter');
    await focused('settings:save');
    press('Escape');
    await focused('guide:settings');
    expect(request.mock.calls.map(call => call[0])).toEqual(['settings.getAudioDelay']);
    press('Enter');
    await focused('settings:sdr');
    press('ArrowRight');
    press('ArrowDown');
    press('ArrowDown');
    await focused('settings:save');
    press('Enter');
    await focused('guide:settings');
    expect(request).toHaveBeenLastCalledWith('settings.setAudioDelay', {sdrMs: 5, hdrMs: 125});
    press('ArrowRight');
    await focused('guide:logout');
    press('ArrowLeft');
    await focused('guide:settings');
    press('ArrowLeft');
    await focused('guide:search');
  });

  it('keeps one write in flight through rapid save, back and pointer input', async () => {
    const request = vi.spyOn(bridge, 'requestBridge');
    let finish!: () => void;
    request.mockResolvedValueOnce({sdrMs: 5, hdrMs: 0}).mockImplementationOnce(
      () => new Promise(resolve => { finish = () => resolve({}); }));
    renderShell();
    const gear = screen.getByRole('button', {name:'设置'});
    fireEvent.click(gear);
    const save = await screen.findByRole('button', {name:'保存'});
    fireEvent.click(save);
    fireEvent.click(save);
    fireEvent.keyDown(document.activeElement!, {key: 'Escape'});
    fireEvent.click(screen.getByRole('button', {name:'取消'}));
    fireEvent.click(screen.getByRole('button', {name:'关闭'}));
    fireEvent.click(screen.getByRole('button', {name:'全部归零'}));
    expect(screen.getByRole('slider', {name:'SDR'}).getAttribute('aria-valuenow')).toBe('5');
    expect(request).toHaveBeenCalledTimes(2);
    finish();
    await waitFor(() => expect(document.activeElement).toBe(gear));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps a failed write editable and never replaces unread settings with zeros', async () => {
    const request = vi.spyOn(bridge, 'requestBridge');
    request.mockRejectedValueOnce(new Error('read'))
      .mockResolvedValueOnce({sdrMs: -25, hdrMs: 70}).mockRejectedValueOnce(new Error('write'));
    renderShell();
    const enter = screen.getByRole('button', {name:'设置'});
    fireEvent.click(enter);
    await screen.findByRole('alert');
    expect(screen.queryByRole('slider')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name:'关闭'}));
    fireEvent.click(enter);
    fireEvent.click(await screen.findByRole('button', {name:'全部归零'}));
    fireEvent.click(screen.getByRole('button', {name:'保存'}));
    await screen.findByRole('alert');
    expect(request).toHaveBeenLastCalledWith('settings.setAudioDelay', {sdrMs: 0, hdrMs: 0});
    expect(screen.getByRole('slider', {name:'HDR'}).getAttribute('aria-valuenow')).toBe('0');
  });

  it('routes Page keys from body once and leaves modified or composing keys to the browser', () => {
    const onSwitchTab = vi.fn();
    renderShell({ onSwitchTab });
    expect(fireEvent.keyDown(document.body, { key: 'PageDown' })).toBe(false);
    expect(fireEvent.keyDown(document.body, { key: 'PageDown', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(document.body, { key: 'PageDown', altKey: true })).toBe(true);
    expect(fireEvent.keyDown(document.body, { key: 'PageUp', isComposing: true })).toBe(true);
    expect(onSwitchTab.mock.calls).toEqual([['libraries', 'content']]);
  });

  it('keeps an overlay-only Guide out of the focus graph until Menu opens it', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    installWebView((handler) => {
      messageHandler = handler;
    });

    renderShell({ guideOverlayOnly: true });
    expect(screen.queryByRole('navigation', { name: '主导航' })).toBeNull();
    const content = screen.getByRole('button', { name: 'Content target' });
    await waitFor(() => expect(document.activeElement).toBe(content));

    messageHandler?.({ data: input(1, 'menu') });

    const guide = await screen.findByRole('navigation', { name: '主导航' });
    expect(guide.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '首页' }),
    ));

    messageHandler?.({ data: input(2, 'menu') });
    await waitFor(() => {
      expect(screen.queryByRole('navigation', { name: '主导航' })).toBeNull();
      expect(document.activeElement).toBe(content);
    });
  });

  it('toggles one controlled Guide and restores the exact content target', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: {
        webview: {
          addEventListener: vi.fn(
            (_type: 'message', handler: (event: { data: unknown }) => void) => {
              messageHandler = handler;
            },
          ),
          removeEventListener: vi.fn(),
          postMessage: vi.fn(),
        },
      },
    });

    renderShell();
    const content = screen.getByRole('button', { name: 'Content target' });
    await waitFor(() => expect(document.activeElement).toBe(content));

    messageHandler?.({ data: input(1, 'menu') });
    const guide = screen.getByRole('navigation', { name: '主导航' });
    await waitFor(() => {
      expect(guide.getAttribute('aria-expanded')).toBe('true');
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: '首页' }),
      );
    });

    messageHandler?.({ data: input(2, 'menu') });
    await waitFor(() => {
      expect(guide.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(content);
    });
    expect(screen.getAllByRole('navigation', { name: '主导航' })).toHaveLength(1);
  });

  it('routes Back before native Back and preserves the route origin', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: {
        webview: {
          addEventListener: vi.fn(
            (_type: 'message', handler: (event: { data: unknown }) => void) => {
              messageHandler = handler;
            },
          ),
          removeEventListener: vi.fn(),
          postMessage: vi.fn(),
        },
      },
    });
    const onNavigateBack = vi.fn();
    const onNativeBack = vi.fn();

    renderShell({
      onNavigateBack,
      onNativeBack,
      routeStack: [
        { kind: 'home' },
        {
          kind: 'search',
          origin: { scopeKey: 'home-guide', focusKey: 'guide:search' },
        },
      ],
    });

    messageHandler?.({ data: input(1, 'back') });

    expect(onNavigateBack).toHaveBeenCalledWith({
      scopeKey: 'home-guide',
      focusKey: 'guide:search',
    });
    expect(onNativeBack).not.toHaveBeenCalled();
  });

  it('delegates Back from Home to the native host', () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: {
        webview: {
          addEventListener: vi.fn(
            (_type: 'message', handler: (event: { data: unknown }) => void) => {
              messageHandler = handler;
            },
          ),
          removeEventListener: vi.fn(),
          postMessage: vi.fn(),
        },
      },
    });
    const onNativeBack = vi.fn();

    renderShell({ onNativeBack });
    messageHandler?.({ data: input(1, 'back') });

    expect(onNativeBack).toHaveBeenCalledOnce();
  });

  it('does not treat a merely focused input as an engaged text-input layer', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    Object.defineProperty(window, 'chrome', {
      configurable: true,
      value: {
        webview: {
          addEventListener: vi.fn(
            (_type: 'message', handler: (event: { data: unknown }) => void) => {
              messageHandler = handler;
            },
          ),
          removeEventListener: vi.fn(),
          postMessage: vi.fn(),
        },
      },
    });
    const onNavigateBack = vi.fn();
    renderTextInputShell(onNavigateBack);
    const inputElement = screen.getByRole('textbox', { name: 'Search query' });
    inputElement.focus();

    messageHandler?.({ data: input(1, 'back') });

    expect(onNavigateBack).toHaveBeenCalledOnce();
  });

  it('exits explicit text engagement and restores the pre-engagement target', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    installWebView((handler) => {
      messageHandler = handler;
    });
    const onNavigateBack = vi.fn();
    renderTextInputShell(onNavigateBack);
    const beforeInput = screen.getByRole('button', { name: 'Before search' });
    const inputElement = screen.getByRole('textbox', { name: 'Search query' });
    await waitFor(() => expect(document.activeElement).toBe(beforeInput));
    inputElement.focus();
    fireEvent.keyDown(inputElement, { key: 'Enter' });
    expect(inputElement).toHaveProperty('readOnly', false);

    messageHandler?.({ data: input(1, 'back') });

    await waitFor(() => expect(document.activeElement).toBe(beforeInput));
    expect(inputElement).toHaveProperty('readOnly', true);
    expect(onNavigateBack).not.toHaveBeenCalled();
  });

  it('preserves text while Menu exits engagement and opens Guide', async () => {
    let messageHandler: ((event: { data: unknown }) => void) | undefined;
    installWebView((handler) => {
      messageHandler = handler;
    });
    renderTextInputShell(vi.fn());
    const inputElement = screen.getByRole('textbox', { name: 'Search query' });
    inputElement.focus();
    fireEvent.keyDown(inputElement, { key: 'Enter' });
    fireEvent.change(inputElement, { target: { value: 'updated query' } });

    messageHandler?.({ data: input(1, 'menu') });
    await waitFor(() => {
      expect(
        screen.getByRole('navigation', { name: '主导航' }).getAttribute(
          'aria-expanded',
        ),
      ).toBe('true');
    });
    expect((inputElement as HTMLInputElement).value).toBe('updated query');
    expect(inputElement).toHaveProperty('readOnly', true);
  });

  it.each(['modalLayer', 'overlayLayer'] as const)(
    'restores decision.restoreTarget when closing %s',
    async (layerName) => {
      let messageHandler: ((event: { data: unknown }) => void) | undefined;
      installWebView((handler) => {
        messageHandler = handler;
      });
      const onClose = vi.fn();
      renderShell({
        [layerName]: {
          onClose,
          returnTarget: {
            scopeKey: 'content-scope',
            focusKey: 'content-target',
          },
        },
      });
      const secondary = screen.getByRole('button', { name: 'Secondary target' });
      secondary.focus();

      messageHandler?.({ data: input(1, 'back') });

      expect(onClose).toHaveBeenCalledOnce();
      await waitFor(() => {
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: 'Content target' }),
        );
      });
    },
  );
});

function renderShell(
  overrides: Partial<Omit<ComponentProps<typeof BrowseShell>, 'children'>> = {},
) {
  const props: Omit<ComponentProps<typeof BrowseShell>, 'children'> = {
    activeRoute: { kind: 'home' },
    onFavorites: () => undefined,
    onHome: () => undefined,
    onLogout: () => undefined,
    onNavigateBack: () => undefined,
    onNativeBack: () => undefined,
    onSearch: () => undefined,
    routeStack: [{ kind: 'home' }],
    ...overrides,
  };

  return render(
    <FocusProvider>
      <BrowseShell {...props}>
        <ShellAwareContent />
      </BrowseShell>
    </FocusProvider>,
  );
}

function ShellAwareContent() {
  const restoreRequest = useBrowseShellContentRestoreRequest();
  return (
    <main>
      <FocusScope
        defaultFocusKey="content-target"
        orderedKeys={['content-target', 'secondary-target']}
        restoreFocusKey={
          restoreRequest?.target.scopeKey === 'content-scope'
            ? restoreRequest.target.focusKey
            : undefined
        }
        restoreRequestId={
          restoreRequest?.target.scopeKey === 'content-scope'
            ? restoreRequest.requestId
            : undefined
        }
        scopeKey="content-scope"
      >
        <Focusable focusKey="content-target" onSelect={() => undefined}>
          Content target
        </Focusable>
        <Focusable focusKey="secondary-target" onSelect={() => undefined}>
          Secondary target
        </Focusable>
      </FocusScope>
    </main>
  );
}

function renderTextInputShell(onNavigateBack: () => void) {
  return render(
    <FocusProvider>
      <BrowseShell
        activeRoute={{ kind: 'search' }}
        onFavorites={() => undefined}
        onHome={() => undefined}
        onLogout={() => undefined}
        onNavigateBack={onNavigateBack}
        onNativeBack={() => undefined}
        onSearch={() => undefined}
        routeStack={[
          { kind: 'home' },
          {
            kind: 'search',
            origin: { scopeKey: 'home-guide', focusKey: 'guide:search' },
          },
        ]}
      >
        <TextInputContent />
      </BrowseShell>
    </FocusProvider>,
  );
}

function TestEditor({ engaged, query, change, begin }: {
  engaged: boolean; query: string; change: (value: string) => void; begin: () => void;
}) {
  const registration = useFocusableInput('search-input', { engaged, onBegin: begin, onCommit: change });
  return <input aria-label="Search query" ref={registration.ref} data-focus-key={registration.focusKey}
    {...registration.inputProps} value={query} onChange={event => change(event.currentTarget.value)} />;
}

function TextInputContent() {
  const restoreRequest = useBrowseShellContentRestoreRequest();
  const [engaged, setEngaged] = useState(false);
  const [query, setQuery] = useState('preserved query');
  const { engageTextInput, releaseTextInput } =
    useBrowseShellTextInputEngagement();
  const inputTarget = useMemo(
    () => ({
      scopeKey: 'search-input-scope',
      focusKey: 'search-input',
    } as const),
    [],
  );

  useEffect(
    () => () => releaseTextInput(inputTarget),
    [releaseTextInput],
  );

  return (
    <main>
      <FocusScope
        defaultFocusKey="before-search"
        orderedKeys={['before-search']}
        restoreFocusKey={
          restoreRequest?.target.scopeKey === 'content-scope'
            ? restoreRequest.target.focusKey
            : undefined
        }
        restoreRequestId={
          restoreRequest?.target.scopeKey === 'content-scope'
            ? restoreRequest.requestId
            : undefined
        }
        scopeKey="content-scope"
      >
        <Focusable focusKey="before-search" onSelect={() => undefined}>
          Before search
        </Focusable>
      </FocusScope>
      <FocusScope scopeKey={inputTarget.scopeKey} orderedKeys={[inputTarget.focusKey]}>
        <TestEditor engaged={engaged} query={query} change={setQuery} begin={() => {
          engageTextInput(inputTarget, () => setEngaged(false));
          setEngaged(true);
        }} />
      </FocusScope>
    </main>
  );
}

function installWebView(
  setHandler: (handler: (event: { data: unknown }) => void) => void,
) {
  Object.defineProperty(window, 'chrome', {
    configurable: true,
    value: {
      webview: {
        addEventListener: vi.fn(
          (_type: 'message', handler: (event: { data: unknown }) => void) => {
            setHandler(handler);
          },
        ),
        removeEventListener: vi.fn(),
        postMessage: vi.fn(),
      },
    },
  });
}

function input(
  sequence: number,
  command: 'back' | 'menu',
) {
  return {
    type: 'host.input',
    version: 1,
    sequence,
    command,
    phase: 'pressed',
    source: 'gamepad',
    timestamp: sequence,
  };
}
