import type { HostInputEvent } from '../bridge';

const dedupeKeysByCommand = {
  accept: ['Enter'],
  leftShoulder: ['PageUp'],
  rightShoulder: ['PageDown'],
  back: ['Escape', 'BrowserBack', 'GoBack'],
  moveDown: ['ArrowDown'],
  moveLeft: ['ArrowLeft'],
  moveRight: ['ArrowRight'],
  moveUp: ['ArrowUp'],
} as const;

const dedupeKeys = new Set<string>(Object.values(dedupeKeysByCommand).flat());

export function keyboardCommand(event: KeyboardEvent): HostInputEvent['command'] | undefined {
  const key = platformKey(event);
  if (key === 'i' || key === 'I') return 'details';
  return (Object.keys(dedupeKeysByCommand) as (keyof typeof dedupeKeysByCommand)[])
    .find(command => dedupeKeysByCommand[command].some(name => name === key));
}

const defaultDedupeWindowMilliseconds = 80;
// Keep keyboard simulation in step with Core/Input/InputRepeatState.
const initialRepeatMs = 400;
const repeatMs = 120;
const repeatDeliveryToleranceMs = 20;
const directionKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

// These commands belong to the press, not to whichever layer owns focus
// when WebView delivers the second representation of that press.
const singlePress = ['back', 'leftShoulder', 'rightShoulder'] as const;
type SinglePress = typeof singlePress[number];
const singlePressKeys = new Map<string, SinglePress>(
  singlePress.flatMap(command => dedupeKeysByCommand[command].map(key => [key, command] as const)),
);
const trailingEchoMs = 220;
type Channel = 'host' | 'dom';
class PressPairs {
  private held = { host: new Set<SinglePress>(), dom: new Set<SinglePress>() };
  private unmatched = new Map<SinglePress, { channel: Channel; until: number }>();

  suppress(command: SinglePress, channel: Channel, phase: HostInputEvent['phase'], now: number) {
    const held = this.held[channel];
    const pending = this.unmatched.get(command);
    if (phase === 'released') {
      held.delete(command);
      if (pending?.channel === channel && pending.until === Infinity) pending.until = now + trailingEchoMs;
      return false;
    }
    if (phase === 'repeated' || held.has(command)) return true;
    held.add(command);
    if (pending && pending.channel !== channel && now <= pending.until) {
      this.unmatched.delete(command);
      return true;
    }
    // The native pump has authoritative release edges. A late or missing
    // WebView keyup from a matched pair must not block a new physical press.
    if (channel === 'dom' && this.held.host.has(command)) return true;
    // A new edge on the same channel is always a new press, even on a fast
    // double tap. Only its counterpart can consume the trailing echo.
    this.unmatched.set(command, { channel, until: Infinity });
    return false;
  }
}

interface NativeKeyboardEventLike {
  readonly isTrusted: boolean;
  readonly key: string;
  readonly code?: string;
  readonly keyCode?: number;
  readonly type: string;
  readonly repeat?: boolean;
}

// After Xbox native text entry, WebView can send a trusted arrow without
// an Arrow* key name. Also recognize physical codes and VK_LEFT..VK_DOWN.
function platformKey(event: NativeKeyboardEventLike) {
  if (directionKeys.has(event.key)) return event.key;
  if (event.code && directionKeys.has(event.code)) return event.code;
  if (event.keyCode && event.keyCode >= 37 && event.keyCode <= 40)
    return ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'][event.keyCode - 37];
  return event.key;
}

export function commandKey(command: HostInputEvent['command']) {
  return dedupeKeysByCommand[command as keyof typeof dedupeKeysByCommand]?.[0];
}

