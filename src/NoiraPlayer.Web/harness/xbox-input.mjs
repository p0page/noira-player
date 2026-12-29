import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// The focus-native case supplies the actual C# wire trace. Standalone layout runs have no native evidence.
const replay = process.argv[3] ? JSON.parse(readFileSync(join(process.argv[3],'gamepad.json'),'utf8')) : null;
const server = await preview({ build: { outDir: process.argv[2] ?? 'dist' }, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch(process.env.NOIRA_CHROMIUM
    ? { executablePath: process.env.NOIRA_CHROMIUM } : { channel: 'msedge' });
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080], [3840, 2160]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const host = new EventTarget();
      window.editRequests = [];
      host.postMessage = ({ id, type, payload }) => {
        if (!id) return;
        const reply = result => queueMicrotask(() =>
          host.dispatchEvent(new MessageEvent('message', { data: { id, ok: true, result } })));
        if (type === 'auth.editField') {
          checkTextGeometry(payload, document.querySelector('input[name="' + payload.field + '"]'));
          window.lastField = payload;
          reply({ value: { port: window.portResult, serverUrl: '192.168.1.10', username: 'me', password: 'fixture' }[payload.field] });
        } else if (type === 'auth.login') {
          window.loginUrl = payload.serverUrl;
          reply({ isXbox: true, session: {
            serverUrl: 'https://media.test', userId: 'me', userName: 'me',
            accessToken: 'fixture', authorization: 'fixture',
          } });
        } else if (type === 'playback.nativePlayItem') {
          window.playedItem = payload.itemId;
          reply({});
        } else if (type === 'search.editQuery') {
          checkTextGeometry(payload, document.querySelector('.search-page__input'));
          window.editRequests.push(payload.value);
          window.finishSearch = value => reply({ value });
        } else if (type === 'auth.bootstrap') {
          reply({ isXbox: true, session: null });
        } else reply({});
      };
      function checkTextGeometry(payload, input) {
        const rect = input.getBoundingClientRect();
        const size = parseFloat(getComputedStyle(input).fontSize);
        const scale = innerHeight / 10000;
        const center = (payload.y + payload.height / 2) * scale;
        if (!(Math.abs(center - rect.top - rect.height / 2) <= scale &&
              Math.abs(payload.fontSize * scale - size) <= scale && payload.fontSize > 0))
          throw Error('Editor geometry mismatch: ' + input.name);
      }
      (window.chrome ??= {}).webview = host;
    });
    const terms = [];
    const detailRequests = [];
    const detailsGate = Promise.withResolvers();
    await page.route('https://media.test/**', async route => {
      const url = new URL(route.request().url());
      if (url.searchParams.has('SearchTerm')) terms.push(url.searchParams.get('SearchTerm'));
      if (url.pathname.includes('/Images/')) {
        return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#424557"/></svg>' });
      }
      const movies = Array.from({ length: 13 }, (_, i) =>
        ({ Name: 'Movie ' + i, Id: 'id' + i, Type: 'Movie' }));
      const detail = movies.find(movie => url.pathname.endsWith('/Items/' + movie.Id));
      if (detail) {
        detailRequests.push(detail.Id);
        if (detailRequests.length === 1) await detailsGate.promise;
      }
      const json = detail ?? (url.pathname.endsWith('/Resume') ? {
        Items: movies.map(movie => ({ ...movie, ImageTags: { Primary: 'cover' }, RunTimeTicks: 36000000000, UserData: { PlaybackPositionTicks: 1200000000 } })),
      } : url.pathname.endsWith('/Latest') ? movies
        : url.pathname.endsWith('/Views') ? { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] }
        : { Items: url.pathname.endsWith('/Items') ? movies : [], TotalRecordCount: movies.length });
      return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    let sequence = 0;
    const send = (command, phase, control) => page.evaluate(data =>
      window.chrome.webview.dispatchEvent(new MessageEvent('message', { data })), {
      type: 'host.input', version: 1, sequence: ++sequence, command, phase,
      source: 'gamepad', control, timestamp: Date.now(),
    });
    const focused = async locator => {
      await locator.waitFor();
      try {
        await page.waitForFunction(el => {
          const owners = document.querySelectorAll('[data-focus-key][data-focused="true"]');
          return el === document.activeElement && owners.length === 1 && owners[0] === el;
        }, await locator.elementHandle());
      } catch {
        assert.fail('Expected ' + await locator.getAttribute('data-focus-key') +
          ', got ' + await page.evaluate(() => JSON.stringify({
            dom: document.activeElement?.dataset.focusKey,
            spatial: [...document.querySelectorAll('[data-focus-key][data-focused="true"]')].map(el => el.dataset.focusKey),
          })));
      }
    };
    const checkSurface = async () => {
      await page.waitForFunction(() => {
        const actions = [...document.querySelectorAll('button[data-focus-key],.resume-action')];
        const lit = actions.filter(el => getComputedStyle(el).backgroundColor === 'rgb(46, 40, 86)');
        return lit.length === 1 && lit[0].closest('[data-focus-key]') === document.activeElement &&
          getComputedStyle(lit[0]).boxShadow.includes('rgba(146, 121, 255');
      });
    };
    await page.goto(server.resolvedUrls.local[0]);
    const pill = page.locator('.loading-pill');
    const checkPill = async reduced => {
      const signal = await pill.evaluate(el => {
        const box = el.getBoundingClientRect();
        const bars = el.querySelectorAll('.loading-pill__wave i');
        return {
          centered: Math.abs(box.left + box.width / 2 - innerWidth / 2) < 1,
          safe: box.left >= innerWidth * .05 && box.right <= innerWidth * .95 &&
            box.top > innerHeight * .8 && box.bottom <= innerHeight * .95,
          bars: bars.length,
          label: el.textContent,
          animation: getComputedStyle(bars[0]).animationName,
          nonBlocking: getComputedStyle(el).pointerEvents === 'none' && getComputedStyle(el).position === 'fixed' &&
            el.getAttribute('aria-hidden') === 'true' && el.tabIndex === -1,
          toast: !!document.querySelector('.app-notices'),
        };
      });
      assert.deepEqual(signal, { centered: true, safe: true, bars: 3, label: '正在加载',
        animation: reduced ? 'loading-still' : 'loading-pulse', nonBlocking: true, toast: false });
    };
    const fields = page.locator('.login-form input');
    await focused(fields.first());
    const input = await fields.first().boundingBox();
    const https = page.getByRole('button', { name: 'HTTPS' });
    const http = page.getByRole('button', { name: 'HTTP', exact: true });
    const port = fields.nth(1);
    assert.equal(await port.inputValue(), '');
    assert.equal(await port.getAttribute('placeholder'), '443');
    assert.equal(await fields.first().evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
    // Native Tab changes the DOM owner without a directional navigation event.
    await page.keyboard.press('Tab');
    await focused(http);
    await page.keyboard.press('Tab');
    await focused(https);
    await page.keyboard.press('Tab');
    await focused(port);
    await page.keyboard.press('Shift+Tab');
    await focused(https);
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await focused(fields.first());
    // A hold crosses one region immediately and exactly one more at the
    // first repeat, including when the platform also sends arrow keys.
    for (const control of ['stick', undefined]) {
      await send('moveDown', 'pressed', control);
      await page.waitForTimeout(130);
      await send('moveDown', 'repeated', control);
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowDown');
      await focused(https);
      await page.waitForTimeout(285);
      await send('moveDown', 'repeated', control);
      await send('moveDown', 'repeated', control);
      await send('moveDown', 'released', control);
      await page.keyboard.press('ArrowDown');
      await focused(fields.nth(2));
      for (const target of [port, fields.first()]) {
        await send('moveUp', 'pressed', control);
        await send('moveUp', 'released', control);
        await focused(target);
      }
    }
    await send('moveDown', 'pressed');
    await page.waitForTimeout(110);
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    await send('moveDown', 'released');
    await focused(https);
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(110);
    await send('moveUp', 'pressed');
    await page.keyboard.up('ArrowUp');
    await send('moveUp', 'released');
    await focused(fields.first());
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await focused(https);
    await page.waitForTimeout(420);
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    await focused(fields.nth(2));
    const press = async command => {
      await send(command, 'pressed');
      await send(command, 'released');
    };
    // Start sampling before dispatch. No settling delay, retries, or refocusing
    // the card to make a failed first paint pass.
    const roundTrip = async (card, away, other, back, axis) => {
      await focused(card);
      await page.waitForTimeout(400);
      const expected = await card.evaluate(el => {
        window.readCard = node => {
          const rect = node.getBoundingClientRect();
          const art = node.querySelector('.media-card__artwork').getBoundingClientRect();
          return [node.closest('main').scrollTop, node.closest('[data-focus-track]')?.scrollLeft ?? 0,
            rect.x, rect.y, rect.width, rect.height, art.x, art.y, art.width, art.height];
        };
        return { key: el.dataset.focusKey, box: window.readCard(el) };
      });
      if (axis) assert.ok(expected.box[axis === 'vertical' ? 0 : 1] > 0, 'Missing ' + axis + ' scroll fixture');
      await press(away);
      await focused(other);
      await page.evaluate(key => {
        window.samples = [];
        const sample = () => {
          const card = document.querySelector('[data-focus-key="' + key + '"]');
          if (card) {
            const lit = document.querySelectorAll('[data-focus-key][data-focused=true]');
            window.samples.push({ owned: lit.length === 1 && lit[0] === card &&
              card === document.activeElement, box: window.readCard(card) });
          }
          window.sampling = requestAnimationFrame(sample);
        };
        sample();
      }, expected.key);
      await press(back);
      await focused(card);
      await page.waitForTimeout(420);
      const frames = await page.evaluate(() => {
        cancelAnimationFrame(window.sampling);
        return window.samples;
      });
      assert.ok(frames.length > 1);
      for (const frame of frames) assert.ok(frame.owned &&
        frame.box.every((v, i) => Math.abs(v - expected.box[i]) <= 1),
        'Unstable tab return: ' + JSON.stringify({ width, expected, frame }));
    };
    await press('moveUp');
    await focused(port);
    await press('moveUp');
    await focused(fields.first());
    // The real controller is already connected when the native login editor opens.
    const presence = connected => page.evaluate(connected => window.chrome.webview.dispatchEvent(
      new MessageEvent('message', { data: { type:'host.lifecycle', event:'gamepad-presence', connected } })), connected);
    await presence(true);
    await press('accept');
    await focused(fields.nth(2));
    // A native edit can restore focus before React commits the controlled inputs.
    await page.locator('input[name="port"][placeholder="8920"]').waitFor();
    await press('moveUp');
    await focused(port);
    await press('moveLeft');
    await press('moveLeft');
    await focused(http);
    await press('accept');
    await page.locator('input[name="port"][placeholder="8096"]').waitFor();
    assert.equal(await port.getAttribute('placeholder'), '8096');
    await press('moveRight');
    await focused(https);
    await press('accept');
    await page.locator('input[name="port"][placeholder="8920"]').waitFor();
    assert.equal(await port.getAttribute('placeholder'), '8920');
    await press('moveRight');
    await focused(port);
    await page.evaluate(() => window.portResult = '9001');
    await press('accept');
    await focused(fields.nth(2));
    await page.waitForFunction(() => document.querySelector('input[name="port"]').value === '9001');
    assert.equal(await port.inputValue(), '9001');
    const editor = await page.evaluate(() => window.lastField);
    assert.equal(editor.placeholder, '8920');
    assert.equal(editor.value, '');
    assert.ok(editor.width > 0 && editor.height > 0 && editor.x + editor.width <= 10000);
    await press('moveUp');
    await press('moveLeft');
    await press('moveLeft');
    await focused(http);
    await press('accept');
    assert.equal(await port.inputValue(), '9001');
    await press('moveRight');
    await press('moveRight');
    await focused(port);
    await page.evaluate(() => window.portResult = null);
    await press('accept');
    await focused(port);
    assert.equal(await port.inputValue(), '9001');
    await page.evaluate(() => window.portResult = '');
    await press('accept');
    await focused(fields.nth(2));
    await page.waitForFunction(() => document.querySelector('input[name="port"]').value === '');
    assert.equal(await port.inputValue(), '');
    assert.equal(await port.getAttribute('placeholder'), '8096');
    await press('accept');
    await focused(fields.nth(3));
    await press('accept');
    await focused(page.locator('.login-form__submit'));
    await checkSurface();
    await press('accept');
    await page.waitForFunction(() => !!window.loginUrl);
    assert.equal(await page.evaluate(() => window.loginUrl), 'http://192.168.1.10:8096');
    const cards = page.locator('[data-row-key="latest"] .media-card');
    const resume = page.locator('[data-kind="resume"] .media-card');
    const checkResume = async index => {
      await focused(resume.nth(index));
      await page.waitForFunction(el => el.dataset.cardVariant === 'wide', await resume.nth(index).elementHandle());
      assert.equal(await resume.nth(index).getAttribute('data-card-variant'), 'wide');
      assert.equal(await page.locator('[data-kind="resume"] [data-card-variant="wide"]').count(), 1);
    };
    const highlighted = async card => {
      await page.waitForFunction(el => {
        const row = el.closest('.media-row');
        const grid = el.closest('.library-page__grid');
        const lanes = grid ? grid.children : document.querySelectorAll('.home-page .media-row');
        const onRow = node => grid ? node.offsetTop === el.parentElement.offsetTop : node === row;
        return document.activeElement === el && el.dataset.focused === 'true' &&
          [...lanes].every(node => Number(getComputedStyle(node).opacity) === (onRow(node) ? 1 : .48)) &&
          [...(row ?? grid).querySelectorAll('.media-card')].every(node => {
            const art = node.querySelector('.media-card__artwork').getBoundingClientRect();
            const box = node.getBoundingClientRect();
            return getComputedStyle(node).opacity === '1' && (node === el
              ? art.width > box.width && art.left >= 0 && art.right <= innerWidth
              : art.width <= box.width);
          });
      }, await card.elementHandle());
    };
    const checkTab = async (name, focused) => {
      await page.waitForFunction(({ name, focused }) => {
        const tab = document.querySelector('.guide__destinations [aria-current]');
        const lens = document.querySelector('.guide__lens');
        if (!tab || tab.dataset.focusKey !== 'guide:' + name || !lens) return false;
        const style = getComputedStyle(lens);
        const box = lens.getBoundingClientRect();
        const target = tab.getBoundingClientRect();
        return (tab.dataset.focused === 'true') === focused && style.opacity === '1' &&
          style.backgroundColor === (focused ? 'rgb(46, 40, 86)' : 'rgb(27, 26, 41)') &&
          style.boxShadow.includes('146, 121, 255') === focused &&
          getComputedStyle(tab).textShadow.includes('151, 120, 255') === focused &&
          getComputedStyle(tab).backgroundColor === 'rgba(0, 0, 0, 0)' &&
          Math.abs(box.left - target.left) < .5 && Math.abs(box.width - target.width) < .5;
      }, { name, focused });
    };
    await checkResume(0);
    await highlighted(resume.first());
    await checkTab('home', false);
    await checkSurface();
    // After the Xbox native editor, WebView projects trusted virtual-key
    // arrows without the Arrow* key name. Synthetic DOM events aren't trusted.
    const cdp = await page.context().newCDPSession(page);
    const projectedArrow = async windowsVirtualKeyCode => {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await cdp.send('Input.dispatchKeyEvent', { type, key: 'Unidentified', windowsVirtualKeyCode });
      }
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    await send('moveRight', 'pressed', 'stick');
    await checkResume(1);
    await projectedArrow(39);
    await send('moveRight', 'released', 'stick');
    assert.equal(await resume.nth(1).getAttribute('data-focused'), 'true', 'Late Xbox keyCode 39 skipped a card after sign-in');
    await checkResume(1);
    await projectedArrow(39);
    assert.equal(await resume.nth(1).getAttribute('data-focused'), 'true', 'Early Xbox keyCode 39 changed focus');
    await send('moveRight', 'pressed', 'stick');
    await send('moveRight', 'released', 'stick');
    await checkResume(2);
    await projectedArrow(38);
    await checkResume(2);
    await cdp.detach();
    await page.keyboard.press('Shift+Tab');
    await checkResume(1);
    await page.keyboard.press('Shift+Tab');
    await checkResume(0);
    // One Xbox target per title, even if platform navigation bypasses key capture.
    assert.deepEqual(await resume.evaluateAll(cards => cards.map(card =>
      card.matches('button[data-focus-key]') && !card.querySelector('button, [tabindex], [data-focus-key]'))),
      Array(13).fill(true));
    if (replay) {
      // Preserve the C# command, control, phase and poll clock. Offset only
      // the sequence because this page has already received login messages.
      const targets = [1,1,2,3,4,4,3,2,1,1,0,0, 1,1,0,0,1,1,0,0];
      assert.equal(replay.length, targets.length);
      const base = sequence;
      await page.keyboard.down('ArrowRight');
      await page.waitForTimeout(110);
      await page.keyboard.up('ArrowRight');
      await checkResume(0);
      for (const [i, event] of replay.entries()) {
        if (event.phase === 'repeated')
          await page.waitForTimeout(event.timestamp - replay[i-1].timestamp);
        sequence = base + event.sequence;
        await page.evaluate(data => window.chrome.webview.dispatchEvent(
          new MessageEvent('message', { data })), { ...event, sequence });
        if (i === 2 || i === 6) {
          // Neither a cross-axis system echo nor a second down/up pair is a
          // new physical press. Test both the left stick and D-pad.
          await page.keyboard.press('ArrowDown');
          await page.keyboard.press(i === 2 ? 'ArrowRight' : 'ArrowLeft');
        }
        if (i === 5) {
          await page.waitForTimeout(180);
          await page.keyboard.press('ArrowRight');
          await page.keyboard.press('ArrowDown');
        }
        await checkResume(targets[i]);
      }
      await page.waitForTimeout(150);
      await checkResume(0);
      console.log(`gamepad-replay: ${targets.length} passed`);
    }
    await presence(false);
    await press('moveLeft');
    await checkResume(0);
    await press('moveRight');
    await checkResume(1);
    await press('moveLeft');
    await checkResume(0);
    const libraryTab = page.locator('[data-kind="libraries"] .media-card').first();
    const favorite = page.locator('[data-favorites-grid] .media-card').first();
    await press('rightShoulder');
    await focused(libraryTab);
    await send('rightShoulder', 'repeated');
    await focused(libraryTab);
    await press('rightShoulder');
    await focused(favorite);
    await press('rightShoulder');
    await checkResume(0);
    // Check the first action while held. Playwright's focus checks can take
    // longer than the gap between the 150 ms replay and the echo deadline.
    await send('leftShoulder', 'pressed');
    await focused(favorite);
    await send('leftShoulder', 'released');
    await page.waitForTimeout(150);
    await page.keyboard.press('PageUp'); // delayed LB echo
    await focused(favorite);
    await page.keyboard.press('PageUp');
    await focused(libraryTab);
    await page.keyboard.press('PageUp');
    await checkResume(0);
    // A native text handoff can leave document.body active. The next press
    // must move exactly one title and must not disappear into the info button.
    await page.evaluate(() => document.activeElement.blur());
    await press('moveRight');
    await checkResume(1);
    await press('moveDown');
    await focused(cards.nth(3));
    await highlighted(cards.nth(3));
    await press('moveUp');
    await checkResume(1);
    await page.waitForTimeout(310); // Also cross the row after the slot settles.
    await press('moveDown');
    await focused(cards.nth(3));
    await press('moveUp');
    await checkResume(1);
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.down('ArrowRight');
    await send('moveRight', 'pressed');
    await page.keyboard.up('ArrowRight');
    await send('moveRight', 'released');
    await checkResume(2);
    for (let i = 3; i <= 7; i++) {
      await press('moveRight');
      await checkResume(i);
    }
    await send('moveRight', 'pressed');
    await checkResume(8);
    await page.waitForTimeout(415);
    await send('moveRight', 'repeated');
    await send('moveRight', 'repeated');
    await send('moveRight', 'released');
    await checkResume(9);
    await page.keyboard.press('ArrowLeft');
    await checkResume(8);
    await page.keyboard.press('ArrowLeft');
    await checkResume(7);
    await page.keyboard.press('ArrowLeft');
    await checkResume(6);
    await highlighted(resume.nth(6));
    await roundTrip(resume.nth(6), 'rightShoulder', libraryTab, 'leftShoulder', 'horizontal');
    const reduced = width === 960;
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await press('details');
    try {
      await page.locator('.loading-status[role=status]').first().waitFor({ state: 'attached' });
      await checkPill(reduced);
      const firstPass = await pill.elementHandle();
      await page.waitForTimeout(760);
      assert.ok(await firstPass.evaluate(el => el.isConnected), 'Slow loads must continue without restarting');
      await checkPill(reduced);
      await focused(resume.nth(6));
      if (width === 1920 && replay) await page.screenshot({
        path: join(process.argv[3], 'browse-loading.png'), clip: { x: 0, y: height - 200, width, height: 200 },
      });
    } finally {
      detailsGate.resolve();
      if (reduced) await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
    await page.locator('.details-page').waitFor();
    await page.locator('.loading-status').waitFor({ state: 'detached' });
    await pill.waitFor({ state: 'detached' });
    assert.deepEqual(detailRequests, ['id6']);
    await checkSurface();
    await press('rightShoulder');
    await focused(page.locator('.details-page__play'));
    const info = page.locator('.details-info');
    await info.focus();
    await focused(info);
    await press('accept');
    const closePanel = page.locator('[data-focus-key="choice:close"]');
    await focused(closePanel);
    for (const command of ['moveRight', 'moveDown', 'menu', 'leftShoulder']) {
      await press(command);
      await focused(closePanel);
    }
    // One physical B, delivered over both channels outside the old 80ms window.
    await send('back', 'pressed');
    await focused(info);
    await page.waitForTimeout(150);
    await page.keyboard.press('Escape');
    await send('back', 'released');
    assert.equal(await page.locator('.details-page').count(), 1, 'Back echo popped the details route');
    await focused(info);
    await press('accept');
    await focused(closePanel);
    // Same release-relative timing with the DOM channel arriving first.
    await page.keyboard.down('Escape');
    await focused(info);
    await page.keyboard.up('Escape');
    await page.waitForTimeout(150);
    await press('back');
    await focused(info);
    await press('back');
    await checkResume(6);
    await press('accept');
    await page.waitForFunction(() => window.playedItem != null);
    assert.equal(await page.evaluate(() => window.playedItem), 'id6');
    await page.evaluate(() => window.chrome.webview.dispatchEvent(new MessageEvent('message', {
      data: { type: 'host.lifecycle', event: 'playback-returned' },
    })));
    await checkResume(6);
    await press('moveDown');
    const selected = page.locator('[data-row-key="latest"] .media-card:focus');
    await selected.waitFor();
    await highlighted(selected);
    const selectedId = await selected.getAttribute('data-item-id');
    await pill.waitFor({ state: 'detached' });
    // The fast response must reveal details immediately, while one pass
    // continues in the same safe area with no guide or live announcement.
    await page.evaluate(() => {
      window.pillPasses = [];
      document.addEventListener('animationiteration', e => {
        if (e.animationName === 'loading-pulse' && e.target.matches('.loading-pill__wave i:first-child')) window.pillPasses.push(e.elapsedTime);
      });
    });
    await press('accept');
    await page.locator('.details-page').waitFor();
    await page.locator('.loading-status').waitFor({ state: 'detached' });
    await checkPill(false);
    await pill.waitFor({ state: 'detached' });
    const passes = await page.evaluate(() => window.pillPasses);
    assert.ok(passes.length === 1 && Math.abs(passes[0] - .68) < .01, JSON.stringify(passes));
    assert.equal(detailRequests.at(-1), selectedId);
    await press('back');
    await focused(cards.nth(Number(selectedId.slice(2))));
    for (let i = 0; i < Number(selectedId.slice(2)); ++i) await press('moveLeft');
    await focused(cards.first());
    const poster = await cards.first().boundingBox();
    for (let i = 1; i <= 4; i++) {
      await page.keyboard.press('ArrowRight');
      await focused(cards.nth(i));
    }
    await send('moveLeft', 'pressed');
    await page.waitForTimeout(415);
    await send('moveLeft', 'repeated');
    await send('moveLeft', 'repeated');
    await send('moveLeft', 'released');
    await focused(cards.nth(2));
    await roundTrip(cards.nth(2), 'rightShoulder', libraryTab, 'leftShoulder');
    await press('moveDown');
    const homeLibrary = page.locator('[data-kind="libraries"] .media-card').first();
    await roundTrip(homeLibrary, 'leftShoulder', favorite, 'rightShoulder', 'vertical');
    await page.keyboard.press('ArrowUp');
    await page.locator('[data-row-key="latest"] .media-card:focus').waitFor();
    await page.keyboard.press('ArrowUp');
    await page.locator('[data-kind="resume"] .media-card:focus').waitFor();
    await page.keyboard.press('ArrowUp');
    await page.locator('.guide :focus').waitFor();
    await checkTab('home', true);
    if (width === 1920 && replay) await page.screenshot({
      path: join(process.argv[3], 'browse-tab.png'), clip: { x: 0, y: 0, width, height: 200 },
    });
    await press('moveRight');
    await focused(page.locator('[data-focus-key="guide:libraries"]'));
    await checkTab('libraries', true);
    await press('accept');
    await focused(page.locator('[data-kind="libraries"] .media-card').first());
    await checkTab('libraries', false);
    await press('accept');
    const grid = page.locator('[data-library-grid] .media-card');
    await focused(grid.first());
    await highlighted(grid.first());
    await press('moveRight');
    await press('moveDown');
    await focused(grid.nth(10));
    await highlighted(grid.nth(10));
    await roundTrip(grid.nth(10), 'rightShoulder', favorite, 'leftShoulder');
    await press('accept');
    await page.locator('.details-page').waitFor();
    assert.equal(detailRequests.at(-1), 'id10');
    await press('back');
    await focused(grid.nth(10));
    await press('menu');
    await page.locator('.guide :focus').waitFor();
    const search = page.locator('[data-focus-key="guide:search"]');
    for (let i = 0; i < 4 && !(await search.evaluate(el => el === document.activeElement)); i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(35);
    }
    await focused(search);
    await checkSurface();
    await page.waitForTimeout(100); // Separate the physical Right key from the next gamepad press.
    const account = page.locator('[data-focus-key="guide:logout"]');
    await press('moveRight');
    await focused(page.locator('[data-focus-key="guide:settings"]'));
    await checkSurface();
    await press('moveRight');
    await focused(account);
    await checkSurface();
    await press('accept');
    const signOut = page.getByRole('button', {name:'退出登录', exact:true});
    await focused(signOut);
    await press('rightShoulder');
    await focused(signOut);
    await press('moveDown');
    const language = page.getByRole('button', {name:'语言 · 简体中文', exact:true});
    await focused(language);
    await press('accept');
    await focused(page.getByRole('button', {name:'简体中文', exact:true, pressed:true}));
    await press('moveDown');
    await focused(page.getByRole('button', {name:'English', exact:true, pressed:false}));
    await press('back');
    await focused(language);
    await press('moveDown');
    const privacy = page.getByRole('button', {name:'隐私与许可', exact:true});
    await focused(privacy);
    await press('accept');
    await focused(page.locator('.account-panel [data-focus-key="choice:close"]'));
    await press('back');
    await focused(privacy);
    await press('back');
    await focused(account);
    await press('moveLeft');
    await focused(page.locator('[data-focus-key="guide:settings"]'));
    await press('moveLeft');
    await focused(search);
    await page.waitForTimeout(100); // Enter is a new device press, not the preceding A echo.
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.editRequests.length === 1);
    const query = page.getByRole('searchbox');
    assert.equal(await query.evaluate(el => getComputedStyle(el,'::placeholder').opacity), '0');
    await focused(query);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120); // Simulate the editor staying open through key release.
    await page.evaluate(() => window.finishSearch('  电影  '));
    await page.locator('[data-search-results] .media-card').first().waitFor();
    assert.deepEqual(terms, ['电影']);
    await focused(query);
    await send('accept', 'pressed');
    await send('accept', 'released');
    await page.waitForFunction(() => window.editRequests.length === 2);
    assert.equal(await query.evaluate(el => getComputedStyle(el).webkitTextFillColor), 'rgba(0, 0, 0, 0)');
    await page.evaluate(() => window.finishSearch(null));
    await page.waitForFunction(() => !document.querySelector('[data-native-editing]'));
    await focused(query);
    assert.equal(await query.inputValue(), '  电影  ');
    await page.keyboard.press('ArrowDown');
    await page.locator('[data-search-results] .media-card:focus').waitFor();
    await search.click();
    await page.waitForFunction(() => window.editRequests.length === 3);
    await page.evaluate(() => window.finishSearch(''));
    await page.locator('[data-search-results]').waitFor({ state: 'detached' });
    await focused(query);
    assert.deepEqual(await page.evaluate(() => window.editRequests), ['', '  电影  ', '  电影  ']);
    assert.deepEqual(terms, ['电影']);
    assert.deepEqual(errors, []);
    console.log({ width, height, input: input.height, poster: poster.width, status: 'passed' });
    await page.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
