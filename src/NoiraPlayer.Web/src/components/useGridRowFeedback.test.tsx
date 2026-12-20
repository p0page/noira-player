// @vitest-environment jsdom

import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { useRef, type RefObject } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { FocusProvider } from '../focus/FocusProvider';
import { FocusScope } from '../focus/FocusScope';
import { Focusable } from '../focus/Focusable';
import { useGridRowFeedback } from './useGridRowFeedback';

afterEach(cleanup);

function Feedback({ shell }: { shell: RefObject<HTMLDivElement | null> }) {
  useGridRowFeedback(shell);
  return null;
}

function Grid({ feedback, select }: { feedback: boolean; select: (key: string) => void }) {
  const shell = useRef<HTMLDivElement>(null);
  const keys = ['a', 'b', 'c', 'd', 'e'].map(id => 'favorite-card:' + id);
  return <FocusProvider>
    <div ref={shell} data-device="xbox">
      {feedback && <Feedback shell={shell} />}
      <FocusScope scopeKey="favorites-results" orderedKeys={keys} defaultFocusKey={keys[0]}>
        {keys.map(key => <div key={key} className="library-page__item">
          <Focusable focusKey={key} onSelect={() => select(key)}>{key}</Focusable>
        </div>)}
      </FocusScope>
    </div>
  </FocusProvider>;
}

it('can remove and remount row feedback without changing direction, selection or focus', async () => {
  const select = vi.fn();
  const { container, rerender } = render(<Grid feedback={false} select={select} />);
  const grid = container.querySelector<HTMLElement>('[data-focus-region="grid"]')!;
  grid.style.gridTemplateColumns = '100px 100px 100px';
  const cards = grid.querySelectorAll('button');
  const marks = () => [...grid.querySelectorAll('[data-active-row]')].map(cell => cell.textContent);
  const owner = (index: number) => waitFor(() => {
    expect(document.activeElement).toBe(cards[index]);
    expect([...grid.querySelectorAll('[data-focused="true"]')]).toEqual([cards[index]]);
  });
  await owner(0);
  fireEvent.keyDown(cards[0], { key: 'ArrowRight' });
  await owner(1);
  expect(marks()).toEqual([]);
  rerender(<Grid feedback select={select} />);
  expect(marks()).toEqual(['favorite-card:a', 'favorite-card:b', 'favorite-card:c']);
  fireEvent.keyDown(cards[1], { key: 'ArrowDown' });
  await owner(4);
  expect(marks()).toEqual(['favorite-card:d', 'favorite-card:e']);
  rerender(<Grid feedback={false} select={select} />);
  expect(marks()).toEqual([]);
  await owner(4);
  fireEvent.keyDown(cards[4], { key: 'Enter' });
  expect(select).toHaveBeenCalledExactlyOnceWith('favorite-card:e');
  fireEvent.keyDown(cards[4], { key: 'ArrowUp' });
  await owner(1);
  expect(marks()).toEqual([]);
});