export class HostInputKeyDeduper {
  private presses = new PressPairs();
  private gamepadConnected = false;
  // WebView can deliver the same held D-pad key as both platform DOM events
  // and host.input. Pair the whole press, not just the first 80 ms of it.
  private readonly hostRepeatDue = new Map<string, number>();
  private readonly keyboardHeld = new Map<string, number>();
  private readonly expiresAtByKey = new Map<string, number>();
  private readonly nativeExpiresAtByKey = new Map<string, number>();
  private readonly directionEchoUntil = new Map<string, number>();
  private readonly completedTapUntil = new Map<string, number>();

  constructor(
    private readonly now: () => number = monotonicNow,
    private readonly windowMilliseconds = defaultDedupeWindowMilliseconds,
    private readonly xbox: () => boolean = () => false,
  ) {}

  setGamepadConnected(connected: boolean) {
    if (connected === this.gamepadConnected) return;
    this.gamepadConnected = connected;
    this.keyboardHeld.clear();
    this.completedTapUntil.clear();
    this.hostRepeatDue.clear();
    this.directionEchoUntil.clear();
    for (const key of directionKeys) {
      for (const type of ['keydown', 'keyup']) {
        const signature = createKeySignature(type, key);
        this.nativeExpiresAtByKey.delete(signature);
        this.expiresAtByKey.delete(signature);
      }
    }
  }

  private releaseDirection(key: string) {
    if (this.hostRepeatDue.delete(key))
      this.directionEchoUntil.set(key, this.now() + repeatMs);
  }

  rememberHostInput(input: HostInputEvent): void {
    if (input.source !== 'gamepad' && input.source !== 'remote') {
      return;
    }

    if (singlePress.some(command => command === input.command) && this.xbox()) return;
    const key = commandKey(input.command);
    if (directionKeys.has(key)) {
      if (input.phase === 'released') {
        // A short flick can finish in the poller before WebView delivers
        // the corresponding platform keydown. Never delay a new host press.
        this.releaseDirection(key);
      }
      else this.hostRepeatDue.set(key, this.now() + (input.phase === 'pressed' ? initialRepeatMs : repeatMs));
    }
    const signatures = getHostInputKeySignatures(input);
    if (signatures.length === 0) {
      return;
    }

    const expiresAt = this.now() + this.windowMilliseconds;
    for (const signature of signatures) {
      this.expiresAtByKey.set(signature, expiresAt);
    }
  }

  shouldSuppressHostInput(input: HostInputEvent): boolean {
    if (input.source !== 'gamepad' && input.source !== 'remote') {
      return false;
    }

    const now = this.now();
    const command = singlePress.find(command => command === input.command);
    if (command && this.xbox()) return this.presses.suppress(command, 'host', input.phase, now);
    const key = commandKey(input.command);
    if (directionKeys.has(key)) {
      if (input.phase === 'repeated') {
        // The pump owns repeat timing. Discard stale messages batched by a busy WebView.
        const due = this.hostRepeatDue.get(key);
        return due === undefined || now < due - repeatDeliveryToleranceMs;
      }
      if (input.phase === 'released') {
        this.releaseDirection(key);
      } else if (this.hostRepeatDue.has(key)) {
        return true;
      } else if (this.keyboardHeld.has(key) ||
          now < (this.completedTapUntil.get(key) ?? 0)) {
        this.completedTapUntil.delete(key);
        this.keyboardHeld.delete(key);
        this.nativeExpiresAtByKey.delete(createKeySignature('keydown', key));
        this.hostRepeatDue.set(key, now + initialRepeatMs);
        return true;
      }
    }
    const signatures = getHostInputKeySignatures(input);
    const matched = signatures.some((signature) => {
      const expiresAt = this.nativeExpiresAtByKey.get(signature);
      return expiresAt !== undefined && now <= expiresAt;
    });
    for (const signature of signatures) {
      this.nativeExpiresAtByKey.delete(signature);
    }
    if (matched && directionKeys.has(key) && input.phase === 'pressed') {
      this.hostRepeatDue.set(key, now + initialRepeatMs);
    }
    return matched;
  }

