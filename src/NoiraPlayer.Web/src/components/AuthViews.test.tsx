// @vitest-environment jsdom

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

    const serverUrl = await screen.findByRole('textbox', { name: '服务器地址' });
    const username = screen.getByRole('textbox', { name: '用户名' });
    const password = screen.getByLabelText('密码');
    const submit = screen.getByRole('button', { name: '登录 Emby' });
    for (const [key, control] of Object.entries({ 'server-url': serverUrl, username, password, submit })) {
      expect(document.querySelectorAll(`[id^="noira-auth:${key}--"]`)).toHaveLength(1);
      expect(document.getElementById(control.id)).toBe(control);
    }
    expect(password).toHaveProperty('type', 'password');
    const scope = document.querySelector<HTMLElement>('[data-focus-scope="auth-login"]');
    expect(scope).not.toBeNull();

    mockRect(scope!, 100, 100, 520, 440);
    [serverUrl, username, password, submit].forEach((element, index) =>
      mockRect(element as HTMLElement, 120, 140 + index * 80, 480, 52),
    );
    await focusControl('auth:server-url');
    await waitFor(() => expect(document.activeElement).toBe(serverUrl));

    dispatchKey(serverUrl, 'ArrowDown', 40);
    expect((document.activeElement as HTMLElement).dataset.focusKey).toBe('auth:https');
    dispatchKey(document.activeElement as HTMLElement, 'ArrowDown', 40);
    await waitFor(() => expect(document.activeElement).toBe(username));

    expect(username).toHaveProperty('readOnly', true);
    dispatchKey(username, 'Enter', 13);
    expect(username).toHaveProperty('readOnly', false);
    expect(username.getAttribute('data-text-engaged')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe(
      'Enter 完成输入',
    );

    dispatchKey(username, 'ArrowDown', 40);
    await waitFor(() => expect(document.activeElement).toBe(username));
    expect(username).toHaveProperty('readOnly', false);
    expect(document.querySelector('[id^="noira-auth:username--"]')).toBe(document.activeElement);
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
    const serverUrl = await screen.findByRole('textbox', { name: '服务器地址' });
    await act(async () => {
      serverUrl.focus();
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
      name: '重新连接',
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

async function focusControl(focusKey: string): Promise<void> {
  await act(async () => {
    document.querySelector<HTMLElement>('[data-focus-key="' + focusKey + '"]')!.focus();
  });
}

function dispatchKey(target: Window | HTMLElement, key: string, keyCode: number): void {
  fireEvent.keyDown(target, { code: key, key, keyCode, which: keyCode });
  fireEvent.keyUp(target, { code: key, key, keyCode, which: keyCode });
}
