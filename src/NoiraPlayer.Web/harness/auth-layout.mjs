import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';

// Serve the exact built bundle. Only the signed-out bootstrap is simulated.
const outDir = resolve(process.argv[2] ?? 'dist');
const evidence = resolve(process.argv[3] ?? '../../artifacts/harness/layout');
await mkdir(evidence, { recursive: true });
const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.NOIRA_CHROMIUM
    ? { executablePath: process.env.NOIRA_CHROMIUM }
    : { channel: 'msedge' });
  const results = [];
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.addInitScript(() => {
      const host = new EventTarget();
      host.postMessage = ({ id, type }) => {
        if (type === 'auth.bootstrap') queueMicrotask(() =>
          host.dispatchEvent(new MessageEvent('message', { data: { id, ok: true, result: { session: null } } })));
      };
      window.chrome.webview = host;
    });
    await page.goto(server.resolvedUrls.local[0]);
    const fields = page.locator('.login-form input');
    await fields.first().waitFor({ timeout: 5000 });
    await page.evaluate(() => document.fonts.ready);
    const samples = [];
    async function sample(state) {
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const bounds = await fields.evaluateAll(nodes => nodes.map(input => {
        const { x, width } = input.getBoundingClientRect();
        return [x, width];
      }));
      samples.push({ state, bounds });
      await page.screenshot({ path: resolve(evidence, width + '-' + state + '.png') });
    }
    await sample('idle');
    for (let i = 0; i < 3; i++) {
      const field = fields.nth(i);
      await field.click({ timeout: 3000 });
      if (!await field.isEditable()) throw Error('Field did not enter edit mode');
      await sample('editing-' + i);
      await field.press('Escape');
      if (await field.isEditable()) throw Error('Field did not exit edit mode');
      await sample('blur-' + i);
    }
    const reference = samples[0].bounds[0];
    const ok = samples.every(({ bounds }) => bounds.length === 3 &&
      bounds.every(([x, w]) => w >= 360 && x >= 0 && x + w <= width &&
        Math.abs(x - reference[0]) <= 1 && Math.abs(w - reference[1]) <= 1));
    results.push({ width, ok, widths: samples.map(s => s.bounds[0][1]) });
    await page.close();
  }
  console.log(JSON.stringify({ kind: 'browser-layout', results }));
  if (results.some(r => !r.ok)) process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}
