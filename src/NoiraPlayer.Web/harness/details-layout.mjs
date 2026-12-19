import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const evidence = resolve(process.argv[2] ?? '../../artifacts/harness/details');
await mkdir(evidence, { recursive: true });
const poster = process.argv[3];
const backdrop = process.argv[4];
const server = await preview({ preview: { host: '127.0.0.1', port: 0, strictPort: false } });
let browser;
try {
  browser = await chromium.launch(process.env.NOIRA_CHROMIUM
    ? { executablePath: process.env.NOIRA_CHROMIUM } : { channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(3500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const host = new EventTarget();
    host.postMessage = ({ id, type, payload }) => {
      if (!id) return;
      const session = { serverUrl: 'https://media.test', userId: 'me', userName: 'me',
        accessToken: 'fixture', authorization: 'fixture' };
      const result = type === 'auth.bootstrap' ? { session, isXbox: sessionStorage.getItem('device') === 'xbox' } : {};
      if (type === 'playback.nativePlayItem') window.launch = payload;
      if (type === 'emby.setUserData') Object.assign(result, { [payload.field]: payload.value });
      queueMicrotask(() => host.dispatchEvent(new MessageEvent('message', { data: { id, ok: true, result } })));
    };
    window.chrome.webview = host;
  });
  const item = {
    Id: 'movie', Name: '复仇者联盟3：无限战争', Type: 'Movie', OriginalTitle: 'Avengers: Infinity War',
    ProductionYear: 2018, RunTimeTicks: 149 * 600000000, UserData: { PlaybackPositionTicks: 25 * 600000000 },
    OfficialRating: 'PG-13', CommunityRating: 8.4, Genres: ['动作', '冒险'], ImageTags: { Primary: 'p' },
    BackdropImageTags: ['b'], Overview: '为阻止灭霸集齐无限宝石，复仇者们和他们的盟友共同迎战。',
    People: [{ Type: 'Director', Name: '安东尼·罗素' }, { Type: 'Director', Name: '乔·罗素' },
      { Type: 'Actor', Name: '小罗伯特·唐尼' }, { Type: 'Actor', Name: '克里斯·海姆斯沃斯' }],
    MediaSources: ['1080p 蓝光', '4K 原盘'].map((Name, i) => ({
      Id: 'version' + i, Name, Size: 20800000000, Container: 'mkv', DefaultSubtitleStreamIndex: 8,
      MediaStreams: [
        { Type: 'Video', Index: 0, Codec: 'H.264', Height: i ? 2160 : 1080 },
        { Type: 'Audio', Index: i + 1, Language: 'eng', DisplayTitle: 'DTS-HD MA 5.1' },
        { Type: 'Audio', Index: i + 5, Language: 'zho', DisplayTitle: 'AAC 2.0' },
        { Type: 'Subtitle', Index: 8, Language: 'chs', IsExternal: true, Codec: 'srt' },
      ],
    })),
  };
  const library = { Id: 'movies', Name: '电影', CollectionType: 'movies' };
  const titles = ['沙丘 2', '布达佩斯大饭店', '盗梦空间', '她', '降临', '子弹列车', '蝙蝠侠：黑暗骑士', '爱乐之城', '千与千寻', '奥本海默', '疯狂的麦克斯', '银翼杀手 2049', '星际穿越'];
  const ids = ['dune', 'hotel', 'inception', 'her', 'arr', 'fall', 'bat', 'la', 'spirit', 'oppen', 'mad', 'br', 'inter'];
  const latest = titles.map((Name, i) => ({
    Name, Id: ids[i], Type: 'Movie', ProductionYear: 2010 + i, ImageTags: { Primary: 'p' },
  }));
  const resume = [item, ...latest.slice(7), ...latest.slice(0, 7)].map((entry, index) => ({
    ...entry, RunTimeTicks: item.RunTimeTicks, UserData: { PlaybackPositionTicks: (25 + index * 8) * 600000000 },
  }));
  const libraryItems = [...latest, ...latest.map(entry => ({ ...entry, Id: entry.Id + '-extra' }))];
  await page.route('https://media.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/Images/')) {
      const id = path.split('/')[2];
      const file = process.env.NOIRA_TEST_ART && poster && ids.includes(id)
        ? resolve(dirname(poster), id + '.jpg') : path.endsWith('Primary') ? poster : backdrop;
      return route.fulfill(file ? { path: file } : { contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#58395d"/></svg>' });
    }
    const json = path.endsWith('/Items/movie') ? item : path.endsWith('/Resume') ? { Items: resume }
      : path.endsWith('/Views') ? { Items: [library] }
      : path.endsWith('/Items') ? { Items: libraryItems, TotalRecordCount: libraryItems.length }
      : path.endsWith('/Latest') ? latest : { Items: [] };
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  const shot = name => page.screenshot({ path: resolve(evidence, name + '.jpg'), quality: 94 });
  const focus = key => page.locator('[data-focus-key="details-action:' + key + '"]:focus').waitFor();
  const key = async k => { await page.keyboard.press(k); await page.waitForTimeout(130); };
  let sequence = 0;
  const pad = async command => {
    for (const phase of ['pressed', 'released']) {
      await page.evaluate(({ command, sequence, phase }) => {
        window.chrome.webview.dispatchEvent(new MessageEvent('message', { data: {
          type: 'host.input', version: 1, sequence, command, source: 'gamepad',
          phase, timestamp: Date.now(),
        } }));
      }, { command, sequence: ++sequence, phase });
    }
    await page.waitForTimeout(140);
  };
  const open = async () => {
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('.media-card').first().click();
    await focus('play');
    await page.evaluate(() => document.fonts.ready);
  };
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator('.media-card:focus').waitFor();
  await page.waitForTimeout(450);
  await shot('home');
  // Resize the same window to catch layouts that only adapt on first load.
  const displays = [[1280, 720, 7], [1600, 900, 8], [1920, 1080, 10], [2559, 1359, 13], [3838, 2038, 20]];
  const measurements = [];
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  };
  for (const [width, height] of displays) {
    await resize(width, height);
    await page.waitForTimeout(320); // Let the resume tile's flex-basis settle.
    const sizes = await page.evaluate(() => {
      const measure = selector => document.querySelector(selector).offsetWidth;
      return {
        nav: parseFloat(getComputedStyle(document.querySelector('.guide')).fontSize),
        hero: measure('[data-kind="resume"] .media-card[data-card-variant="wide"]'),
        poster: measure('[data-kind="latest"] .media-card'),
        title: parseFloat(getComputedStyle(document.querySelector('.media-row h2')).fontSize),
        page: document.documentElement.scrollWidth,
      };
    });
    measurements.push({ width, ...sizes });
    assert.equal(sizes.page, width);
    assert(sizes.nav <= 19 && sizes.title <= 26 && sizes.hero <= 460 && sizes.poster <= 184,
      JSON.stringify(sizes));
    if (width === 1280) assert.equal(sizes.hero, 431);
    if (width === 2559) {
      await page.waitForTimeout(350);
      await shot('desktop-wide');
    }
  }
  console.table(measurements);
  await resize(1600, 900);
  await key('ArrowRight');
  await page.waitForTimeout(320);
  assert.equal(await page.locator('.media-card:focus').getAttribute('data-card-variant'), 'wide');
  await shot('fallback');
  await key('ArrowUp');
  await page.locator('.guide__button:focus').waitFor();
  await page.locator('[data-focus-key="guide:home"]').focus();
  await key('ArrowRight');
  await page.locator('[data-focus-key="guide:libraries"]:focus').waitFor();
  await key('Enter');
  await page.locator('[data-kind="libraries"] .media-card:focus').waitFor();
  await key('Enter');
  await page.locator('.library-page__grid .media-card:focus').waitFor();
  await page.waitForTimeout(400);
  await shot('library');
  for (const [width, height, columns] of displays) {
    await resize(width, height);
    const grid = await page.locator('.library-page__grid').evaluate(el => ({
      columns: getComputedStyle(el).gridTemplateColumns.split(' ').length,
      width: el.querySelector('.media-card').offsetWidth,
    }));
    assert.equal(grid.columns, columns, 'Unexpected grid at ' + width);
    assert(Math.abs(grid.width - measurements.find(m => m.width === width).poster) <= 1);
  }
  await resize(1600, 900);
  await key('Escape');
  await page.locator('[data-kind="libraries"] .media-card:focus').waitFor();
  await open();
  const dimensions = () => page.evaluate(() => {
    const rect = s => document.querySelector(s).getBoundingClientRect();
    const info = rect('.details-info'), options = rect('.details-options button'), play = rect('.details-page__play');
    return [info.left - options.left, play.left - options.left, info.top - options.bottom];
  });
  const before = await dimensions();
  assert.equal(before[0], 0);
  assert.equal(before[1], 0);
  assert(before[2] >= 24);
  await page.locator('.details-info').hover();
  await shot('resume');
  assert.equal(await page.locator('.details-page button').evaluateAll(nodes =>
    nodes.filter(node => getComputedStyle(node).backgroundColor === 'rgb(250, 249, 255)').length), 1);
  await pad('moveDown');
  await focus('source');
  await key('ArrowDown');
  await focus('info');
  await page.waitForTimeout(250);
  assert.deepEqual(await dimensions(), before);
  await shot('info-focus');
  await pad('accept');
  await page.getByRole('dialog').waitFor();
  await pad('back');
  await focus('info');
  await key('ArrowUp');
  await focus('source');
  await key('Enter');
  await page.locator('.details-choice:focus').waitFor();
  await shot('sources');
  await key('ArrowDown');
  await key('Enter');
  await focus('source');
  await page.locator('.details-options button').nth(1).click();
  await page.locator('.details-choice').nth(1).click();
  await focus('audio');
  await page.locator('.details-options button').last().click();
  await page.locator('.details-choice').first().click();
  await focus('subtitle');
  await page.locator('.details-info').click();
  await page.locator('.details-dimmer').click({ position: { x: 10, y: 10 } });
  await focus('info');
  await page.locator('[data-focus-key="details-action:favorite"]').click();
  await page.locator('[data-focus-key="details-action:favorite"][aria-pressed="true"]').waitFor();
  await page.locator('.details-page__play').click();
  const launch = await page.evaluate(() => window.launch);
  assert.equal(launch.mediaSourceId, 'version1');
  assert.equal(launch.audioStreamIndex, 6);
  assert.equal(launch.subtitleStreamIndex, -1);
  assert.equal(launch.startPositionTicks, item.UserData.PlaybackPositionTicks);
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080], [2559, 1359], [3838, 2038], [480, 700]]) {
    await page.setViewportSize({ width, height });
    await open();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (width >= 1920) {
      const size = await page.locator('.details-poster').evaluate(el => el.offsetWidth);
      assert(size <= 345 && size > 300);
    }
    await shot(String(width));
  }
  delete item.ImageTags;
  delete item.BackdropImageTags;
  item.Name = item.Name.repeat(4);
  item.Overview = item.Overview.repeat(15);
  await open();
  await page.locator('.details-info').click();
  await page.getByRole('dialog').waitFor();
  await key('Escape');
  await focus('info');
  item.Chapters = [{ Name: '第一章', StartPositionTicks: 1200000000 }];
  await open();
  await page.locator('[data-focus-key="details-action:chapters"]').click();
  await page.locator('.details-choice').first().click();
  assert.equal(await page.evaluate(() => window.launch.startPositionTicks), 1200000000);
  await page.evaluate(() => sessionStorage.setItem('device', 'xbox'));
  await resize(1920, 1080);
  await page.reload();
  await page.locator('[data-device="xbox"] .media-card:focus').waitFor();
  const tv = await page.locator('[data-kind="resume"] .media-card').first().evaluate(el => el.offsetWidth);
  assert(tv > 630, 'TV scale must not inherit the desktop cap');
  assert.deepEqual(errors, []);
  console.log({ before, launch, evidence });
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  console.error(await page?.evaluate(() => [document.activeElement?.outerHTML.slice(0, 160), document.body.innerText.slice(0, 250)]));
  await page?.screenshot({ path: resolve(evidence, 'failure.jpg') });
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
