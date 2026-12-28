/** 由 benchmark-playback.mjs 载入，所有图片、剧集及目录接口均由本地生成。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';

export const comicTests = ['comic-pages', 'comic-spread', 'comic-strip'];
export const comicTouchTests = ['comic-pages-touch', 'comic-spread-touch', 'comic-reverse-touch'];
export const readerGuards = [...comicTouchTests, 'comic-saver', 'comic-strip-saver', 'comic-phone-saver', 'comic-resume', 'comic-instant', 'comic-inflight', 'comic-retry', 'comic-reverse', 'comic-transfer', 'comic-motion', 'comic-long', 'comic-mixed', 'comic-strip-error', 'comic-offline', 'comic-offline-strip'];
const recoveryTests = ['drama-retry-touch', 'drama-skip-touch', 'drama-line-touch'];
export const entryTests = ['drama-entry', 'drama-entry-touch'];
export const queueTests = ['drama-queue-turn', 'drama-queue-stay'];
export const dramaGuards = [...entryTests, ...queueTests, ...recoveryTests, 'drama-saver', 'drama-intent', 'drama-press', 'drama-buffer', 'drama-feedback', 'drama-reverse', 'drama-hidden', 'drama-shared', 'rapid-cold-touch', 'rapid-burst', 'rapid-slow-segment', 'rapid-dynamic-touch', 'rapid-long-touch'];
export const swipeTests = ['rapid', 'rapid-hls', 'rapid-touch', 'rapid-wheel', 'rapid-mp4'];

function median(values) {
  const rows = [...values].sort((a, b) => a - b);
  const mid = (rows.length - 1) / 2;
  return Math.round((rows[Math.floor(mid)] + rows[Math.ceil(mid)]) / 2);
}

function seedReader({ mode, dataSaver, observeOpening, rtl }) {
  const now = new Date().toISOString();
  const catalogUrl = 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh';
  localStorage.setItem('lumitalk.v31.book_sources', JSON.stringify([{
    id: 'a', name: '样例源', catalogUrl, enabled: true, mediaKind: 'comic', authType: 'none', createdAt: now, updatedAt: now,
  }]));
  localStorage.setItem('lumitalk.store.sourceSelection.v1', JSON.stringify({
    activeChannel: 'comic', sourceIdByChannel: { comic: 'a' }, bookBrowseAllSources: false,
  }));
  localStorage.setItem('lumitalk.onlineComic.prefs.v2', JSON.stringify({
    mode, direction: rtl ? 'rtl' : 'ltr', autoNextChapter: true, dataSaver,
  }));
  window.earlyImages = [];
  if (observeOpening) new MutationObserver((records) => {
    for (const record of records) for (const link of record.addedNodes) {
      if (link.tagName === 'LINK' && link.rel === 'preload' && link.as === 'image') {
        window.earlyImages.push(new URL(link.href).pathname);
      }
    }
  }).observe(document, { childList: true, subtree: true });
  window.inputTimes = [];
  for (const type of ['click', 'keydown', 'touchend']) {
    window.addEventListener(type, () => window.inputTimes.push(performance.now()), true);
  }
  window.pageImage = (chapter, number) =>
    document.querySelector('img[src$="/chapter-' + chapter + '/' + number + '.jpg"]');
  window.pageReady = (chapter, number, visible) => {
    const image = window.pageImage(chapter, number);
    if (!image?.complete || !image.naturalWidth) return false;
    if (!visible) return true;
    const rect = image.getBoundingClientRect();
    return image.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0;
  };
}

// 无压缩、单目录的本地 CBZ。JPG 由和在线用例相同的合成图片提供。
function makeComicZip(images, total) {
  const locals = [];
  const directory = [];
  let offset = 0;
  for (let index = 0; index < total; index++) {
    const name = Buffer.from(String(index + 1).padStart(3, '0') + '.jpg');
    const image = images[index % images.length];
    const entry = Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt32LE(crc32(image), 14);
    entry.writeUInt32LE(image.length, 18);
    entry.writeUInt32LE(image.length, 22);
    entry.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    entry.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    locals.push(entry, name, image);
    directory.push(central, name);
    offset += entry.length + name.length + image.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(total, 8);
  end.writeUInt16LE(total, 10);
  end.writeUInt32LE(directory.reduce((sum, chunk) => sum + chunk.length, 0), 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...directory, end]);
}

async function verifyOfflineResume(page, expected, strip, inspect) {
  const savedPage = () => {
    const books = JSON.parse(localStorage.getItem('lumitalk.comic.pageProgress.v1') || '{}');
    const latest = Object.values(books).flatMap((b) => Object.values(b.chapters))
      .sort((a, b) => b.seq - a.seq)[0];
    return latest?.pageIndex + 1;
  };
  const visible = (index) => window.pictures().some((img) => img.alt.endsWith('第 ' + index + ' 页'));
  await delay(260);
  assert.equal(await page.evaluate(savedPage), expected);
  await page.reload();
  await page.waitForFunction(visible, expected, { timeout: 4600 }).catch(inspect);
  await delay(420);
  const current = await page.evaluate(savedPage);
  const initial = await page.evaluate(() => ({
    seen: Array.from(window.assetStats.firstPages),
    shown: window.pictures().map((img) => Number(img.alt.match(/第 (\d+) 页$/)?.[1])),
    created: window.assetStats.created,
    retained: window.assetStats.owned.size,
  }));
  assert.equal(current, expected, '重开后上次页码被覆盖');
  assert(initial.shown.includes(expected) && !initial.seen.includes(1), '续读错页 ' + JSON.stringify(initial));
  assert(initial.created <= (strip ? 13 : 11), '续读时重复读取之前的图片 ' + JSON.stringify(initial));
  return { expected, ...initial };
}

async function checkOfflineComic(page, origin, images, strip, baseline) {
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    const release = URL.revokeObjectURL.bind(URL);
    const owned = new Set();
    const firstPages = new Set();
    window.assetStats = { created: 0, owned, peak: 0, firstPages };
    document.addEventListener('load', (e) => {
      const node = e.target;
      if (node instanceof HTMLImageElement && node.src.startsWith('blob:')) {
        const found = node.alt.match(/第 (\d+) 页$/);
        if (found) firstPages.add(Number(found[1]));
      }
    }, true);
    URL.createObjectURL = (file) => {
      const url = create(file);
      if (file.type === 'image/jpeg') {
        owned.add(url);
        window.assetStats.created++;
        window.assetStats.peak = Math.max(owned.size, window.assetStats.peak);
      }
      return url;
    };
    URL.revokeObjectURL = (url) => {
      owned.delete(url);
      release(url);
    };
    window.pictures = () => [...document.querySelectorAll('img[src^="blob:"]')].filter((img) => {
      const rect = img.getBoundingClientRect();
      return img.naturalWidth > 0 && img.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
        rect.top < innerHeight && rect.bottom > 0;
    });
  });
  await page.goto(origin + '/knowledge?tab=shelf&openImport=1');
  const choose = page.waitForEvent('filechooser');
  await page.getByText('选择文件', { exact: true }).first().click();
  await (await choose).setFiles({ name: '漫画性能测试.cbz', mimeType: 'application/vnd.comicbook+zip', buffer: makeComicZip(images, 120) });
  const inspect = async (error) => {
    console.error(await page.evaluate(() => [document.body.innerText.slice(-330), window.assetStats.created,
      window.pictures().slice(0, 4).map((pic) => pic.alt)]));
    throw error;
  };
  await page.getByText(/确认入架/).first().click().catch(inspect);
  const read = page.getByText('立即阅读', { exact: true }).first();
  await read.waitFor();
  await page.evaluate(() => { window.started = performance.now(); });
  await read.click();
  await page.waitForFunction(() => window.pictures().length > 0).catch(inspect);
  const first = await page.evaluate(() => Math.round(performance.now() - window.started));
  await delay(480);
  const initial = await page.evaluate(() => ({ created: window.assetStats.created,
    mounted: document.querySelectorAll('img[src^="blob:"]').length, first: window.pictures().map((pic) => pic.alt) }));
  if (strip) {
    await page.getByRole('tab', { name: '条漫竖滑' }).first().click({ timeout: 2200 }).catch(inspect);
    await page.getByTestId('comic-webtoon-stage').waitFor({ timeout: 2500 }).catch(inspect);
    await delay(480);
    const rows = page.locator('.lt-comic-webtoon-page');
    await page.evaluate(() => {
      const read = Element.prototype.getBoundingClientRect;
      window.rectReads = 0;
      Element.prototype.getBoundingClientRect = function() {
        if (this.classList?.contains('lt-comic-webtoon-page')) window.rectReads++;
        return read.call(this);
      };
    });
    const jumps = [];
    for (const index of [105, 45, 1, 75]) {
      await rows.nth(index - 1).evaluate((row) => {
        window.started = performance.now();
        window.rectReads = 0;
        row.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
      await page.waitForFunction((n) => window.pictures().some((img) => img.alt.endsWith('第 ' + n + ' 页')),
        index, { timeout: 2500 }).catch(inspect);
      await delay(150);
      jumps.push(await page.evaluate((index) => {
        const row = document.querySelectorAll('.lt-comic-webtoon-page')[index - 1];
        const shown = row.querySelector('img')?.naturalWidth > 0;
        return { index, reads: window.rectReads, shown, retained: window.assetStats.owned.size };
      }, index));
    }
    if (!baseline) {
      assert(jumps.every((j) => j.shown && j.retained <= 12), '本地条漫视口异常 ' + JSON.stringify(jumps));
      assert(jumps.every((j) => j.reads < 90), '滚动时反复扫描整章布局 ' + JSON.stringify(jumps));
    }
    const resumed = baseline ? undefined : await verifyOfflineResume(page, 75, true, inspect);
    await page.getByLabel('返回书架', { exact: true }).last().click({ timeout: 1800 }).catch(inspect);
    await page.waitForFunction(() => window.assetStats.owned.size === 0, undefined, { timeout: 2000 }).catch(inspect);
    return { ms: { first }, jumps, resumed };
  }
  const paged = page.getByTestId('comic-paged-stage');
  const spread = (await paged.getAttribute('data-mode', { timeout: 2000 }).catch(inspect)) === 'spread';
  await page.evaluate(() => {
    window.pageNumbers = () => window.pictures().map((pic) => Number(pic.alt.match(/第 (\d+) 页$/)?.[1]));
    window.addEventListener('keydown', () => { window.lastPress = performance.now(); }, true);
  });
  const elapsed = [];
  let ready = 0;
  for (let i = 0; i < 12; i++) {
    const next = 2 + (spread ? 2 : 1) * i;
    if (await page.evaluate((pageNumber) => [...document.querySelectorAll('img[src^="blob:"]')].some((img) =>
      img.naturalWidth > 0 && img.alt.endsWith('第 ' + pageNumber + ' 页')), next)) ready++;
    await page.keyboard.press('PageDown');
    const time = await page.waitForFunction((pageNumber) => window.pageNumbers().includes(pageNumber) &&
      Math.round(performance.now() - window.lastPress), next, { timeout: 1800 }).catch(inspect);
    elapsed.push(await time.jsonValue());
    await delay(80);
  }
  await page.keyboard.press('PageUp');
  await page.waitForFunction((n) => window.pageNumbers().includes(n), spread ? 22 : 12, { timeout: 1800 }).catch(inspect);
  const stats = await page.evaluate(() => ({
    peak: window.assetStats.peak, retained: window.assetStats.owned.size, created: window.assetStats.created,
  }));
  const resumed = baseline ? undefined : await verifyOfflineResume(page, spread ? 22 : 12, false, inspect);
  await page.getByLabel('返回书架', { exact: true }).last().click({ timeout: 1800 }).catch(inspect);
  await page.waitForFunction(() => window.assetStats.owned.size === 0, undefined, { timeout: 2000 }).catch(inspect);
  assert(initial.created <= 10 && initial.created >= 2 && stats.peak <= 11, '本地图片窗口过大 ' + JSON.stringify(stats));
  assert(ready > 0 && stats.retained < stats.created, '未提前准备或释放离开窗口的图片');
  return { ms: { first, turn: median(elapsed), worst: Math.max(...elapsed) }, initial, stats, ready, resumed };
}

// 用浏览器触摸事件走阅读器自己的手势识别、翻页和回弹。按下时不算翻完，从松手计时。
async function comicTurnInput(page, touch, rtl) {
  if (!touch) return (forward = true) => page.keyboard.press(forward ? 'ArrowRight' : 'ArrowLeft');
  const session = await page.context().newCDPSession(page);
  const { width, height } = page.viewportSize();
  return async (forward = true) => {
    const dispatch = (type, ratio) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{
        x: Math.round(width * (forward === rtl ? 1 - ratio : ratio)), y: Math.round(height * 0.49),
      }],
    });
    await dispatch('touchStart', 0.72);
    for (const x of [0.62, 0.51, 0.41, 0.28]) {
      await dispatch('touchMove', x);
      await delay(12);
    }
    await dispatch('touchEnd');
  };
}

export async function checkComicSession(page, origin, scenario, scratch, requests, baseline, imageDelay = 210, firstWait = 730) {
  const images = Array.from({ length: 4 }, (_, i) => readFileSync(join(scratch, 'page' + (i + 1) + '.jpg')));
  if (scenario.startsWith('comic-offline')) return checkOfflineComic(page, origin, images, scenario.endsWith('-strip'), baseline);
  const mixed = scenario === 'comic-mixed';
  const broken = scenario === 'comic-strip-error';
  const motion = scenario === 'comic-motion';
  const long = scenario === 'comic-long' || mixed || broken || motion;
  const phone = scenario === 'comic-phone-saver';
  const strip = phone || scenario === 'comic-strip' || scenario === 'comic-strip-saver' || long;
  if (phone) await page.setViewportSize({ width: 360, height: 915 });
  const touch = comicTouchTests.includes(scenario);
  const reverse = scenario === 'comic-reverse' || scenario === 'comic-reverse-touch';
  const spread = scenario === 'comic-spread' || scenario === 'comic-spread-touch' || reverse;
  const rtl = touch && spread;
  if (touch && spread) await page.setViewportSize({ width: 1180, height: 860 });
  const turn = await comicTurnInput(page, touch, rtl);
  const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
  const total = long ? 240 : 14;
  const pending = scenario === 'comic-instant' ? '/feed' : scenario === 'comic-inflight' ? '/chapter-1/1.jpg' : null;
  const gate = pending && Promise.withResolvers();
  await page.route(/^https:\/\/(?:api\.mangadex\.org|pics\.example\.com)\//, async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (pending && path.endsWith(pending)) await gate.promise;
    let json;
    let ms = 90;
    if (path === '/manga') {
      const data = [{ id: 'demo-book', type: 'manga', attributes: {
        title: { zh: '测试漫画' }, description: { zh: '本地测试' }, contentRating: 'safe', availableTranslatedLanguages: ['zh'], status: 'ongoing', year: 2024,
      }, relationships: [] }];
      json = { result: 'ok', response: 'collection', data, total: 1, limit: 30, offset: 0 };
    } else if (path.endsWith('/feed')) {
      const data = Array.from({ length: 4 }, (_, i) => ({
        id: 'chapter-' + (i + 1), type: 'chapter',
        attributes: { chapter: String(i + 1), title: '样例' + (i + 1), translatedLanguage: 'zh', pages: total },
      }));
      ms = scenario === 'comic-instant' ? 500 : 100;
      json = { result: 'ok', data, total: data.length, limit: 100, offset: 0 };
    } else if (path.startsWith('/at-home/')) {
      const hash = path.split('/').pop();
      const data = Array.from({ length: total }, (_, i) => String(i + 1) + '.jpg');
      ms = hash === 'chapter-1' ? 165 : 525;
      json = { result: 'ok', baseUrl: 'https://pics.example.com', chapter: { hash, data, dataSaver: data } };
    } else if (path.endsWith('.jpg')) {
      const number = parseInt(path.split('/').pop(), 10);
      if (broken && number === 119) return route.abort('failed');
      if (scenario === 'comic-retry' && number === 2 && requests.filter((p) => p === path).length === 1) {
        return route.abort('failed');
      }
      await delay(imageDelay);
      const body = mixed && number === 119 ? readFileSync(join(scratch, 'tall.jpg')) : images[number % images.length];
      return route.fulfill({ headers, body, contentType: 'image/jpeg' }).catch(() => {});
    } else {
      return route.abort();
    }
    await delay(ms);
    return route.fulfill({ headers, json }).catch(() => {});
  });
  await page.addInitScript(seedReader, {
    mode: strip ? 'webtoon' : spread ? 'spread' : 'single',
    dataSaver: scenario.endsWith('-saver'),
    observeOpening: scenario === 'comic-resume', rtl,
  });
  await page.goto(origin + '/store');
  const started = pending && page.waitForRequest((req) => new URL(req.url()).pathname.endsWith(pending));
  await page.getByText('测试漫画', { exact: true }).first().click();
  if (pending) {
    await started;
  } else {
    await page.getByLabel('阅读第 01 话 样例1').waitFor();
    await delay(450);
  }
  const beforeRead = requests.filter((path) => path.endsWith('.jpg'));
  if (!baseline && scenario.endsWith('-saver')) {
    assert.deepEqual(beforeRead, [], '省流模式在详情页下载了页图');
  }
  if (!baseline && comicTests.includes(scenario)) {
    const expectedPages = [1, 2, 3].map((n) => '/data/chapter-1/' + n + '.jpg');
    assert.deepEqual(beforeRead.slice().sort(), expectedPages, '详情页只应准备开读位置的三张图');
  }
  try {
    await page.getByLabel('开始阅读《测试漫画》').click();
  } finally {
    gate?.resolve();
  }
  const decoded = [];
  const waitForPaint = async (chapter, numbers) => {
    const result = await page.waitForFunction(([ch, indices]) => {
      if (indices.every((index) => window.pageReady(ch, index, true))) {
        return Math.round(performance.now() - window.inputTimes.at(-1));
      }
    }, [chapter, numbers], { timeout: 4000 }).catch(async (error) => {
      // 老版本跨话偶发在图片已经就绪后将透明度清零。仅在对照组记录为未显示。
      if (baseline && chapter === 2 && error.name === 'TimeoutError' && await page.evaluate(() =>
        window.pageReady(2, 1) && window.pageImage(2, 1).style.opacity === '0')) return null;
      console.error(JSON.stringify({ chapter, numbers, requests, state: await page.evaluate(() => ({
        text: document.body.innerText.slice(-135), images: [...document.querySelectorAll('img[src*="chapter-"]')].map((img) =>
          [img.src, img.naturalWidth, img.style.opacity, img.getBoundingClientRect().top]),
      })) }));
      throw error;
    });
    if (result && process.env.QY_BENCH_PAGE_SIZE) {
      // 高分辨率图片即使网络已完成，也可能仍在解码。另记一次解码成功后的刷新回调。
      decoded.push(await page.evaluate(async ([ch, indices]) => {
        await Promise.all(indices.map(n => window.pageImage(ch, n).decode()));
        await new Promise(requestAnimationFrame);
        return Math.round(performance.now() - window.inputTimes.at(-1));
      }, [chapter, numbers]));
    }
    return result?.jsonValue() ?? null;
  };
  const first = await waitForPaint(1, [1]);
  await delay(firstWait);
  const loadedAtRest = requests.filter((path) => path.endsWith('.jpg')).length;
  if (reverse) {
    const result = [];
    let current = 1;
    for (const next of [2, 4, 6, 4, 6]) {
      const pair = [next, next + 1];
      const ready = await page.evaluate((pages) => pages.every((n) => window.pageReady(1, n)), pair);
      await turn(next > current);
      result.push({ next, ready, ms: await waitForPaint(1, pair) });
      current = next;
      await delay(155);
      if (process.env.QY_TRACE) console.log(JSON.stringify({ next, ready,
        downloaded: requests.filter((p) => p.endsWith('.jpg')).map((p) => p.slice(6)) }));
    }
    const seen = requests.filter((p) => /\/chapter-1\/[1-7]\.jpg$/.test(p));
    assert(result.slice(-2).every((row) => row.ready), '回翻和返回原位置时丢失了相邻跨页');
    assert.equal(seen.length, 7, '跨页回翻时重复下载了刚读过的图片 ' + JSON.stringify(seen));
    return { ms: { first, turn: median(result.map((row) => row.ms)) }, loadedAtRest, result };
  }
  if (scenario === 'comic-retry') {
    const primary = '/data/chapter-1/2.jpg';
    const fallback = '/data-saver/chapter-1/2.jpg';
    assert.equal(requests.filter((p) => p === primary).length, 1);
    assert.equal(requests.filter((p) => p === fallback).length, 1);
    await page.keyboard.press('ArrowRight');
    const recovered = await waitForPaint(1, [2]);
    await delay(330);
    const tries = requests.filter((p) => p === primary).length;
    assert.equal(requests.filter((p) => p === fallback).length, 1, '备用图不应重复请求');
    assert.equal(tries, 2, '预取失败只应在翻到该页时重试一次');
    assert.equal(requests.filter((p) => p.endsWith('/chapter-1/1.jpg')).length, 1, '不需要重新下载其他页');
    return { ms: { first, recovered }, tries };
  }
  if (scenario === 'comic-transfer') {
    const pending = page.waitForRequest((req) => req.url().endsWith('/server/chapter-2'));
    for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
    await pending;
    await page.getByLabel('下一话', { exact: true }).first().click();
    const chapter = await waitForPaint(2, [1]);
    const count = requests.filter((p) => p.endsWith('/server/chapter-2')).length;
    assert.equal(count, 1, '切话取消了仍需使用的目录请求');
    return { ms: { first, chapter }, count };
  }
  if (phone || scenario === 'comic-strip-saver') {
    await page.waitForFunction(() => window.pageReady(1, 2));
    await page.evaluate(() => {
      const image = window.pageImage(1, 2);
      let scroller = image.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight &&
        /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
      if (!scroller) throw Error('条漫滚动视图不可用');
      window.intersectionScroll = scroller;
      scroller.scrollTop += image.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientHeight * 0.2;
    });
    if (phone) {
      // 窄屏上能同时看到三张，阅读进度所在的图片不一定是最上面一张。
      await page.waitForFunction(() => [1, 2, 3].every((n) => window.pageReady(1, n, true)));
      const stripState = () => page.evaluate(() => ({
        y: window.intersectionScroll.scrollTop, viewport: window.intersectionScroll.clientHeight,
        connected: window.intersectionScroll.isConnected,
        images: [...document.querySelectorAll('img[src*="/chapter-1/"]')].map((el) => {
          const rect = el.getBoundingClientRect();
          return [el.src.split('/').at(-1), Math.round(rect.top), Math.round(rect.height), el.style.opacity];
        }),
      }));
      const portrait = await stripState();
      await page.setViewportSize({ width: 915, height: 360 });
      await delay(440);
      const landscape = await stripState();
      assert(await page.evaluate(() => window.pageReady(1, 2, true)),
        '旋转后未保持阅读页 ' + JSON.stringify({ portrait, landscape }));
      await page.setViewportSize({ width: 360, height: 915 });
      await delay(330);
      assert(await page.evaluate(() => window.pageReady(1, 2, true)), '横竖屏切换丢失了阅读位置');
      const readingLine = ({ images, viewport }) => {
        const row = images.find(([name]) => name === '2.jpg');
        return (viewport * 0.35 - row[1]) / row[2];
      };
      const lines = [portrait, landscape, await stripState()].map(readingLine);
      assert(Math.max(...lines) - Math.min(...lines) < 0.025, '横竖屏切换后偏离原阅读行 ' + JSON.stringify(lines));
      await page.evaluate(() => { window.intersectionScroll.scrollTop = window.intersectionScroll.scrollHeight; });
      await page.waitForFunction(() => [13, 14].every((n) => window.pageReady(1, n, true)));
      const downloads = requests.filter((p) => p.endsWith('.jpg')).length;
      assert(downloads < total, '手机条漫跳转时加载了整话');
      return { ms: { first }, downloads, lines };
    }
    await page.waitForFunction(() => window.pageReady(1, 3), undefined, { timeout: 3000 });
    assert(await page.evaluate(() => window.pageReady(1, 1, true) && window.pageReady(1, 2, true)),
      '翻过部分条漫时移除了还在视口内的上一页');
    await page.evaluate(() => { window.intersectionScroll.scrollTop = 0; });
    await delay(320);
    assert(await page.evaluate(() => window.pageReady(1, 1, true)));
    assert.equal(requests.filter((p) => p.endsWith('/chapter-1/1.jpg')).length, 1, '短距离回滚重新下载了屏内页');
    const downloads = requests.filter((p) => p.endsWith('.jpg')).length;
    assert(downloads <= 3, '省流模式超出屏内和下一张的范围');
    return { ms: { first }, downloads };
  }
  if (scenario === 'comic-saver') {
    assert(loadedAtRest <= 2, '省流量时预载超出一页');
    assert(!requests.some((url) => url.endsWith('/server/chapter-2')), '省流量时提前请求下一话');
    return { ms: { first }, loadedAtRest };
  }
  if (pending) {
    assert.equal(requests.filter((p) => p.endsWith('/chapter-1/1.jpg')).length, 1, '接管未完成请求时重复下载首图');
    const feeds = requests.filter((p) => p.endsWith('/feed')).length;
    assert.equal(feeds, 1, '快速点击重复请求目录');
    assert.equal(requests.filter((p) => p.endsWith('/server/chapter-1')).length, 1);
    return { ms: { first }, feeds };
  }
  if (scenario === 'comic-resume') {
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await waitForPaint(1, [5]);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.pageImage(1, 5));
    const record = await page.evaluate(() =>
      JSON.parse(localStorage.getItem('lumitalk.comic.watchHistory.v1') ?? '[]')[0]);
    assert.equal(record?.pageIndex, 4, '退出阅读器遗漏了快速连翻的最后一页');
    const atResume = requests.length;
    await page.evaluate(() => { window.earlyImages = []; });
    await page.getByText('测试漫画', { exact: true }).last().click();
    const open = page.getByLabel(/(继续|开始|接着).*阅读.*测试漫画/).first();
    await open.waitFor({ timeout: 2500 });
    // 浏览器可能仍有上一次刚翻过的图片。无论是否需要发请求，都必须准确命中续读页。
    await page.waitForFunction(() => window.earlyImages.length > 0, undefined, { timeout: 3500 });
    const beforeResume = await page.evaluate(() => window.earlyImages);
    assert.deepEqual(beforeResume, ['/data/chapter-1/5.jpg', '/data/chapter-1/6.jpg', '/data/chapter-1/7.jpg'], '详情页未按退出前最后一页准备续读图');
    await delay(240);
    await open.click();
    const resume = await waitForPaint(1, [5]);
    const downloads = requests.slice(atResume).filter((p) => p.endsWith('/chapter-1/5.jpg')).length;
    assert(downloads <= 1, '重复下载了续读图');
    return { ms: { first, resume }, pageIndex: record.pageIndex, downloads };
  }
  if (long) {
    const sizes = await page.evaluate(() => {
      const image = window.pageImage(1, 1);
      let scroller = image.parentElement;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight &&
        /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
      if (!scroller) throw Error('条漫滚动视图不可用');
      const start = scroller.scrollTop + image.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      const step = image.getBoundingClientRect().height;
      window.jumpComic = (page) => {
        window.inputTimes.push(performance.now());
        scroller.scrollTop = start + step * (page - 1);
      };
      return { step, height: scroller.scrollHeight };
    });
    assert(sizes.height >= (total - 1) * sizes.step);
    if (motion) {
      // 不等待目标图。按时间连续滚动，每一帧检查视口上中下三个位置的图片是否可见。
      const scroll = await page.evaluate(() => new Promise((resolve) => {
        const image = window.pageImage(1, 1);
        let scroller = image.parentElement;
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight &&
          /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
        const base = scroller.getBoundingClientRect().top;
        const start = scroller.scrollTop + image.getBoundingClientRect().top - base;
        const height = image.getBoundingClientRect().height;
        const misses = [];
        const gaps = [];
        let firstAt;
        let prev;
        let frames = 0;
        let missing = 0;
        let lastPage = 1;
        const step = (time) => {
          firstAt ??= time;
          if (prev != null) gaps.push(time - prev);
          prev = time;
          const pages = Math.min((time - firstAt) / 180, 20);
          scroller.scrollTop = start + height * pages;
          frames++;
          for (const ratio of [0.15, 0.5, 0.85]) {
            const offset = ratio * scroller.clientHeight;
            const target = Math.floor((scroller.scrollTop - start + offset) / height) + 1;
            lastPage = Math.max(lastPage, target);
            const img = window.pageImage(1, target);
            const box = img?.getBoundingClientRect();
            if (!box || box.top > base + offset + 2 || box.bottom < base + offset - 2 || !window.pageReady(1, target, true)) {
              missing++;
              if (!misses.includes(target)) misses.push(target);
            }
          }
          if (pages < 20) requestAnimationFrame(step);
          else {
            gaps.sort((a, b) => a - b);
            resolve({ frames, lastPage, missing, misses, p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]) });
          }
        };
        requestAnimationFrame(step);
      }));
      const downloads = requests.filter((path) => path.endsWith('.jpg'));
      const duplicates = downloads.length - new Set(downloads).size;
      assert(scroll.frames >= 20 && scroll.lastPage >= 21, '连续滚动没有到达指定范围');
      if (!baseline) {
        assert(downloads.length <= 40 && duplicates === 0, '滚动时重复加载或一次性下载图片过多');
        if (imageDelay <= 420 && firstWait >= imageDelay) {
          assert(scroll.missing < scroll.frames * 0.05, '滚动中出现明显空白 ' + JSON.stringify(scroll));
        }
      }
      return { ms: { first, p95: scroll.p95 }, ...scroll, downloads: downloads.length, duplicates };
    }
    const jumps = [];
    for (const target of (mixed || broken ? [120] : [120, 48, 220, 1])) {
      await page.evaluate((index) => window.jumpComic(index), target);
      const elapsed = await waitForPaint(1, [target]);
      if (broken) await page.getByLabel('重新加载第 119 页').waitFor({ state: 'attached', timeout: 3000 });
      if (mixed) await page.waitForFunction(() => window.pageImage(1, 119)?.naturalHeight === 2100, undefined, { timeout: 3000 });
      await delay(240);
      const { count, nodes, offset } = await page.evaluate((index) => {
        const image = window.pageImage(1, index);
        if (!image) throw Error('当前页未保持挂载');
        const selector = 'img[src*="chapter-1/"]';
        let col = image.parentElement;
        while (col && col.querySelectorAll(selector).length < 3) col = col.parentElement;
        return { count: document.querySelectorAll(selector).length,
          nodes: col?.children.length ?? -1, offset: Math.round(image.getBoundingClientRect().top) };
      }, target);
      jumps.push({ target, elapsed, count, nodes, offset });
      if (mixed || broken) assert(Math.abs(offset) < 120, '上一页变化后阅读位置跳动 ' + JSON.stringify(jumps));
      assert(count <= 9 && nodes >= 3 && nodes <= 13, '条漫挂载过多节点 ' + JSON.stringify(jumps));
    }
    const downloads = requests.filter((p) => p.endsWith('.jpg')).length;
    assert(downloads < 60, '未限制长章节的下载量');
    return { ms: { first, jump: median(jumps.map((entry) => entry.elapsed)) }, jumps, downloads };
  }
  // 跨话后再翻几页，防止只准备好了封面，第三页又开始等待网络。
  const readPages = async (ch, end) => {
    const turns = [];
    let readyBefore = 0;
    for (let n = 2; n <= end; n += spread ? 2 : 1) {
      const indices = spread && n < total ? [n, n + 1] : [n];
      if (await page.evaluate(([id, pages]) => pages.every((i) => window.pageReady(id, i)), [ch, indices])) readyBefore++;
      if (strip) {
        await page.evaluate(([id, index]) => {
          const prev = window.pageImage(id, index - 1);
          const next = window.pageImage(id, index);
          const box = next ?? prev;
          let scroller = box?.parentElement;
          while (scroller && !(scroller.scrollHeight > scroller.clientHeight &&
            /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
          if (!scroller) throw Error('条漫滚动视图不可用');
          const pos = next ? next.getBoundingClientRect().top : prev.getBoundingClientRect().bottom;
          window.inputTimes.push(performance.now());
          scroller.scrollTop += pos - scroller.getBoundingClientRect().top;
        }, [ch, n]);
      } else {
        await turn();
      }
      turns.push(await waitForPaint(ch, indices));
      await delay(spread ? 180 : 130);
    }
    return { turns, readyBefore };
  };
  const { turns, readyBefore } = await readPages(1, total);
  if (strip) await page.getByLabel('下一话', { exact: true }).first().click();
  else await turn();
  const chapter = await waitForPaint(2, [1]);
  let continuation;
  if (chapter !== null) {
    await delay(spread ? 180 : 130);
    continuation = await readPages(2, Math.min(total, 7));
  }
  const nextRequests = requests.filter((p) => p.endsWith('/server/chapter-2')).length;
  const repeats = requests.filter((path, i) => path.endsWith('.jpg') && requests.indexOf(path) < i);
  if (!baseline) {
    assert.equal(nextRequests, 1, '重复请求下一话');
    assert.deepEqual(repeats, [], '连续翻页时重复请求了页图');
    assert(loadedAtRest < total && loadedAtRest > 1, '首屏预加载窗口异常');
    assert(readyBefore > 0, '没有准备好任何待翻页图');
  }
  const decodedTurns = decoded.slice(1, turns.length + 1);
  const timing = decodedTurns.length ? {
    decodedFirst: decoded[0], decodedTurn: median(decodedTurns), decodedWorst: Math.max(...decodedTurns),
  } : undefined;
  return { ms: { first, turn: median(turns), worst: Math.max(...turns), chapter, ...timing },
    turns, readyBefore, loadedAtRest, nextRequests, repeats, continuation, decoded: timing && decoded };
}

async function swipeDrama(session) {
  const dispatch = (type, y) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: y ? [{ x: 160, y }] : [],
  });
  await dispatch('touchStart', 540);
  for (const y of [490, 430, 355, 298]) {
    await dispatch('touchMove', y);
    await delay(14);
  }
  await dispatch('touchEnd');
}

// 先让动态地址不可用，恢复后再让首份清单失败。必须通过可见控件恢复，不能直接调用回调。
async function checkDramaRecovery(page, scenario) {
  const skip = scenario === 'drama-skip-touch';
  const headers = { 'access-control-allow-origin': '*' };
  let unavailable = 'address';
  let addresses = 0;
  let manifests = 0;
  await page.route('**/api/videos/100002/episodes/1/playback', async route => {
    addresses++;
    if (unavailable !== 'address') return route.fallback();
    return route.fulfill({ headers, json: { data: { streams: {} } } });
  });
  await page.route('**/d/2/0/index.m3u8', async route => {
    manifests++;
    if (!unavailable) return route.fallback();
    return route.fulfill({ headers, status: 404, body: '' });
  });
  await page.getByText('d测试片3', { exact: true }).first().tap();
  const reload = page.getByText('重试加载', { exact: true });
  await reload.waitFor();
  unavailable = 'manifest';
  await reload.tap();
  const retry = page.getByRole('button', { name: '重试播放', exact: true });
  await retry.waitFor({ timeout: 15000 });
  assert(addresses >= 2 && manifests > 0, '没有触发地址及播放两处错误');
  const episode = skip ? 2 : 1;
  const start = await page.evaluate(() => performance.now());
  if (skip) {
    await swipeDrama(await page.context().newCDPSession(page));
  } else if (scenario === 'drama-line-touch') {
    await Promise.all([
      page.waitForRequest(req => req.url().endsWith('/d/12/0/index0.ts')),
      page.getByRole('button', { name: '切换其他线路', exact: true }).tap(),
    ]);
  } else {
    unavailable = '';
    await retry.tap();
  }
  await page.waitForFunction(n => [...document.querySelectorAll('video')].some(video =>
    video.ariaLabel?.endsWith('第' + n + '集') && video.currentTime > 0 && !video.paused && video.readyState >= 2
  ), episode);
  await retry.waitFor({ state: 'hidden' });
  const recovered = await page.evaluate(t => Math.round(performance.now() - t), start);
  return { ms: { recovered }, episode, addresses, manifests };
}

