/**
 * 离线生产包回归。仅在新浏览器上下文中注入合成片单，所有请求由 Playwright 或本机 HTTP 服务响应。
 * node scripts/benchmark-playback.mjs <web 导出目录> [轮数] [场景名或 playback|buffering|buffer-network|continuous|guards|rapid-test|comic-test|comic-touch|touch-test|opening-test|queue-test|reading|dynamic|all] [优化前导出目录]
 */
import assert from 'node:assert/strict';
import { networkCases, startSharedHls } from './benchmark-shared-hls.mjs';
import { comicTests, comicTouchTests, readerGuards, dramaGuards, entryTests, queueTests, swipeTests, checkComicSession, checkRapidSwipe } from './benchmark-continuous.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const current = { name: 'current', root: resolve(process.argv[2] || 'dist') };
const builds = process.argv[5] ? [{ name: 'baseline', root: resolve(process.argv[5]) }, current] : [current];
const count = Number(process.argv[3] || 5);
const selected = process.argv[4] || 'playback';
assert(Number.isInteger(count) && count > 0);
const playback = ['video', 'drama'];
// 2 秒一片。常速遇到一次慢响应，倍速时单个请求的等待时间持续超过该片播放时间。
const buffering = {
  'buffer-1x': { rate: 1, segmentMs: 950, thirdSegmentMs: 3550 },
  'buffer-2x': { rate: 2, segmentMs: 1250 },
  'buffer-3x': { rate: 3, segmentMs: 950 },
};
const dynamic = ['dynamic-hls', 'dynamic-mp4'];
const reading = ['book', 'comic', 'opds'];
// rolling 模拟放在普通点播目录里的滚动 HLS，不能把第一版清单一直复用。
const streams = ['live', 'rolling'];
const all = [...playback, 'routes', 'catalog', 'source', 'source-touch', ...streams, ...reading, 'shelf', ...dynamic, 'handoff'];
const continuous = [...comicTests, ...swipeTests];
const groups = {
  all, playback, buffering: Object.keys(buffering), reading, dynamic, continuous, guards: [...readerGuards, ...dramaGuards],
  'buffer-network': Object.keys(networkCases),
  'opening-test': entryTests, 'queue-test': queueTests,
  'comic-test': comicTests, 'comic-touch': comicTouchTests, 'rapid-test': swipeTests, 'touch-test': ['rapid-touch', 'rapid-dynamic-touch'],
};
assert([...Object.keys(groups), ...groups.buffering, ...groups['buffer-network'], 'buffer-switch', ...all, ...continuous, ...readerGuards, ...dramaGuards].includes(selected));
const modes = groups[selected] ?? [selected];
// 独立控制每张图或每次 HLS 响应的延迟，以及首图或首帧出现后停留的时间。
function testDelay(name) {
  if (!process.env[name]) return;
  assert(modes.every((mode) => comicTests.includes(mode) || comicTouchTests.includes(mode) || groups['touch-test'].includes(mode) || ['rapid-cold-touch', 'rapid-long-touch', 'comic-motion'].includes(mode)),
    name + ' 仅适用于 comic-test、comic-touch、touch-test、rapid-cold-touch、rapid-long-touch、comic-motion 及其中的单项场景');
  const ms = Number(process.env[name]);
  assert(Number.isInteger(ms) && ms >= 0 && ms <= 1000, name + ' 应为 0 到 1000 毫秒的整数');
  return ms;
}
const networkDelay = testDelay('QY_BENCH_DELAY_MS');
const pageSize = process.env.QY_BENCH_PAGE_SIZE;
if (pageSize !== undefined) {
  assert(modes.every((mode) => comicTests.includes(mode) || comicTouchTests.includes(mode)), '自定义页图尺寸仅适用于 comic-test、comic-touch 或其中的单项场景');
  assert(['1050x1500', '2800x4000', '3500x5000'].includes(pageSize), '页图尺寸可选 1050x1500、2800x4000、3500x5000');
}
const firstWait = testDelay('QY_BENCH_FIRST_WAIT_MS');
const burstWait = process.env.QY_BENCH_BURST_MS === undefined ? undefined : Number(process.env.QY_BENCH_BURST_MS);
if (burstWait !== undefined) {
  assert(selected === 'rapid-burst', 'QY_BENCH_BURST_MS 仅适用于 rapid-burst');
  assert(Number.isInteger(burstWait) && burstWait >= 0 && burstWait <= 1000, '连按间隔应为 0 到 1000 毫秒的整数');
}
const listWait = process.env.QY_BENCH_LIST_WAIT_MS === undefined ? undefined : Number(process.env.QY_BENCH_LIST_WAIT_MS);
if (listWait !== undefined) {
  assert(modes.every((mode) => swipeTests.includes(mode) || entryTests.includes(mode) || ['rapid-dynamic-touch', 'rapid-long-touch', 'rapid-cold-touch'].includes(mode)),
    'QY_BENCH_LIST_WAIT_MS 仅适用于短剧连切和触摸场景');
  assert(Number.isInteger(listWait) && listWait >= 0 && listWait <= 2000, '列表停留时间应为 0 到 2000 毫秒的整数');
}
const origin = 'http://localhost:8201';
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png',
  '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t',
};
const scratch = mkdtempSync(join(tmpdir(), 'qingyu-bench-'));
const responseHeaders = { 'access-control-allow-origin': '*' };

function episodeUrl(source, mode, item, n) {
  if (mode === 'dynamic-hls') return 'https://huangguoai.com/__huangguo_playback__/' + (100000 + item) + '/' + n + '.m3u8';
  if (mode === 'dynamic-mp4') return 'https://hongguoduanju.com/__fanqie_series__/' + (100000 + item) + '/' + n + '.mp4';
  return 'https://cdn.example.com/' + source + '/' + item + '/' + (n - 1) + '/index.m3u8';
}

function catalog(source, mode, page, episodeCount) {
  const episodes = episodeCount ?? (mode === 'drama' || dynamic.includes(mode) ? 2 : mode === 'rolling' ? 1 : 30);
  return Array.from({ length: 30 }, (_, i) => (page - 1) * 30 + i).map((i) => ({
    vod_id: String(i + 1), vod_name: source + '测试片' + (i + 1), type_id: '1', type_name: '国产剧',
    vod_year: '2026', vod_remarks: '全' + episodes + '集', vod_play_from: 'm3u8',
    vod_play_url: Array.from({ length: episodes }, (_, j) =>
      '第' + (j + 1) + '集$' + episodeUrl(source, mode, i, j + 1)
    ).join('#'),
  }));
}

