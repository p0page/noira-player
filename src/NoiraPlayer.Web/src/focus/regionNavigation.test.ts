import { describe, expect, it } from 'vitest';
import { createFocusNavigationPolicy } from './focusPolicy';
import regions from './regions.json';
import { directions, gridLaneRange, gridLanes, panelLanes, loginLanes, move, regionFor, type Lane, type Crossing } from './regionNavigation';

const rails = regions.filter(r => r.type === 'rail');
const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const;
function layout(seed: number): Lane[] {
  let state = seed;
  const rand = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0);
  return rails.map((r, i) => {
    const id = r.id.replace('*', 'movies');
    const length = seed === 0 ? [13, 9, 1, 2, 4][i] ?? 3 : rand() % 14;
    const width = 80 + rand() % 300;
    const offset = rand() % 600;
    const cells = Array.from({ length }, (_, j) => ({
      key: id + '/' + j, center: j * width - offset,
      disabled: seed !== 0 && (rand() % 5 === 0 || (seed % 7 === 0 && i === 1)),
    }));
    return { id, cells };
  });
}

describe('declared focus regions', () => {
  it('keeps menus vertical and moves through a responsive filmography grid with a partial final row', () => {
    const keys = ['choice:close', 'choice:0', 'choice:1', 'choice:2'];
    expect(panelLanes(keys).map(row => row.cells.length)).toEqual([1, 1, 1, 1]);
    const grid = panelLanes(keys, 2);
    expect(grid.map(row => row.cells.map(cell => cell.key))).toEqual([[keys[0]], keys.slice(1, 3), [keys[3]]]);
    expect(move(grid, 'choice:0', 'ArrowRight')).toMatchObject({ target: 'choice:1' });
    expect(move(grid, 'choice:1', 'ArrowDown')).toMatchObject({ target: 'choice:2' });
  });

  it('maps the product rows and supported region types', () => {
    expect(rails.map(r => r.kind)).toEqual(['resume', 'latest', 'nextUp', 'libraries', 'latest']);
    expect(new Set(directions)).toEqual(new Set(arrows));
    expect(new Set(regions.map(r => r.id)).size).toBe(regions.length);
    for (const r of regions) {
      expect(['rail', 'form', 'guide', 'grid', 'single', 'actions', 'modal']).toContain(r.type);
      expect(regionFor(r.id.replace('*', 'movies'))).toBe(r);
    }
  });

  it.each(regions)('$id: restores by identity, then clamps the last index after removal', r => {
    const policy = createFocusNavigationPolicy();
    const scope = r.id.replace('*', 'movies');
    const keys = r.type === 'single' ? ['a'] : ['a', 'b', 'c', 'd'];
    keys.forEach((key, index) => {
      policy.remember(scope, key, keys);
      expect(policy.resolve(scope, [...keys].reverse())).toBe(key);
      const remaining = keys.filter(k => k !== key);
      expect(policy.resolve(scope, remaining)).toBe(remaining[index] ?? remaining.at(-1) ?? null);
      expect(policy.resolve(scope, [])).toBeNull();
    });
  });

  it.each(['http', 'https'])('form entries and boundaries for %s', protocol => {
    const rows = loginLanes(protocol);
    const order = ['server-url', 'http', 'https', 'port', 'username', 'password', 'submit'];
    const up = ['language', 'server-url', 'server-url', 'server-url', 'port', 'username', 'password'];
    const down = [protocol, 'username', 'username', 'username', 'password', 'submit', 'submit'];
    order.forEach((name, i) => {
      const expected = [i === 2 || i === 3 ? order[i-1] : name, i === 1 || i === 2 ? order[i+1] : name, up[i], down[i]];
      arrows.forEach((dir, j) => expect(move(rows, 'auth:' + name, dir).target).toBe('auth:' + expected[j]));
    });
    expect(move(rows, 'auth:language', 'ArrowDown').target).toBe('auth:server-url');
    expect(move(rows, 'auth:language', 'ArrowUp').target).toBe('auth:language');
  });
});

