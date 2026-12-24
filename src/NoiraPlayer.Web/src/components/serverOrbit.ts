// Horizontal scene, in the same 1600 × 900 coordinates as the design.
export function serverOrbit(count: number, index: number, compact: boolean) {
  const visible = Math.min(count, compact ? 2 : 5);
  const first = Math.max(0, Math.min(index - Math.floor(visible / 2), count - visible));
  const spacing = count === 1 ? 345 : compact ? 450 : visible === 2 ? 285 : 208;
  const radius = count === 1 ? 1042 : 1510;
  const shift = count === 1 ? 22 : Math.max(-65, Math.min(65, ((visible - 1) / 2 - index + first) * 65));
  const slots = Array.from({ length: visible + 1 }, (_, j) => {
    const x = (j - visible / 2) * spacing + shift;
    const radialY = -Math.sqrt(radius * radius - x * x);
    return {
      x, y: (count === 1 ? 1020 : 1500) + radialY,
      // Planet is lit from the left at 0°. Point its bright axis inward so the
      // light boundary is parallel to the local tangent, even near either end.
      angle: Math.atan2(radialY, x) * 180 / Math.PI,
    };
  });
  return { first, slots, selected: slots[index - first], add: slots[visible] };
}

// Capture only the confirmed handoff. A failed server request never leaves the rail.
// The browser pairs the two real icons with their final measured locations in the guide.
export async function enterFromOrbit(enter: () => void | Promise<void>) {
  if (!document.startViewTransition || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return enter();
  }
  const root = document.documentElement;
  root.classList.add('orbit-enter');
  const transition = document.startViewTransition(async () => {
    await enter();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  });
  // Do not freeze the picker behind a slow home catalogue request.
  const timeout = setTimeout(() => transition.skipTransition(), 700);
  const clear = () => {
    clearTimeout(timeout);
    root.classList.remove('orbit-enter');
  };
  void transition.updateCallbackDone.then(() => clearTimeout(timeout), clear);
  void transition.finished.then(clear, clear);
  await transition.updateCallbackDone;
}
