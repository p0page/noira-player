import { t } from '../i18n';
import { pageDialog } from '../focus/focusViewport';
import { panelEntry } from '../focus/regionNavigation';
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Focusable } from '../focus/Focusable';
import { FocusScope } from '../focus/FocusScope';
import { createFocusRestoreRequest } from '../navigation/focusRequests';

export interface PanelEntry {
  title: string;
  sourceId?: string;
  lang?: string;
  artwork?: ReactNode;
  detail?: string;
  selected?: boolean;
  keepOpen?: boolean;
  choose: () => void;
}

interface Props {
  title: string;
  initialIndex?: number;
  gallery?: 'works';
  entries: PanelEntry[];
  busy?: boolean;
  children?: ReactNode;
  close: () => void;
}

export function DetailsPanel({ title, entries, children, close, initialIndex, gallery, busy }: Props) {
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


  const keys = entries.map((_, index) => `choice:${index}`);
  const [request] = useState(() => createFocusRestoreRequest({
    scopeKey: 'details-panel',
    focusKey: panelEntry(initialIndex ?? entries.findIndex(entry => entry.selected), keys),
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
      <aside ref={panel} role="dialog" aria-modal="true" aria-label={title} className={gallery ? 'details-panel credits-panel' : 'details-panel'}>
        <FocusScope
          className={gallery && 'credits-grid credits-grid--' + gallery}
          scopeKey={request.target.scopeKey}
          orderedKeys={['choice:up', 'choice:down', 'choice:close', ...keys]}
          restoreRequestId={request.requestId}
          restoreFocusKey={request.target.focusKey}
        >
          <header>
            <h2>{title}</h2>
            {overflow && <>
              <Focusable focusKey="choice:up" onSelect={() => pageDialog(panel.current, -1)} aria-label={t('向上翻页')}><ArrowUp /></Focusable>
              <Focusable focusKey="choice:down" onSelect={() => pageDialog(panel.current, 1)} aria-label={t('向下翻页')}><ArrowDown /></Focusable>
            </>}
            <Focusable focusKey="choice:close" onSelect={close} aria-label={t('关闭')}><X /></Focusable>
          </header>
          {children}
          {entries.map((entry, index) => (
            <Focusable
              key={keys[index]}
              className="details-choice"
              aria-disabled={busy || undefined}
              focusKey={keys[index]}
              data-source-id={entry.sourceId}
              aria-pressed={entry.selected}
              onSelect={() => {
                // Preserve the focused row for a retry after an async refusal.
                if (busy) return;
                if (!entry.keepOpen) close();
                entry.choose();
              }}
            >
              {entry.artwork}
              <span lang={entry.lang}>{entry.title}{entry.detail && <small>{entry.detail}</small>}</span>
              {entry.selected && <Check aria-hidden="true" />}
            </Focusable>
          ))}
        </FocusScope>
      </aside>
    </div>
  );
}
