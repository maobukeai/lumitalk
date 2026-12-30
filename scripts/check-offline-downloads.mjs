/**
 * node scripts/check-offline-downloads.mjs dist [截图目录]
 * 使用全新浏览器上下文和合成内容。需 Chrome 和 playwright-core，支持 NODE_PATH。
 * 可设置 QY_OFFLINE_SEGMENTS=1200 和 QY_OFFLINE_RUNS=3，改测离线 HLS 首帧，需 FFmpeg。
 * 设置 QY_OFFLINE_CHAPTERS=1000 可改测大目录展开、全选与定位末话。
 * 设置 QY_OFFLINE_READING=1 可改测首次本地导入后，断网冷启动并从书架再次阅读。
 * 增加 QY_OFFLINE_NOTES=1 验证从书架笔记回到原句，QY_OFFLINE_NOTE_COUNT=1200 可压测笔记列表。
 * 设置 QY_OFFLINE_SHELF=600 验证本地大书架冷启动、搜索、批量管理和滚动。
 * 增加 QY_OFFLINE_SHELF_REMOVE=1 验证批量删除、取消、保留或删除笔记、资源释放和冷启动。
 * 设置 QY_OFFLINE_BACKUP=320 验证 CBZ 导入、断网备份和恢复。
 * 设置 QY_OFFLINE_REVIEW=1 验证文字自测、换节、断网重开与复习安排。
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { verifyComicBackup } from './check-comic-backup.mjs';
import { verifyTextImport } from './check-text-import.mjs';
import { verifyOfflineReview } from './check-offline-review.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.QY_PLAYWRIGHT_CORE || 'playwright-core');
const root = resolve(process.argv[2] || 'dist');
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
let online = true;
let simulateInstallFailure = false;
const server = createServer((req, res) => {
  if (!online) return req.socket.destroy();
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (simulateInstallFailure && path === '/vendor/foliate-js/search.js') {
      return res.writeHead(503, { 'Cache-Control': 'no-store' }).end();
    }
    if (path === '/seed') return res.writeHead(200, { 'Content-Type': mime['.html'] }).end('<!doctype html>');
    if (!extname(path)) path = '/index.html';
    const file = resolve(root, '.' + path);
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) throw Error();
    res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
let browser;

async function seed(media) {
  const db = await new Promise((resolve, reject) => {
    // 从旧版数据库启动，同时检查离线库迁移。
    const open = indexedDB.open('qingyu_downloads_v1', 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore('items');
      open.result.createObjectStore('files');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  const canvas = document.createElement('canvas');
  canvas.width = 400;
  canvas.height = 600;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#24705d';
  ctx.fillRect(0, 0, 400, 600);
  ctx.font = '34px sans-serif';
  ctx.fillStyle = '#fff';
  ctx.fillText('离线阅读测试', 90, 290);
  const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const tx = db.transaction(['items', 'files'], 'readwrite');
  const put = (workId, title, index, kind = 'comic', rating = 'general') => {
    const id = 'dexample' + workId + index;
    const isComic = kind === 'comic';
    const file = isComic
      ? { name: 'p0.png', mime: image.type, size: image.size, width: 400, height: 600 }
      : { name: 'video.mp4', mime: 'video/mp4', size: 128 };
    tx.objectStore('items').put({
      id, title, workId, kind, index, rating, sourceName: '本地测试源', sourceId: 'fixture',
      format: isComic ? 'comic' : 'progressive', files: [file], bytes: file.size, savedAt: 100 + index,
      partId: 'part' + index, partTitle: '第' + index + (isComic ? '话' : '集'),
      ...(isComic ? { readingHint: window.innerWidth === 360 ? 'webtoon' : 'manga_rtl' } : { lineId: 'a', lineName: '原画' }),
    }, id);
    tx.objectStore('files').put(isComic ? image : new Blob([new Uint8Array(128)]), [id, file.name, 0]);
  };
  for (let i = 1; i <= (media?.chapters ?? 3); i++) put('sky', '晴空游记 Sky', i);
  if (media?.count) {
    const id = 'dexamplehls';
    const mime = 'video/mp2t';
    const bytes = Uint8Array.from(atob(media.base64), char => char.charCodeAt(0));
    const segment = new Blob([bytes], { type: mime });
    let text = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-PLAYLIST-TYPE:VOD\n';
    const files = [];
    for (let i = 0; i < media.count; i++) {
      const name = 's' + i + '.ts';
      if (i) text += '#EXT-X-DISCONTINUITY\n';
      text += '#EXTINF:2,\n' + name + '\n';
      files.push({ name, mime, size: segment.size });
      tx.objectStore('files').put(segment, [id, name, 0]);
    }
    text += '#EXT-X-ENDLIST\n';
    const name = 'index.m3u8';
    const list = new Blob([text], { type: 'application/vnd.apple.mpegurl' });
    files.push({ name, mime: list.type, size: list.size });
    tx.objectStore('files').put(list, [id, name, 0]);
    tx.objectStore('items').put({
      id, title: '离线播放验证', workId: 'film', kind: 'video', index: 0, rating: 'general',
      sourceName: '本地测试源', sourceId: 'fixture', format: 'hls', files, playlists: [{ name, text }],
      bytes: list.size + media.count * segment.size, savedAt: 101,
      partId: 'part1', partTitle: '第一集', lineId: 'main', lineName: '原画',
    }, id);
  } else put('video', '远山与海', 1, 'video');
  put('hidden', '隐藏样本', 1, 'comic', 'adult');
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  db.close();
}

async function seedShelfExtras({ count, pages }) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('lumitalk_comic_assets_v1', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('pages', { keyPath: 'id' });
      store.createIndex('by_bookId', 'bookId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const progress = {};
  const notes = [];
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction('pages', 'readwrite');
      const store = tx.objectStore('pages');
      const bytes = new ArrayBuffer(4096);
      const stamp = '2026-12-01T00:00:00.000Z';
      for (let i = 1; i <= count; i++) {
        const number = String(i).padStart(5, '0');
        const bookId = 'shelf-check-' + number;
        const cardId = bookId + '-card';
        const record = { bookId, cardId, chapterIndex: 1, chapterTitle: '第一章 ' + number };
        progress[bookId] = { ...record, bookmarkedCardIds: [cardId], completedCardIds: [], updatedAt: stamp, scrollOffset: 0 };
        if (i <= 6) notes.push({ ...record, bookTitle: '藏书样本 ' + number, id: 'note-' + number, note: '对应笔记 ' + number,
          passage: '合成图书正文', createdAt: stamp });
        for (let j = 0; j < pages; j++) {
          store.put({ id: bookId + '::p-' + j, assetKey: 'p-' + j, bookId, bytes, mimeType: 'image/png', createdAt: 1 });
        }
      }
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
  localStorage.setItem('lumitalk.v4.reading_progress.v1', JSON.stringify(progress));
  localStorage.setItem('lumitalk.v4.reading_notes.v1', JSON.stringify(notes));
}

async function verifyShelfRemoval(page, width, count, pages, capture) {
  const selected = Math.floor(count / 2);
  const keepNotes = width < 600;
  const ask = page.getByLabel('批量彻底删除选中的 ' + selected + ' 本书', { exact: true });
  const confirm = page.getByLabel('确认彻底删除选中的 ' + selected + ' 本书');
  await ask.click();
  await confirm.waitFor();
  await page.getByText('取消', { exact: true }).last().click();
  await confirm.waitFor({ state: 'hidden' });
  await ask.click();
  const notes = page.getByText(new RegExp('同时删除这 ' + selected + ' 本书的 3 条划线笔记'));
  await notes.waitFor();
  if (keepNotes) await notes.click();
  await capture('shelf-confirm');
  await page.evaluate(() => {
    window.assetWrites = 0;
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
      if (this.name === 'lumitalk_comic_assets_v1' && mode === 'readwrite') window.assetWrites++;
      return transaction.call(this, stores, mode, ...args);
    };
  });
  const start = performance.now();
  await confirm.click();
  await confirm.waitFor({ state: 'hidden' });
  await page.getByLabel('完成书架管理').waitFor();
  const elapsed = Math.round(performance.now() - start);
  const assetWrites = await page.evaluate(() => window.assetWrites);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByLabel('管理书架').waitFor();
  const actual = await page.evaluate(async () => {
    const keys = async (name, store) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).getAllKeys();
          request.onsuccess = () => resolve(request.result.filter(key => String(key).startsWith('shelf-check-')));
          request.onerror = () => reject(request.error);
        });
      } finally { db.close(); }
    };
    return {
      cards: await keys('lumitalk_v2', 'knowledge_items'), pages: await keys('lumitalk_comic_assets_v1', 'pages'),
      progress: Object.keys(JSON.parse(localStorage.getItem('lumitalk.v4.reading_progress.v1'))),
      notes: JSON.parse(localStorage.getItem('lumitalk.v4.reading_notes.v1')).map(note => note.bookId),
    };
  });
  const ids = Array.from({ length: count }, (_, i) => 'shelf-check-' + String(i + 1).padStart(5, '0'));
  const retained = ids.filter((_, i) => !(i % 2));
  assert.deepEqual(actual.cards.sort(), retained.map(id => id + '-card'));
  assert.deepEqual(actual.progress.sort(), retained);
  assert.deepEqual(actual.notes.sort(), keepNotes ? ids.slice(0, 6) : retained.slice(0, 3));
  assert.deepEqual(actual.pages.sort(), retained.flatMap(id => Array.from({ length: pages }, (_, i) => id + '::p-' + i)).sort());
  console.log(JSON.stringify({ width, deleted: selected, pages: selected * pages, assetWrites, elapsed, keepNotes }));
  await capture('shelf-removal');
}

async function verifyShelfViewport(page, books, scroller, width, count, capture) {
  const original = page.viewportSize();
  const visible = () => books.evaluateAll(covers => covers
    .filter(el => {
      const rect = el.getBoundingClientRect();
      return rect.bottom > 20 && rect.top < innerHeight - 100;
    })
    .map(el => Number(el.getAttribute('aria-label').match(/藏书样本 (\d+)/)?.[1])));
  const rotate = async size => {
    await page.setViewportSize(size);
    await page.waitForTimeout(680);
    const shown = await visible();
    console.log(JSON.stringify({ from: width, to: size.width, first: shown[0], last: shown.at(-1) }));
    return shown;
  };
  await scroller.evaluate(el => { el.scrollTop = (el.scrollHeight - el.clientHeight) / 2; });
  await page.waitForTimeout(530);
  const mid = await visible();
  const target = mid[Math.floor(mid.length / 2)];
  assert(Math.abs(target - count / 2) < Math.max(24, count * 0.03), '跳转中段后书架未显示中部书籍');
  const wide = width < 600 ? { width: 820, height: 480 } : { width: 393, height: 820 };
  const after = await rotate(wide);
  await capture('shelf-rotate');
  assert(mid.some(n => after.includes(n)), '改变列数后丢失当前浏览位置');
  const restored = await rotate(original);
  assert(mid.some(n => restored.includes(n)), '恢复屏幕后丢失当前浏览位置');
  await scroller.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await page.waitForTimeout(510);
  assert((await visible()).includes(count), '书架末本未完整渲染');
  const tail = await rotate(wide);
  assert(tail.includes(count), '改变列数应保留书架末尾');
  const checkEnd = async () => {
    const gap = await scroller.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight);
    console.log(JSON.stringify({ width: page.viewportSize().width, gap }));
    assert(gap < 5, '改变列数后末行应避开底部导航，距底部 ' + gap + 'px');
  };
  await capture('shelf-tail');
  await checkEnd();
  assert((await rotate(original)).includes(count), '恢复宽度应保留书架末尾');
  await checkEnd();
}

async function verifyShelfHidden(page, count, search, capture) {
  const total = Math.floor(count / 2);
  const action = page.getByLabel('批量隐藏选中的 ' + total + ' 本书');
  const restore = page.getByLabel('恢复已移出的 ' + total + ' 本图书');
  const hidden = () => page.evaluate(() => JSON.parse(localStorage.getItem('lumitalk.shelf.hiddenBookIds.v1') || '[]'));
  // 在独立测试环境中只让书架设置那一次写入失败。当前视图仍可隐藏，不能误报持久化成功。
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'lumitalk.shelf.hiddenBookIds.v1') {
        Storage.prototype.setItem = save;
        throw new DOMException('测试磁盘已满', 'QuotaExceededError');
      }
      return save.call(this, key, value);
    };
  });
  await action.click();
  await restore.waitFor();
  await page.getByText(/未能保存书架显示设置/).waitFor({ timeout: 3000 });
  await capture('shelf-no-space');
  assert.deepEqual(await hidden(), []);
  await restore.click();
  await search.fill('藏书 月光');
  await page.getByLabel('全选当前书架图书').click();
  await action.waitFor();
  await page.getByLabel('清空书架搜索').click();

  const peer = await page.context().newPage();
  await peer.goto(origin + '/knowledge?tab=shelf');
  await peer.getByLabel('管理书架').click();
  const peerRestore = peer.getByLabel('恢复已移出的 ' + total + ' 本图书');
  await page.bringToFront();
  await action.click();
  await restore.waitFor();
  await peerRestore.waitFor({ timeout: 6000 });
  const saved = await hidden();
  assert.equal(saved.length, total);
  assert(saved.every(id => id.startsWith('shelf-check-') && Number(id.slice(-5)) % 2 === 0));
  await capture('shelf-hidden');
  await page.reload();
  await search.fill('藏书 月光');
  await page.getByText('书架中没有匹配的内容', { exact: true }).waitFor();
  await page.getByLabel('清空书架搜索').click();
  await page.getByLabel('管理书架').click();
  await restore.click();
  await restore.waitFor({ state: 'hidden' });
  await peerRestore.waitFor({ state: 'hidden', timeout: 6000 });
  await peer.close();
  assert.deepEqual(await hidden(), []);
  await page.getByLabel('全选当前书架图书').click();
  await page.getByLabel('批量隐藏选中的 ' + (count + 1) + ' 本书').waitFor();
  await page.getByLabel('完成书架管理').click();
  await page.getByRole('tab', { name: /^笔记/ }).click();
  await page.getByRole('tab', { name: /^笔记/, selected: true }).waitFor();
  await search.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: /^我的书/ }).click();
  await search.waitFor();
}

async function verifyShelf(page, context, width, count, capture) {
  const removal = process.env.QY_OFFLINE_SHELF_REMOVE === '1';
  const pages = 5;
  await page.evaluate(async count => {
    const db = await new Promise((resolve, reject) => {
      const opening = indexedDB.open('lumitalk_v2');
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('knowledge_items', 'readwrite');
        const store = tx.objectStore('knowledge_items');
        const first = store.openCursor();
        first.onsuccess = () => {
          const template = first.result?.value;
          if (!template) { tx.abort(); return; }
          for (let i = 1; i <= count; i++) {
            const n = String(i).padStart(5, '0');
            const bookId = 'shelf-check-' + n;
            store.put({
              ...template, id: bookId + '-card', bookId, sourceGroupId: bookId,
              bookTitle: '藏书样本 ' + n, bookAuthor: i % 2 ? '日光工作室' : '月光工作室',
              title: '藏书样本 ' + n, chapterId: bookId + '-ch', chapterIndex: 1, contentHash: null,
              chapterTitle: '第一章 ' + n, sectionTitle: '开篇 ' + n,
              rawSourceText: '第一章 ' + n + '\n\n合成图书正文 ' + n + '。河边有一间小小的邮局。',
              createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z',
            });
          }
        };
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || new Error('测试书架缺少已导入的样书'));
      });
    } finally { db.close(); }
  }, count);
  if (removal) await page.evaluate(seedShelfExtras, { count, pages });
  online = false;
  await context.setOffline(true);
  page.setDefaultTimeout(30000);
  const start = performance.now();
  await page.goto(origin + '/knowledge?tab=shelf');
  const books = page.locator('[aria-label^="打开《藏书样本"]');
  await books.first().waitFor();
  const cold = Math.round(performance.now() - start);
  await page.waitForTimeout(540);
  const mounted = await books.count();
  await capture('shelf');
  const search = page.getByLabel('搜索书架、追漫和影视收藏');
  const lastNumber = String(count).padStart(5, '0');
  const last = page.getByLabel(new RegExp('^打开《藏书样本 ' + lastNumber + '》'));
  const filterStart = performance.now();
  await search.fill('藏书　' + lastNumber.replace(/[0-9]/g, d => String.fromCharCode(65296 + Number(d))));
  await page.waitForFunction(() => document.querySelectorAll('[aria-label^="打开《藏书样本"]').length === 1);
  await last.waitFor();
  const filterMs = Math.round(performance.now() - filterStart);
  await capture('shelf-search');
  console.log(JSON.stringify({ width, count, cold, mounted, filterMs }));
  if (process.env.QY_OFFLINE_SHELF_BENCH_ONLY) return;
  await page.getByLabel('清空书架搜索').click();
  await page.getByLabel('管理书架').click();
  await page.getByLabel('全选当前书架图书').click();
  const selected = total => page.getByLabel('批量隐藏选中的 ' + total + ' 本书');
  await selected(count + 1).waitFor();
  await search.fill('藏书 月光');
  await selected(Math.floor(count / 2)).waitFor();
  await capture('shelf-manage');
  await page.getByLabel('清空书架搜索').click();
  await page.waitForTimeout(330);
  assert(await selected(Math.floor(count / 2)).isVisible(), '清空搜索后，筛选时已排除的选择不能重新被勾上');
  if (removal) return verifyShelfRemoval(page, width, count, pages, capture);
  await verifyShelfHidden(page, count, search, capture);
  await page.getByLabel('管理书架').click();
  await search.fill('无匹配藏书');
  await page.getByText('书架中没有匹配的内容', { exact: true }).waitFor();
  await page.getByLabel('完成书架管理').click();
  await page.getByLabel('清空书架搜索').click();
  await page.getByLabel('按书名排序').click();
  await books.first().waitFor();
  await page.waitForTimeout(380);
  assert(mounted < 140, '大型书架应限制首次创建的封面数量');
  const scroller = await books.first().evaluateHandle(el => {
    for (let parent = el.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight + 30 && ['scroll', 'auto'].includes(getComputedStyle(parent).overflowY)) return parent;
    }
    throw new Error('找不到书架滚动区域');
  });
  await verifyShelfViewport(page, books, scroller, width, count, capture);
  await last.waitFor();
  await last.scrollIntoViewIfNeeded();
  await page.waitForTimeout(220);
  await capture('shelf-tail');
  await last.click();
  await page.waitForURL('**/book/**');
  await page.waitForFunction(n => document.querySelector('foliate-view')?.renderer?.getContents()
    .some(({ doc }) => doc?.body?.innerText.includes('合成图书正文 ' + n)), lastNumber);
  await capture('shelf-read');
  console.log(width + ' 书架滚动、筛选、管理、选择范围和打开末本图书通过');
}

async function verify(width, height, media) {
  const context = await browser.newContext({
    viewport: { width, height }, hasTouch: width < 600, reducedMotion: 'reduce', locale: 'zh-CN',
  });
  const errors = [];
  const page = await context.newPage();
  if (media && process.env.QY_OFFLINE_DEBUG) {
    page.on('console', message => console.log('console', message.type(), message.text().slice(0, 180)));
    page.on('requestfailed', request => console.log('failed', request.url().slice(0, 96), request.failure()));
    page.on('response', response => {
      if (response.url().startsWith('blob:')) console.log('blob', response.status());
    });
  }
  const test = name => page.getByTestId(name);
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, width + '-' + name + '.png') });
  };
  page.setDefaultTimeout(8500);
  page.on('pageerror', err => errors.push(err.message));
  page.on('requestfailed', request => {
    if (!online && request.url().startsWith(origin + '/') && ['image', 'script', 'stylesheet', 'font'].includes(request.resourceType())) {
      errors.push('缺少离线资源 ' + request.url().slice(origin.length));
    }
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin ? route.continue() : route.abort();
  });
  try {
    if (media?.reading) {
      simulateInstallFailure = width < 600;
      await page.goto(origin + '/knowledge?tab=shelf&openImport=1');
      await page.getByLabel('粘贴文字或读书笔记').click();
      const text = '清晨，我把旧明信片收进了背包。沿着小路穿过树林，河岸边有一座白色的灯塔。';
      await page.getByLabel('电子书正文或读书摘录').fill(
        '第一章 清晨\n\n' + text.repeat(22) + '远处有一座蓝色邮局。' + text.repeat(3) +
        '\n\n第二章 来信\n\n' + Array.from({ length: 22 }, (_, i) =>
          '蓝色邮局的第' + (i + 1) + '封信里有一张画。').join('\n\n'));
      await page.getByLabel('书名，留空自动识别').fill('断网阅读样本');
      await page.getByText('预览章节', { exact: true }).click();
      await page.getByText(/^确认入架/).click();
      await page.getByText('立即阅读', { exact: true }).waitFor();
      if (simulateInstallFailure) {
        await test('offline-shell-retry').waitFor();
        await capture('install-failed');
        simulateInstallFailure = false;
        await test('offline-shell-retry').click();
      }
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
      await test('offline-shell-notice').waitFor({ state: 'hidden' });
      if (media.backup) {
        online = false;
        await context.setOffline(true);
        await verifyComicBackup({ page, origin, count: media.backup, capture, width, shots });
        assert.deepEqual(errors, []);
        return;
      }
      if (media.encoding) {
        online = false;
        await context.setOffline(true);
        await verifyTextImport({ page, origin, width, capture });
        assert.deepEqual(errors, []);
        return;
      }
      if (media.shelf) {
        await verifyShelf(page, context, width, media.shelf, capture);
        assert.deepEqual(errors, []);
        return;
      }
      await page.getByText('立即阅读', { exact: true }).click();
      await page.waitForURL('**/book/**');
      const url = page.url();
      const verifyChapter = async () => {
        await page.locator('foliate-view').waitFor();
        await page.waitForFunction(() => document.querySelector('foliate-view')?.renderer?.getContents()
          .some(({ doc }) => doc?.body?.innerText.includes('旧明信片')));
      };
      await verifyChapter();
      online = false;
      await context.setOffline(true);
      if (media.review) {
        await verifyOfflineReview({ page, origin, width, capture });
        assert.deepEqual(errors, []);
        return;
      }
      await page.goto(origin + '/knowledge?tab=shelf');
      await test('shelf-hero-read-btn').click();
      await verifyChapter();
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await verifyChapter();
      await capture('book');
      const search = page.getByRole('button', { name: '搜索本书', exact: true });
      if (!await search.isVisible()) await page.mouse.click(width / 2, height / 2);
      await search.click();
      await page.getByLabel('搜索本书正文').fill('蓝色邮局');
      await page.getByRole('button', { name: /定位第 .*蓝色邮局/ }).first().click();
      await page.getByLabel('关闭查找条').waitFor();
      await page.waitForTimeout(550);
      await capture('search');
      const position = await page.evaluate(() => {
        const view = document.querySelector('foliate-view');
        const doc = view.renderer.getContents()[0]?.doc;
        const match = doc?.querySelector('.lt-search-active');
        const node = match?.firstChild;
        const offset = node?.textContent?.indexOf('蓝色邮局') ?? -1;
        if (!match || offset < 0) return null;
        return { offset, inView: view.lastLocation.range.comparePoint(node, offset) === 0 };
      });
      console.log('段内搜索定位', position);
      assert(position?.inView, '搜索结果未显示在可见页内');
      await page.getByText(/1\/23$/).first().waitFor();
      await page.getByLabel('上一处搜索结果').click();
      await page.waitForFunction(() => document.querySelector('foliate-view').renderer.getContents()[0]
        .doc.querySelector('.lt-search-active')?.textContent.includes('第22封信'));
      await page.getByText(/23\/23$/).first().waitFor();
      await capture('search-last');
      await page.getByLabel('下一处搜索结果').click();
      await page.waitForFunction(() => document.querySelector('foliate-view').renderer.getContents()[0]
        .doc.querySelector('.lt-search-active')?.textContent.includes('旧明信片'));
      await page.getByRole('button', { name: /^搜索本书，蓝色邮局/ }).click();
      const results = page.getByRole('button', { name: /^定位第 .*蓝色邮局/ });
      await page.getByText('加载更多匹配段落').click();
      await results.nth(22).waitFor();
      assert.equal(await results.count(), 23);
      await page.getByRole('tab', { name: '仅本章' }).click();
      await results.first().waitFor();
      assert.equal(await results.count(), 1);
      await capture('search-chapter');
      const field = page.getByLabel('搜索本书正文');
      await field.fill('信里');
      await page.getByRole('tab', { name: '全书' }).click();
      await field.fill('第２２封信');
      await page.getByRole('button', { name: /^定位第 .*第22封信/ }).waitFor();
      await page.getByLabel('清空搜索词').click();
      await page.getByLabel('清空最近搜索记录').click();
      assert.equal(await page.evaluate(() => localStorage.getItem('lumitalk.reader.search_history.v1')), null);
      await page.getByLabel('取消搜索').click();
      await page.getByLabel('关闭查找条').click();
      await page.waitForFunction(() => !document.querySelector('foliate-view').renderer.getContents()[0]
        .doc.querySelector('.lt-search-active'));
      const anchor = await page.evaluate(() => Object.values(
        JSON.parse(localStorage.getItem('lumitalk.v4.reading_progress.v1') || '{}')
      )[0]?.readingAnchor);
      console.log('保存的续读位置', anchor);
      assert(anchor?.offset > 0 && anchor.sectionCount === 2 && anchor.pagePercent > 0 && anchor.pagePercent < 100);
      await page.goto(origin + '/knowledge?tab=shelf');
      await test('shelf-hero-card').getByText('读到 ' + anchor.pagePercent + '%', { exact: true }).first().waitFor();
      await capture('progress');
      await test('shelf-hero-read-btn').click();
      await page.waitForURL('**/book/**');
      await verifyChapter();
      await page.reload({ waitUntil: 'domcontentloaded' });
      await verifyChapter();
      await page.waitForFunction(() => {
        const view = document.querySelector('foliate-view');
        const node = view.renderer.getContents()[0]?.doc.getElementById('p-0')?.firstChild;
        const offset = node?.textContent.indexOf('蓝色邮局') ?? -1;
        return offset >= 0 && view.lastLocation?.range?.comparePoint(node, offset) === 0;
      });
      await capture('resume');
      if (process.env.QY_OFFLINE_NOTES) {
        const noteCount = Number(process.env.QY_OFFLINE_NOTE_COUNT || 1);
        assert(Number.isInteger(noteCount) && noteCount > 0 && noteCount <= 5000);
        await page.evaluate(({ count, bench }) => {
          const key = 'lumitalk.v4.reading_progress.v1';
          const saved = JSON.parse(localStorage.getItem(key));
          const progress = Object.values(saved)[0];
          const { bookId, cardId } = progress;
          delete progress.readingAnchor;
          progress.bookmarkedCardIds = [cardId];
          localStorage.setItem(key, JSON.stringify(saved));
          const note = {
            id: 'qa-passage', bookId, cardId, bookTitle: '断网阅读样本', chapterTitle: '第一章 清晨',
            chapterIndex: 1, passage: '蓝色邮局', note: '寄出手绘的明信片', createdAt: '2026-01-01T00:00:00.000Z',
          };
          const samples = Array.from({ length: count - 1 }, (_, i) => ({
              ...note, id: 'other-' + i, passage: '清晨', note: '合成笔记 ' + i,
          }));
          if (!bench) {
            samples[0] = { ...note, id: 'preserved', bookId: 'removed', cardId: 'absent',
              bookTitle: '移除的书', passage: '保留下来的摘录', note: '小溪与远山' };
            localStorage.setItem('lumitalk.v4.favorite_replies.v1', JSON.stringify([{
              id: 'saved-1', topicLabel: '新话题', source: 'advisor', savedAt: note.createdAt,
              text: 'Try writing postcards', rawExcerpt: '原来如此',
            }]));
          }
          localStorage.setItem('lumitalk.v4.reading_notes.v1', JSON.stringify([...samples, note]));
        }, { count: noteCount, bench: Boolean(process.env.QY_OFFLINE_NOTE_BENCH_ONLY) });
        const started = performance.now();
        await page.goto(origin + '/knowledge?tab=notes');
        await page.locator('[data-notes-quote-press]').first().waitFor({ timeout: 25000 });
        const elapsed = performance.now() - started;
        const mounted = await page.locator('[data-notes-quote-press]').count();
        console.log('笔记冷启动', { width, count: noteCount, ms: Math.round(elapsed), mounted });
        if (process.env.QY_OFFLINE_NOTE_BENCH_ONLY) return;
        assert(mounted <= 12);
        const notesField = page.getByLabel('搜索笔记、书签、收藏和复习计划');
        await notesField.fill('远山　移除');
        await page.getByText('原文未在本机，摘录已保留').waitFor();
        await page.getByLabel('编辑这条划线笔记').click();
        await page.getByLabel('修改笔记内容').waitFor();
        await page.keyboard.press('Escape');
        await page.getByLabel('修改笔记内容').waitFor({ state: 'hidden' });
        await notesField.fill('回复建议 ＰＯＳＴＣＡＲＤＳ');
        await page.getByText('Try writing postcards').waitFor();
        await notesField.fill('断网 清晨');
        await page.getByLabel(/打开书签：.*断网阅读样本/).waitFor();
        await notesField.fill('不存在的摘录');
        await page.getByText(/没有找到匹配项/).waitFor();
        await page.getByLabel('清空笔记搜索').click();
        if (noteCount > 24) {
          await page.getByText(/再显示 12 条划线笔记/).click();
          assert.equal(await page.locator('[data-notes-quote-press]').count(), 24);
        }
        await notesField.fill('邮局 手绘 断网');
        await page.getByText('寄出手绘的明信片').waitFor();
        assert.equal(await notesField.evaluate(input => getComputedStyle(input).outlineStyle), 'none');
        await capture('notes-filter');
        assert.equal(await page.locator('[data-notes-quote-press]').count(), 1);
        await page.getByLabel(/查看原文：.*断网阅读样本/).first().click();
        await verifyChapter();
        await page.waitForTimeout(500);
        await capture('note-jump');
        const noteVisible = await page.evaluate(() => {
          const view = document.querySelector('foliate-view');
          const node = view.renderer.getContents()[0].doc.getElementById('p-0').firstChild;
          return view.lastLocation.range.comparePoint(node, node.textContent.indexOf('蓝色邮局')) === 0;
        });
        assert(noteVisible, '笔记没有跳回原文所在页');
        assert(!decodeURIComponent(page.url()).includes('蓝色邮局'));
        assert(!decodeURIComponent(page.url()).includes('手绘'));
        const article = async () => page.evaluate(() => {
          const { doc } = document.querySelector('foliate-view').renderer.getContents()[0];
          const node = doc.getElementById('p-0').firstChild;
          const start = node.textContent.indexOf('蓝色邮局');
          const range = doc.createRange();
          range.setStart(node, start);
          range.setEnd(node, start + 4);
          const frame = doc.defaultView.frameElement.getBoundingClientRect();
          const rect = range.getClientRects()[0];
          return { x: frame.left + rect.x + rect.width / 2, y: frame.top + rect.y + rect.height / 2 };
        });
        const persistedNote = () => page.evaluate(() =>
          JSON.parse(localStorage.getItem('lumitalk.v4.reading_notes.v1')).find(n => n.id === 'qa-passage'));
        const { x, y } = await article();
        await page.mouse.click(x, y);
        await page.getByLabel('划线颜色：晴空蓝').click();
        await page.waitForFunction(() => document.querySelector('foliate-view')
          .renderer.getContents()[0].overlayer.element.innerHTML.includes('#4B8BE0'));
        const changed = await persistedNote();
        assert.equal(changed.highlight.color, 'blue');
        assert(changed.highlight.cfi.startsWith('epubcfi('));
        await capture('note-blue');
        await page.getByLabel('删除划线').click();
        await page.getByText('确认删除', { exact: true }).first().waitFor();
        await capture('note-confirm');
        assert.deepEqual(await persistedNote(), changed);
        const editor = test('note-editor-save');
        const openRemoval = async () => {
          const p = await article();
          await page.mouse.click(p.x, p.y);
          await page.getByLabel('删除划线').click({ timeout: 3000 });
          await editor.waitFor();
        };
        await page.keyboard.press('Control+Enter');
        await page.waitForTimeout(320);
        assert.deepEqual(await persistedNote(), changed, '保存快捷键不应确认删除笔记');
        assert(await editor.isVisible(), '保存快捷键不应关闭确认框');
        await page.keyboard.press('Escape');
        await editor.waitFor({ state: 'hidden', timeout: 1800 });
        await openRemoval();
        await test('note-editor-cancel').click({ timeout: 1800 });
        await editor.waitFor({ state: 'hidden', timeout: 1800 });
        await openRemoval();
        await test('note-editor-secondary').click();
        await test('note-editor-swatch-mint').click();
        const input = page.getByLabel('修改笔记内容');
        const draft = '寄出清晨的明信片';
        await input.fill(draft);
        await test('note-editor-secondary').click();
        await page.keyboard.press('Escape');
        assert.equal(await input.inputValue(), draft, '从删除确认返回应保留草稿');
        await test('note-editor-close').click();
        await page.getByText('放弃这次修改？', { exact: true }).waitFor();
        await page.keyboard.press('Meta+Enter');
        assert.deepEqual(await persistedNote(), changed, '保存快捷键不应放弃草稿');
        await page.keyboard.press('Escape');
        assert.equal(await input.inputValue(), draft, '取消放弃修改应保留草稿');
        await page.keyboard.press('Control+Enter');
        await test('note-editor-save').waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.querySelector('foliate-view')
          .renderer.getContents()[0].overlayer.element.innerHTML.includes('#2E9B6E'));
        const saved = await persistedNote();
        assert.equal(saved.note, '寄出清晨的明信片');
        assert.equal(saved.highlight.cfi, changed.highlight.cfi);
        assert.equal(saved.highlight.color, 'mint');
        await capture('note-green');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await verifyChapter();
        await page.waitForFunction(() => document.querySelector('foliate-view')
          .renderer.getContents()[0].overlayer.element.innerHTML.includes('#2E9B6E'));
        await page.waitForTimeout(300);
        const point = await article();
        await page.mouse.click(point.x, point.y);
        await page.getByLabel('删除划线').click();
        await test('note-editor-save').click();
        await test('note-editor-save').waitFor({ state: 'hidden' });
        assert.equal(await persistedNote(), undefined);
        await page.waitForFunction(() => !document.querySelector('foliate-view')
          .renderer.getContents()[0].overlayer.element.innerHTML.includes('#2E9B6E'));
        console.log(width, '划线颜色、编辑同步、删除确认、重启恢复和删除通过');
      }
      assert.deepEqual(errors, []);
      const cached = await page.evaluate(async () => {
        const cache = await caches.open((await caches.keys()).find(key => key.startsWith('qingyu-app-shell-')));
        return (await cache.keys()).map(r => new URL(r.url).pathname);
      });
      assert(cached.includes('/vendor/foliate-js/view.js'));
      assert(cached.every(key => /^\/(?:index\.html|appearance\.js|qingyu\.svg|apple-touch-icon\.png|favicon\.ico|(?:vendor\/foliate-js|assets|styles|_expo\/static)\/.+)$/.test(key)));
      console.log(width + '×' + height + ' 本地导入、断网书架、阅读页直达和刷新通过');
      return;
    }
    await page.goto(origin + '/seed');
    await page.evaluate(seed, media);
    await page.goto(origin + '/downloads');
    await test('downloads-search').waitFor();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    online = false;
    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(await page.evaluate(() => navigator.onLine), false);
    await test('offline-work').first().waitFor();
    assert.equal(await test('offline-work').count(), 2);
    assert(!await page.getByText('隐藏样本').count());
    await capture('list');
    if (media?.chapters) {
      const parts = test('offline-part');
      await page.evaluate(() => {
        document.addEventListener('click', () => { window.openStart = performance.now(); }, { capture: true, once: true });
      });
      await test('offline-expand').click();
      await parts.first().waitFor();
      const openMs = await page.evaluate(() => Math.round(performance.now() - window.openStart));
      await test('manage-downloads').click();
      await test('downloads-select-all').click();
      assert.match(await test('downloads-delete').innerText(), new RegExp('移除 ' + (media.chapters + 1) + ' 项'));
      const mounted = await parts.count();
      await capture('expanded');
      if (process.env.QY_OFFLINE_REMOVE) {
        await test('downloads-delete').click();
        await test('downloads-confirm-delete').waitFor();
        const start = performance.now();
        await test('downloads-confirm-delete').click();
        await page.getByText('分级内容已隐藏', { exact: true }).waitFor({ timeout: 120000 });
        const removeMs = Math.round(performance.now() - start);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await test('downloads-restricted').click();
        await page.getByText('隐藏样本').waitFor();
        assert.equal(await test('offline-work').count(), 1);
        assert.deepEqual(errors, []);
        console.log(JSON.stringify({ chapters: media.chapters, openMs, mounted, removeMs }));
        return;
      }
      await test('manage-downloads').click();
      await test('downloads-search').fill('第' + media.chapters + '话');
      await page.getByText('漫画 · 第' + media.chapters + '话').waitFor();
      await test('offline-work').click();
      await page.getByText('已读完 · 第' + media.chapters + '话').waitFor();
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ chapters: media.chapters, openMs, mounted }));
      return;
    }
    await test('downloads-search').fill('不存在的作品');
    await page.getByText('没有匹配的离线内容').waitFor();
    await test('downloads-clear-search').click();
    await test('downloads-video').click();
    assert.equal(await test('offline-work').count(), 1);
    if (media) {
      await page.evaluate(() => {
        const stats = window.stats = { reads: 0, blobs: 0 };
        const original = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (stores, mode, ...rest) {
          if (this.name === 'qingyu_downloads_v1' && mode === 'readonly' && stores.includes('files')) stats.reads++;
          return original.call(this, stores, mode, ...rest);
        };
        const create = URL.createObjectURL;
        URL.createObjectURL = function (blob) {
          const url = create.call(URL, blob);
          if (!(blob instanceof Blob)) return url;
          if (blob.type === 'video/mp2t') stats.blobs++;
          if (blob.type.includes('mpegurl') && stats.blobs) stats.playlist = Math.round(performance.now() - stats.start);
          return url;
        };
        document.addEventListener('click', () => { stats.start = performance.now(); }, { capture: true, once: true });
        document.addEventListener('loadedmetadata', event => {
          if (event.target instanceof HTMLVideoElement) {
            event.target.requestVideoFrameCallback(() => { stats.frame ??= Math.round(performance.now() - stats.start); });
          }
        }, true);
      });
      await test('offline-work').click();
      await page.waitForFunction(() => window.stats.frame > 0, undefined, { timeout: 20000 });
      const stats = await page.evaluate(() => window.stats);
      assert.equal(stats.blobs, media.count);
      assert.deepEqual(errors, []);
      await capture('playback');
      console.log(JSON.stringify(stats));
      return;
    }
    await test('downloads-all').click();
    await test('downloads-search').fill('ｓＫＹ 第２话');
    await page.getByText('漫画 · 第2话').waitFor();
    await test('manage-downloads').click();
    await test('downloads-select-all').click();
    await capture('selected');
    await test('downloads-delete').click();
    await test('downloads-confirm-delete').click();
    await page.getByText('没有匹配的离线内容').waitFor();
    await test('downloads-clear-search').click();
    await test('offline-expand').click();
    await test('offline-part').first().waitFor();
    assert.equal(await test('offline-part').count(), 2);
    await test('downloads-search').fill('第1话');
    await page.getByText('漫画 · 第1话').waitFor();
    await test('offline-work').first().click();
    await page.waitForFunction(() => [...document.images].some(img =>
      img.src.startsWith('blob:') && img.naturalWidth === 400 && img.naturalHeight === 600));
    await test('online-comic-next-btn').waitFor();
    if (width < 380) assert.equal((await test('online-comic-next-btn').innerText()).trim(), '继续下一话');
    assert.match(await test('online-comic-next-btn').getAttribute('aria-label'), /第3话/);
    await test('online-comic-next-btn').scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await capture('reader');
    await test('online-comic-next-btn').click({ timeout: 2500 });
    await page.getByText('已读完 · 第3话').waitFor();
    assert.deepEqual(errors, []);
    console.log(width + '×' + height + ' 断网刷新、搜索筛选、选中移除、展开、漫画页解码与跨话通过');
  } catch (err) {
    if (media) console.error(await page.evaluate(() => ({
      stats: window.stats, players: [...document.querySelectorAll('video')].map(item => ({
        ready: item.readyState, error: item.error?.message, src: item.currentSrc.slice(0, 10), paused: item.paused,
      })),
    })).catch(() => '页面已切换'));
    console.error(errors, (await page.locator('body').innerText({ timeout: 1800 }).catch(() => '')).slice(0, 800));
    await capture('failure').catch(() => {});
    throw err;
  } finally {
    online = true;
    simulateInstallFailure = false;
    await context.close();
  }
}

try {
  browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome',
    args: ['--disable-background-networking'] });
  const count = Number(process.env.QY_OFFLINE_SEGMENTS ?? 0);
  const runs = Number(process.env.QY_OFFLINE_RUNS ?? 1);
  const chapters = Number(process.env.QY_OFFLINE_CHAPTERS ?? 0);
  assert(Number.isInteger(count) && count >= 0 && count <= 6000);
  assert(Number.isInteger(chapters) && chapters >= 0 && chapters <= 5000);
  assert(Number.isInteger(runs) && runs > 0 && runs <= 20);
  if (process.env.QY_OFFLINE_BACKUP) {
    const backup = Number(process.env.QY_OFFLINE_BACKUP);
    assert(Number.isInteger(backup) && backup >= 32 && backup <= 600);
    for (let i = 0; i < runs; i++) {
      for (const [w, h] of [[320, 640], [1280, 820]]) await verify(w, h, { reading: true, backup });
    }
  } else if (process.env.QY_OFFLINE_SHELF) {
    const shelf = Number(process.env.QY_OFFLINE_SHELF);
    assert(Number.isInteger(shelf) && shelf >= 150 && shelf <= 3000);
    for (let i = 0; i < runs; i++) {
      for (const [w, h] of [[320, 640], [1280, 820]]) await verify(w, h, { reading: true, shelf });
    }
  } else if (process.env.QY_TEXT_IMPORT) {
    for (const [w, h] of [[320, 640], [1280, 820]]) await verify(w, h, { reading: true, encoding: true });
  } else if (process.env.QY_OFFLINE_REVIEW) {
    for (const [w, h] of [[320, 640], [1280, 820]]) await verify(w, h, { reading: true, review: true });
  } else if (process.env.QY_OFFLINE_READING) {
    for (const [w, h] of [[390, 844], [1280, 820]]) await verify(w, h, { reading: true });
  } else if (count) {
    const segment = execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24', '-t', '2', '-an',
      '-c:v', 'libx264', '-crf', '20', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '48',
      '-f', 'mpegts', 'pipe:1',
    ], { windowsHide: true });
    for (let i = 0; i < runs; i++) await verify(393, 853, { base64: segment.toString('base64'), count });
  } else if (chapters) {
    for (let i = 0; i < runs; i++) await verify(360, 780, { chapters });
  } else {
    for (const [w, h] of [[360, 780], [320, 640], [1280, 820]]) await verify(w, h);
  }
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
}
