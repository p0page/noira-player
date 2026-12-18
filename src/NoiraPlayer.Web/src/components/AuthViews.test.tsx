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
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider } from '../focus/FocusProvider';
import { LoadingSessionView, LoginView } from './AuthViews';

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'chrome');
  vi.restoreAllMocks();
});

describe('authentication focus surfaces', () => {
  it('defaults to Server URL, follows the vertical D-pad order, and uses A for text entry', async () => {
    render(
      <FocusProvider>
        <LoginView
          busy={false}
          error=""
          errorRequestId={0}
          onSubmit={() => undefined}
        />
      </FocusProvider>,
    );

    const serverUrl = await screen.findByRole('textbox', { name: 'Server URL' });
    const username = screen.getByRole('textbox', { name: 'Username' });
    const password = screen.getByLabelText('Password');
    const submit = screen.getByRole('button', { name: 'Log in' });
    const scope = document.querySelector<HTMLElement>('[data-focus-scope="auth-login"]');
    expect(scope).not.toBeNull();

    mockRect(scope!, 100, 100, 520, 440);
    [serverUrl, username, password, submit].forEach((element, index) =>
      mockRect(element as HTMLElement, 120, 140 + index * 80, 480, 52),
    );
    await updateLayoutsAndFocus('auth:server-url');
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));

    await waitForThrottleWindow();
    dispatchKey(window, 'ArrowDown', 40);
    await waitFor(() => expect(document.activeElement).toBe(username));

    expect(username).toHaveProperty('readOnly', true);
    dispatchKey(username, 'Enter', 13);
    expect(username).toHaveProperty('readOnly', false);
    expect(username.getAttribute('data-text-engaged')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(
      'Editing field. Press B to return to navigation.',
    );

    dispatchKey(username, 'ArrowDown', 40);
    await waitFor(() => expect(document.activeElement).toBe(username));
    expect(username).toHaveProperty('readOnly', false);
  });

  it('isolates text entry from host navigation and uses Back to leave it without losing focus', async () => {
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

    render(
      <FocusProvider>
        <LoginView
          busy={false}
          error=""
          errorRequestId={0}
          onSubmit={() => undefined}
        />
      </FocusProvider>,
    );
    const serverUrl = await screen.findByRole('textbox', { name: 'Server URL' });
    await act(async () => {
      await setFocus('auth:server-url');
    });
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));
    dispatchKey(serverUrl, 'Enter', 13);
    expect(serverUrl).toHaveProperty('readOnly', false);

    act(() => {
      messageHandler?.({
        data: {
          type: 'host.input',
          version: 1,
          sequence: 1,
          command: 'moveDown',
          phase: 'pressed',
          source: 'gamepad',
          timestamp: 1,
        },
      });
    });

    await waitFor(() => expect(document.activeElement).toBe(serverUrl));
    expect(serverUrl).toHaveProperty('readOnly', false);

    act(() => {
      messageHandler?.({
        data: {
          type: 'host.input',
          version: 1,
          sequence: 2,
          command: 'back',
          phase: 'pressed',
          source: 'gamepad',
          timestamp: 2,
        },
      });
    });

    expect(serverUrl).toHaveProperty('readOnly', true);
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));
  });

  it('gives a failed bootstrap Retry action default spatial focus', async () => {
    const onRetry = vi.fn();
    render(
      <FocusProvider>
        <LoadingSessionView
          busy={false}
          error="Noira could not start. Try again."
          onRetry={onRetry}
        />
      </FocusProvider>,
    );

    const retry = await screen.findByRole('button', {
      name: 'Retry loading Noira',
    });
    await waitFor(() => expect(document.activeElement).toBe(retry));
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

});

function mockRect(
  element: HTMLElement,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    bottom: top + height,
    height,
    left,
    right: left + width,
    toJSON: () => ({}),
    top,
    width,
    x: left,
    y: top,
  });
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