// 按片名实际坐标发送一次输入。定位器的自动等待会掩盖可见卡片上方截获手势的启动层。
async function pressDramaCard(page, touch) {
  await page.waitForFunction(() => !document.getElementById('qingyu-boot'));
  const rect = await page.getByText('d测试片1', { exact: true }).first().boundingBox();
  assert(rect?.width && rect.height, '片名还未布局');
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const covered = await page.evaluate(([left, top]) =>
    Boolean(document.elementFromPoint(left, top)?.closest('[data-testid="app-launch"]')), [x, y]);
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  return covered;
}

async function checkDramaEntry(page, touch, baseline) {
  const covered = await pressDramaCard(page, touch);
  if (baseline && covered) {
    await delay(500);
  } else {
    await page.waitForFunction(() => window.bench.painted[0] && window.bench.played[0], null, { timeout: 5000 });
  }
  const result = await page.evaluate(() => {
    const { list, actions, painted, played } = window.bench;
    const click = actions[0];
    const frame = painted[0];
    return {
      ms: {
        list: Math.round(list), listToClick: Math.round(click - list),
        first: frame ? Math.round(frame - click) : null, listToFrame: frame ? Math.round(frame - list) : null,
      },
      success: Boolean(played[0] && frame && document.querySelector('video')?.ariaLabel?.endsWith('第1集')),
    };
  });
  if (!baseline) assert(!covered && result.success, '首次触摸没有直接打开首集');
  return { ...result, covered };
}

