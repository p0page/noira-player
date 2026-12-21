import { describe, expect, it, vi } from 'vitest';

let stylesSource = '';

describe('TV visual contracts', () => {
  it('hides page scrollbars without disabling focus-driven document scrolling', async () => {
    await loadStyles();
    expect(stylesSource).toMatch(
      /html,\s*body\s*{[^}]*scrollbar-width:\s*none/s,
    );
    expect(stylesSource).toMatch(
      /html::-webkit-scrollbar,\s*body::-webkit-scrollbar\s*{[^}]*display:\s*none/s,
    );
    expect(stylesSource).toMatch(
      /html,\s*body\s*{[^}]*overflow-x:\s*clip/s,
    );
    expect(stylesSource).not.toMatch(/body\s*{[^}]*overflow-y:\s*hidden/s);
  });

  it('keeps login text selectable while preventing button-label selection', async () => {
    await loadStyles();
    expect(stylesSource).toContain(
      'button {\n  -webkit-user-select: none;\n  user-select: none;',
    );
    expect(stylesSource).not.toContain(
      '[data-focus-key] {\n  -webkit-user-select: none;',
    );
    expect(stylesSource).not.toMatch(/input\s*{[^}]*user-select:\s*none/s);
  });

  it('keeps the compact login footprint inside the 960 by 540 TV safe area', async () => {
    await loadStyles();
    // The built-bundle layout harness measures actual controls against this inset.
    expect(readRule('.auth-page')).toContain('padding: var(--tv-safe)');
    expect(stylesSource).toMatch(
      /\.login-form\s*\{[^}]*max-height:\s*calc\(100vh - \(2 \* var\(--tv-safe\)\)\);[^}]*overflow-y:\s*auto;/s,
    );
    expect(stylesSource).toMatch(
      /@media \(max-height: 600px\)[\s\S]*?\.login-form\s*\{[^}]*gap:\s*var\(--space-sm\);/,
    );
  });

  it('recedes Home chrome while retaining the 56px TV safe-area contract', async () => {
    await loadStyles();
    expect(stylesSource).toContain('--tv-safe: 56px;');
    expect(stylesSource).toMatch(
      /\.home-page__title\s*{[^}]*position:\s*absolute[^}]*clip-path:\s*inset\(50%\)/s,
    );
    expect(stylesSource).toMatch(
      /\.home-page__rows\s*{[^}]*gap:\s*var\(--space-sm\)/s,
    );
    expect(readRule('.home-page')).toContain('padding: var(--bar-height) 0 var(--tv-safe);');
  });

  it('reserves room for the top navigation without reflow on focus', async () => {
    await loadStyles();
    expect(readRule('.guide')).toContain('position: fixed');
    expect(readRule('.guide__scope')).toContain('height: var(--bar-height)');
    expect(readRule('.library-page')).toContain('padding: var(--bar-height) var(--page-inset)');
    const lens = readRule('.guide__lens');
    expect(lens).toContain('transition: transform var(--guide-slide)');
    expect(lens).toContain('background: var(--guide-rest-fill)');
    expect(stylesSource).not.toContain('.guide__lens::after');
    expect(stylesSource).not.toContain('--guide-focus-');
    expect(stylesSource).toMatch(/\.guide__lens,[^{}]*\.resume-action,[^{}]*button\[data-focus-key\][^{}]*{[^}]*background: var\(--pill-fill\);[^}]*box-shadow: var\(--pill-shadow\);/);
  });

  it('lifts the artwork independently of the resume action and its label', async () => {
    await loadStyles();
    const hero = '[data-kind="resume"] [data-card-variant="wide"][data-focused="true"]';
    expect(readRule(hero + ' .media-card__visual')).not.toMatch(/(?:transform|border|outline|box-shadow)\s*:/);
    expect(readRule(hero + ' .media-card__artwork')).toContain('transform: scale(');
    const posters = ':is(.library-page__item, [data-kind="latest"])';
    expect(readRule(posters + ' .media-card[data-focused="true"] .media-card__artwork'))
      .toContain('scale(var(--poster-focus-scale))');
    expect(stylesSource).not.toMatch(/\.media-card[^{}]*img\s*{[^}]*brightness\(/);
    const detailsFocus = readRule('.app-root button[data-focus-key]:where(:not(.guide__destinations > button, .media-card)):enabled[data-focused="true"]');
    expect(detailsFocus).toContain('background: var(--pill-fill);');
    expect(detailsFocus).toContain('box-shadow: var(--pill-shadow);');
    expect(detailsFocus).not.toMatch(/(?:transform|padding|margin|outline)\s*:/);
    expect(readRule('.details-options')).toContain('margin-top: var(--detail-info-gap);');
  });
});

async function loadStyles(): Promise<void> {
  if (stylesSource) {
    return;
  }

  const { readFileSync } = await vi.importActual<{
    readFileSync(path: string, encoding: 'utf8'): string;
  }>('node:fs');
  const { resolve } = await vi.importActual<{
    resolve(...paths: string[]): string;
  }>('node:path');
  const { cwd } = await vi.importActual<{ cwd(): string }>('node:process');
  stylesSource = readFileSync(resolve(cwd(), 'src/styles.css'), 'utf8').replace(
    /\r\n/g,
    '\n',
  );
}

function readRule(selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = stylesSource.match(new RegExp(`${escapedSelector}\\s*{([^}]*)}`, 's'));
  if (!match) {
    throw new Error(`Missing CSS rule: ${selector}`);
  }

  return match[1];
}