function livePlaylist(startedAt) {
  // 每 2 秒推进一个分片。测试时长内无需回绕时间戳。
  const sequence = Math.min(6, Math.floor((performance.now() - startedAt) / 2000));
  return [
    '#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', '#EXT-X-MEDIA-SEQUENCE:' + sequence,
    ...Array.from({ length: 6 }, (_, n) => '#EXTINF:2.000000,\nindex' + (sequence + n) + '.ts'),
  ].join('\n') + '\n';
}

// 仅模拟桌面桥接的耗时和响应结构。返回值全部来自本地合成数据。
async function installDesktopFixture(page, requests, rapid) {
  await page.exposeFunction('fixtureInvoke', async (command, args) => {
    if (command === 'fqapi_init') return true;
    if (command === 'fqapi_materialize_mp4') {
      requests.push('file:' + args.itemId);
      await delay(165);
      return '/test/' + args.itemId + '.mp4';
    }
    if (command !== 'fqapi_dispatch_json') return null;
    const id = Number(args.path.split('/').pop());
    const list = args.path.includes('/manga/videos/');
    requests.push((list ? 'series:' : 'resolve:') + id);
    await delay(list ? 140 : 125);
    const body = list
      ? { data: { item_data_list: Array.from({length: rapid ? 9 : 2}, (_, i) => i + 1).map((ep) => ({ item_id: String(id * 10 + ep) })) } }
      : { video_url: '/src/' + id + '.mp4' };
    return JSON.stringify({ status: 200, body: JSON.stringify(body) });
  });
  await page.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {
      invoke: (...args) => window.fixtureInvoke(...args),
      transformCallback: () => 1,
      unregisterCallback: () => {},
    };
  });
}

async function serveMp4(route, url, requests) {
  const id = url.searchParams.get('path')?.match(/^\/test\/(\d+)\.mp4$/)?.[1];
  if (!id) return route.abort();
  const bytes = readFileSync(join(scratch, 'test.mp4'));
  const range = route.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = range ? Number(range[1]) : 0;
  const end = Math.min(bytes.length - 1, range?.[2] ? Number(range[2]) : Infinity);
  if (start > end) return route.fulfill({ status: 416 });
  requests.push('media:' + id + ':' + start + '-' + end);
  await delay(130);
  const headers = {
    ...responseHeaders, 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), 'content-type': 'video/mp4',
  };
  if (range) headers['content-range'] = 'bytes ' + start + '-' + end + '/' + bytes.length;
  return route.fulfill({ status: range ? 206 : 200, headers, body: bytes.subarray(start, end + 1) });
}

