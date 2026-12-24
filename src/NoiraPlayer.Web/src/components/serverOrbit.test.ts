import { describe, expect, it } from 'vitest';
import { serverOrbit } from './serverOrbit';

describe('horizontal server orbit', () => {
  it('points the bright hemisphere down and inward from both ends', () => {
    const { slots } = serverOrbit(5, 2, false);
    for (const { x, angle } of slots.slice(0, -1)) {
      // The unrotated texture is lit from the left.
      const radians = angle * Math.PI / 180;
      expect(-Math.sin(radians)).toBeGreaterThan(0);
      expect(-Math.cos(radians) * x).toBeLessThan(0);
    }
  });

  it('aligns the light boundary with the orbit tangent at every stop', () => {
    for (const count of [1, 2, 5, 19]) {
      for (const compact of [false, true]) {
        for (let index = 0; index < count; index++) {
          const { slots } = serverOrbit(count, index, compact);
          for (const { x, y, angle } of slots.slice(0, -1)) {
            const inwardY = (count === 1 ? 1020 : 1500) - y;
            const radians = angle * Math.PI / 180;
            // The bright axis is orthogonal to (inwardY, x), pointing below the rail.
            expect(inwardY * Math.cos(radians) + x * Math.sin(radians)).toBeCloseTo(0, 6);
            expect(Math.sin(radians)).toBeLessThan(0);
          }
        }
      }
    }
  });

  it('keeps the current server and Add on the same arc across window sizes', () => {
    for (const compact of [false, true]) {
      for (const count of [1, 2, 5, 6, 19]) {
        for (let index = 0; index < count; index++) {
          const { first, slots, selected, add } = serverOrbit(count, index, compact);
          expect(selected).toBe(slots[index - first]);
          expect(selected.x).toBeLessThan(add.x);
          expect(slots.length).toBeLessThanOrEqual(compact ? 3 : 6);
          for (const { x, y } of slots) {
            expect(Math.hypot(x, y - (count === 1 ? 1020 : 1500)))
              .toBeCloseTo(count === 1 ? 1042 : 1510);
          }
        }
      }
    }
  });
});
