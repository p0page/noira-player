import { ArrowDown, ArrowUp, Check, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { createFocusRestoreRequest } from '../navigation/focusRequests';

export interface PanelEntry {
  title: string;
  detail?: string;
  selected?: boolean;
  choose: () => void;
}

interface Props {
  title: string;
  entries: PanelEntry[];
  children?: ReactNode;
  close: () => void;
}

export function DetailsPanel({ title, entries, children, close }: Props) {
  const panel = useRef<HTMLElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const node = panel.current;
    if (!node || entries.length) return;
    const measure = () => setOverflow(node.scrollHeight > node.clientHeight + 1);
    measure();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, [entries.length, children]);

  function scroll(direction: number) {
    const node = panel.current;
    if (node) node.scrollBy({ top: direction * node.clientHeight * .65 });
  }

  const keys = entries.map((_, index) => `choice:${index}`);
  const [request] = useState(() => createFocusRestoreRequest({
    scopeKey: 'details-panel',
    focusKey: keys[entries.findIndex(entry => entry.selected)] ?? keys[0] ?? 'choice:close',
  }));

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);

  return (
    <div className="details-dimmer" onClick={event => {
      if (event.target === event.currentTarget) close();
    }}>
      <aside ref={panel} role="dialog" aria-modal="true" aria-label={title} className="details-panel">
        <FocusScope
          scopeKey={request.target.scopeKey}
          boundaryDirections={['left', 'right', 'up', 'down']}
          orderedKeys={['choice:up', 'choice:down', 'choice:close', ...keys]}
          restoreRequestId={request.requestId}
          restoreFocusKey={request.target.focusKey}
        >
          <header>
            <h2>{title}</h2>
            {overflow && <>
              <Focusable focusKey="choice:up" onSelect={() => scroll(-1)} aria-label="向上翻页"><ArrowUp /></Focusable>
              <Focusable focusKey="choice:down" onSelect={() => scroll(1)} aria-label="向下翻页"><ArrowDown /></Focusable>
            </>}
            <Focusable focusKey="choice:close" onSelect={close} aria-label="关闭"><X /></Focusable>
          </header>
          {children}
          {entries.map((entry, index) => (
            <Focusable
              key={keys[index]}
              className="details-choice"
              focusKey={keys[index]}
              aria-pressed={entry.selected}
              onSelect={() => { close(); entry.choose(); }}
            >
              <span>{entry.title}{entry.detail && <small>{entry.detail}</small>}</span>
              {entry.selected && <Check aria-hidden="true" />}
            </Focusable>
          ))}
        </FocusScope>
      </aside>
    </div>
  );
}