/** 供 check-offline-downloads.mjs 在临时浏览器里验证漫画文件迁移。 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeComicZip } from './comic-fixture.mjs';
import { verifyComicToc } from './check-comic-toc.mjs';

function makePageSamples(count) {
  const card = document.createElement('canvas');
  card.width = 336;
  card.height = 480;
  const ctx = card.getContext('2d');
  return Array.from({ length: count }, (_, index) => {
    ctx.fillStyle = '#fff4df';
    ctx.fillRect(0, 0, card.width, card.height);
    ctx.fillStyle = 'hsl(' + (18 + index * 37) % 360 + ' 36% 42%)';
    ctx.fillRect(18, 18, 300, 444);
    ctx.fillStyle = '#fff4df';
    ctx.beginPath();
    ctx.arc(168, 170, 80, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = 'bold 56px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(index + 1).padStart(3, '0'), 168, 350);
    ctx.font = '16px sans-serif';
    ctx.fillText('QINGYU    /    TEST', 168, 410);
    return card.toDataURL('image/jpeg', 0.9).split(',')[1];
  });
}

function countTransactions() {
  window.assetTx = { reads: 0, writes: 0 };
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
    if (this.name === 'lumitalk_comic_assets_v1') {
      if (mode === 'readwrite') window.assetTx.writes++;
      else window.assetTx.reads++;
    }
    return transaction.call(this, stores, mode, ...args);
  };
}

async function readRestoredPages() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('lumitalk_comic_assets_v1');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const records = await new Promise((resolve, reject) => {
      const request = db.transaction('pages').objectStore('pages').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return records.map(({ bookId, assetKey, bytes }) => {
      let binary = '';
      const view = new Uint8Array(bytes);
      for (let i = 0; i < view.length; i += 8192) {
        binary += Reflect.apply(String.fromCharCode, null, view.subarray(i, i + 8192));
      }
      return { bookId, assetKey, base64: btoa(binary) };
    });
  } finally { db.close(); }
}

function observeProgressWrites(key) {
  const books = JSON.parse(localStorage.getItem(key) || '{}');
  for (let i = 0; i < 79; i++) {
    const updatedAt = i + 1;
    books['book' + i] = {
      seq: updatedAt * 300, updatedAt,
      chapters: Object.fromEntries(Array.from({ length: 300 }, (_, j) => [
        'chapter' + j, { pageIndex: j % 100, totalPages: 120, updatedAt, seq: i * 300 + j + 1 },
      ])),
    };
  }
  localStorage.setItem(key, JSON.stringify(books));
  const { getItem, setItem } = Storage.prototype;
  window.progressWrites = [];
  let start = 0;
  Storage.prototype.getItem = function(name) {
    if (name === key) start = performance.now();
    return getItem.call(this, name);
  };
  Storage.prototype.setItem = function(name, value) {
    const beforeWrite = performance.now();
    setItem.call(this, name, value);
    if (name === key && start) {
      const end = performance.now();
      window.progressWrites.push({ total: end - start, write: end - beforeWrite });
      start = 0;
    }
  };
}

export async function verifyComicBackup({ page, origin, count, capture, width, shots }) {
  page.setDefaultTimeout(18000);
  const samples = await page.evaluate(makePageSamples, count);
  const archive = makeComicZip(samples.map(b => Buffer.from(b, 'base64')), count);
  const chooseFile = async (label, file) => {
    const chooser = page.waitForEvent('filechooser');
    await page.getByText(label, { exact: true }).first().click();
    await (await chooser).setFiles(file);
  };
  await page.goto(origin + '/knowledge?tab=shelf&openImport=1');
  await chooseFile('选择文件', { name: '纸月图册.cbz', mimeType: 'application/vnd.comicbook+zip', buffer: archive });
  await page.getByText(/^确认入架/).first().click();
  const read = page.getByText('立即阅读', { exact: true });
  await read.waitFor();
  if (process.env.QY_COMIC_TOC) {
    return verifyComicToc({ page, origin, capture, width, count: Number(process.env.QY_COMIC_TOC) });
  }
  const progressKey = 'lumitalk.comic.pageProgress.v1';
  const readProgress = key => Object.values(JSON.parse(localStorage.getItem(key) || '{}'))
    .flatMap(book => Object.values(book.chapters))[0]?.pageIndex;
  let savedPage = 0;
  if (process.env.QY_BACKUP_PROGRESS) {
    await read.click();
    await page.waitForFunction(() => [...document.querySelectorAll('img[src^="blob:"]')].some(img => img.naturalWidth === 336));
    const bench = process.env.QY_COMIC_PROGRESS_BENCH && count >= 32;
    if (bench) await page.evaluate(observeProgressWrites, progressKey);
    for (let i = 0; i < (bench ? 12 : 6); i++) {
      await page.keyboard.press('PageDown');
      if (bench) await page.waitForFunction(n => window.progressWrites.length > n, i, { timeout: 2500 });
      await page.waitForTimeout(80);
    }
    await page.waitForTimeout(580);
    if (bench) {
      const [first, ...rest] = await page.evaluate(() => window.progressWrites);
      const median = field => rest.map(r => r[field]).sort((a, b) => a - b)[Math.floor(rest.length / 2)];
      console.log(JSON.stringify({
        width, coldMs: +first.total.toFixed(2), warmMs: +median('total').toFixed(2), storageMs: +median('write').toFixed(2),
      }));
    }
    savedPage = await page.evaluate(readProgress, progressKey);
    assert(savedPage > 0, '未记录翻页进度');
    await capture('comic-position');
  }
  const settings = origin + '/settings?section=data';
  await page.goto(settings);
  const exportButton = page.getByTestId('data-vault-export-btn');
  await exportButton.waitFor();
  await page.getByLabel('备份包含本机导入的漫画页图').waitFor();
  await page.evaluate(countTransactions);
  const start = performance.now();
  await exportButton.click();
  const download = page.getByText('下载 .json', { exact: true });
  await page.getByText(new RegExp('含本机导入的漫画页图 ' + count + ' 张')).waitFor();
  const exportMs = Math.round(performance.now() - start);
  const reads = await page.evaluate(() => window.assetTx.reads);
  await capture('comic-export');
  const saving = page.waitForEvent('download');
  await download.click();
  const buffer = readFileSync(await (await saving).path());
  const snapshot = JSON.parse(buffer.toString('utf8'));
  assert.equal(snapshot.comicAssets.length, count);
  const oldOwner = snapshot.comicAssets[0].bookId;
  snapshot.comicAssets.forEach((p, i) => {
    assert.equal(p.bookId, oldOwner);
    assert(p.base64 === samples[i], '导出后第 ' + (i + 1) + ' 页内容发生变化');
  });
  if (shots && process.env.QY_BACKUP_FIXTURE) {
    writeFileSync(join(shots, 'synthetic.json'), buffer);
    writeFileSync(join(shots, 'synthetic.cbz'), archive);
  }

  await page.evaluate(key => localStorage.removeItem(key), progressKey);
  await page.goto(settings);
  assert.equal(await page.evaluate(readProgress, progressKey), undefined);
  await page.getByLabel('导入恢复', { exact: true }).click();
  await chooseFile('选择本地 .json 备份文件', {
    name: 'backup.json', mimeType: 'application/json', buffer,
  });
  const confirm = page.getByText('二次确认并恢复', { exact: true });
  await confirm.waitFor();
  await page.getByText(new RegExp('附带漫画页图 ' + count + ' 张')).waitFor();
  await capture('comic-preview');
  await page.evaluate(countTransactions);
  const restoreStart = performance.now();
  await confirm.click();
  await page.getByText('二次确认并恢复备份', { exact: true }).waitFor({ state: 'hidden' });
  const restoreMs = Math.round(performance.now() - restoreStart);
  const writes = await page.evaluate(() => window.assetTx.writes);
  const pages = await page.evaluate(readRestoredPages);
  assert.equal(pages.length, count);
  assert(pages.every(p => p.bookId !== oldOwner && p.bookId === pages[0].bookId));
  const byKey = new Map(pages.map(p => [p.assetKey, p.base64]));
  snapshot.comicAssets.forEach((p, i) => assert(byKey.get(p.assetKey) === samples[i], '恢复后图片或页序不符'));
  console.log(JSON.stringify({ width, count, reads, writes, exportMs, restoreMs, bytes: buffer.byteLength, savedPage }));
  if (savedPage) {
    assert.equal(await page.evaluate(readProgress, progressKey), savedPage, '恢复后漫画页码已丢失');
  }
  await page.goto(origin + '/knowledge?tab=shelf');
  const book = page.getByLabel(/^打开《纸月图册/);
  const hero = page.getByTestId('shelf-hero-card').filter({ hasText: '纸月图册' });
  await book.or(hero).first().waitFor();
  if (savedPage) {
    const label = (savedPage + 1) + '/' + count + ' 页';
    await page.getByText(label, { exact: true }).first().waitFor({ timeout: 4500 });
    await capture('comic-shelf');
  }
  if (await hero.count()) await hero.getByTestId('shelf-hero-read-btn').click();
  else await book.first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('img[src^="blob:"]')].some(
    img => img.naturalWidth === 336 && img.naturalHeight === 480 && img.getBoundingClientRect().width > 0));
  await page.waitForTimeout(350);
  if (savedPage) {
    await page.waitForFunction(pageNumber => [...document.querySelectorAll('img[src^="blob:"]')].some(img =>
      img.naturalWidth === 336 && img.alt.endsWith('第 ' + pageNumber + ' 页') &&
      img.getBoundingClientRect().top < innerHeight && img.getBoundingClientRect().bottom > 0 &&
      img.checkVisibility({ opacityProperty: true, visibilityProperty: true })), savedPage + 1);
    assert.equal(await page.evaluate(readProgress, progressKey), savedPage);
  }
  await capture('comic-restored');
  if (savedPage && process.env.QY_COMIC_EXERCISE) {
    const progress = snapshot.readingState.comicPageProgress[0];
    const reply = '灯塔下有两个人并肩往前走。';
    assert(progress.cardId);
    const toc = page.getByRole('button', { name: '章节目录', exact: true });
    await toc.click();
    await page.getByRole('dialog', { name: '漫画目录' }).waitFor();
    await capture('comic-toc');
    await page.getByRole('button', { name: '看图练习', exact: true }).click();
    const input = page.getByLabel('你的真实回复', { exact: true });
    await input.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('kbId'), progress.cardId);
    const checkBody = async () => {
      assert.doesNotMatch(await page.locator('body').innerText(), /LUMITALK_COMIC|assetBookId|assetKey|base64|双模漫画阅读/);
      assert(!decodeURIComponent(page.url()).includes(reply));
    };
    await capture('comic-prompt');
    await checkBody();
    await input.fill(reply);
    await input.press('End');
    await input.press('ArrowLeft');
    assert.equal(await input.evaluate(node => node.selectionStart), reply.length - 1);
    await input.press('PageDown');
    await page.waitForTimeout(230);
    assert.equal(await page.evaluate(readProgress, progressKey), savedPage, '作答按键不应翻动漫画');
    await page.getByText('自己对照', { exact: true }).click();
    await page.getByText('回看画面 · 不计分', { exact: true }).waitFor();
    await checkBody();
    await capture('comic-compare');
    await page.getByRole('button', { name: '将本节加入复习' }).click();
    await page.getByRole('button', { name: /^调整复习日期，当前为/ }).waitFor();
    assert.equal(await input.inputValue(), reply);
    await capture('comic-enrolled');
    await page.getByRole('button', { name: /^回到原文，/ }).click();
    await page.waitForFunction(n => [...document.querySelectorAll('img[src^="blob:"]')].some(img =>
      img.naturalWidth === 336 && img.alt.endsWith('第 ' + n + ' 页') &&
      img.getBoundingClientRect().top < innerHeight && img.getBoundingClientRect().bottom > 0 &&
      img.checkVisibility({ opacityProperty: true, visibilityProperty: true })), savedPage + 1);
    assert.equal(await page.evaluate(readProgress, progressKey), savedPage);
    await capture('comic-return');
    console.log(width, '离线看图练习通过，返回漫画第', savedPage + 1, '页');
  }
  if (!process.env.QY_BACKUP_BASELINE) {
    assert(reads > 0 && reads <= Math.ceil(count / 32));
    assert(writes > 0 && writes <= Math.ceil(count / 32) + 1);
  }
}
