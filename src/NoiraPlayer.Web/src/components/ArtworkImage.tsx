import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { ArtworkCache, type DecodedArt } from '../artworkCache';

export const ArtworkContext = createContext<ArtworkCache | undefined>(undefined);
export type ArtworkPriority = 'deferred' | 'initial-viewport';

export function ArtworkImage({ candidates, portrait = false, priority, preload }: {
  candidates: string[];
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
    if (!target || (!visible && !eager)) return;
    let active = true;
    const saved = loaded.current.get(portrait);
    const show = (art: DecodedArt) => {
      if (target.firstChild !== art.image) target.replaceChildren(art.image);
      setFallback(false);
    };
    if (saved) show(saved.art);
    if (saved?.key !== key) {
      void cache.resolve(candidates, portrait, eager ? 'high' : 'auto').then(result => {
        if (!active) return;
        if (typeof result === 'string') {
          if (result === 'missing' && portrait && !saved) target.replaceChildren();
          setFallback(!target.firstChild);
          return;
        }
        loaded.current.set(portrait, { key, art: result });
        show(result);
      });
    }
    return () => { active = false; };
  }, [cache, key, portrait, eager, visible]);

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
