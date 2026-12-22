import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { ArtworkCache, type DecodedArt } from '../artworkCache';

export const ArtworkContext = createContext<ArtworkCache | undefined>(undefined);
export type ArtworkPriority = 'deferred' | 'initial-viewport';

// Snapshot the outgoing viewport before any cleanup removes an image.
// Interleaving a layout read with every DOM removal forces layout per card.
let leaving: WeakMap<Element, boolean> | undefined;
function inLeavingViewport(slot: Element) {
  if (!slot.isConnected) return false;
  if (!leaving?.has(slot)) {
    leaving = new WeakMap();
    for (const image of document.querySelectorAll('.artwork-slot > img')) {
      const parent = image.parentElement!;
      const bounds = parent.parentElement?.getBoundingClientRect();
      leaving.set(parent, !!bounds && bounds.right > 0 && bounds.left < innerWidth &&
        bounds.bottom > 0 && bounds.top < innerHeight);
    }
    queueMicrotask(() => { leaving = undefined; });
  }
  return leaving.get(slot);
}

export function ArtworkImage({ candidates, portrait = false, priority, preload, returnSlot }: {
  candidates: string[];
  returnSlot?: string;
  portrait?: boolean;
  priority: ArtworkPriority;
  preload?: string[];
}) {
  const session = useContext(ArtworkContext);
  const [local] = useState(() => session ?? new ArtworkCache());
  const cache = session ?? local;
  const slot = useRef<HTMLSpanElement>(null);
  const loaded = useRef(new Map<boolean, { key: string; art: DecodedArt }>());
  const [fallback, setFallback] = useState(false);
  const [visible, setVisible] = useState(false);
  const eager = priority === 'initial-viewport';
  const key = JSON.stringify(candidates);
  const nextKey = preload?.length ? JSON.stringify(preload) : undefined;

  useLayoutEffect(() => {
    const target = slot.current!;
    const entries = loaded.current;
    return () => {
      const image = target.firstChild;
      if (image && returnSlot && inLeavingViewport(target)) {
        for (const [shape, entry] of entries) {
          if (entry.art.image !== image) continue;
          image.remove();
          cache.retain(JSON.stringify([returnSlot, shape, entry.key]), entry.art);
        }
      }
      target.replaceChildren();
      entries.clear();
    };
  }, [cache, returnSlot]);

  useEffect(() => {
    if (eager || visible || !slot.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setVisible(true);
    }, { rootMargin: '240px' });
    observer.observe(slot.current.parentElement!);
    return () => observer.disconnect();
  }, [eager, visible]);

  useLayoutEffect(() => {
    const target = slot.current;
    if (!target) return;
    let active = true;
    let saved = loaded.current.get(portrait);
    if (returnSlot && !saved) {
      const art = cache.take(JSON.stringify([returnSlot, portrait, key]));
      if (art) {
        saved = { key, art };
        loaded.current.set(portrait, saved);
      }
    }
    if (!visible && !eager && !saved) return;
    const show = (art: DecodedArt) => {
      if (target.firstChild !== art.image) target.replaceChildren(art.image);
      setFallback(false);
    };
    if (saved) show(saved.art);
    if (saved?.key !== key || saved.art.expires <= Date.now()) {
      void cache.resolve(candidates, portrait, eager ? 'high' : 'auto').then(result => {
        if (!active) return;
        if (typeof result === 'string') {
          if (result === 'missing' && (saved || portrait)) {
            loaded.current.delete(portrait);
            target.replaceChildren();
          }
          setFallback(!target.firstChild);
          return;
        }
        loaded.current.set(portrait, { key, art: result });
        show(result);
      });
    }
    return () => { active = false; };
  }, [cache, key, portrait, eager, visible, returnSlot]);

  useEffect(() => {
    if (!nextKey || (!eager && !visible) || loaded.current.get(false)?.key === nextKey) return;
    let active = true;
    const timer = setTimeout(async () => {
      const art = await cache.resolve(JSON.parse(nextKey), false, 'low');
      if (active && typeof art !== 'string') loaded.current.set(false, { key: nextKey, art });
    }, 80);
    return () => { active = false; clearTimeout(timer); };
  }, [cache, nextKey, eager, visible]);

  return <>
    <span ref={slot} className="artwork-slot" data-priority={priority} />
    {fallback && <ArtworkFallback />}
  </>;
}

export function ArtworkFallback() {
  return (
    <span className="media-card__fallback" aria-hidden="true">
      <ImageOff size={28} strokeWidth={1.7} />
    </span>
  );
}