  shouldSuppressNativeEvent(event: NativeKeyboardEventLike): boolean {
    if (!event.isTrusted) {
      return false;
    }

    const key = platformKey(event);
    // Xbox may project a single stick gesture onto several ordinary arrows,
    // before or after the physical samples. Only the pump knows its real edges.
    if (this.gamepadConnected && this.xbox() && directionKeys.has(key)) return true;
    const command = singlePressKeys.get(key);
    if (command && this.xbox()) {
      return this.presses.suppress(command, 'dom',
        event.type === 'keyup' ? 'released' : event.repeat ? 'repeated' : 'pressed', this.now());
    }
    const signature = createKeySignature(event.type, key);
    if (directionKeys.has(key)) {
      if (event.type === 'keyup') {
        // A complete platform tap can precede its matching gamepad message.
        // Only arm for a down we actually delivered, never a suppressed echo.
        if (this.keyboardHeld.delete(key))
          this.completedTapUntil.set(key, this.now() + this.windowMilliseconds);
        if (this.hostRepeatDue.has(key)) return true;
      } else {
        if (this.hostRepeatDue.has(key) || (this.xbox() && this.hostRepeatDue.size > 0) ||
            this.now() < (this.directionEchoUntil.get(key) ?? 0)) {
          this.expiresAtByKey.delete(signature);
          return true;
        }
        const due = this.keyboardHeld.get(key);
        if (event.repeat || due !== undefined) {
          if (due === undefined || this.now() < due) return true;
          this.keyboardHeld.set(key, this.now() + repeatMs);
          return false;
        }
      }
    }
    const expiresAt = this.expiresAtByKey.get(signature);
    if (expiresAt !== undefined) {
      this.expiresAtByKey.delete(signature);
      if (this.now() <= expiresAt) {
        return true;
      }
    }

    if (dedupeKeys.has(key)) {
      if (directionKeys.has(key) && event.type === 'keydown') {
        this.keyboardHeld.set(key, this.now() + initialRepeatMs);
      }
      this.nativeExpiresAtByKey.set(
        signature,
        this.now() + this.windowMilliseconds,
      );
    }
    return false;
  }

  clear(): void {
    this.presses = new PressPairs();
    this.completedTapUntil.clear();
    this.directionEchoUntil.clear();
    this.hostRepeatDue.clear();
    this.keyboardHeld.clear();
    this.expiresAtByKey.clear();
    this.nativeExpiresAtByKey.clear();
  }
}

export function installHostInputDedupeCapture(
  deduper: HostInputKeyDeduper,
  onKeyDown?: (event: KeyboardEvent) => void,
): () => void {
  const handleKeyboardEvent = (event: KeyboardEvent) => {
    if (event.type === 'keydown' && directionKeys.has(platformKey(event)) &&
        event.target instanceof HTMLInputElement && !event.target.readOnly) {
      onKeyDown?.(event);
      return;
    }
    if (!deduper.shouldSuppressNativeEvent(event)) {
      if (event.type === 'keydown') onKeyDown?.(event);
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const reset = () => deduper.clear();
  window.addEventListener('blur', reset);
  window.addEventListener('keydown', handleKeyboardEvent, true);
  window.addEventListener('keyup', handleKeyboardEvent, true);
  return () => {
    window.removeEventListener('blur', reset);
    window.removeEventListener('keydown', handleKeyboardEvent, true);
    window.removeEventListener('keyup', handleKeyboardEvent, true);
  };
}

function getHostInputKeySignatures(input: HostInputEvent): readonly string[] {
  const keys = dedupeKeysByCommand[
    input.command as keyof typeof dedupeKeysByCommand
  ];
  if (!keys) {
    return [];
  }

  const eventType = input.phase === 'released' ? 'keyup' : 'keydown';
  return keys.map((key) => createKeySignature(eventType, key));
}

function createKeySignature(eventType: string, key: string): string {
  return `${eventType}:${key}`;
}

function monotonicNow(): number {
  return performance.now();
}