async function serve(route, mode, requests, root, stream) {
  const url = new URL(route.request().url());
  if (url.origin === stream.network?.origin && url.pathname.endsWith('.ts')) return route.continue();
  if (mode === 'dynamic-mp4' && url.hostname === 'qingyu-media.localhost') return serveMp4(route, url, requests);
  if (mode === 'dynamic-mp4' && url.hostname === 'qingyu-proxy.localhost' && url.pathname === '/__dev_opds_proxy') {
    const upstream = new URL(url.searchParams.get('url'));
    if (upstream.hostname !== 'd.example.com') return route.abort();
    url.href = upstream.href;
  }
  if (mode === 'dynamic-hls' && url.hostname === 'huangguoai.com') {
    const match = url.pathname.match(/^\/api\/videos\/(\d+)\/episodes\/(\d+)\/playback$/);
    if (!match) return route.abort();
    const path = '/d/' + (Number(match[1]) - 100000) + '/' + (Number(match[2]) - 1) + '/index.m3u8';
    requests.push('resolve:' + path);
    await delay(140);
    return route.fulfill({ headers: responseHeaders, json: { data: { streams: { main: 'https://cdn.example.com' + path } } } });
  }
  if (url.origin === origin || url.origin === stream.network?.origin) {
    const rel = url.pathname.match(/\.[a-z0-9]+$/i) ? decodeURIComponent(url.pathname) : '/index.html';
    const file = resolve(root, '.' + rel);
    if (!file.startsWith(root + sep)) return route.abort();
    const body = readFileSync(file);
    if (mode === 'routes' && extname(file) === '.js') {
      const chunk = basename(file).split('-')[0];
      requests.push(chunk);
      // 仅为页面跳转场景模拟脚本传输。迟到的书架模块不能覆盖最后点选的标签。
      await delay(chunk === 'knowledge' ? 600 : 75 + Math.round(body.length / 5200));
    }
    return route.fulfill({ body, contentType: mime[extname(file)] || 'application/octet-stream' });
  }
  if (reading.includes(mode) && /^[ab]\.example\.com$/.test(url.hostname)) {
    const key = url.hostname[0];
    const path = url.pathname;
    requests.push(key + path);
    const headers = responseHeaders;
    const extra = path === '/covers.json' || path === '/opds/more';
    // 明确扣住补充分组，直到详情和两次切源结束。机器繁忙时也不能靠时间差误判。
    if (extra) await stream.readingGate.promise;
    await delay(extra ? 65 : 125);
    if (extra) requests.push(key + '-complete');
    if (mode === 'opds') {
      const metadata = { title: '目录' + key, modified: '2026-01-01T00:00:00Z' };
      if (path === '/opds' || path === '/opds/') {
        // B 刻意让最慢的分类排在第一位。
        const navigation = (key === 'a' ? ['first', 'more'] : ['more', 'first']).map((name) => ({
          title: '分类', href: '/opds/' + name, type: 'application/opds+json',
        }));
        return route.fulfill({ headers, json: { metadata, navigation } });
      }
      const publications = Array.from({ length: 30 }, (_, i) => {
        const id = key + (i + (extra ? 31 : 1));
        return {
          metadata: { title: key + '样书' + id.slice(1), identifier: 'urn:example:' + id, author: [{ name: '作者' }] },
          links: [{ href: '/' + id + '.md', type: 'text/plain', rel: 'http://opds-spec.org/acquisition' }],
        };
      });
      return route.fulfill({ headers, json: { metadata, publications } });
    }
    const common = { schemaVersion: 1, updatedAt: '2026-01-01', basePath: './' };
    if (extra) return route.fulfill({ headers, json: { ...common, covers: {} } });
    const format = mode === 'comic' ? 'cbz' : 'md';
    const books = Array.from({ length: 300 }, (_, i) => ({
      id: key + '-' + i, code: String(i + 1), title: key + '样书' + (i + 1), author: '作者', year: 2026,
      categoryId: 'cat', dimension: 'empathy', format, path: i + '.' + format, sizeBytes: 105, description: '内容简介',
    }));
    return route.fulfill({ headers, json: {
      ...common, books, sourceName: '测试源' + key, coversIndexPath: 'covers.json',
      categories: [{ id: 'cat', label: '分类', dimension: 'empathy' }],
    } });
  }
  if (mode === 'live' && url.href === 'https://a.example.com/live.m3u') {
    requests.push(url.pathname);
    const body = '#EXTM3U\n' + Array.from({ length: 15_000 }, (_, i) =>
      '#EXTINF:-1 tvg-id="tv' + i + '" group-title="综合' + (i % 10) + '",a测试片' + (i + 1) +
      '\nhttps://cdn.example.com/a/' + i + '/0/index.m3u8'
    ).join('\n');
    await delay(125);
    return route.fulfill({ body, headers: responseHeaders, contentType: 'audio/x-mpegurl' });
  }
  if (url.hostname === 'cdn.example.com' && /^\/[a-d]\/\d+\/\d+\/index(?:\.m3u8|\d+\.ts)$/.test(url.pathname)) {
    requests.push(url.pathname);
    if (stream.network) {
      assert(url.pathname.endsWith('index.m3u8'));
      await delay(65);
      return route.fulfill({ body: stream.network.playlist(url.pathname), headers: responseHeaders, contentType: mime['.m3u8'] });
    }
    if (streams.includes(mode) && url.pathname.endsWith('index.m3u8')) {
      stream.startedAt ??= performance.now();
      await delay(65);
      return route.fulfill({ body: livePlaylist(stream.startedAt), headers: responseHeaders, contentType: mime['.m3u8'] });
    }
    const gate = stream.gates?.get(url.pathname);
    if (gate) await gate.promise;
    const liveDelay = url.pathname.endsWith('index6.ts') ? 900 : 125;
    const segmentDelay = stream.slowSegment && url.pathname.endsWith('/index1.ts') ? 410 : networkDelay ?? 65;
    if (stream.buffer && url.pathname.endsWith('.ts')) {
      // 只计当前集，下一集预热不能计入并发量。不同请求各自延迟，不模拟共享带宽上限。
      const { segmentMs, thirdSegmentMs } = stream.buffer;
      const currentEpisode = url.pathname.startsWith('/a/0/0/');
      if (currentEpisode) stream.maxConcurrent = Math.max(stream.maxConcurrent, ++stream.active);
      await delay(thirdSegmentMs && url.pathname.endsWith('/index2.ts') ? thirdSegmentMs : segmentMs);
      if (currentEpisode) stream.active--;
    } else {
      await delay(stream.shared ? stream.latency : streams.includes(mode) ? liveDelay : segmentDelay);
    }
    if (stream.shared && url.pathname.endsWith('.ts')) {
      // 共享单通道，传输同一时段只能服务一个分片，预取和播放消耗相同的资源。
      stream.tail = (stream.tail ?? Promise.resolve()).then(() => delay(stream.transfer));
      await stream.tail;
    }
    return route.fulfill({
      path: join(scratch, url.pathname.split('/').pop()), headers: responseHeaders, contentType: mime[extname(url.pathname)],
    });
  }
  if (/^[a-d]\.example\.com$/.test(url.hostname) && url.pathname === '/api.php/provide/vod') {
    const key = url.hostname[0];
    const categories = url.searchParams.get('ac') === 'list';
    const groups = ['国产剧', '电影', '动漫', '综艺'].map((type_name, n) => ({ type_id: String(n + 1), type_name }));
    const page = Number(url.searchParams.get('pg') || 1);
    if (mode === 'catalog' || mode === 'source') requests.push(key + (categories ? '-categories' : '-page-' + page));
    if (mode === 'shelf' && url.searchParams.has('wd')) requests.push('search');
    const json = categories ? { code: 1, class: groups } : {
      code: 1, page, pagecount: mode === 'catalog' ? 10 : 1, list: catalog(key, mode, page, stream.episodeCount),
    };
    if (stream.alternate && json.list && key === 'd') {
      const item = json.list[2];
      item.vod_play_from += '$$$backup';
      item.vod_play_url += '$$$' + Array.from({ length: stream.episodeCount }, (_, j) =>
        '第' + (j + 1) + '集$' + episodeUrl(key, mode, 12, j + 1)
      ).join('#');
    }
    const slow = mode === 'shelf' || (mode === 'catalog' && (categories || key === 'b'));
    await delay(slow ? 1800 : categories ? 60 : 125);
    return route.fulfill({ headers: responseHeaders, json });
  }
  return route.abort();
}

