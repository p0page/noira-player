import { createContext, useCallback, useContext, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { bilingual } from '../i18n';

// A request can settle before React commits its pending state. Start a pass
// from the action itself, independently of the live region's lifetime.
export const StartLoadingPass = createContext<() => void>(() => {});

export function useLoadingPass() {
  return useContext(StartLoadingPass);
}

export function useLoadingPill(busy: boolean) {
  const trigger = useRef<() => void>(null);
  const start = useCallback(() => trigger.current?.(), []);
  return { start, pill: <LoadingPill ref={trigger} busy={busy} /> };
}

// Completing an animation should not re-render the catalog or move focus.
function LoadingPill({ ref, busy }: { ref: Ref<() => void>; busy: boolean }) {
  const [running, setRunning] = useState(false);
  useImperativeHandle(ref, () => () => setRunning(true), []);
  function finishPass(bar: HTMLElement) {
    // Only attached pages have a visible request. A parked tab's live
    // region stays in its detached portal and cannot keep the pill alive.
    if (!busy && !bar.closest('.app-root')?.querySelector('.loading-status')) setRunning(false);
  }

  return running ? (
    <span className="loading-pill" aria-hidden="true">
      <span className="loading-pill__wave">
        <i onAnimationIteration={event => finishPass(event.currentTarget)} />
        <i />
        <i />
      </span>
      {bilingual('正在加载', 'Loading')}
    </span>
  ) : null;
}
