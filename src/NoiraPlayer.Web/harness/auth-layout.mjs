import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';

// Serve the exact built bundle. Hold bootstrap to inspect the frame before login.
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
  for (const isXbox of [true, false]) for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080], [3840, 2160]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'no-preference' });
    await page.addInitScript(isXbox => {
      const host = new EventTarget();
      host.postMessage = ({ id, type }) => {
        if (type === 'auth.editField') {
          queueMicrotask(() => host.dispatchEvent(new MessageEvent('message',
            { data: { id, ok: true, result: { value: '192.168.1.10' } } })));
        }
        if (type === 'auth.bootstrap') {
          window.showLogin = servers => host.dispatchEvent(
            new MessageEvent('message', { data: { id, ok: true, result: { session: null, isXbox, servers } } }));
        }
      };
      (window.chrome ??= {}).webview = host;
    }, isXbox);
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => Boolean(window.showLogin));
    const mark = await page.locator('.launch-mark').boundingBox();
    if (!mark || Math.abs(mark.x + mark.width / 2 - width / 2) > 1 ||
        Math.abs(mark.y + mark.height / 2 - height / 2) > 1) {
      throw Error('Launch mark moved away from the center');
    }
    const expectedMark = Math.min(120, Math.max(48, width * 110 / 1920));
    if (Math.abs(mark.width - expectedMark) > 1 || Math.abs(mark.height - expectedMark) > 1) {
      throw Error('Launch mark does not match the native cover at ' + width);
    }
    await page.evaluate(() => window.showLogin());
    const fields = page.locator('.login-form input');
    await fields.first().waitFor({ timeout: 5000 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity)
        .map(a => a.finished));
    });
    const passwords = page.locator('[id^="noira-auth:password--"]');
    if (await passwords.count() !== 1 || await passwords.getAttribute('type') !== 'password')
      throw Error('Missing unique protected password control');
    const samples = [];
    async function sample(state) {
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const form = await page.locator('.login-form').evaluate(node => {
        const { top, bottom } = node.getBoundingClientRect();
        return { top, bottom, clipped: node.scrollHeight > node.clientHeight };
      });
      if (form.clipped || form.top < 56 || form.bottom > height - 56) {
        throw Error('Login controls exceed the TV safe area at ' + width);
      }
      const bounds = await fields.evaluateAll(nodes => nodes.map(input => {
        const { x, width } = input.getBoundingClientRect();
        return [x, width];
      }));
      samples.push({ state, bounds });
      await page.screenshot({ path: resolve(evidence, (isXbox ? 'tv-' : 'pc-') + width + '-' + state + '.png') });
    }
    const input = await fields.first().boundingBox();
    if (isXbox && Math.abs(input.height / height - 74 / 1080) > .003) throw Error('Incorrect login height');
    await sample('idle');
    if (isXbox) {
      const sky = await page.locator('.login-sky').boundingBox();
      if (!sky || Math.abs(sky.width - width * 1070 / 1920) > 1 ||
          Math.abs(sky.height - height) > 1 || Math.abs(sky.x) > 1 || Math.abs(sky.y) > 1) {
        throw Error('Login artwork no longer matches the TV canvas at ' + width);
      }
    }
    for (let i = 0; i < 4; i++) {
      const field = fields.nth(i);
      if (isXbox) {
        await field.focus();
        await sample('focus-' + i);
        continue;
      }
      await field.click({ timeout: 3000 });
      if (!await field.isEditable()) throw Error('Field did not enter edit mode');
      if (await field.getAttribute('data-focus-key') === 'auth:password' &&
          !await passwords.evaluate(input => document.activeElement === input && !input.readOnly))
        throw Error('Password control lost focus during editing');
      await sample('editing-' + i);
      await field.press('Escape');
      if (await field.isEditable()) throw Error('Field did not exit edit mode');
      await sample('blur-' + i);
    }
    const serverInput = fields.first();
    await serverInput.focus();
    await serverInput.press('Enter');
    if (!isXbox) {
      await serverInput.fill('192.168.1.10');
      await serverInput.press('Enter');
    }
    const https = page.getByRole('button', { name: 'HTTPS' });
    const port = fields.nth(1);
    await page.waitForFunction(() => document.querySelector('[name="port"]').placeholder === '8920');
    await sample('address');
    if (!isXbox) {
      await page.getByRole('button', { name: 'HTTP', exact: true }).click();
      if (await port.inputValue() || await port.getAttribute('placeholder') !== '8096') throw Error('HTTP switch failed');
      await https.click();
      if (await port.inputValue() || await port.getAttribute('placeholder') !== '8920') throw Error('Protocol switch failed');
      await serverInput.press('Enter');
      await serverInput.fill('https://media.example.org:9443/emby');
      await serverInput.press('Enter');
      if (await serverInput.inputValue() !== 'media.example.org/emby' || await port.inputValue() !== '9443') {
        throw Error('Explicit URL was overridden');
      }
      await port.click();
      await port.fill('12345');
      await port.press('Escape');
      if (await port.inputValue() !== '9443') throw Error('Cancel should preserve the custom port');
      await port.click();
      await port.fill('');
      await port.press('Enter');
      if (await port.inputValue() || await port.getAttribute('placeholder') !== '443') throw Error('Default not restored');
    }
    const reference = samples[0].bounds[0];
    const ok = samples.every(({ bounds }) => bounds.length === 4 &&
      bounds.every(([x, w], i) => i === 1
        ? w >= reference[1] * .35 && Math.abs(x + w - reference[0] - reference[1]) <= 1
        : (isXbox ? Math.abs(w / width - 499 / 1920) < .003 : w >= 255 && w <= 360) && x >= 0 && x + w <= width &&
          Math.abs(x - reference[0]) <= 1 && Math.abs(w - reference[1]) <= 1));
    results.push({ isXbox, width, ok, widths: samples.map(s => s.bounds[0][1]) });
    if (isXbox && width === 1920) await checkLoginMotion(page);
    if (width === 1920) await checkServerMotion(page, isXbox);
    await page.close();
  }
  console.log(JSON.stringify({ kind: 'browser-layout', results }));
  if (results.some(r => !r.ok)) process.exitCode = 1;
} finally {
  await browser?.close();
  await server.close();
}