function seedBrowser(mode) {
  const now = new Date().toISOString();
  const sources = ['a', 'b', 'c', 'd'].map((id) => ({
    id, name: '测试源' + id, enabled: true, catalogUrl: 'https://' + id + '.example.com/api.php/provide/vod',
    mediaKind: id === 'd' ? 'drama' : 'video', authType: 'none', createdAt: now, updatedAt: now,
  }));
  if (mode === 'live') {
    sources.splice(1);
    sources[0].catalogUrl = 'https://a.example.com/live.m3u';
  }
  const isReading = ['book', 'comic', 'opds'].includes(mode);
  const channel = mode === 'opds' ? 'book' : isReading || mode === 'drama' ? mode : 'video';
  if (isReading) {
    sources.splice(2);
    for (const source of sources) {
      source.mediaKind = channel;
      source.catalogUrl = 'https://' + source.id + '.example.com/' + (mode === 'opds' ? 'opds' : 'catalog.json');
    }
  }
  localStorage.setItem('lumitalk.v31.book_sources', JSON.stringify(sources));
  localStorage.setItem('lumitalk.store.sourceSelection.v1', JSON.stringify({
    activeChannel: channel, sourceIdByChannel: { video: 'a', drama: 'd', book: 'a', comic: 'a' }, bookBrowseAllSources: false,
  }));
  if (mode === 'shelf') {
    const episode = { id: 'one', title: '第1集', url: 'https://cdn.example.com/a/1/0/index.m3u8', contentType: 'hls' };
    localStorage.setItem('lumitalk.media.favorites.v1', JSON.stringify([
      { sourceId: 'a', videoId: '1', kind: 'video', title: 'a测试片1', updatedAt: 2 },
      { sourceId: 'a', videoId: '2', kind: 'video', title: 'a测试片2', updatedAt: 1,
        videoSnapshot: { id: '2', title: 'a测试片2', lines: [{ id: 'a', label: '线路', episodes: [episode] }] } },
    ]));
  }
  const state = window.bench = { actions: [], labels: [], played: [], mounted: [], painted: [], loading: [], metadata: [] };
  if (mode === 'source') {
    window.addEventListener('pointerdown', () => { state.down = performance.now(); }, true);
    window.addEventListener('pointerup', () => { state.up = performance.now(); }, true);
  }
  // 应用在 window 的捕获阶段处理快捷键。要先于它计时，避免漏掉同步切换和挂载耗时。
  for (const type of ['click', 'keydown']) {
    window.addEventListener(type, () => state.actions.push(performance.now()), true);
  }
  // 进度条可能先于画面到达跳转位置，取目标时间附近首个实际提交的帧。
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight') return;
    const player = document.querySelector('video');
    if (!player) return;
    const nextFrame = (_, metadata) => {
      if (metadata.mediaTime >= 9) state.seekPainted = performance.now();
      else if (player.isConnected) player.requestVideoFrameCallback(nextFrame);
    };
    player.requestVideoFrameCallback(nextFrame);
  }, true);
  const players = new WeakMap();
  document.addEventListener('playing', ({ target }) => {
    if (players.has(target)) state.played[players.get(target)] ??= performance.now();
    if (state.waitStart) {
      state.waitMs = (state.waitMs || 0) + performance.now() - state.waitStart;
      state.waitStart = 0;
    }
  }, true);
  document.addEventListener('waiting', ({ target }) => {
    if (mode.startsWith('buffer-') && (players.get(target) !== 0 || !state.painted[0])) return;
    if (state.played[0] && !state.waitStart) {
      state.waitStart = performance.now();
      state.stalls = (state.stalls || 0) + 1;
      if (mode.startsWith('buffer-')) (state.stallPositions ??= []).push(Math.round(target.currentTime * 1000));
    }
  }, true);
  new MutationObserver(() => {
    const text = document.body?.textContent || '';
    if (isReading) {
      if (!state.list && text.includes('a样书')) state.list = performance.now();
      if (!state.detail && document.querySelector('[aria-label="关闭弹窗"]')) state.detail = performance.now();
      if (!state.listB && text.includes('b样书')) state.listB = performance.now();
      if (state.listB && !state.backList && text.includes('a样书') && !text.includes('b样书')) state.backList = performance.now();
      return;
    }
    if (!state.list && text.includes('测试片1')) state.list = performance.now();
    if (mode === 'routes' && !state.home && text.includes('语音对话') && text.includes('情景对话')) {
      state.home = performance.now();
    }
    if (!state.listB && text.includes('b测试片1')) state.listB = performance.now();
    const video = document.querySelector('video');
    if (!video || players.has(video)) return;
    const i = state.mounted.push(performance.now()) - 1;
    players.set(video, i);
    state.labels[i] = video.getAttribute('aria-label');
    video.addEventListener('loadstart', () => { state.loading[i] = performance.now(); }, { once: true });
    video.addEventListener('loadedmetadata', () => { state.metadata[i] = performance.now(); }, { once: true });
    video.requestVideoFrameCallback(() => {
      state.painted[i] = performance.now();
      if (i === 0) state.firstPosition = video.currentTime;
    });
  }).observe(document, { childList: true, subtree: true });
}

async function checkCatalog(page, requests) {
  // 反复滚到底部。停在同一位置不会触发新事件，可复现对不同页共用限流计时器的漏载。
  const start = await page.evaluate(() => performance.now());
  let count = 0;
  for (let i = 0; i < 36 && count < 300; i++) {
    count = await page.evaluate(() => {
      const container = [...document.querySelectorAll('div')].filter((node) =>
        node.scrollHeight > node.clientHeight + 180 && node.clientHeight > 100 &&
        /scroll|auto/.test(getComputedStyle(node).overflowY)
      ).sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (!container) throw new Error('未找到片单滚动容器');
      container.scrollTop = container.scrollHeight;
      const ids = [...document.querySelectorAll('[aria-label]')].map((node) =>
        node.ariaLabel?.match(/a测试片(\d+)/)?.[1]).filter(Boolean).map(Number);
      return new Set(ids.filter((id) => id >= 1 && id <= 300)).size;
    });
    if (count < 300) await delay(280);
  }
  assert.equal(count, 300, '翻页停住或影片丢失');
  const end = await page.evaluate(() => performance.now());
  const switchTo = async (key) => {
    await page.getByLabel(/切换片源，当前/).click();
    await page.getByText('测试源' + key, { exact: true }).first().click();
  };
  await switchTo('b');
  await delay(150);
  await switchTo('c');
  const title = (source) => page.getByText(source + '测试片1', { exact: true }).first();
  await title('c').waitFor();
  await delay(1850);
  assert.equal(await title('b').count(), 0, '迟到的旧源覆盖了当前页');
  assert(await title('c').isVisible());
  await switchTo('a');
  await title('a').waitFor();
  const list = await page.evaluate(() => window.bench.list);
  assert.deepEqual(requests.filter((r) => r.startsWith('a-page-')),
    Array.from({ length: 10 }, (_, i) => 'a-page-' + (i + 1)), '同一页被重复加载');
  assert(requests.includes('b-page-1') && requests.includes('c-page-1'), '未触发快速切源场景');
  return { ms: { list: Math.round(list), scroll: Math.round(end - start) }, count, requests };
}

