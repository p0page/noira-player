import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const evidence = resolve(process.argv[2] ?? '../../artifacts/harness/details');
await mkdir(evidence, { recursive: true });
const poster = process.argv[3];
const backdrop = process.argv[4];
const server = await preview({ build: {outDir: process.argv[5] ?? 'dist'}, preview: { host: '127.0.0.1', port: 0, strictPort: false } });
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
      const result = type === 'search.editQuery' ? { value: '电影' } : type === 'auth.bootstrap' ? { session, isXbox: sessionStorage.getItem('device') === 'xbox' } : {};
      if (type === 'playback.nativePlayItem') window.launch = payload;
      if (type === 'emby.setUserData') Object.assign(result, { [payload.field]: payload.value });
      queueMicrotask(() => host.dispatchEvent(new MessageEvent('message', { data: { id, ok: true, result } })));
    };
    (window.chrome ??= {}).webview = host;
  });
  const item = {
    Id: 'movie', Name: '复仇者联盟3：无限战争', Type: 'Movie', OriginalTitle: 'Avengers: Infinity War',
    ProductionYear: 2018, RunTimeTicks: 149 * 600000000, UserData: { PlaybackPositionTicks: 25 * 600000000 },
    OfficialRating: 'PG-13', CommunityRating: 8.4, Genres: ['动作', '冒险'], ImageTags: { Primary: 'p' },
    BackdropImageTags: ['b'], Overview: '为阻止灭霸集齐无限宝石，复仇者们和他们的盟友共同迎战。',
    People: [
      { Type: 'Director', Name: '安东尼·罗素' },
      { Type: 'Actor', Name: '小罗伯特·唐尼', Role: 'Tony Stark' },
      { Type: 'Actor', Name: '克里斯·海姆斯沃斯' },
      ...Array.from({ length: 12 }, (_, i) => ({ Type: 'Actor', Name: '演员 ' + (i + 1), Role: '角色 ' + (i + 1) })),
      // A linked person beyond the first viewport exercises horizontal restoration.
      { Type: 'Director', Id: 'person2', Name: '乔·罗素', PrimaryImageTag: 'photo' },
    ],
    MediaSources: ['1080p 蓝光', '4K 原盘', ...Array.from({ length: 10 }, (_, i) => '备用片源 ' + i)].map((Name, i) => ({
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
  const years = [2024, 2014, 2010, 2013, 2016, 2022, 2008, 2016, 2001, 2023, 2015, 2017, 2014];
  const latest = titles.map((Name, i) => ({
    Name, Id: ids[i], Type: 'Movie', ProductionYear: years[i], ImageTags: { Primary: 'p' },
  }));
  const resume = [item, ...latest.slice(7), ...latest.slice(0, 7)].map((entry, index) => ({
    ...entry, RunTimeTicks: item.RunTimeTicks, UserData: { PlaybackPositionTicks: (25 + index * 8) * 600000000 },
  }));
  const libraryItems = [...latest, ...latest.map(entry => ({ ...entry, Id: entry.Id + '-extra' }))];
  await page.route('https://media.test/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/Images/')) {
      const id = path.split('/')[2].replace(/-extra$/, '');
      if (id === 'person2') return route.fulfill({
        headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="#59465f"/></svg>',
      });
      const file = process.env.NOIRA_TEST_ART && poster && ids.includes(id)
        ? resolve(dirname(poster), id + '.jpg') : path.endsWith('Primary') ? poster : backdrop;
      return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, ...(file ? { path: file } : { contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"><rect width="400" height="600" fill="#58395d"/></svg>' }) });
    }
    const detail = resume.find(entry => path.endsWith('/Items/' + entry.Id));
    if (path.endsWith('/Items/person2')) return route.fulfill({
      json: { Id: 'person2', Overview: '这位导演参与创作的其他作品可以在下方查看。' },
      headers: { 'Access-Control-Allow-Origin': '*' },
    });
    const params = new URL(route.request().url()).searchParams;
    if (params.has('PersonIds')) {
      assert.equal(params.get('PersonIds'), 'person2');
      assert.equal(params.get('IncludeItemTypes'), 'Movie,Series');
      return route.fulfill({ json: { Items: [item, latest[0], latest[0], ...latest.slice(1)], TotalRecordCount: latest.length + 2 },
        headers: { 'Access-Control-Allow-Origin': '*' } });
    }
    const json = path.endsWith('/Items/movie') ? item : detail ?? (path.endsWith('/Resume') ? { Items: resume }
      : path.endsWith('/Views') ? { Items: [library] }
      : path.endsWith('/Items') ? { Items: libraryItems, TotalRecordCount: libraryItems.length }
      : path.endsWith('/Latest') ? latest : { Items: [] });
    return route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  const shot = name => page.screenshot({ path: resolve(evidence, name + '.jpg'), quality: 94 });
  const focus = key => page.locator('[data-focus-key="details-action:' + key + '"]:focus').waitFor();
  const key = async k => { await page.keyboard.press(k); await page.waitForTimeout(130); };
  let sequence = 0;
  const pad = async (command, control) => {
    for (const phase of ['pressed', 'released']) {
      await page.evaluate(({ command, sequence, phase, control }) => {
        window.chrome.webview.dispatchEvent(new MessageEvent('message', { data: {
          type: 'host.input', version: 1, sequence, command, source: 'gamepad',
          phase, control, timestamp: Date.now(),
        } }));
      }, { command, sequence: ++sequence, phase, control });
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
  await page.locator('.media-card:focus-within').waitFor();
  await page.waitForTimeout(450);
  await shot('home');
  // A desktop rail must stay scrollable without revealing a scrollbar on hover.
  const desktopTrack = page.locator('[data-kind="resume"] .media-row__track');
  const heightBeforeHover = await desktopTrack.evaluate(el => el.offsetHeight);
  await desktopTrack.hover();
  assert.deepEqual(await desktopTrack.evaluate(el => ({
    hovered: el.matches(':hover'),
    scrollbar: getComputedStyle(el).scrollbarWidth,
    height: el.offsetHeight,
    overflowing: el.scrollWidth > el.clientWidth,
  })), { hovered: true, scrollbar: 'none', height: heightBeforeHover, overflowing: true });
  const trackHandle = await desktopTrack.elementHandle();
  const distance = await desktopTrack.evaluate(el => el.scrollWidth);
  await page.mouse.wheel(distance, 0);
  await page.waitForFunction(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1, trackHandle);
  await page.mouse.wheel(-distance, 0);
  await page.waitForFunction(el => el.scrollLeft === 0, trackHandle);
  await page.mouse.move(0, 0);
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
    assert(sizes.nav <= 19 && sizes.title <= 26 && sizes.hero <= 578 && sizes.poster <= 184,
      JSON.stringify(sizes));
    if (width === 1280) assert.equal(sizes.hero, 544);
    if (width === 2559) {
      await page.waitForTimeout(350);
      await shot('desktop-wide');
    }
  }
  console.table(measurements);
  await resize(1600, 900);
  const previous = page.getByRole('button', {name:'上一部',exact:true});
  const next = page.getByRole('button', {name:'下一部',exact:true});
  assert.equal(await previous.isDisabled(), true);
  await next.click();
  await page.locator('[data-item-id="la"].media-card:focus').waitFor();
  await previous.click();
  await page.locator('[data-item-id="movie"].media-card:focus').waitFor();
  const pointerInfo = page.locator('.resume-info');
  assert.equal(await pointerInfo.getAttribute('data-focus-key'), null);
  assert.equal(await pointerInfo.getAttribute('tabindex'), null);
  await pointerInfo.click();
  await focus('play');
  const choice = i => page.locator('[data-focus-key="choice:' + i + '"]:focus[data-focused=true]').waitFor();
  const people = page.locator('.cast-track button');
  assert.equal(await people.count(), item.People.length);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await pad('moveDown');
  await focus('source');
  await pad('moveDown');
  await focus('cast:1');
  await pad('moveLeft');
  await focus('cast:0');
  await shot('cast');
  const last = item.People.length - 1;
  for (let i = 1; i <= last; i++) {
    await pad('moveRight', i % 2 ? 'stick' : undefined);
    await focus('cast:' + i);
  }
  const checkLastCredit = async () => {
    await focus('cast:' + last);
    await page.waitForFunction(el => {
      const track = el.parentElement;
      const box = el.getBoundingClientRect();
      const frame = track.getBoundingClientRect();
      return track.scrollLeft > 0 && getComputedStyle(track).scrollbarWidth === 'none' &&
        box.left >= frame.left && box.right <= frame.right + 1 && box.top >= 0 && box.bottom <= innerHeight;
    }, await people.last().elementHandle());
  };
  await checkLastCredit();
  await pad('moveRight');
  await checkLastCredit();
  await people.last().locator('.credits-face img').waitFor();
  await shot('cast-end');
  await pad('accept');
  await page.getByText('这位导演参与创作的其他作品可以在下方查看。').waitFor();
  await choice(0);
  assert.equal(await page.locator('.credits-poster').count(), latest.length);
  await pad('moveRight');
  await choice(1);
  await shot('filmography');
  await pad('accept');
  await page.getByRole('heading', { name: latest[1].Name, exact: true }).waitFor();
  await focus('play');
  await pad('back');
  await choice(1);
  await page.locator('.credits-grid--works').waitFor();
  await pad('back');
  await checkLastCredit();
  assert.equal(await page.getByRole('dialog').count(), 0);
  console.log('cast-return passed');
  await key('Escape');
  await page.locator('[data-item-id="movie"].media-card:focus').waitFor();
  await key('ArrowRight');
  await page.locator('[data-item-id="la"].media-card:focus').waitFor();
  await page.waitForTimeout(320);
  assert.equal(await page.locator('.media-card:focus-within').getAttribute('data-card-variant'), 'wide');
  await shot('fallback');
  await key('i');
  await page.getByRole('heading', { name: resume[1].Name, exact: true }).waitFor();
  await key('Escape');
  await page.locator('[data-item-id="la"].media-card:focus').waitFor();
  await key('ArrowUp');
  await page.locator('.guide__button:focus').waitFor();
  await page.locator('[data-focus-key="guide:home"]').focus();
  await key('ArrowRight');
  await page.locator('[data-focus-key="guide:libraries"]:focus').waitFor();
  await key('Enter');
  await page.locator('[data-kind="libraries"] .media-card:focus-within').waitFor();
  await key('Enter');
  await page.locator('.library-page__grid .media-card:focus-within').waitFor();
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
  await page.locator('[data-kind="libraries"] .media-card:focus-within').waitFor();
  await open();
  const dimensions = () => page.locator('.details-options button').evaluateAll(buttons =>
    buttons.map(button => [button.offsetLeft, button.offsetTop, button.offsetWidth, button.offsetHeight]));
  const before = await dimensions();
  assert.equal(before.length, 4);
  assert(before.every(([, top,, height]) => top === before[0][1] && height === before[0][3]));
  await page.locator('.details-info').hover();
  await shot('resume');
  assert.equal(await page.locator('.details-page button:focus').count(), 1);
  await pad('moveDown');
  await focus('source');
  for (const name of ['audio', 'subtitle', 'info']) {
    await key('ArrowRight');
    await focus(name);
  }
  await page.waitForTimeout(250);
  assert.deepEqual(await dimensions(), before);
  await shot('info-focus');
  await pad('accept');
  await page.getByRole('dialog').waitFor();
  await pad('back');
  await focus('info');
  for (let step = 0; step < 3; step++) await key('ArrowLeft');
  await focus('source');
  await key('Enter');
  const checkGlow = async index => {
    const choice = page.locator('.details-choice:focus');
    await choice.waitFor();
    const metrics = await choice.evaluate(el => {
      const panel = el.closest('[role=dialog]');
      const frame = panel.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const edge = panel.querySelector('header').getBoundingClientRect().bottom;
      return {
        key: el.dataset.focusKey,
        shadow: getComputedStyle(el).boxShadow,
        gap: Math.min(box.top - edge, frame.bottom - box.bottom, box.left - frame.left, frame.right - box.right),
        unit: parseFloat(getComputedStyle(el).fontSize),
        offset: panel.scrollTop,
      };
    });
    assert.equal(metrics.key, 'choice:' + index);
    assert.notEqual(metrics.shadow, 'none');
    assert(metrics.gap >= metrics.unit * 1.2 - 1, JSON.stringify(metrics));
    return metrics.offset;
  };
  await page.locator('.details-choice:focus').waitFor();
  assert.equal(await checkGlow(0), 0);
  await shot('sources');
  for (let i = 1; i < item.MediaSources.length; i++) {
    await key('ArrowDown');
    const offset = await checkGlow(i);
    if (i === item.MediaSources.length - 1) assert(offset > 0);
  }
  await shot('sources-last');
  for (let i = item.MediaSources.length - 2; i >= 0; i--) {
    await key('ArrowUp');
    await checkGlow(i);
  }
  await key('ArrowDown');
  assert.equal(await page.locator('.details-choice:focus').getAttribute('data-source-id'), 'version1');
  await key('Enter');
  await focus('source');
  assert.equal(await page.locator('.details-page__play').getAttribute('data-source-id'), 'version1');
  await page.locator('.details-options button').nth(1).click();
  await checkGlow(0);
  await page.locator('.details-choice').nth(1).click();
  await focus('audio');
  await page.locator('.details-options button').nth(2).click();
  await checkGlow(1);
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
      const size = await page.locator('.details-page__play').evaluate(el => el.offsetHeight);
      assert(size >= 50 && size <= 58);
    }
    await shot(String(width));
  }
  await page.evaluate(() => sessionStorage.setItem('device', 'xbox'));
  for (const [width, height] of [[960, 540], [1280, 720], [1920, 1080], [3840, 2160]]) {
    await resize(width, height);
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('[data-device="xbox"] .media-card:focus-within').waitFor();
    await page.waitForTimeout(350);
    const tv = await page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const count = kind => [...document.querySelector('[data-kind="' + kind + '"]').querySelectorAll('.media-card')]
        .filter(card => card.getBoundingClientRect().right <= innerWidth * .95 + 1).length;
      const hero = box('[data-kind="resume"] .media-card');
      return { resume: count('resume'), latest: count('latest'),
        heroWidth: hero.width / innerWidth, heroHeight: hero.height / innerHeight,
        top: box('.guide__button--logout').top / innerHeight,
        bottom: box('[data-kind="latest"] .media-card').bottom / innerHeight };
    });
    console.log({ width, ...tv });
    assert.equal(tv.resume, 5);
    assert.equal(tv.latest, 9);
    assert(Math.abs(tv.heroWidth - .425) < .002 && Math.abs(tv.heroHeight - .288) < .002);
    assert(tv.top >= .049 && tv.bottom <= .95);
    const readFocus = () => page.locator('.media-card:focus .resume-action').evaluate(button => {
      const art = button.closest('.media-card').querySelector('.media-card__artwork');
      const orbit = button.querySelector('.play-orbit');
      return {
        fill: getComputedStyle(button).backgroundColor,
        shadow: getComputedStyle(button).boxShadow,
        orbit: getComputedStyle(orbit).boxShadow,
        ratio: orbit.getBoundingClientRect().width / button.getBoundingClientRect().height,
        height: button.getBoundingClientRect().height / innerHeight,
        rim: getComputedStyle(art, '::before').content,
        artwork: getComputedStyle(art).boxShadow,
      };
    });
    const lit = await readFocus();
    assert.equal(lit.rim, 'none');
    assert(!lit.artwork.includes('inset'));
    assert.equal(lit.fill, 'rgb(46, 40, 86)');
    assert(!lit.shadow.includes('inset'));
    // Sample the rendered falloff below the label over the card's solid area.
    // A crisp rim or a clipped shadow can both pass computed-style checks.
    const play = await page.locator('.media-card:focus .resume-action').boundingBox();
    const strip = await page.screenshot({ scale: 'css', clip: {
      x: Math.round(play.x + play.width * .4), y: Math.round(play.y + play.height),
      width: 1, height: Math.round(play.height * .46),
    } });
    const levels = await page.evaluate(async png => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(png)], { type: 'image/png' }));
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return [0, .2, .45, .95].map(t => {
        const [r, g, b] = ctx.getImageData(0, Math.floor(t * canvas.height), 1, 1).data;
        return Math.round(.21 * r + .72 * g + .07 * b);
      });
    }, [...strip]);
    console.log({ width, levels });
    const [edge, near, tail, base] = levels;
    assert(edge < 49 && edge > near && near >= base + 5 && near > tail && tail > base,
      'Expected diffuse light without a bright rim: ' + levels);
    assert(lit.orbit.includes('rgb(145, 87, 255)'));
    assert(Math.abs(lit.ratio - 37 / 70) < .01 && Math.abs(lit.height - 70 / 1080) < .001);
    await page.mouse.move(width * .12, height * .42);
    await page.waitForTimeout(180);
    assert.deepEqual(await readFocus(), lit);
    await shot('tv-' + width);
    if (width === 960) {
      await pad('moveRight');
      await page.locator('[data-item-id="la"].media-card:focus').waitFor();
      await pad('accept');
      const request = await page.evaluate(() => window.launch);
      assert.equal(request.itemId, 'la');
      assert.equal(request.startPositionTicks, resume[1].UserData.PlaybackPositionTicks);
      await page.evaluate(() => {
        document.activeElement.blur();
        window.chrome.webview.dispatchEvent(new MessageEvent('message', {
          data: { type: 'host.lifecycle', event: 'playback-returned' },
        }));
      });
      await page.locator('[data-item-id="la"].media-card:focus').waitFor();
      await pad('moveLeft');
      await page.locator('[data-item-id="movie"].media-card:focus').waitFor();
      await page.locator('.media-row__details-hint').first().waitFor();
      await page.waitForTimeout(350);
      for (let i = 1; i <= 7; i++) {
        await key('ArrowRight');
        await page.locator('.media-card:focus .resume-action').waitFor();
        await page.waitForTimeout(220);
        const card = await page.locator('[data-kind="resume"] .media-card:focus-within').boundingBox();
        assert(card.x >= 47 && card.x + card.width <= 913, JSON.stringify(card));
        if (i >= 4) assert(Math.abs(card.x + card.width - 912) < 2, JSON.stringify(card));
      }
      await shot('scrolled');
      await key('ArrowDown');
      assert.deepEqual(await page.evaluate(() => [scrollY, document.querySelector('main').scrollTop]), [0, 0]);
      await page.reload();
      await page.locator('.media-card:focus-within').waitFor();
      await page.locator('.guide__button--logout').click();
      await page.getByRole('dialog').waitFor();
      await pad('back');
      await page.locator('.guide__button--logout:focus').waitFor();
      await key('ArrowDown');
      await page.locator('.media-card:focus-within').waitFor();
    }
    await pad('details');
    await focus('play');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('.details-page__play').evaluate(button =>
      getComputedStyle(button).backgroundColor), lit.fill);
    const bounds = await page.locator('.details-options').boundingBox();
    assert(bounds.y + bounds.height <= .95 * height + 1);
    assert(Math.abs(bounds.height / height - .14) < .01);
    await shot('detail-' + width);
    await page.locator('.details-back').click();
    await page.locator('.media-card:focus-within').waitFor();
    await page.locator('[data-focus-key="guide:libraries"]').click();
    await page.locator('[data-kind="libraries"] .media-card:focus-within').waitFor();
    await key('Enter');
    await page.locator('.library-page__grid .media-card:focus-within').waitFor();
    const secondRow = await page.locator('.library-page__grid .media-card').nth(17).boundingBox();
    assert(secondRow.y + secondRow.height <= .95 * height + 1);
    assert(Math.abs((secondRow.x + secondRow.width) / width - .95) < .002);
    await shot('grid-' + width);
    await key('ArrowDown');
    await key('ArrowDown');
    const thirdRow = await page.locator('.library-page__grid .media-card:focus-within').boundingBox();
    assert(thirdRow.y + thirdRow.height <= height && thirdRow.y >= .08 * height);
    for (const tab of ['favorites', 'search']) {
      await page.locator('[data-focus-key="guide:' + tab + '"]').click();
      if (tab === 'search') {
        await page.locator('input[type=search]').waitFor();
      }
      const last = page.locator('.library-page__grid .media-card').nth(17);
      await last.waitFor();
      const rect = await last.boundingBox();
      assert(rect.y + rect.height <= .95 * height + 1, tab + ' second row clipped at ' + width);
      assert(Math.abs((rect.x + rect.width) / width - .95) < .002);
      if (width === 960) { await page.waitForTimeout(320); await shot(tab); }
    }
  }
  // Exercise the actual image decoder, including incorrectly tagged Primary
  // and requests for season/series posters. No external media server required.
  await resize(960, 540);
  const episode = { ...resume[1], Name: '第二集', Type: 'Episode', SeriesId: 'inter', SeasonId: 'season',
    SeriesName: '星际穿越', ParentIndexNumber: 1, IndexNumber: 2 };
  resume[1] = episode;
  resume[2] = { ...resume[2], Id: 'still', ProductionYear: 2001, Genres: ['动画'] };
  resume[3] = { ...resume[3], ProductionYear: 2023, Genres: ['剧情'], ImageTags: { Thumb: 't' } };
  resume[4] = { ...resume[4], ProductionYear: 2015, Genres: ['动作'], ImageTags: {} };
  await page.route('**/Items/still/Images/**', route => route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, ...(backdrop ?
    { path: backdrop } : { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>' }) }));
  await page.reload();
  const portraits = page.locator('[data-kind="resume"] [data-card-variant="poster"]');
  await portraits.first().locator('img[data-shape="poster"]').waitFor();
  assert.match(await portraits.first().locator('img').getAttribute('data-art-path'), /Items\/inter\/Images\/Primary/);
  for (const index of [1, 2, 3]) {
    await portraits.nth(index).locator('.media-card__fallback').waitFor({ state: 'attached' });
    assert.equal(await portraits.nth(index).locator('img').count(), 0);
    assert(await portraits.nth(index).locator('.media-card__title').isVisible());
    assert(await portraits.nth(index).locator('[role="progressbar"]').isVisible());
  }
  await page.waitForTimeout(350);
  await shot('mixed');
  await page.evaluate(() => sessionStorage.removeItem('device'));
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
  await page.locator('[data-device="xbox"] .media-card:focus-within').waitFor();
  const tv = await page.locator('[data-kind="resume"] .media-card').first().evaluate(el => el.offsetWidth);
  assert(tv > 630, 'TV scale must not inherit the desktop cap');
  // Keep browser HTTP caching disabled. Simulate a slow retry on the next
  // card, and a genuinely missing backdrop on the one after it.
  const rail = page.locator('[data-kind="resume"] .media-card');
  const attempts = new Map();
  const slow = Promise.withResolvers();
  const entered = Promise.withResolvers();
  const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
  const [first, second, third, fourth] = resume;
  third.Id = 'missing-backdrop';
  for (const entry of [first, second, third, fourth]) {
    entry.BackdropImageTags = ['fixture'];
    entry.ImageTags = { Primary: 'p' };
  }
  await page.route('**/Items/*/Images/Backdrop**', async route => {
    const id = new URL(route.request().url()).pathname.split('/')[2];
    const count = (attempts.get(id) ?? 0) + 1;
    attempts.set(id, count);
    if (id === second.Id) {
      if (count === 1) return route.fulfill({ headers, status: 503 });
      entered.resolve();
      await slow.promise;
    }
    if (id === third.Id) return route.fulfill({ headers, status: 404 });
    return route.fulfill({ headers, contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#306397"/></svg>' });
  });
  await page.reload();
  const wide = i => rail.nth(i).locator('img[data-shape=wide]');
  const vertical = i => rail.nth(i).locator('img[data-shape=poster]');
  await wide(0).waitFor();
  await vertical(1).waitFor();
  await Promise.race([entered.promise, page.waitForTimeout(3000)]);
  assert.equal(attempts.get(second.Id), 2, 'adjacent wide prefetch must retry 503');
  assert(!attempts.has(third.Id));
  await wide(0).evaluate(el => window.firstArt = el);
  await pad('moveRight');
  await vertical(1).waitFor();
  await pad('moveLeft');
  slow.resolve();
  await page.waitForTimeout(120);
  await vertical(1).waitFor();
  assert(await wide(0).evaluate(el => el === window.firstArt && el.complete && el.naturalWidth === 800));
  await pad('moveRight');
  await wide(1).waitFor();
  await pad('moveRight');
  await vertical(2).waitFor();
  assert.equal(attempts.get(third.Id), 1, '404 must fall back without retries');
  await pad('moveLeft');
  await wide(1).waitFor();
  await pad('moveLeft');
  await wide(0).waitFor();
  await pad('rightShoulder');
  await page.locator('[data-kind=libraries]').first().waitFor();
  await pad('leftShoulder');
  await wide(0).waitFor();
  assert.equal(attempts.get(first.Id), 1, 'return from another tab must reuse wide artwork');
  assert.equal(attempts.get(second.Id), 2);
  await shot('artwork-return');
  assert.deepEqual(errors, []);
  console.log({ before, launch, evidence });
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  try {
    console.error(await page?.evaluate(() => [document.activeElement?.outerHTML.slice(0, 160), document.body.innerText.slice(0, 250)]));
    await page?.screenshot({ path: resolve(evidence, 'failure.jpg') });
  } catch (captureError) {
    console.error('Could not capture failure context:', captureError.message);
  }
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
