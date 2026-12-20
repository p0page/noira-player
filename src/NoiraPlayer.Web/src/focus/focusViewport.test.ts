import { expect, it } from 'vitest';
import { reveal } from './focusViewport';

it('reveals the heading and whole card even when the action is already visible', () => {
  expect(reveal(-14, 297, 154, 1026, -86)).toBe(-240);
  expect(reveal(226, 537, 154, 1026, 154)).toBe(0);
  expect(reveal(810, 1121, 154, 1026, 738)).toBe(95);
});

it('drops oversized context first and has a stable anchor for oversized visuals', () => {
  expect(reveal(110, 400, 100, 410, 0)).toBe(0);
  expect(reveal(150, 700, 100, 410, 50)).toBe(50);
  expect(reveal(100, 650, 100, 410, 0)).toBe(0);
  expect(reveal(200, 500, 300, 300)).toBe(0);
});