async function checkSourcePress(page, requests, touchscreen) {
  const menu = page.getByLabel(/切换片源，当前/);
  const card = (key) => page.getByText('测试源' + key, { exact: true }).first();
  const title = (key) => page.getByText(key + '测试片1', { exact: true }).first();
  const connection = (saveData) => page.evaluate((limited) => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true, value: { saveData: limited, effectiveType: limited ? '2g' : '4g' },
    });
  }, saveData);
  // 分开发送触摸按下、拖动和抬起，以覆盖滑动取消。tap() 会直接确认。
  const session = touchscreen ? await page.context().newCDPSession(page) : null;
  let point;
  const aim = async (target) => {
    if (!session) return target.hover();
    await target.scrollIntoViewIfNeeded();
    await delay(210);
    const box = await target.boundingBox();
    assert(box, '触屏目标未显示');
    point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const touch = (type) => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [point],
  });
  const downOn = () => session ? touch('touchStart') : page.mouse.down();
  const release = () => session ? touch('touchEnd') : page.mouse.up();
  await connection(true);
  await menu.click();
  await aim(card('b'));
  await delay(780);
  const idleCategories = requests.filter((value) => /^[bc]-categories$/.test(value)).length;
  if (builds.length === 1) assert.equal(idleCategories, 0, '省流量模式停留时查询了其他源的分类');
  await connection(false);
  assert(!requests.includes('b-page-1'), '仅悬停就下载了片单');
  await downOn();
  await delay(100);
  const early = requests.includes('b-page-1');
  // 打开面板停留 600 毫秒后会独立查询分区，不能通过分类请求判断是否已切源。
  assert(await title('a').isVisible() && !await title('b').isVisible(), '松手前就切换了片单');
  await release();
  await title('b').waitFor();
  const { list, down, up, listB } = await page.evaluate(() => window.bench);
  assert(listB >= up && up > down, '点击确认前就切换了片单');
  assert.equal(requests.filter((value) => value === 'b-page-1').length, 1, '首页被请求多次');
  if (builds.length === 1) assert(early, '按下片源没有提前启动请求');

  await menu.click();
  await aim(card('c'));
  await downOn();
  await delay(60);
  if (session) {
    for (let i = 0; i < 6; i++) {
      point.y -= 19;
      await touch('touchMove');
      await delay(18);
    }
  } else {
    await page.mouse.move(2, 2, { steps: 4 });
  }
  await release();
  await delay(240);
  assert(await title('b').isVisible() && !await title('c').isVisible(), '滑走取消却切换了片单');
  const cancelled = requests.filter((value) => value === 'c-page-1').length;
  if (builds.length === 1) assert.equal(cancelled, 1, '没有覆盖已发起请求后滑走的情况');
  await connection(true);
  if (!await card('c').isVisible()) await menu.click();
  await aim(card('c'));
  await downOn();
  await delay(110);
  assert.equal(requests.filter((value) => value === 'c-page-1').length, cancelled, '省流量时预取了片单');
  await release();
  await title('c').waitFor();
  assert.equal(requests.filter((value) => value === 'c-page-1').length, cancelled + 1, '重用了被取消的首页');
  return { ms: { list: Math.round(list), pressToList: Math.round(listB - down), releaseToList: Math.round(listB - up) },
    idleCategories, early, cancelled, requests };
}

async function checkReading(page, requests, mode, gate) {
  const first = page.getByLabel(/^查看精选 a样书\d+ 详情$/).first();
  await first.click();
  const close = page.getByLabel('关闭弹窗', { exact: true });
  await close.waitFor();
  assert(!requests.includes('a-complete'), '打开详情被补充分组或封面索引阻塞');
  // RN Web 在挂载内容后才为最上层对话框注册 Escape，先确认键盘焦点归属。
  if (mode === 'comic') {
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
  } else {
    await close.click();
  }
  await close.waitFor({ state: 'hidden' });
  const menu = page.getByLabel(/切换[书漫]源，当前/);
  const switchTo = async (key) => {
    await menu.click();
    await page.getByText('测试源' + key, { exact: true }).first().click();
    await page.getByLabel(new RegExp('^查看精选 ' + key + '样书')).first().waitFor();
  };
  await switchTo('b');
  assert(!requests.includes('b-complete'), '切换书源时等待了非首屏内容');
  await delay(200);
  await switchTo('a');
  gate.resolve();
  for (let i = 0; i < 100 && (!requests.includes('a-complete') || !requests.includes('b-complete')); i++) await delay(50);
  assert(await first.isVisible());
  for (const id of ['a', 'b']) {
    assert.equal(requests.filter((key) => key === id + (mode === 'opds' ? '/opds' : '/catalog.json')).length, 1);
    assert(requests.includes(id + '-complete'));
  }
  const { list, listB, detail, actions, backList } = await page.evaluate(() => window.bench);
  const ms = {
    list, detail: detail - actions[0], switchTotal: listB - actions.at(-4),
    switchList: listB - actions.at(-3), backList: backList - actions.at(-1),
  };
  assert(Object.values(ms).every((t) => Number.isFinite(t) && t >= 0), '缺失目录交互事件');
  return { ms: Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v)])), requests };
}

async function checkRoutes(page, requests) {
  const tab = (name) => page.getByRole('tab', { name: new RegExp('^' + name + '，') }).first();
  const isSelected = (name) => page.waitForFunction((label) =>
    document.querySelector('[role="tab"][aria-selected="true"]')?.ariaLabel?.startsWith(label + '，'), name);
  await page.waitForFunction(() => window.bench.list);
  const requestedHomeChunkAtEntry = requests.includes('speak');
  await tab('对话').tap();
  await page.waitForFunction(() => window.bench.home);
  const { list, home, actions } = await page.evaluate(() => window.bench);
  await tab('书架').tap();
  await tab('我的').tap();
  await isSelected('我的');
  await delay(680);
  assert.equal(await tab('我的').getAttribute('aria-selected'), 'true', '延迟的页面覆盖了最后选择');
  assert(requests.includes('knowledge') && requests.includes('care'), '未触发连续点击');
  await tab('书城').tap();
  await isSelected('书城');
  await page.getByText('a测试片1', { exact: true }).first().waitFor();
  await page.goto(origin + '/speak');
  await page.waitForFunction(() => window.bench.home);
  const alias = await page.evaluate(() => window.bench.home);
  await page.goto(origin + '/');
  await page.waitForFunction(() => window.bench.home);
  const direct = await page.evaluate(() => window.bench.home);
  const ms = { list, tapHome: home - actions[0], alias, direct };
  assert(Object.values(ms).every((t) => Number.isFinite(t) && t >= 0), '缺失路由事件');
  return { ms: Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, Math.round(v)])), requestedHomeChunkAtEntry };
}

