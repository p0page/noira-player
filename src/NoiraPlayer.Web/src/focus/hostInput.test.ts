// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostInputEvent } from '../bridge';
import {
  dispatchHostInput,
  HostInputKeyDeduper,
  installHostInputDedupeCapture,
} from './hostInput';

afterEach(() => {
  document.body.replaceChildren();
});

describe('host input adapter', () => {
  it.each([37, 38, 39, 40])('filters Xbox editor echoes with virtual key %i in either order', keyCode => {
    const deduper = new HostInputKeyDeduper(() => 0, undefined, () => true);
    const echo = { isTrusted: true, type: 'keydown', key: 'Unidentified', keyCode };
    const desktop = new HostInputKeyDeduper(() => 0, undefined, () => false);
    desktop.setGamepadConnected(true);
    expect(desktop.shouldSuppressNativeEvent(echo)).toBe(false);
    expect(deduper.shouldSuppressNativeEvent(echo)).toBe(false);
    deduper.setGamepadConnected(true);
    expect(deduper.shouldSuppressNativeEvent(echo)).toBe(true);
    expect(deduper.shouldSuppressNativeEvent({ ...echo, repeat: true })).toBe(true);
    expect(deduper.shouldSuppressNativeEvent({ ...echo, key: '', type: 'keyup' })).toBe(true);
    expect(deduper.shouldSuppressNativeEvent({ ...echo, isTrusted: false })).toBe(false);
    expect(deduper.shouldSuppressNativeEvent({ ...echo, keyCode: 0, code: 'ArrowRight' })).toBe(true);
    expect(deduper.shouldSuppressNativeEvent({ ...echo, keyCode: 9, key: 'Tab' })).toBe(false);
    deduper.setGamepadConnected(false);
    expect(deduper.shouldSuppressNativeEvent(echo)).toBe(false);
  });

  it('only Xbox with an attached pad takes directions exclusively from host input', () => {
    for (const xbox of [false, true]) {
      const deduper = new HostInputKeyDeduper(() => 100, undefined, () => xbox);
      const arrow = { key:'ArrowRight', type:'keydown', isTrusted:true };
      expect(deduper.shouldSuppressNativeEvent(arrow)).toBe(false);
      deduper.setGamepadConnected(true);
      expect(deduper.shouldSuppressNativeEvent(arrow)).toBe(xbox);
      expect(deduper.shouldSuppressNativeEvent({ ...arrow, isTrusted:false })).toBe(false);
      deduper.clear();
      expect(deduper.shouldSuppressNativeEvent({ ...arrow, type:'keyup' })).toBe(xbox);
      deduper.setGamepadConnected(false);
      expect(deduper.shouldSuppressNativeEvent(arrow)).toBe(false);
    }
  });

  it('a missing DOM keyup from a paired Back cannot swallow the next physical B', () => {
    const deduper = new HostInputKeyDeduper(() => 100, undefined, () => true);
    const down = createInput('back', 'pressed', 'gamepad');
    expect(deduper.shouldSuppressHostInput(down)).toBe(false);
    expect(deduper.shouldSuppressNativeEvent({key:'Escape', type:'keydown', isTrusted:true})).toBe(true);
    deduper.shouldSuppressHostInput({ ...down, phase:'released' });
    expect(deduper.shouldSuppressHostInput(down)).toBe(false);
  });

  it.each([
    ['back', 'Escape'], ['back', 'BrowserBack'], ['back', 'GoBack'],
    ['leftShoulder', 'PageUp'], ['rightShoulder', 'PageDown'],
  ] as const)('pairs %s with %s across layer changes, in either order', (command, key) => {
    let now = 0;
    const deduper = new HostInputKeyDeduper(() => now, undefined, () => true);
    const host = (phase: HostInputEvent['phase']) =>
      deduper.shouldSuppressHostInput(createInput(command, phase, 'gamepad'));
    const dom = (type = 'keydown', repeat = false) =>
      deduper.shouldSuppressNativeEvent({ key, type, repeat, isTrusted: true });
    expect(host('pressed')).toBe(false);
    now = 900;
    expect(host('pressed')).toBe(true);
    expect(host('repeated')).toBe(true);
    expect(dom()).toBe(true);
    expect(dom('keydown', true)).toBe(true);
    dom('keyup');
    host('released');
    now += 1;
    expect(dom()).toBe(false);
    dom('keyup');
    now += 150;
    expect(host('pressed')).toBe(true);
    host('released');
    expect(host('pressed')).toBe(false);
    host('released');
    now += 150;
    expect(dom()).toBe(true);
    dom('keyup');
    expect(host('pressed')).toBe(false);
    deduper.clear();
    expect(dom()).toBe(false);
    dom('keyup');
    now += 500;
    expect(host('pressed')).toBe(false);
  });

  it.each(['stick', undefined] as const)('does not let platform arrows bypass a held gamepad direction (%s)', control => {
    let now = 0;
    const deduper = new HostInputKeyDeduper(() => now, undefined, () => true);
    const push = { ...createInput('moveDown', 'pressed', 'gamepad'), control };
    deduper.rememberHostInput(push);
    const echo = { isTrusted: true, key: 'ArrowRight', type: 'keydown' };
    now = 16;
    expect(deduper.shouldSuppressNativeEvent(echo)).toBe(true);
    now = 160;
    expect(deduper.shouldSuppressHostInput({...push, phase:'repeated'})).toBe(true);
    now = 400;
    expect(deduper.shouldSuppressHostInput({...push, phase:'repeated'})).toBe(false);
    deduper.rememberHostInput({...push, phase:'released'});
    now = 500;
    expect(deduper.shouldSuppressNativeEvent({...echo, key:'ArrowDown'})).toBe(true);
    expect(deduper.shouldSuppressHostInput(push)).toBe(false);
  });

  it('pairs a completed platform tap with its late stick message, then accepts the next flick', () => {
    let now = 0;
    const deduper = new HostInputKeyDeduper(() => now);
    const platform = { isTrusted:true, key:'ArrowRight', type:'keydown' };
    const push = { ...createInput('moveRight','pressed','gamepad'), control:'stick' as const };
    expect(deduper.shouldSuppressNativeEvent(platform)).toBe(false);
    now = 60;
    expect(deduper.shouldSuppressNativeEvent({...platform, type:'keyup'})).toBe(false);
    now = 110;
    expect(deduper.shouldSuppressHostInput(push)).toBe(true);
    deduper.shouldSuppressHostInput({...push, phase:'released'});
    now = 130;
    expect(deduper.shouldSuppressHostInput(push)).toBe(false);
  });

  it('dispatches a bubbling keyboard event from the active element', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    const buttonListener = vi.fn();
    const windowListener = vi.fn();
    button.addEventListener('keydown', buttonListener);
    window.addEventListener('keydown', windowListener, { once: true });

    dispatchHostInput({
      type: 'host.input',
      version: 1,
      sequence: 1,
      command: 'moveRight',
      phase: 'repeated',
      source: 'gamepad',
      timestamp: 1,
    });

    expect(buttonListener).toHaveBeenCalledOnce();
    expect(windowListener).toHaveBeenCalledOnce();
    const event = buttonListener.mock.calls[0]?.[0] as KeyboardEvent;
    expect(event.key).toBe('ArrowRight');
    expect(event.repeat).toBe(true);
    expect(event.bubbles).toBe(true);
  });

  it('maps accept release to Enter keyup and falls back to window', () => {
    const listener = vi.fn();
    window.addEventListener('keyup', listener, { once: true });

    dispatchHostInput({
      type: 'host.input',
      version: 1,
      sequence: 2,
      command: 'accept',
      phase: 'released',
      source: 'remote',
      timestamp: 2,
    });

    expect(listener).toHaveBeenCalledOnce();
    const event = listener.mock.calls[0]?.[0] as KeyboardEvent;
    expect(event.type).toBe('keyup');
    expect(event.key).toBe('Enter');
  });

  it.each(['back', 'menu', 'view'] as const)(
    'does not turn %s into a DOM keyboard event',
    (command) => {
    const listener = vi.fn();
      window.addEventListener('keydown', listener, { once: true });

    dispatchHostInput({
      type: 'host.input',
        version: 1,
        sequence: 3,
        command,
        phase: 'pressed',
        source: 'gamepad',
        timestamp: 3,
    });

      expect(listener).not.toHaveBeenCalled();
    },
  );

  it('lets the synthetic adapter event reach DOM consumers', () => {
    let now = 100;
    const deduper = new HostInputKeyDeduper(() => now);
    const removeCapture = installHostInputDedupeCapture(deduper);
    const listener = vi.fn();
    window.addEventListener('keydown', listener, { once: true });
    const hostInput = createInput('moveRight', 'pressed', 'gamepad');
    deduper.rememberHostInput(hostInput);

    dispatchHostInput(hostInput);

    expect(listener).toHaveBeenCalledOnce();
    expect((listener.mock.calls[0]?.[0] as KeyboardEvent).isTrusted).toBe(false);
    now += 1;
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowRight',
        type: 'keydown',
      }),
    ).toBe(true);
    removeCapture();
  });

  it('suppresses one matching trusted platform mapping after gamepad input', () => {
    let now = 100;
    const deduper = new HostInputKeyDeduper(() => now);
    deduper.rememberHostInput(createInput('accept', 'pressed', 'remote'));

    now += 20;
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'Enter',
        type: 'keydown',
      }),
    ).toBe(true);
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'Enter',
        type: 'keydown',
      }),
    ).toBe(false);
  });

  it('suppresses host input when the trusted platform mapping arrives first', () => {
    let now = 100;
    const deduper = new HostInputKeyDeduper(() => now);

    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowLeft',
        type: 'keydown',
      }),
    ).toBe(false);
    now += 20;
    expect(
      deduper.shouldSuppressHostInput(
        createInput('moveLeft', 'pressed', 'gamepad'),
      ),
    ).toBe(true);
    expect(deduper.shouldSuppressHostInput(createInput('moveLeft', 'pressed', 'gamepad'))).toBe(true);
    deduper.rememberHostInput(createInput('moveLeft', 'released', 'gamepad'));
    expect(
      deduper.shouldSuppressHostInput(
        createInput('moveLeft', 'pressed', 'gamepad'),
      ),
    ).toBe(false);
  });

  it('deduplicates native Escape against semantic gamepad Back', () => {
    const deduper = new HostInputKeyDeduper(() => 100);

    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'Escape',
        type: 'keydown',
      }),
    ).toBe(false);
    expect(
      deduper.shouldSuppressHostInput(createInput('back', 'pressed', 'gamepad')),
    ).toBe(true);
  });

  it('keeps ordinary keyboard, unrelated, and expired events', () => {
    let now = 100;
    const deduper = new HostInputKeyDeduper(() => now, 50);
    deduper.rememberHostInput(createInput('moveLeft', 'pressed', 'keyboard'));
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowLeft',
        type: 'keydown',
      }),
    ).toBe(false);

    deduper.shouldSuppressNativeEvent({ type: 'keyup', key: 'ArrowLeft', isTrusted: true });
    deduper.rememberHostInput(createInput('moveLeft', 'pressed', 'gamepad'));
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowRight',
        type: 'keydown',
      }),
    ).toBe(false);
    now += 51;
    deduper.rememberHostInput(createInput('moveLeft', 'released', 'gamepad'));
    now += 121; // the trailing gamepad echo guard also applies to D-pad
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowLeft',
        type: 'keydown',
      }),
    ).toBe(false);
  });

  it('lets the pump own delayed and repeated platform mappings until release', () => {
    let now = 0;
    const deduper = new HostInputKeyDeduper(() => now);
    const down = { type: 'keydown', key: 'ArrowRight', isTrusted: true };
    deduper.rememberHostInput(createInput('moveRight', 'pressed', 'gamepad'));
    for (now of [110, 240, 399, 420]) {
      expect(deduper.shouldSuppressNativeEvent({ ...down, repeat: now !== 110 })).toBe(true);
    }
    const repeat = createInput('moveRight', 'repeated', 'gamepad');
    expect(deduper.shouldSuppressHostInput(repeat)).toBe(false);
    deduper.rememberHostInput(repeat);
    expect(deduper.shouldSuppressHostInput(repeat)).toBe(true);
    deduper.rememberHostInput(createInput('moveRight', 'released', 'gamepad'));
    now += 150;
    expect(deduper.shouldSuppressHostInput(repeat)).toBe(true);
    expect(deduper.shouldSuppressNativeEvent(down)).toBe(false);
  });

  it('paces keyboard holds while immediate release and re-press always move', () => {
    let now = 0;
    const deduper = new HostInputKeyDeduper(() => now);
    const down = { type: 'keydown', key: 'ArrowRight', isTrusted: true };
    expect(deduper.shouldSuppressNativeEvent(down)).toBe(false);
    for (now of [100, 399, 400, 401, 519, 520, 1000, 1001]) {
      expect(deduper.shouldSuppressNativeEvent({ ...down, repeat: true }))
        .toBe(![400, 520, 1000].includes(now));
    }
    deduper.shouldSuppressNativeEvent({ ...down, type: 'keyup' });
    expect(deduper.shouldSuppressNativeEvent(down)).toBe(false);
    deduper.clear();
    expect(deduper.shouldSuppressNativeEvent(down)).toBe(false);
  });

  it('ignores a late stick echo after release without suppressing a second real flick', () => {
    let now = 0;
    const deduper = new HostInputKeyDeduper(() => now);
    const push = { ...createInput('moveRight', 'pressed', 'gamepad'), control: 'stick' as const };
    deduper.rememberHostInput(push);
    now = 60;
    deduper.rememberHostInput({ ...push, phase: 'released' });
    now = 150;
    const down = { type: 'keydown', key: 'ArrowRight', isTrusted: true };
    expect(deduper.shouldSuppressNativeEvent(down)).toBe(true);
    expect(deduper.shouldSuppressHostInput(push)).toBe(false);
    now = 181;
    expect(deduper.shouldSuppressNativeEvent(down)).toBe(false);
  });

  it('keys release dedupe separately from keydown', () => {
    const deduper = new HostInputKeyDeduper(() => 100);
    deduper.rememberHostInput(createInput('moveUp', 'released', 'gamepad'));

    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowUp',
        type: 'keydown',
      }),
    ).toBe(false);
    expect(
      deduper.shouldSuppressNativeEvent({
        isTrusted: true,
        key: 'ArrowUp',
        type: 'keyup',
      }),
    ).toBe(true);
  });
});

function createInput(
  command: HostInputEvent['command'],
  phase: HostInputEvent['phase'],
  source: HostInputEvent['source'],
): HostInputEvent {
  return {
    type: 'host.input',
    version: 1,
    sequence: 10,
    command,
    phase,
    source,
    timestamp: 100,
  };
}
