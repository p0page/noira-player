import type { HostInputEvent } from '../bridge';

const domKeyByCommand = {
  accept: 'Enter',
  details: 'i',
  moveDown: 'ArrowDown',
  moveLeft: 'ArrowLeft',
  moveRight: 'ArrowRight',
  moveUp: 'ArrowUp',
} as const;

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

const defaultDedupeWindowMilliseconds = 80;
// Keep keyboard simulation in step with Core/Input/InputRepeatState.
const initialRepeatMs = 400;
const repeatMs = 120;
const repeatDeliveryToleranceMs = 20;
const directionKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

interface NativeKeyboardEventLike {
  readonly isTrusted: boolean;
  readonly key: string;
  readonly type: string;
  readonly repeat?: boolean;
}

export class HostInputKeyDeduper {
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

  private releaseDirection(key: string) {
    if (this.hostRepeatDue.delete(key))
      this.directionEchoUntil.set(key, this.now() + repeatMs);
  }

  rememberHostInput(input: HostInputEvent): void {
    if (input.source !== 'gamepad' && input.source !== 'remote') {
      return;
    }

    const key = domKeyByCommand[input.command as keyof typeof domKeyByCommand];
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
    const key = domKeyByCommand[input.command as keyof typeof domKeyByCommand];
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

    const signature = createKeySignature(event.type, event.key);
    if (directionKeys.has(event.key)) {
      if (event.type === 'keyup') {
        // A complete platform tap can precede its matching gamepad message.
        // Only arm for a down we actually delivered, never a suppressed echo.
        if (this.keyboardHeld.delete(event.key))
          this.completedTapUntil.set(event.key, this.now() + this.windowMilliseconds);
        if (this.hostRepeatDue.has(event.key)) return true;
      } else {
        if (this.hostRepeatDue.has(event.key) || (this.xbox() && this.hostRepeatDue.size > 0) ||
            this.now() < (this.directionEchoUntil.get(event.key) ?? 0)) {
          this.expiresAtByKey.delete(signature);
          return true;
        }
        const due = this.keyboardHeld.get(event.key);
        if (event.repeat || due !== undefined) {
          if (due === undefined || this.now() < due) return true;
          this.keyboardHeld.set(event.key, this.now() + repeatMs);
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

    if (dedupeKeys.has(event.key)) {
      if (directionKeys.has(event.key) && event.type === 'keydown') {
        this.keyboardHeld.set(event.key, this.now() + initialRepeatMs);
      }
      this.nativeExpiresAtByKey.set(
        signature,
        this.now() + this.windowMilliseconds,
      );
    }
    return false;
  }

  clear(): void {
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
    if (event.type === 'keydown' && directionKeys.has(event.key) &&
        event.target instanceof HTMLInputElement && !event.target.readOnly) return;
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

export function dispatchHostInput(input: HostInputEvent, owner?: HTMLElement): boolean {
  const key = domKeyByCommand[input.command as keyof typeof domKeyByCommand];
  if (!key) {
    return false;
  }

  // Norigin consumes DOM key events; keep gamepad-to-engine translation at this boundary.
  const event = new KeyboardEvent(input.phase === 'released' ? 'keyup' : 'keydown', {
    bubbles: true,
    cancelable: true,
    key,
    repeat: input.phase === 'repeated',
  });
  const target =
    document.activeElement instanceof HTMLElement ? document.activeElement : window;
  (owner ?? target).dispatchEvent(event);
  return true;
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