export async function checkRapidSwipe(page, scenario, requests, baseline, networkDelay = 0, firstWait = 720, burstWait = 55, fixedClick = false) {
  if (entryTests.includes(scenario)) return checkDramaEntry(page, scenario.endsWith('-touch'), baseline);
  if (recoveryTests.includes(scenario)) return checkDramaRecovery(page, scenario);
  if (scenario === 'drama-intent' || scenario === 'drama-press') {
    const target = page.getByText('d测试片3', { exact: true }).first();
    await target.hover();
    await delay(650);
    const path = '/d/2/0/index.m3u8';
    const segment = '/d/2/0/index0.ts';
    assert(requests.includes(path), '悬停未准备目标卡片清单');
    assert(!requests.includes(segment), '仅悬停时下载了视频');
    if (scenario === 'drama-press') {
      const began = page.waitForRequest((req) => new URL(req.url()).pathname === segment, { timeout: 2500 });
      await page.mouse.down();
      await began;
      assert.equal(await page.locator('video').count(), 0, '松手前不应播放');
      await page.mouse.up();
    } else {
      await target.click();
    }
    await page.waitForFunction(() => window.bench.painted[0] && window.bench.played[0]);
    const ms = await page.evaluate(() => Math.round(window.bench.painted[0] - window.bench.actions[0]));
    for (const key of ['resolve:' + path, path, segment]) {
      assert.equal(requests.filter((entry) => entry === key).length, 1, '点击后重复请求 ' + key);
    }
    return { ms: { first: ms } };
  }
  if (scenario === 'drama-hidden') {
    const gate = Promise.withResolvers();
    const next = '/d/0/1/index.m3u8';
    const firstSegment = '/d/0/1/index0.ts';
    const hidden = (value) => page.evaluate((state) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: state });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);
    await page.route('**' + next, async (route) => {
      await gate.promise;
      await route.fallback();
    });
    const began = page.waitForRequest((req) => req.url().endsWith(next), { timeout: 6000 });
    try {
      await page.getByText('d测试片1', { exact: true }).first().click();
      await began;
      await hidden(true);
    } finally {
      gate.resolve();
    }
    await delay(450);
    assert(!requests.includes(firstSegment), '隐藏网页后仍然下载新视频分片');
    const resumed = page.waitForRequest((req) => req.url().endsWith(firstSegment), { timeout: 4000 });
    await hidden(false);
    await resumed;
    await delay(200);
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => window.bench.painted[1] && window.bench.played[1]);
    assert.equal(requests.filter((path) => path === firstSegment).length, 1, '回前台后重复下载了目标首片');
    const ms = await page.evaluate(() => Math.round(window.bench.painted[1] - window.bench.actions.at(-1)));
    return { ms: { turn: ms } };
  }
  if (scenario === 'drama-reverse') {
    await page.getByText('d测试片1', { exact: true }).first().click();
    await page.waitForFunction(() => window.bench.painted[0] && window.bench.played[0]);
    await delay(720);
    let previous = 1;
    const turns = [];
    for (const target of [2, 3, 4, 5, 4, 3, 2, 3, 4]) {
      const index = turns.length + 1;
      await page.keyboard.press(target > previous ? 'ArrowDown' : 'ArrowUp');
      await page.waitForFunction((i) => window.bench.painted[i] && window.bench.played[i], index, { timeout: 3000 });
      const actual = await page.evaluate((i) => ({
        ms: Math.round(window.bench.painted[i] - window.bench.actions.at(-1)),
        label: document.querySelector('video')?.ariaLabel,
      }), index);
      assert(actual.label?.endsWith('第' + target + '集'), '改变方向后播放了错误剧集 ' + actual.label);
      turns.push({ target, ms: actual.ms });
      previous = target;
      await delay(275);
    }
    const active = await page.locator('video').evaluateAll((els) => els.map((el) => !el.paused && el.currentTime > 0));
    assert.deepEqual(active, [true]);
    return { ms: { back: median(turns.slice(4, 7).map((t) => t.ms)), forward: median(turns.slice(7).map((t) => t.ms)) }, turns };
  }
  if (scenario === 'drama-feedback') {
    const gate = Promise.withResolvers();
    await page.route(/\/d\/0\/2\/index0\.ts(?:\?|$)/, async (route) => {
      await gate.promise;
      await route.fallback();
    });
    const hint = page.getByTestId('video-loading-overlay');
    await page.getByText('d测试片1', { exact: true }).first().click();
    await page.waitForFunction(() => window.bench.painted[0] && window.bench.played[0]);
    await delay(720);
    await hint.waitFor({ state: 'detached', timeout: 1500 });
    await page.evaluate(() => {
      const test = window.bench;
      test.hints = [];
      new MutationObserver(() => {
        const node = document.querySelector('[data-testid="video-loading-overlay"]');
        if (node && node !== test.hintNode) test.hints.push(performance.now());
        test.hintNode = node;
      }).observe(document.body, { childList: true, subtree: true });
    });
    let quick;
    let waiting;
    try {
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(() => window.bench.painted[1] && window.bench.played[1]);
      await delay(300);
      quick = await page.evaluate(() => {
        const { painted, actions, hints } = window.bench;
        return { ms: Math.round(painted[1] - actions.at(-1)), flashes: hints.length };
      });
      if (quick.ms < 140) assert.equal(quick.flashes, 0, '已预载的集数不应闪出加载动画');
      await page.keyboard.press('ArrowDown');
      await hint.waitFor({ state: 'visible', timeout: 2000 });
      waiting = await page.evaluate(() => Math.round(window.bench.hints.at(-1) - window.bench.actions.at(-1)));
      assert(waiting >= 135 && waiting < 1500, '慢速加载提示时间异常 ' + waiting);
    } finally {
      gate.resolve();
    }
    await page.waitForFunction(() => window.bench.painted[2] && window.bench.played[2]);
    await hint.waitFor({ state: 'detached', timeout: 1800 });
    return { ms: { quick: quick.ms, waiting }, flashes: quick.flashes };
  }
  const touch = scenario.endsWith('-touch');
  const long = scenario === 'rapid-long-touch';
  const saver = scenario === 'drama-saver';
  const burst = scenario === 'rapid-burst';
  const wheel = scenario === 'rapid-wheel';
  const file = scenario === 'rapid-mp4';
  const session = touch ? await page.context().newCDPSession(page) : null;
  const inputType = touch ? 'touchend' : wheel ? 'wheel' : 'keydown';
  await page.evaluate((type) => {
    const test = window.bench;
    test.swipes = [];
    window.addEventListener(type, () => test.swipes.push(performance.now()), true);
  }, inputType);
  const cold = scenario === 'rapid-cold-touch';
  const prefix = cold ? '/d/1/' : '/d/0/';
  if (cold) {
    assert(!requests.some((p) => p.includes(prefix)), '第二部剧已经提前发起请求，无法测量冷开');
    await page.getByText('d测试片2', { exact: true }).first().tap();
  } else if (fixedClick) {
    assert(!await pressDramaCard(page, touch), '点击时开屏仍遮挡视频列表');
  } else {
    await page.getByText('d测试片1', { exact: true }).first().click();
  }
  await page.waitForFunction(() => window.bench.painted[0] && window.bench.played[0]);
  if (cold || (fixedClick && touch)) await page.evaluate(() => { window.bench.swipes.length = 0; });
  const stay = scenario === 'drama-queue-stay';
  await delay(stay || scenario === 'drama-queue-turn' ? 0 : firstWait);
  if (scenario === 'drama-shared' || queueTests.includes(scenario)) {
    const index = stay ? 0 : 1;
    if (!stay) {
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(() => window.bench.painted[1] && window.bench.played[1], undefined, { timeout: 6000 });
    }
    const sample = await page.evaluate(async target => {
      const video = document.querySelector('video');
      const begin = performance.now();
      const position = video.currentTime;
      let waiting = 0;
      const stalled = () => waiting++;
      video.addEventListener('waiting', stalled);
      await new Promise((resolve) => setTimeout(resolve, 9200));
      video.removeEventListener('waiting', stalled);
      const { list, actions, painted } = window.bench;
      const elapsed = Math.round(performance.now() - begin);
      const played = Math.round((video.currentTime - position) * 1000);
      const quality = video.getVideoPlaybackQuality?.();
      return { ms: { listToClick: Math.round(actions[0] - list), first: Math.round(painted[0] - actions[0]),
        turn: target ? Math.round(painted[target] - actions[target]) : 0, elapsed, played },
        waiting, dropped: quality?.droppedVideoFrames, frames: quality?.totalVideoFrames,
        current: video.ariaLabel, playing: !video.paused && video.isConnected };
    }, index);
    if (process.env.QY_TRACE) {
      const resources = await page.evaluate(target => performance.getEntriesByType('resource')
        .filter((e) => /\/(playback|index\.m3u8|index\d+\.ts)(\?|$)/.test(e.name))
        .map((e) => [new URL(e.name).pathname, Math.round(e.startTime - window.bench.actions[target]), Math.round(e.duration)]), index);
      console.log(JSON.stringify({ resources, requests }));
    }
    assert(sample.playing && sample.current?.endsWith('第' + (index + 1) + '集'), '停留时切错剧集或播放已停止');
    const repeated = requests.filter((path, i) => requests.indexOf(path) < i);
    if (!baseline) {
      assert(sample.ms.played >= sample.ms.elapsed - 450, '共享下载通道时播放停滞 ' + JSON.stringify(sample));
      assert.deepEqual(repeated, [], '共享通道切集不应中断又重发小片段');
    }
    return { ...sample, repeated };
  }
  if (scenario === 'drama-buffer') {
    const count = () => requests.filter((path) => /^\/d\/0\/0\/index\d+\.ts$/.test(path)).length;
    const early = count();
    if (!baseline) assert(early >= 2 && early <= 4, '连滑阶段的分片数量异常 ' + early);
    const next = requests.filter((path) => /^\/d\/0\/[12]\/index\d+\.ts$/.test(path));
    assert(next.every((path) => path.endsWith('index0.ts')), '候播阶段预取过多片段');
    await delay(2900);
    const late = count();
    const progress = await page.locator('video').evaluate((el) => ({
      paused: el.paused, position: el.currentTime, buffer: el.buffered.length ? el.buffered.end(0) : 0,
    }));
    assert(late >= 8 && progress.buffer >= 12 && progress.position > 2.5 && !progress.paused,
      '停留后正常播放缓冲未恢复 ' + JSON.stringify({ early, late, progress, next }));
    return { ms: { first: await page.evaluate(() => Math.round(window.bench.painted[0] - window.bench.actions[0])) },
      early, late, progress, next };
  }
  if (saver) {
    assert.equal(requests.filter((path) => path.includes('/d/0/1/')).length, 0, '省流量时提前请求了第二集');
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => window.bench.painted[1] && window.bench.played[1]);
    await delay(600);
    const results = await page.evaluate(() => {
      const { painted, actions, swipes, labels } = window.bench;
      return { first: Math.round(painted[0] - actions[0]), turn: Math.round(painted[1] - swipes[0]), label: labels[1] };
    });
    assert(results.label?.endsWith('第2集'));
    assert(!requests.some((path) => path.includes('/d/0/2/')), '省流量时提前请求了第三集');
    return { ms: { first: results.first, turn: results.turn }, label: results.label };
  }
  const count = long ? 19 : 6;
  const ready = [];
  let playlistAhead = 0;
  for (let i = 1; i <= count; i++) {
    if (i > 1) await delay(burst ? burstWait : touch ? 145 : 230);
    ready.push(requests.includes(file ? 'file:' + (1000001 + i) : prefix + i + '/index0.ts'));
    if (requests.includes(prefix + i + '/index.m3u8')) playlistAhead++;
    if (touch) {
      await swipeDrama(session);
    } else if (wheel) {
      await page.mouse.wheel(0, 120);
    } else {
      await page.keyboard.press('ArrowDown');
    }
  }
  // 最后一次滑动允许完整走完清单和首片。中间集仍须在下一次操作前显示。
  await delay(long ? 3200 : 950 + 2 * networkDelay);
  const state = await page.evaluate(() => {
    const test = window.bench;
    const video = document.querySelector('video');
    return { ...test, label: video?.ariaLabel, advancing: Boolean(video && !video.paused && video.currentTime > 0) };
  });
  const { swipes, labels, painted, actions, advancing, label } = state;
  assert.equal(swipes.length, count, '未收到全部切集手势');
  const frames = swipes.map((t, i) => {
    const at = labels.findIndex((title) => title?.endsWith('第' + (i + 2) + '集'));
    return painted[at] >= t && painted[at] < (swipes[i + 1] ?? Infinity) ? Math.round(painted[at] - t) : null;
  });
  const actual = frames.filter((s) => s !== null);
  const success = advancing && label?.endsWith('第' + (count + 1) + '集') && (!cold || label.includes('d测试片2'));
  if (process.env.QY_TRACE) {
    const resources = await page.evaluate(() => {
      const t = window.bench.swipes[0];
      return performance.getEntriesByType('resource')
        .filter((e) => /\/(playback|index\.m3u8|index0?\.ts|index1\.ts)(\?|$)/.test(e.name))
        .map((e) => [new URL(e.name).pathname, Math.round(e.startTime - t), Math.round(e.duration)]);
    });
    console.log(JSON.stringify({ inputs: swipes.map((s) => Math.round(s - swipes[0])), resources }));
  }
  if (!baseline) {
    assert(success, '连续切集后期望播放第 ' + (count + 1) + ' 集，实际为 ' + label);
    if (long) {
      const active = await page.locator('video').evaluateAll((els) => els.map((v) => v.currentTime));
      assert(active.length === 1 && active[0] > 2, '停下后播放器残留或播放未继续 ' + active);
      assert(ready.filter(Boolean).length >= 15, '长时间连滑未能持续预取后续剧集');
      assert(!requests.includes('/d/0/22/index0.ts'), '提前取到了第三候选集的视频分片');
    }
    // 附加压力场景可以让首帧停留时间短于单次取清单的延迟，此时首片来不及发出。
    // 保留常规测试的首片断言，极慢场景也要求提前请求清单并核对停下来的播放状态。
    if (networkDelay > firstWait && touch) assert(playlistAhead > 0, '连滑时没有提前请求任何一集的清单');
    else assert(ready.some(Boolean), '连滑时没有提前准备任何一集');
    if (scenario === 'rapid-slow-segment') {
      assert(ready.filter(Boolean).length >= 4, '第二片较慢时未能持续预取后续剧集');
    }
    if (file) {
      const api = requests.filter((key) => /^(resolve|series|file):/.test(key));
      assert.equal(api.length, new Set(api).size, '快速切集重复解析或生成了相同的文件');
      const media = requests.filter((key) => key.startsWith('media:'));
      assert.equal(media.length, new Set(media).size, '重复读取了本地首段');
      assert(!requests.includes('file:1000009'), '生成文件的范围超出了紧邻的下一集');
    }
  }
  return {
    ms: { listToClick: Math.round(actions[0] - state.list), first: Math.round(painted[0] - actions[0]), turn: actual.length ? median(actual) : null,
      worst: actual.length ? Math.max(...actual) : null, last: frames.at(-1) },
    gaps: swipes.slice(1).map((at, i) => Math.round(at - swipes[i])),
    frames, shown: actual.length, success, label, playlistAhead, requestedBefore: ready.filter(Boolean).length,
    skippedSegments: requests.filter((path) => path.startsWith(prefix) && Number(path.match(/\/(\d+)\/index\d+\.ts$/)?.[1]) < count).length,
    repeated: requests.filter((path, i) => requests.indexOf(path) < i),
  };
}