async function checkServerMotion(page, isXbox) {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  await page.waitForFunction(() => Boolean(window.showLogin));
  await page.evaluate(tv => window.showLogin(Array.from({ length: tv ? 2 : 1 }, (_, i) => ({
    id: 'saved' + i, serverUrl: 'https://media.test', userName: 'user' + i,
    alias: '', iconSeed: 42 + i, expired: true,
  }))), isXbox);
  const selected = page.locator('[data-focus-key="server:select"][data-focused="true"]');
  await selected.waitFor({ timeout: 3000 });
  for (const add of [false, true]) {
    const planet = await page.locator('.orbit-body.selected').elementHandle();
    const sky = page.locator('.server-stage .login-sky');
    await sky.evaluate(sky => {
      const circles = [...sky.querySelectorAll(':scope > circle')].map(c => getComputedStyle(c));
      const cap = circles[5];
      if (circles.some(c => c.cx !== cap.cx || c.cy !== cap.cy) ||
          parseFloat(cap.cy) - parseFloat(cap.r) !== 858) throw Error('Orbit and lower disc are misaligned');
    });
    if (add) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Enter');
    const field = add ? 'auth:server-url' : 'auth:password';
    await page.locator('[data-focus-key="' + field + '"][data-focused="true"]').waitFor({ timeout: 3000 });
    const sampleSky = (sky, reverse) => {
      const frames = [];
      const rings = [...sky.querySelectorAll(':scope > circle')];
      const haze = [...sky.querySelectorAll('.login-ripple circle[filter]')];
      const motions = sky.parentElement.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition);
      if (rings.length !== 6 || haze.length !== 5 || !motions.length) throw Error('Missing orbit transition');
      for (const animation of motions) animation.pause();
      let previous;
      for (const time of [0, 220, 417, 700, 800, 980]) {
        for (const animation of motions) animation.currentTime = reverse ? 980 - time : time;
        const disc = rings[5].getBoundingClientRect();
        frames.push([disc.x, disc.y, disc.width, ...[...sky.querySelectorAll('stop')].map(s => +getComputedStyle(s).stopOpacity)]);
        const radii = rings.map(ring => parseFloat(getComputedStyle(ring).r));
        if (previous && radii.some((r, i) => r >= previous[i])) throw Error('Orbit or disc stopped contracting');
        previous = radii;
        haze.forEach((circle, i) => {
          const line = getComputedStyle(rings[i]), blur = getComputedStyle(circle);
          if (['cx', 'cy', 'r'].some(k => line[k] !== blur[k])) throw Error('Detached haze on orbit ' + i);
          if ((time <= 417 && +blur.opacity !== 0) || (time === 980 && +blur.opacity !== .37))
            throw Error('Unexpected orbit haze at ' + time);
        });
      }
      for (const animation of motions) animation.finish();
      return frames;
    };
    const forward = await sky.evaluate(sampleSky, false);
    await planet.evaluate(el => el.getAnimations().forEach(a => a.finish()));
    await page.keyboard.press('Escape');
    await selected.waitFor({ timeout: 3000 });
    await planet.evaluate(el => {
      if (!el.isConnected) throw Error('Server icon was remounted on return');
      const transitions = el.getAnimations().filter(a => a instanceof CSSTransition);
      const sample = t => {
        for (const a of transitions) a.currentTime = t;
        return { size: el.getBoundingClientRect().width, alpha: +getComputedStyle(el).opacity };
      };
      const start = sample(0), middle = sample(300), end = sample(980);
      if (!(start.size < middle.size && middle.size < end.size &&
          start.alpha === 0 && middle.alpha > 0 && middle.alpha < 1 && end.alpha === 1))
        throw Error('Server icon must return gradually');
    });
    const backward = await sky.evaluate(sampleSky, true);
    if (forward.some((frame, i) => frame.some((value, j) => Math.abs(value - backward[i][j]) > .01)))
      throw Error('Background disc did not retrace its path and gradient');
  }
}