async function checkBuffering(page, requests, stream) {
  // 只统计首帧后的等待，采样时仍未结束的也计入。共享带宽的长片观察 9 秒。
  const result = await page.locator('video').evaluate(async (video, { switchMs, duration }) => {
    const waitUntil = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, window.bench.painted[0] + ms - performance.now())));
    if (switchMs) {
      await waitUntil(switchMs);
      if (video.playbackRate !== 1) throw new Error('未以常速起播');
      video.playbackRate = 3;
    }
    await waitUntil(duration);
    const { painted, actions, firstPosition, stalls, waitMs, waitStart } = window.bench;
    const now = performance.now();
    const position = video.currentTime;
    const ranges = video.buffered;
    let ahead = 0;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= position && ranges.end(i) > position) ahead = ranges.end(i) - position;
    }
    return {
      ms: {
        frame: Math.round(painted[0] - actions[0]), elapsed: Math.round(now - painted[0]),
        waiting: Math.round((waitMs || 0) + (waitStart ? now - waitStart : 0)),
        advanced: Math.round((position - firstPosition) * 1000), ahead: Math.round(ahead * 1000),
      },
      stalls: stalls || 0, stallPositions: window.bench.stallPositions ?? [], rate: video.playbackRate, paused: video.paused,
    };
  }, { switchMs: stream.buffer.switchMs, duration: stream.network ? 9000 : 6500 });
  assert.equal(result.rate, stream.buffer.switchMs ? 3 : stream.buffer.rate, '未按目标倍速播放');
  assert(!result.paused && result.ms.advanced > 2000, '视频未连续推进 ' + JSON.stringify(result));
  const segments = requests.filter((path) => path.startsWith('/a/0/0/') && path.endsWith('.ts'));
  assert(segments.includes('/a/0/0/index2.ts'), '没有请求第三个分片');
  return {
    ...result, ...stream.network?.stats, maxConcurrent: stream.maxConcurrent, segments: segments.length,
    repeated: segments.filter((path, index) => segments.indexOf(path) < index),
  };
}

// 长视频确认实际写入了连续缓冲，变速不重载。跳到未缓冲处时应放弃旧下载方向。
async function checkBufferSwitch(page, requests) {
  const video = page.locator('video');
  const waitAhead = (seconds) => page.waitForFunction(target => {
    const { buffered, currentTime } = document.querySelector('video');
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime && buffered.end(i) >= currentTime + target) return true;
    }
    return false;
  }, seconds);
  await waitAhead(118);
  const normal = await video.evaluate(v => {
    const ahead = v.buffered.end(0) - v.currentTime;
    v.playbackRate = 3;
    return ahead;
  });
  await waitAhead(350);
  const fast = await video.evaluate(v => {
    const ahead = v.buffered.end(0) - v.currentTime;
    v.currentTime = 530;
    return ahead;
  });
  await page.waitForFunction(() => {
    const video = document.querySelector('video');
    return !video.seeking && !video.paused && video.playbackRate === 3 && video.currentTime > 532;
  });
  const segments = requests.filter(path => path.startsWith('/a/0/0/') && path.endsWith('.ts'));
  assert(segments.includes('/a/0/0/index265.ts'), '跳转没有命中目标位置');
  assert.equal(segments.length, new Set(segments).size, '倍速或跳转导致重复请求');
  assert.equal(requests.filter(path => path === '/a/0/0/index.m3u8').length, 1);
  return { ms: { normalAhead: Math.round(normal * 1000), fastAhead: Math.round(fast * 1000) } };
}

