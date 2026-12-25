import type { HomeRowKind } from '../catalog/homeCatalog';
import regions from './regions.json';

export function regionFor(scope: string) {
  return regions.find(({ id }) => id.endsWith('*') ? scope.startsWith(id.slice(0, -1)) : scope === id);
}

export const coreRowOrder = regions
  .filter(r => r.type === 'rail' && !r.id.endsWith('*'))
  .map(r => ({ key: decodeURIComponent(r.id.slice('home-row:'.length)), kind: r.kind as HomeRowKind }));

export interface Cell { key: string; center: number; disabled?: boolean }
export interface Lane {
  id: string;
  cells: readonly Cell[];
  fromAbove?: string;
  fromBelow?: string;
}
export const directions = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;
type Direction = typeof directions[number];
export function isDirection(key: string): key is Direction {
  return directions.some(d => d === key);
}
export interface Crossing { from: string; to: string; direction: Direction; layout: string }

export function nearest(row: Lane, x: number) {
  let best: Cell | undefined;
  for (const cell of row.cells) {
    if (!cell.disabled && (!best || Math.abs(cell.center - x) < Math.abs(best.center - x))) best = cell;
  }
  return best?.key;
}

// Row order defines vertical adjacency. Explicit entries (e.g. protocol selection)
// override proximity. Remember only the last crossing, never a stale column.
export function move(lanes: readonly Lane[], key: string, direction: Direction,
  options: { above?: string; previous?: Crossing } = {}): { target: string; crossing?: Crossing } {
  const rows = lanes.map(l => ({ ...l, cells: l.cells.filter(c => !c.disabled) })).filter(l => l.cells.length);
  const i = rows.findIndex(l => l.cells.some(c => c.key === key));
  if (i < 0) return { target: key };
  const row = rows[i];
  const j = row.cells.findIndex(c => c.key === key);
  if (direction === 'ArrowLeft' || direction === 'ArrowRight') {
    return { target: row.cells[j + (direction === 'ArrowLeft' ? -1 : 1)]?.key ?? key };
  }
  const up = direction === 'ArrowUp';
  const next = rows[i + (up ? -1 : 1)];
  if (!next) return { target: up ? options.above ?? key : key };
  const layout = JSON.stringify(rows.map(l => [l.id, ...l.cells.map(c => c.key)]));
  const previous = options.previous;
  const entry = up ? next.fromBelow : next.fromAbove;
  const target = previous && previous.layout === layout && previous.to === key && previous.direction !== direction
    ? previous.from
    : next.cells.find(c => c.key === entry)?.key ?? nearest(next, row.cells[j].center)!;
  return { target, crossing: { from: key, to: target, direction, layout } };
}

export function connectionLanes(scope: 'auth' | 'route', protocol: string, below: string[]): Lane[] {
  const row = ['http', 'https', 'port'].map(key => scope + ':' + key);
  const above = scope === 'auth' ? [['auth:language'], ['auth:server-url']] : [['route:url']];
  return [...above, row, ...below.map(key => [key])].map(keys => ({
    id: keys[0],
    cells: keys.map((key, center) => ({ key, center })),
    ...(keys === row ? { fromAbove: scope + ':' + protocol, fromBelow: scope + ':port' } : {}),
  }));
}

export function loginLanes(protocol: string): Lane[] {
  return connectionLanes('auth', protocol, ['auth:username', 'auth:password', 'auth:submit']);
}

// A regular CSS grid keeps its column even if a control is disabled.
export function gridLaneRange(index: number, columns: number, count: number) {
  if (index < 0 || index >= count || !Number.isInteger(columns) || columns < 1) return null;
  const start = index - index % columns;
  return { start, end: Math.min(start + columns, count) };
}

export function gridLanes(id: string, keys: readonly string[], columns: number, enabled: readonly string[]): Lane[] {
  const available = new Set(enabled);
  const rows: Lane[] = [];
  let range = gridLaneRange(0, columns, keys.length);
  while (range) {
    const { start, end } = range;
    rows.push({
      id: id + '/' + start,
      cells: keys.slice(start, end).map((key, center) => ({ key, center, disabled: !available.has(key) })),
    });
    range = gridLaneRange(end, columns, keys.length);
  }
  return rows;
}

// Named exits are tried in priority order against currently registered peers.
// Dynamic scope suffixes (library IDs) are never shared across instances.
export function exitTarget(scope: string, direction: Direction, available: (id: string) => string | null) {
  const region = regionFor(scope);
  if (!region?.exits) return;
  const edge = direction.slice(5).toLowerCase() as 'left' | 'right' | 'up' | 'down';
  const exits: Partial<Record<typeof edge, string[]>> = region.exits;
  const suffix = region.id.endsWith('*') ? scope.slice(region.id.length - 1) : '';
  for (const id of exits[edge] ?? []) {
    const key = available(id.replace('*', suffix));
    if (key) return key;
  }
}

export function panelEntry(selected: number, keys: readonly string[]) {
  return keys[selected] ?? keys[0] ?? 'choice:close';
}

export function panelLanes(enabled: readonly string[], columns = 1): Lane[] {
  const header = enabled.filter(k => !/^choice:\d+$/.test(k));
  const choices = enabled.filter(k => /^choice:\d+$/.test(k));
  return [
    { id: 'header', cells: header.map((key, center) => ({ key, center })) },
    ...gridLanes('choices', choices, columns, choices),
  ];
}

export interface PositionedControl { key: string; x: number; y: number; height: number }

// Responsive action rows may wrap. Group controls by overlapping vertical
// centres rather than assuming a fixed number of columns or DOM order.
export function actionLanes(controls: readonly PositionedControl[]): Lane[] {
  const lines: PositionedControl[][] = [];
  for (const control of [...controls].sort((a,b) => a.y - b.y)) {
    const previous = lines.at(-1);
    if (previous && control.y - previous[0].y < Math.min(control.height, previous[0].height) / 2) {
      previous.push(control);
    } else lines.push([control]);
  }
  return lines.map((line, i) => ({
    id: 'actions/' + i,
    cells: line.sort((a,b) => a.x - b.x).map(({key, x}) => ({key, center:x})),
  }));
}