describe('generated rail graph', () => {
  it.each(Array.from({ length: 64 }, (_, i) => i))('all edges and walk seed %i', seed => {
    const lanes = layout(seed);
    const rows = lanes.map(l => l.cells.filter(c => !c.disabled)).filter(row => row.length);
    const cells = rows.flat();
    const edges = new Map<string, string[]>();
    for (const [i, row] of rows.entries()) {
      for (const [j, cell] of row.entries()) {
        const { key, center } = cell;
        const adjacent = arrows.map(dir => {
          const result = move(lanes, key, dir, { above: 'guide' });
          if (dir === 'ArrowLeft' || dir === 'ArrowRight') {
            expect(result.target).toBe(row[j + (dir === 'ArrowLeft' ? -1 : 1)]?.key ?? key);
          } else {
            const up = dir === 'ArrowUp';
            const dest = rows[i + (up ? -1 : 1)];
            const closest = dest?.slice().sort((a, b) => Math.abs(a.center - center) - Math.abs(b.center - center))[0];
            expect(result.target).toBe(closest?.key ?? (up ? 'guide' : key));
            if (dest) expect(move(lanes, result.target, up ? 'ArrowDown' : 'ArrowUp',
              { previous: result.crossing }).target).toBe(key);
          }
          return result.target;
        });
        edges.set(key, adjacent);
      }
    }
    if (!cells.length) return;
    const reached = new Set([cells[0].key]);
    for (const key of reached) for (const k of edges.get(key)!) if (k !== 'guide') reached.add(k);
    expect(reached.size).toBe(cells.length);
    let key = cells[0].key, previous: Crossing | undefined;
    let state = seed + 1;
    for (let n = 0; n < 100; n++) {
      state = (Math.imul(state, 16807) >>> 0) % 2147483647;
      const dir = arrows[state % 4];
      const result = move(lanes, key, dir, { previous });
      expect(reached.has(result.target)).toBe(true);
      key = result.target;
      previous = result.crossing;
    }
  });

  it('forgets the reverse edge after a lateral move or changed membership', () => {
    const rows = [ [0, 100, 200], [0, 50] ].map((xs, i) => ({
      id: String(i), cells: xs.map(center => ({ key: i + ':' + center, center })),
    }));
    const down = move(rows, '0:200', 'ArrowDown');
    expect(down.target).toBe('1:50');
    const left = move(rows, down.target, 'ArrowLeft', { previous: down.crossing });
    expect(move(rows, left.target, 'ArrowUp', { previous: left.crossing }).target).toBe('0:0');
    rows[0].cells.pop();
    expect(move(rows, down.target, 'ArrowUp', { previous: down.crossing }).target).toBe('0:0');
  });
});

describe.each(regions.filter(r => r.type === 'grid' || r.type === 'guide'))('$id regular layout', region => {
  it.each([1, 2, 4, 7, 9, 10, 13, 20])('checks every cell, %i columns and a short last row', columns => {
    const count = region.type === 'guide' ? columns : columns * 2 + 1;
    const keys = Array.from({ length: count }, (_, i) => region.id + i);
    const rows = gridLanes(region.id, keys, columns, keys);
    keys.forEach((key, i) => {
      const range = gridLaneRange(i, columns, keys.length)!;
      expect(keys.slice(range.start, range.end)).toEqual(rows[Math.floor(i / columns)].cells.map(c => c.key));
      const targets = [
        i % columns ? i - 1 : i,
        (i + 1) % columns && i + 1 < count ? i + 1 : i,
        i >= columns ? i - columns : i,
        i < count - 1 && region.type === 'grid' ? Math.min(count - 1, i + columns) : i,
      ];
      arrows.forEach((dir, j) => {
        const result = move(rows, key, dir);
        expect(result.target).toBe(keys[targets[j]]);
        if (result.crossing) expect(move(rows, result.target, j === 2 ? 'ArrowDown' : 'ArrowUp',
          { previous: result.crossing }).target).toBe(key);
      });
    });
  });

  it('skips disabled controls without reflowing the remaining columns', () => {
    expect(gridLaneRange(2, 3, 6)).toEqual({ start: 0, end: 3 });
    expect(gridLaneRange(-1, 3, 6)).toBeNull();
    expect(gridLaneRange(6, 3, 6)).toBeNull();
    expect(gridLaneRange(0, 0, 6)).toBeNull();
    const rows = gridLanes(region.id, ['a','b','c','d','e','f'], 3, ['a','c','d','e','f']);
    expect(move(rows, 'a', 'ArrowRight').target).toBe('c');
    expect(move(rows, 'c', 'ArrowDown').target).toBe('f');
  });
});