async function measure(browser, scenario, root) {
  const rapid = swipeTests.includes(scenario) || dramaGuards.includes(scenario);
  const touchscreen = scenario.endsWith('-touch');
  const mode = scenario === 'source-touch' ? 'source'
    : scenario === 'rapid-mp4' ? 'dynamic-mp4'
    : scenario === 'handoff' || scenario === 'rapid-hls' || dramaGuards.includes(scenario) ? 'dynamic-hls'
      : rapid ? 'drama' : scenario;
  const page = await browser.newPage({
    viewport: touchscreen ? { width: 393, height: 853 } : { width: 1240, height: 860 },
    locale: 'zh-CN', hasTouch: touchscreen || mode === 'routes', isMobile: touchscreen, serviceWorkers: 'block',
  });
  // 本地合成的资源没有真实网络带宽，不能让浏览器从机器当前负载推测为 2G/3G。
  if (scenario === 'handoff' || mode.startsWith('buffer-') || rapid || [...comicTests, ...readerGuards].includes(mode)) await page.addInitScript((saver) => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true, value: Object.assign(new EventTarget(), { effectiveType: saver ? '3g' : '4g', saveData: saver }),
    });
  }, scenario === 'drama-saver');
  const buffer = buffering[mode] ?? networkCases[mode];
  if (buffer) await page.addInitScript((playbackRate) => {
    localStorage.setItem('lumitalk.video.watchHistory.v1', JSON.stringify([{
      sourceId: 'a', videoId: '1', title: 'a测试片1', positionSec: 0, playbackRate,
    }]));
  }, buffer.rate);
  const requests = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // 让用户在清单或小分片下载途中切换，验证旧页面退出时新播放器会接管同一次请求。
  const handoff = scenario === 'handoff' ? ['/d/0/1/index.m3u8', '/d/1/0/index0.ts'] : null;
  const gates = handoff && new Map(handoff.map((path) => [path, Promise.withResolvers()]));
  const readingGate = reading.includes(mode) ? Promise.withResolvers() : null;
  const episodeCount = scenario === 'rapid-long-touch' ? 25 : rapid ? 9 : undefined;
  const constrained = queueTests.includes(scenario);
  const stream = {
    buffer, active: 0, maxConcurrent: 0,
    gates, episodeCount, readingGate, alternate: scenario === 'drama-line-touch', slowSegment: scenario === 'rapid-slow-segment',
    shared: scenario === 'drama-shared' || constrained, latency: constrained ? 400 : 185,
    transfer: scenario === 'drama-queue-stay' ? 1050 : 565,
  };
  // 首卡在点击前就可能开始预热。已经到达并被 gate 拦住的请求无需再等第二次。
  const waitRequest = (index) => {
    if (!handoff) return null;
    const path = handoff[index];
    if (requests.includes(path)) return Promise.resolve();
    return page.waitForRequest(req => new URL(req.url()).pathname === path);
  };
  await page.route('**/*', (route) => serve(route, mode, requests, root, stream).catch(() => route.abort().catch(() => {})));
  if (mode === 'dynamic-mp4') await installDesktopFixture(page, requests, rapid);
  if (![...comicTests, ...readerGuards].includes(mode)) await page.addInitScript(seedBrowser, dynamic.includes(mode) ? 'drama' : mode);
  page.setDefaultTimeout(10_000);
  const waitFrame = (i) => page.waitForFunction((index) =>
    window.bench.played[index] && window.bench.painted[index], i);
  try {
    if (networkCases[mode]) stream.network = await startSharedHls(scratch, stream, requests);
    if ([...comicTests, ...readerGuards].includes(mode)) {
      const row = await checkComicSession(page, origin, mode, scratch, requests, root !== current.root, networkDelay, firstWait);
      assert.deepEqual(errors, []);
      return row;
    }
    if (mode === 'shelf') {
      await page.goto(origin + '/knowledge?tab=shelf');
      const favorite = (n) => page.getByLabel('开始看《a测试片' + n + '》', { exact: true }).first();
      await favorite(1).waitFor();
      await delay(350);
      const pending = page.waitForRequest((request) => new URL(request.url()).searchParams.has('wd'));
      await favorite(1).click();
      await pending;
      await favorite(2).click();
      await waitFrame(0);
      await delay(2000);
      const { list, actions, painted, mounted } = await page.evaluate(() => window.bench);
      const ms = { list: Math.round(list), frame: Math.round(painted[0] - actions[1]), mount: Math.round(mounted[0] - actions[1]) };
      assert(requests.includes('/a/1/0/index0.ts'));
      assert(mounted.length === 1 && !requests.some((path) => path.startsWith('/a/0/')),
        '慢查询覆盖了后选的收藏 ' + JSON.stringify({ ms, requests }));
      assert.deepEqual(errors, []);
      return { ms };
    }
    // 分片与页面同源，浏览器无需访问其他本地网络地址。
    await page.goto((stream.network?.origin ?? origin) + '/store');
    if (mode === 'routes') {
      const result = await checkRoutes(page, requests);
      assert.deepEqual(errors, []);
      return result;
    }
    if (reading.includes(mode)) {
      const result = await checkReading(page, requests, mode, readingGate);
      assert.deepEqual(errors, []);
      return result;
    }
    const first = page.getByText((mode === 'drama' || dynamic.includes(mode) ? 'd' : 'a') + '测试片1', { exact: true }).first();
    const fixedClick = listWait !== undefined || entryTests.includes(scenario) || constrained;
    if (fixedClick) {
      // 从页面实际插入片名开始，而非从 Playwright 轮询到可见元素时开始。
      await page.waitForFunction((ms) => window.bench.list && performance.now() - window.bench.list >= ms, listWait ?? (constrained ? 320 : 0));
    } else {
      await first.waitFor();
      await delay(320);
    }
    if (mode === 'catalog' || mode === 'source') {
      const result = mode === 'catalog'
        ? await checkCatalog(page, requests) : await checkSourcePress(page, requests, touchscreen);
      assert.deepEqual(errors, []);
      return result;
    }
    if (rapid) {
      const row = await checkRapidSwipe(page, scenario, requests, root !== current.root, networkDelay, firstWait, burstWait, fixedClick);
      assert.deepEqual(errors, []);
      return row;
    }
    // 短剧可以同时准备下一集和下一部，先订阅两个请求，以实际切换作为放行信号。
    const requestingNextEpisode = waitRequest(0);
    const requestingNextShow = waitRequest(1);
    requestingNextShow?.catch(() => {});
    await first.click();
    await waitFrame(0);
    if (mode === 'buffer-switch') {
      const result = await checkBufferSwitch(page, requests);
      assert.deepEqual(errors, []);
      return result;
    }
    if (stream.buffer) {
      const result = await checkBuffering(page, requests, stream);
      assert.deepEqual(errors, []);
      return result;
    }
    if (streams.includes(mode)) {
      const start = await page.locator('video').evaluate((v) => v.currentTime);
      await delay(11_000);
      const result = await page.locator('video').evaluate((v) => {
        const { droppedVideoFrames, totalVideoFrames } = v.getVideoPlaybackQuality();
        const { list, painted, actions, waitMs, waitStart } = window.bench;
        return {
          ms: {
            list: Math.round(list), frame: Math.round(painted[0] - actions[0]),
            waiting: Math.round((waitMs || 0) + (waitStart ? performance.now() - waitStart : 0)),
          },
          totalVideoFrames, droppedVideoFrames, position: v.currentTime, paused: v.paused,
        };
      });
      const manifests = requests.filter((path) => path.endsWith('index.m3u8')).length;
      assert(!result.paused && result.position - start > 8,
        '直播未持续播放 ' + JSON.stringify({ start, ...result, requests }));
      assert(requests.some((path) => path.endsWith('index6.ts')), '未加载延迟分片');
      assert(manifests > 1, '没有更新媒体清单');
      if (mode === 'live') assert.equal(requests.filter((path) => path === '/live.m3u').length, 1);
      assert.deepEqual(errors, []);
      return { ...result, manifests };
    }
    if (requestingNextEpisode) await requestingNextEpisode;
    await delay(handoff ? 200 : 950);
    const atSwitch = requests.length;
    if (mode === 'video') {
      await page.getByLabel('播放 第2集', { exact: true }).click();
      await waitFrame(1);
      await delay(500);
      await page.getByLabel('返回影视频道').click();
      await page.getByLabel(/切换片源，当前/).click();
      await page.getByText('测试源b', { exact: true }).first().click();
      await page.getByText('b测试片1', { exact: true }).first().waitFor();
    } else {
      await page.keyboard.press('ArrowDown');
      if (handoff) gates.get(handoff[0]).resolve();
      await waitFrame(1);
      if (requestingNextShow) await requestingNextShow;
      await delay(handoff ? 200 : 1000);
      await page.keyboard.press('ArrowDown');
      if (handoff) gates.get(handoff[1]).resolve();
      await waitFrame(2);
      const playedNext = mode === 'dynamic-mp4'
        ? requests.some((key) => key.startsWith('media:1000011:'))
        : requests.includes('/d/1/0/index0.ts');
      assert(playedNext, '下一部首集没有加载');
      if (handoff && builds.length === 1) {
        for (const path of handoff) {
          assert.equal(requests.filter((url) => url === path).length, 1, '在途播放资源被重复请求 ' + path);
        }
      }
      if (dynamic.includes(mode) && builds.length === 1) {
        const api = requests.filter((key) => /^(resolve|series|file):/.test(key));
        assert.equal(api.length, new Set(api).size, '切集或切剧重复解析了同一播放地址');
        assert(!requests.some((key) => key.endsWith(':0-524287')), '本地媒体重复读取了文件头');
      }
      await delay(300);
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => {
        const player = document.querySelector('video');
        return window.bench.seekPainted && !player.paused && !player.seeking && player.currentTime >= 9 && player.readyState >= 2;
      });
      await page.keyboard.press('ArrowUp');
      await waitFrame(3);
    }
    assert.deepEqual(errors, []);
    const { list, listB, actions, mounted, loading, metadata, painted, played, seekPainted } =
      await page.evaluate(() => window.bench);
    // 保留每次操作的分段时间，方便定位偶发慢切集。提前准备的媒体可能在挂载前就收到事件。
    const trace = (i, action) => {
      assert(mounted[i] >= actions[action], '播放器挂载早于输入事件，请检查计时起点和事件顺序');
      const elapsed = (event) => Number.isFinite(event[i]) ? Math.round(event[i] - actions[action]) : null;
      return { mount: elapsed(mounted), loadStart: elapsed(loading), metadata: elapsed(metadata), frame: elapsed(painted) };
    };
    const times = {
      list, mount: mounted[0] - actions[0], playing: played[0] - actions[0],
      frame: painted[0] - actions[0], next: played[1] - actions[1], nextFrame: painted[1] - actions[1],
      ...(mode === 'video'
        ? { switchList: listB - actions.at(-1), switchTotal: listB - actions.at(-2) }
        : {
          nextShow: played[2] - actions[2], nextShowFrame: painted[2] - actions[2],
          seekFrame: seekPainted - actions[3], back: played[3] - actions[4], backFrame: painted[3] - actions[4],
        }),
    };
    assert(Object.values(times).every((ms) => Number.isFinite(ms) && ms >= 0), '缺失播放事件');
    return {
      ms: Object.fromEntries(Object.entries(times).map(([k, v]) => [k, Math.round(v)])),
      phases: {
        first: trace(0, 0), next: trace(1, 1),
        ...(mode === 'video' ? {} : { nextShow: trace(2, 2), back: trace(3, 4) }),
      },
      preloaded: requests.slice(0, atSwitch).some((path) => mode === 'dynamic-mp4'
        ? path === 'file:1000002' : path.includes('/0/1/index0.ts')),
      repeated: requests.filter((key, i) => requests.indexOf(key) < i),
    };
  } finally {
    stream.network?.close();
    readingGate?.resolve();
    gates?.forEach((gate) => gate.resolve());
    await page.close();
  }
}

