import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

// Real, trusted keyboard events plus the messages produced by the native gamepad pump.
const server = await preview({ build: { outDir: process.argv[2] ?? 'dist' }, preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch(process.env.NOIRA_CHROMIUM
    ? { executablePath: process.env.NOIRA_CHROMIUM } : { channel: 'msedge' });
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080]]) {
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
          reply({ value: { serverUrl: '192.168.1.10', username: 'me', password: 'fixture' }[payload.field] });
        } else if (type === 'auth.login') {
          window.loginUrl = payload.serverUrl;
          reply({ isXbox: true, session: {
            serverUrl: 'https://media.test', userId: 'me', userName: 'me',
            accessToken: 'fixture', authorization: 'fixture',
          } });
        } else if (type === 'search.editQuery') {
          window.editRequests.push(payload.value);
          window.finishSearch = value => reply({ value });
        } else if (type === 'auth.bootstrap') {
          reply({ isXbox: true, session: null });
        } else reply({});
      };
      window.chrome.webview = host;
    });
    const terms = [];
    await page.route('https://media.test/**', route => {
      const url = new URL(route.request().url());
      if (url.searchParams.has('SearchTerm')) terms.push(url.searchParams.get('SearchTerm'));
      const movies = Array.from({ length: 13 }, (_, i) =>
        ({ Name: 'Movie ' + i, Id: 'id' + i, Type: 'Movie' }));
      const json = url.pathname.endsWith('/Latest') ? movies
        : url.pathname.endsWith('/Views') ? { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] }
        : { Items: url.pathname.endsWith('/Items') ? movies : [], TotalRecordCount: movies.length };
      return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
    });
    let sequence = 0;
    const send = (command, phase) => page.evaluate(data =>
      window.chrome.webview.dispatchEvent(new MessageEvent('message', { data })), {
      type: 'host.input', version: 1, sequence: ++sequence, command, phase,
      source: 'gamepad', timestamp: Date.now(),
    });
    const focused = async locator => {
      await locator.waitFor();
      try {
        await page.waitForFunction(el => el === document.activeElement, await locator.elementHandle());
      } catch {
        assert.fail('Expected ' + await locator.getAttribute('data-focus-key') +
          ', got ' + await page.evaluate(() => document.activeElement.dataset.focusKey));
      }
    };
    await page.goto(server.resolvedUrls.local[0]);
    const fields = page.locator('.login-form input');
    await focused(fields.first());
    const input = await fields.first().boundingBox();
    await send('moveDown', 'pressed');
    await page.waitForTimeout(110);
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    await send('moveDown', 'released');
    await focused(fields.nth(1));
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(110);
    await send('moveUp', 'pressed');
    await page.keyboard.up('ArrowUp');
    await send('moveUp', 'released');
    await focused(fields.first());
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await focused(fields.nth(1));
    await page.waitForTimeout(420);
    await page.keyboard.down('ArrowDown');
    await page.keyboard.down('ArrowDown');
    await page.keyboard.up('ArrowDown');
    await focused(fields.nth(2));
    const press = async command => {
      await send(command, 'pressed');
      await send(command, 'released');
    };
    await press('moveUp');
    await focused(fields.nth(1));
    await press('moveUp');
    await focused(fields.first());
    await press('accept');
    await focused(fields.nth(1));
    const protocol = page.locator('.login-protocol');
    assert.match(await protocol.innerText(), /HTTP .*8096/);
    await press('moveUp');
    await focused(fields.first());
    await press('moveRight');
    await focused(fields.first());
    assert.match(await protocol.innerText(), /HTTPS .*8920/);
    await press('moveLeft');
    assert.match(await protocol.innerText(), /HTTP .*8096/);
    await press('moveDown');
    await focused(fields.nth(1));
    await press('accept');
    await focused(fields.nth(2));
    await press('accept');
    await focused(page.locator('.login-form__submit'));
    await press('accept');
    await page.waitForFunction(() => !!window.loginUrl);
    assert.equal(await page.evaluate(() => window.loginUrl), 'http://192.168.1.10:8096');
    const cards = page.locator('[data-kind="latest"] .media-card');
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
    await page.keyboard.press('ArrowUp');
    await page.locator('.guide :focus').waitFor();
    const search = page.locator('[data-focus-key="guide:search"]');
    for (let i = 0; i < 4 && !(await search.evaluate(el => el === document.activeElement)); i++) {
      await page.keyboard.press('ArrowRight');
      await page.waitForTimeout(35);
    }
    await focused(search);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.editRequests.length === 1);
    const query = page.getByRole('searchbox');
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
    await page.evaluate(() => window.finishSearch(null));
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