async function checkLoginMotion(page) {
  const sky = page.locator('.login-sky');
  await sky.evaluate(svg => {
    const rings = [...svg.querySelectorAll('.login-ripple')];
    const lights = [...svg.querySelectorAll('.login-light')];
    const planet = svg.querySelector('circle[fill="url(#login-planet)"]');
    const animations = svg.getAnimations({ subtree: true });
    if (rings.length !== 5 || lights.length !== 3 || !planet || animations.length !== 8) {
      throw Error('Expected five ripples and three moving lights');
    }
    function seek(time) {
      for (const animation of animations) animation.currentTime = time;
    }
    for (const animation of animations) animation.pause();
    seek(0);
    const anchor = planet.getBoundingClientRect();
    const start = lights.map(light => light.getBoundingClientRect());
    // Sample the crest of each successive ring without sleeping through the loop.
    rings.forEach((ring, index) => {
      seek(1620 + 630 * index);
      const peak = Number(getComputedStyle(ring).opacity);
      if (!peak || rings.some(other => other !== ring && Number(getComputedStyle(other).opacity) >= peak)) {
        throw Error('Incorrect ripple sequence at ring ' + index);
      }
      const { x, y } = planet.getBoundingClientRect();
      if (x !== anchor.x || y !== anchor.y) throw Error('Login planet moved');
    });
    seek(3000);
    lights.forEach((light, i) => {
      const { x, y } = light.getBoundingClientRect();
      if (Math.hypot(x - start[i].x, y - start[i].y) < 1) throw Error('Login light did not move');
    });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  if (await sky.evaluate(svg => svg.getAnimations({ subtree: true }).length)) {
    throw Error('Reduced motion must leave the login sky still');
  }
}
