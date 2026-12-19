// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HomeRow } from '../catalog/homeCatalog';
import { FocusProvider } from '../focus/FocusProvider';
import { initialHomeArtworkPriorityCount, MediaRow } from './MediaRow';

afterEach(cleanup);

describe('MediaRow artwork priority contract', () => {
  it('eager-loads only the initial viewport slice of row zero', async () => {
    const firstRow = createRow('first', initialHomeArtworkPriorityCount + 2);
    const secondRow = createRow('second', 2);
    render(
      <FocusProvider>
        <MediaRow
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
          row={firstRow}
          rowIndex={0}
        />
        <MediaRow
          onOpenLibrary={() => undefined}
          onOpenMedia={() => undefined}
          row={secondRow}
          rowIndex={1}
        />
      </FocusProvider>,
    );

    await screen.findByRole('button', { name: 'Open first item 0' });
    const firstImages = document.querySelectorAll<HTMLImageElement>(
      '[data-row-key="first"] img',
    );
    const secondImages = document.querySelectorAll<HTMLImageElement>(
      '[data-row-key="second"] img',
    );

    expect(firstImages).toHaveLength(initialHomeArtworkPriorityCount + 2);
    firstImages.forEach((image, index) => {
      const prioritized = index < initialHomeArtworkPriorityCount;
      expect(image.getAttribute('loading')).toBe(prioritized ? 'eager' : 'lazy');
      expect(image.getAttribute('fetchpriority')).toBe(
        prioritized ? 'high' : 'auto',
      );
    });
    secondImages.forEach((image) => {
      expect(image.getAttribute('loading')).toBe('lazy');
      expect(image.getAttribute('fetchpriority')).toBe('auto');
    });
  });
});

function createRow(key: string, count: number): HomeRow {
  return {
    key,
    title: key,
    kind: 'resume',
    items: Array.from({ length: count }, (_, index) => ({
      id: `${key}-${index}`,
      name: `${key} item ${index}`,
      type: 'Movie',
      artwork: { primary: `https://example.invalid/${key}-${index}.jpg` },
    })),
  };
}
