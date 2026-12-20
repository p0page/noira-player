// Export the actual CSS layers once, without text or symbols. Xbox draws them
// as cached alpha masks, so no live blur or WebView is needed over video.
import { chromium } from 'playwright-core';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ args: ['--disable-gpu'], ...(process.env.NOIRA_CHROMIUM
  ? { executablePath: process.env.NOIRA_CHROMIUM } : { channel: 'msedge' }) });
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 256 } });
  await page.setContent('<div class="app-root"><button data-focus-key="orbit" data-focused="true"></button></div>');
  await page.addStyleTag({ path: fileURLToPath(new URL('../src/styles.css', import.meta.url)) });
  await page.addStyleTag({ content: `
    html, body, .app-root { background: transparent; }
    .app-root button { position: absolute; left: 32px; top: 32px; font-size: 26px;
      width: 192px; height: 70px; border-radius: 35px; padding: 0; }
    .play-orbit { position: absolute !important; left: 36px; top: 36px; }
  ` });
  await page.focus('button');
  const layer = async (name, width, height) => {
    const asset = new URL('../../NoiraPlayer.App/Assets/' + name + '.png', import.meta.url);
    const pixels = await page.screenshot({ omitBackground: true, animations: 'disabled',
      clip: { x: 0, y: 0, width, height } });
    if (process.argv.includes('--check')) {
      assert.ok(pixels.equals(await readFile(asset)), name + ' changed. Run npm run export:orbit');
    } else await writeFile(asset, pixels);
  };
  await layer('OrbitPill', 256, 134);
  await page.addStyleTag({ content: '.app-root button { width: 70px; }' });
  await layer('OrbitDisc', 134, 134);
  await page.addStyleTag({ content: '.app-root button { width: 192px; height: 54px; border-radius: 14px; }' });
  await layer('OrbitField', 256, 118);
  await page.addStyleTag({ content: `
    .app-root button { left: 0; top: 0; background: transparent !important; box-shadow: none !important; }
  ` });
  await page.locator('button').evaluate(el => { el.innerHTML = '<span class="play-orbit"></span>'; });
  await layer('OrbitRing', 108, 108);
} finally {
  await browser.close();
}
