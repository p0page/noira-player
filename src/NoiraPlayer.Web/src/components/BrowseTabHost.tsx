import { memo, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { BrowseShellContext, useBrowseFocusOwner } from '../focus/browseOwner';
import { PageBoundary } from '../navigation/pageBoundary';
import { browseTabs, keepAlive, type BrowseTab } from '../navigation/browseTabs';

// One lazy slot per root, not per route or library. A detached portal keeps
// its DOM and decoded artwork, but cannot participate in layout or input.
export function BrowseTabHost({ tab, children, ref }: {
  tab?: BrowseTab; children: ReactNode; ref?: Ref<{ releaseParked(): void }>;
}) {
  const shell = useBrowseFocusOwner();
  const [resident, setResident] = useState<readonly BrowseTab[]>([]);
  useImperativeHandle(ref, () => ({ releaseParked: () => setResident([]) }), []);
  // The active page is unconditional, including during a pressure notification.
  useLayoutEffect(() => {
    if (tab && keepAlive[tab] && !resident.includes(tab)) setResident([...resident, tab]);
  }, [tab, resident]);
  return browseTabs.map(key => (key === tab || resident.includes(key)) && (
    <Slot key={key} name={key} active={key === tab}>
      <BrowseShellContext.Provider value={shell}>{children}</BrowseShellContext.Provider>
    </Slot>
  ));
}

function Slot({ name, active, children }: { name: BrowseTab; active: boolean; children: ReactNode }) {
  const [container] = useState(() => {
    const node = document.createElement('div');
    node.style.display = 'contents';
    return node;
  });
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (active) slot.current!.appendChild(container);
    else container.remove();
  }, [active, container]);

  // Keep the portal inside the slot in the React tree too: descendant
  // layout cleanups must run while outgoing artwork is still measurable.
  return <div ref={slot} style={{ display: 'contents' }}>
    {createPortal(
      <PageBoundary name={name} active={active}>
        <Content active={active}>{active ? children : null}</Content>
      </PageBoundary>, container)}
  </div>;
}

// While parked, retain the last committed element and its shell context.
// On re-entry always use fresh route props, callbacks and restore intent.
const Content = memo(function Content({ children }: { active: boolean; children: ReactNode }) {
  return children;
}, (_, next) => !next.active);