let browser;
try {
  if (modes.some((mode) => [...comicTests, ...readerGuards].includes(mode))) execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${pageSize ?? '1050x1500'}:rate=15`, '-an',
    '-frames:v', '4', '-q:v', '3', 'page%d.jpg',
  ], { cwd: scratch, windowsHide: true });
  if (modes.includes('comic-mixed')) execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=700x2100:rate=1', '-an',
    '-frames:v', '1', '-q:v', '3', 'tall.jpg',
  ], { cwd: scratch, windowsHide: true });
  const sharedHls = modes.some(mode => networkCases[mode]);
  if (modes.some((mode) => !['catalog', 'source', 'source-touch', 'routes', ...reading, ...comicTests, ...readerGuards].includes(mode))) execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', selected === 'buffer-switch' ? 'testsrc2=size=192x108:rate=24' : sharedHls ? 'testsrc2=size=640x360:rate=24' : 'testsrc2=size=480x270:rate=24',
    '-t', selected === 'buffer-switch' ? '600' : sharedHls ? '40' : '24', '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '48', '-sc_threshold', '0',
    ...(sharedHls ? ['-b:v', '1200k', '-maxrate', '1200k', '-minrate', '1200k', '-bufsize', '1200k', '-x264-params', 'nal-hrd=cbr'] : []),
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod', 'index.m3u8',
  ], { cwd: scratch, windowsHide: true });
  if (modes.includes('dynamic-mp4') || modes.includes('rapid-mp4')) execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v', 'error', '-i', 'index.m3u8', '-c', 'copy', '-movflags', '+faststart', 'test.mp4',
  ], { cwd: scratch, windowsHide: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-background-networking'],
  });
  for (const mode of modes) {
    const samples = new Map(builds.map((build) => [build, []]));
    for (let n = 0; n < count; n++) {
      // 两份包交替顺序使用同一个浏览器，每轮仍是独立上下文，减少机器负载波动的偏差。
      for (const build of (n % 2 ? [...builds].reverse() : builds)) {
        const row = await measure(browser, mode, build.root);
        console.log(JSON.stringify({ mode, build: build.name, n, networkDelay, firstWait, listWait, burstWait, pageSize, ...row }));
        samples.get(build).push(row.ms);
      }
    }
    for (const [build, rows] of samples) {
      const median = {};
      for (const key of Object.keys(rows[0])) {
        const values = rows.map((row) => row[key]).sort((a, b) => a - b);
        if (values.some((n) => !Number.isFinite(n))) { median[key] = null; continue; }
        median[key] = (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2;
      }
      console.log(JSON.stringify({ mode, build: build.name, count, median }));
    }
  }
} finally {
  await browser?.close();
  if (dirname(resolve(scratch)) === resolve(tmpdir()) && basename(scratch).startsWith('qingyu-bench-')) {
    rmSync(scratch, { recursive: true, force: true });
  }
}
