/**
 * 用全新 Chrome 上下文、合成 HLS 和应用的真实书城入口验证画质菜单。
 * node scripts/benchmark-quality-switch.mjs dist [all|video-desktop|video-phone|video-landscape|drama-phone|drama-small|drama-desktop]
 * 可追加 --screenshots <目录> 保存截图，--sample-seconds 3 对低清档的原画、细节增强和动漫超分分别采样。
 * 依赖本机 Chrome、带 libx264 的 FFmpeg 和 playwright-core（可设 NODE_PATH）。
 * 仅验证客户端链路。短样片与模拟视口不能代表手机硬件、实际网络或长时间发热表现。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { screenshots: { type: 'string' }, 'sample-seconds': { type: 'string', default: '0' } },
});
const root = resolve(positionals[0] ?? 'dist');
const selected = positionals[1] ?? 'all';
const sampleSeconds = Number(values['sample-seconds']);
const scenarios = {
  'video-desktop': [1366, 900], 'video-phone': [390, 844], 'video-landscape': [844, 390],
  'drama-phone': [390, 844], 'drama-small': [320, 640], 'drama-desktop': [1920, 1080],
};
const cases = Object.keys(scenarios).filter(key => selected === 'all' || selected === key);
assert(cases.length && positionals.length <= 2, '可用场景为 all 或 ' + Object.keys(scenarios).join(', '));
assert(Number.isInteger(sampleSeconds) && sampleSeconds >= 0 && sampleSeconds <= 30, '采样秒数应在 0 至 30 之间');
assert(existsSync(join(root, 'index.html')), '请传入已经导出的 Web 目录');
const { chromium } = createRequire(import.meta.url)('playwright-core');
const origin = 'http://localhost:8201';
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png',
  '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.css': 'text/css', '.svg': 'image/svg+xml',
};
const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
const tempRoot = resolve(tmpdir());
const scratch = mkdtempSync(join(tempRoot, 'qingyu-quality-'));
const sizes = { video: [[640, 360], [1280, 720]], drama: [[360, 640], [720, 1280]] };

// 由浏览器使用系统字体绘制字幕，避免依赖 FFmpeg 的 drawtext 模块或特定字体文件路径。
async function fixtures(browser, channel) {
  const page = await browser.newPage();
  const playlist = ['#EXTM3U', '#EXT-X-VERSION:3'];
  try {
    for (const [index, [width, height]] of sizes[channel].entries()) {
      const image = await page.evaluate(([w, h]) => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#153445';
        ctx.fillRect(0, 0, w, h);
        ctx.lineWidth = Math.max(4, w / 60);
        ctx.strokeStyle = '#3dcca0';
        ctx.strokeRect(0, 0, w, h);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.font = Math.floor(w / 22.5) + 'px sans-serif';
        ctx.fillStyle = '#76ffd0';
        ctx.fillText(w + ' × ' + h, w / 2, h * 0.47);
        ctx.fillStyle = 'white';
        ctx.fillText('左边请保留这段完整的测试字幕直到画面最右边', w / 2, h * 0.72, w * 0.94);
        return canvas.toDataURL().split(',')[1];
      }, [width, height]);
      const id = channel + index;
      writeFileSync(join(scratch, id + '.png'), Buffer.from(image, 'base64'));
      execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-y', '-v', 'error', '-loop', '1', '-framerate', '24', '-i', id + '.png',
        '-t', String(32 + 3 * sampleSeconds), '-an', '-c:v', 'libx264', '-threads', '1',
        '-preset', 'veryfast', '-crf', '18', '-profile:v', 'main', '-level:v', '3.1',
        '-pix_fmt', 'yuv420p', '-g', '24', '-sc_threshold', '0',
        '-f', 'hls', '-hls_time', '1', '-hls_playlist_type', 'vod', id + '.m3u8',
      ], { cwd: scratch, windowsHide: true });
      playlist.push('#EXT-X-STREAM-INF:BANDWIDTH=' + (index ? 1500000 : 450000) +
        ',CODECS="avc1.4d401f",RESOLUTION=' + width + 'x' + height, id + '.m3u8');
    }
    return playlist.join('\n') + '\n';
  } finally {
    await page.close();
  }
}

function seed(channel) {
  const now = new Date().toISOString();
  const sources = ['a', 'd'].map(id => ({
    id, name: '测试源' + id, enabled: true, catalogUrl: 'https://' + id + '.example.com/api.php/provide/vod',
    mediaKind: id === 'd' ? 'drama' : 'video', authType: 'none', createdAt: now, updatedAt: now,
  }));
  localStorage.setItem('lumitalk.v31.book_sources', JSON.stringify(sources));
  localStorage.setItem('lumitalk.store.sourceSelection.v1', JSON.stringify({
    activeChannel: channel, sourceIdByChannel: { video: 'a', drama: 'd' }, bookBrowseAllSources: false,
  }));
  localStorage.setItem('lumitalk.video.enhance.v1', 'off');
}

async function serve(route, master) {
  const url = new URL(route.request().url());
  if (url.origin === origin) {
    const rel = url.pathname.match(/\.[a-z0-9]+$/i) ? decodeURIComponent(url.pathname) : '/index.html';
    const file = resolve(root, '.' + rel);
    if (!file.startsWith(root + sep) || !existsSync(file)) return route.abort();
    return route.fulfill({ body: readFileSync(file), contentType: mime[extname(file)] || 'application/octet-stream' });
  }
  if (/^[ad]\.example\.com$/.test(url.hostname) && url.pathname === '/api.php/provide/vod') {
    const id = url.hostname[0];
    const list = Array.from({ length: 10 }, (_, i) => ({
      vod_id: String(i + 1), vod_name: id + '测试片' + (i + 1), type_id: '1', type_name: '国产剧',
      vod_year: '2026', vod_remarks: '全2集', vod_play_from: 'm3u8',
      vod_play_url: [0, 1].map(n => '第' + (n + 1) + '集$https://cdn.example.com/' + id + '/' + i + '/' + n + '/index.m3u8').join('#'),
    }));
    const json = url.searchParams.get('ac') === 'list'
      ? { code: 1, class: [{ type_id: '1', type_name: '国产剧' }] } : { code: 1, page: 1, pagecount: 1, list };
    return route.fulfill({ headers, json });
  }
  if (url.hostname !== 'cdn.example.com') return route.abort();
  const name = basename(url.pathname);
  if (name === 'index.m3u8') return route.fulfill({ headers, body: master, contentType: mime['.m3u8'] });
  if (!/^(video|drama)[01](?:\.m3u8|\d+\.ts)$/.test(name)) return route.abort();
  const body = readFileSync(join(scratch, name));
  if (name.endsWith('.ts')) await delay(160);
  return route.fulfill({ headers, body, contentType: mime[extname(name)] });
}

// 每个模式都在同一低清档开始。记录实际画布、系统回退和计数器的差值，开关状态不能证明增强已生效。
async function sample(page, mode) {
  await delay(2300);
  const result = await page.evaluate(async seconds => {
    const video = document.querySelector('video');
    const before = video.getVideoPlaybackQuality();
    const start = video.currentTime;
    const outputs = {};
    for (let i = 0; i < seconds * 4; i++) {
      await new Promise(done => setTimeout(done, 250));
      const canvas = document.querySelector('canvas[data-video-detail]');
      const key = canvas && getComputedStyle(canvas).visibility === 'visible'
        ? [canvas.dataset.videoDetail, canvas.width, canvas.height].join(' ') : 'original';
      outputs[key] = (outputs[key] || 0) + 1;
    }
    const after = video.getVideoPlaybackQuality();
    return { outputs, playedSeconds: +(video.currentTime - start).toFixed(2),
      frames: after.totalVideoFrames - before.totalVideoFrames,
      dropped: after.droppedVideoFrames - before.droppedVideoFrames,
      source: [video.videoWidth, video.videoHeight] };
  }, sampleSeconds);
  assert(result.playedSeconds > 0 && result.frames > 0 && Math.min(...result.source) === 360,
    '采样过程中视频停播或切换了档位');
  if (mode === 'off') assert.deepEqual(Object.keys(result.outputs), ['original']);
  return { mode, ...result };
}

async function check(browser, key, master) {
  const [width, height] = scenarios[key];
  const channel = key.split('-')[0];
  const drama = channel === 'drama';
  const mobile = !key.endsWith('desktop');
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile,
    deviceScaleFactor: 1, serviceWorkers: 'block', locale: 'zh-CN' });
  const errors = [];
  const report = { key, width, height, samples: [] };
  const capture = suffix => values.screenshots && page.screenshot({ path: join(values.screenshots, key + '-' + suffix + '.png') });
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(12_000);
  await page.addInitScript(seed, channel);
  await page.route('**/*', route => serve(route, master));
  const byId = id => page.getByTestId(id).first();
  const click = locator => locator.click({ timeout: 5000 });
  const panel = byId('video-quality-panel');
  async function waitForSize([w, h]) {
    await page.waitForFunction(([w, h]) => {
      const el = document.querySelector('video');
      return el?.videoWidth === w && el.videoHeight === h && !el.paused && el.currentTime > 0.02;
    }, [w, h]);
    return page.locator('video').first().evaluate(video => ({
      size: [video.videoWidth, video.videoHeight], time: +video.currentTime.toFixed(2), fit: getComputedStyle(video).objectFit,
    }));
  }
  try {
    await page.goto(origin + '/store');
    await click(page.getByText((drama ? 'd' : 'a') + '测试片1', { exact: true }).first());
    const [low, high] = sizes[channel];
    report.start = await waitForSize(high);
    await delay(460);
    if (drama && mobile) {
      assert.equal(report.start.fit, 'contain');
      const rail = await byId('drama-action-clean').boundingBox();
      const subtitleTop = height / 2 + Math.min(height, width * 16 / 9) * 0.21;
      report.subtitleClearance = Math.round(subtitleTop - rail.y - rail.height);
      assert(report.subtitleClearance > 0, '短剧操作栏遮挡字幕');
    }
    await capture('picture');
    const entry = byId(drama ? 'drama-action-quality' : 'video-bar-quality-btn');
    await click(entry);
    await panel.waitFor();
    await delay(360);
    await capture('menu');
    await click(byId(/^video-quality-(360|640)-/));
    report.low = await waitForSize(low);
    await panel.getByText(new RegExp(low.join(' × '))).first().waitFor();
    const enhance = byId('video-quality-enhance');
    const anime = byId('video-quality-anime');
    report.hasEnhancement = Boolean(await enhance.count());
    const supportsEnhancement = await page.evaluate(() => typeof WebGL2RenderingContext !== 'undefined' &&
      'requestVideoFrameCallback' in HTMLVideoElement.prototype);
    assert.equal(report.hasEnhancement, supportsEnhancement, '画质开关与浏览器的增强能力不一致');
    if (sampleSeconds) report.samples.push(await sample(page, 'off'));
    if (report.hasEnhancement) {
      await click(enhance);
      await anime.waitFor();
      if (sampleSeconds) report.samples.push(await sample(page, 'detail'));
      await click(anime);
      assert.equal(await anime.getAttribute('aria-checked'), 'true');
      if (sampleSeconds) report.samples.push(await sample(page, 'anime'));
      await capture('enhance');
      await click(enhance);
      await anime.waitFor({ state: 'detached' });
      await page.locator('canvas[data-video-detail]').waitFor({ state: 'detached' });
    }
    await click(byId('video-quality-highest'));
    report.high = await waitForSize(high);
    await panel.getByText(new RegExp(high.join(' × '))).first().waitFor();
    await click(byId('video-quality-auto'));
    assert(report.high.time > report.low.time && report.low.time > report.start.time, '切换时进度未前进');
    if (drama && mobile) {
      await page.getByLabel('关闭画质抽屉', { exact: true }).click({ position: { x: 20, y: 30 } });
      await click(byId('drama-action-landscape'));
      await click(entry);
      await click(byId('video-quality-auto'));
      await capture('rotated');
      report.rotated = true;
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify(report));
  } catch (error) {
    console.error(JSON.stringify({ ...report, errors }));
    await capture('failed');
    throw error;
  } finally {
    // Drain delayed responses before the test fixture directory is removed.
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  }
}

let browser;
try {
  if (values.screenshots) mkdirSync(values.screenshots, { recursive: true });
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--disable-background-networking'] });
  const manifests = new Map();
  for (const key of cases) {
    const channel = key.split('-')[0];
    if (!manifests.has(channel)) manifests.set(channel, await fixtures(browser, channel));
    await check(browser, key, manifests.get(channel));
  }
} finally {
  await browser?.close();
  assert(dirname(resolve(scratch)) === tempRoot && basename(scratch).startsWith('qingyu-quality-'));
  rmSync(scratch, { recursive: true, force: true });
}
