/**
 * node scripts/check-reader-webview.mjs [项目目录] [截图目录]
 * 在 Chrome 中直接验证内嵌阅读器成品和消息协议，无需开发服务器或用户数据。
 * QY_WEBVIEW_NOTES=240 可改为验证划线增量同步与批注定位。
 * 同时设 QY_WEBVIEW_CFI=1 时为每条笔记生成保存位置，模拟新版本的笔记。
 * QY_WEBVIEW_DRAWER=1 验证重复句子、侧栏笔记筛选和跨章回到原句。
 * QY_WEBVIEW_TAP=1 验证点击划线。QY_WEBVIEW_TOC=3000 验证长篇目录。
 * 同时设置 QY_WEBVIEW_BACK=1 验证系统返回键和写想法的草稿保护。
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.QY_PLAYWRIGHT_CORE || 'playwright-core');
const source = readFileSync(join(process.argv[2] || '.', 'src/components/reader/generated/readerWebViewHtml.ts'), 'utf8');
const html = JSON.parse(source.match(/^export const READER_WEBVIEW_HTML = (.+);$/m)[1]);
const shots = process.argv[3];
if (shots) mkdirSync(shots, { recursive: true });

const prefix = '🙂' + '窗外的麻雀落在树梢。'.repeat(110);
const needle = 'Ａ＋Ｂ　７';
const long = prefix + needle + '邮局换了新招牌。'.repeat(190);
const base = { summary: '', coreMechanism: '', commonPitfall: '', exampleDialogue: '', mantra: '' };
const cards = [
  { ...base, id: 'raw', title: '邮局', rawSourceText: '第 1 章 · 邮局\n\n' + long + '\n\n下班回家。' },
  { ...base, id: 'guide', title: '练习 · 第 2 / 2 节', summary: '整理信封', exampleDialogue: '🙂去一趟蓝色邮局。' },
];
const chapters = cards.map(({ id, title }, index) => ({
  chapterId: 'ch-' + id, chapterTitle: title, chapterIndex: index + 1, cardIds: [id],
}));
const bookData = {
  book: { id: 'synthetic', title: '练习册', author: '本地测试', chapters },
  flatSections: cards.map((card, i) => ({ card, chapterId: chapters[i].chapterId, indexInChapter: 0, globalIndex: i })),
  webnovelDirectory: null,
};
const dyn = {
  activeCardId: cards[0].id, activeChapterId: chapters[0].chapterId, activeGlobalIndex: 0,
  readerFontSize: 18, readerLineHeight: 'standard', readerFontFamily: 'serif', readerNightMode: false,
  bookmarkedCardIds: [], completedCardIds: [], bookReadingNotes: [],
  audiobookOpen: false, audiobookSpeaking: false, audiobookParagraphIndex: 0, searchLocate: null,
  canRefineChapter: false, distillingChapter: false,
};
const hit = { cardId: 'raw', query: 'a+b 7', index: 0, offset: prefix.length, hitIndex: 0, totalHits: 2, requestId: 1 };

function matchInView(expected) {
  const view = document.querySelector('foliate-view');
  const doc = view?.renderer?.getContents()?.[0]?.doc;
  const highlight = doc?.defaultView?.CSS?.highlights?.get('lt-search-match');
  const range = highlight?.values().next().value;
  const active = doc?.querySelector('.lt-search-active');
  return !!(range && active && active.contains(range.startContainer) && active.contains(range.endContainer) &&
    range.toString() === expected && view.lastLocation?.range?.comparePoint(range.startContainer, range.startOffset) === 0);
}

async function verify(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, locale: 'zh-CN', offline: true });
  const errors = [];
  const send = data => page.evaluate(message => window.__LUMITALK_READER_BRIDGE__.receive(message), data);
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, width + '-' + name + '.png') });
  };
  page.setDefaultTimeout(6500);
  page.on('pageerror', err => errors.push(err.message));
  try {
    await page.evaluate(() => {
      window.hostEvents = [];
      window.ReactNativeWebView = { postMessage: data => window.hostEvents.push(JSON.parse(data)) };
    });
    await page.setContent(html);
    await page.waitForFunction(() => window.__LUMITALK_READER_BRIDGE__ && window.hostEvents.some(e => e.type === 'ready'));
    await send({ type: 'init', bookData, dyn });
    await page.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation?.range);
    await send({ type: 'patchDyn', patch: { searchLocate: hit } });
    await page.waitForFunction(matchInView, needle);
    await page.waitForTimeout(220);
    const clearance = await page.evaluate(() => {
      const view = document.querySelector('foliate-view');
      const doc = view.renderer.getContents()[0].doc;
      const frame = doc.defaultView.frameElement.getBoundingClientRect();
      const lastLine = Math.max(...Array.from(view.lastLocation.range.getClientRects())
        .filter(rect => rect.height > 0 && rect.width > 0)
        .map(rect => frame.top + rect.bottom));
      const bar = document.querySelector('[data-lt-search-dock]').getBoundingClientRect();
      return { lastLine, top: bar.top, gap: bar.top - lastLine, width: bar.width };
    });
    await capture('match');
    console.log(width, '正文与查找条间距', clearance);
    assert(Number.isFinite(clearance.gap) && clearance.gap >= 0 && clearance.width <= width,
      '查找条不得遮挡正文或超出屏幕');
    await page.evaluate(async () => {
      const view = document.querySelector('foliate-view');
      await view.next();
      window.jumpCount = 0;
      const goTo = view.goTo.bind(view);
      view.goTo = (...args) => { window.jumpCount++; return goTo(...args); };
    });
    await page.waitForFunction(expected => {
      const view = document.querySelector('foliate-view');
      const text = view.renderer.getContents()[0].doc.querySelector('#p-0')?.firstChild;
      return text && view.lastLocation.range.comparePoint(text, expected) < 0;
    }, hit.offset);
    await send({ type: 'syncProps', dyn: { ...dyn, searchLocate: hit, bookmarkedCardIds: ['raw'] } });
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => window.jumpCount), 0, '同步书签不应重新定位');
    assert.equal(await page.evaluate(matchInView, needle), false, '翻页后位置意外回退');
    await send({ type: 'patchDyn', patch: { searchLocate: { ...hit, requestId: 2 } } });
    await page.waitForFunction(matchInView, needle);
    assert.equal(await page.evaluate(() => window.jumpCount), 1, '再次选择同一条结果应重新定位一次');
    await send({ type: 'syncProps', dyn: {
      ...dyn, activeCardId: 'guide', activeChapterId: 'ch-guide', activeGlobalIndex: 1,
      searchLocate: { ...hit, cardId: 'guide', query: '蓝色邮局', offset: 5, index: 2, hitIndex: 1 },
    } });
    await page.waitForFunction(matchInView, '蓝色邮局');
    await capture('guide');
    await send({ type: 'patchDyn', patch: {
      searchLocate: { ...hit, cardId: 'guide', query: '习 · 第', offset: 1, index: 0, requestId: 4 },
    } });
    await page.waitForFunction(matchInView, '习 · 第');
    await capture('title');
    await send({ type: 'patchDyn', patch: { searchLocate: null } });
    await page.waitForFunction(() => {
      const doc = document.querySelector('foliate-view').renderer.getContents()[0].doc;
      return doc.getElementById('p-2') && !doc.querySelector('.lt-search-active') &&
        !doc.defaultView.CSS.highlights.has('lt-search-match');
    });
    const guide = { ...dyn, activeCardId: 'guide', activeChapterId: 'ch-guide', activeGlobalIndex: 1 };
    const refresh = structuredClone(bookData);
    await page.evaluate(() => { window.originalReader = document.querySelector('foliate-view'); });
    refresh.flatSections[1].card.localOnly = true;
    await send({ type: 'syncBook', bookData: refresh, dyn: guide });
    await page.waitForTimeout(220);
    assert(await page.evaluate(() => window.originalReader === document.querySelector('foliate-view')),
      '仅限本机设置变更不能重建排版');
    refresh.flatSections[1].card.exampleDialogue = '更新后的原文';
    await send({ type: 'syncBook', bookData: refresh, dyn: guide });
    await page.waitForFunction(() => document.querySelector('foliate-view')
      ?.renderer?.getContents()?.[0]?.doc?.getElementById('p-2')?.textContent.includes('更新后的原文'));
    assert.deepEqual(errors, []);
    console.log(width + '×' + height, '离线内嵌阅读、搜索翻页、书签同步、跨章、清除高亮和正文更新通过');
  } catch (error) {
    await capture('failed');
    console.error({ width, errors, events: await page.evaluate(() => window.hostEvents?.map(e => e.type).slice(-12)) });
    throw error;
  } finally {
    await page.close();
  }
}

async function verifyNotes(browser, count) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, offline: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(14000);
  const notes = Array.from({ length: count }, (_, i) => ({
    id: 'n-' + i, bookId: 'synthetic', cardId: 'raw', chapterTitle: '邮局', chapterIndex: 1,
    bookTitle: '练习册', passage: '编号' + String(i).padStart(4, '0') + '的信件', note: '摘记'.repeat(36),
    createdAt: '2026-01-01T00:00:00.000Z',
  }));
  const data = structuredClone(bookData);
  const paragraphs = notes.map(n => n.passage + '，上面写着同一句话。');
  data.flatSections[0].card.rawSourceText = paragraphs.join('\n\n');
  if (process.env.QY_WEBVIEW_CFI) {
    const from = await browser.newPage({ viewport: { width: 390, height: 844 }, offline: true });
    try {
      await from.setContent(html);
      await from.waitForFunction(() => window.__LUMITALK_READER_BRIDGE__);
      await from.evaluate(init => window.__LUMITALK_READER_BRIDGE__.receive(init),
        { type: 'init', bookData: data, dyn });
      await from.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation?.range);
      const saved = await from.evaluate(lengths => {
        const view = document.querySelector('foliate-view');
        const doc = view.renderer.getContents()[0].doc;
        return lengths.map((length, index) => {
          const node = doc.getElementById('p-' + index).firstChild;
          const range = doc.createRange();
          range.setStart(node, 0);
          range.setEnd(node, length);
          return view.getCFI(0, range);
        });
      }, notes.map(note => note.passage.length));
      for (const [i, cfi] of saved.entries()) notes[i].highlight = { color: 'amber', style: 'squiggly', cfi };
      console.log('已保存的定位样例', saved[0], saved.at(-1));
    } finally {
      await from.close();
    }
  }
  const send = data => page.evaluate(message => window.__LUMITALK_READER_BRIDGE__.receive(message), data);
  const stats = () => page.evaluate(() => ({ ...window.annotationCalls }));
  const full = { ...dyn, bookReadingNotes: notes, initialNoteId: notes[count - 1].id };
  try {
    await page.setContent(html);
    await page.waitForFunction(() => window.__LUMITALK_READER_BRIDGE__ && customElements.get('foliate-view'));
    await page.evaluate(targetId => {
      const proto = customElements.get('foliate-view').prototype;
      const layer = window.__LUMITALK_FOLIATE_PRELOADED__.Overlayer.prototype;
      const add = layer.add;
      const remove = layer.remove;
      const entries = new Set();
      const cfi = proto.getCFI;
      window.hostEvents = [];
      window.ReactNativeWebView = { postMessage: data => window.hostEvents.push(JSON.parse(data)) };
      const stats = window.annotationCalls = {
        added: 0, removed: 0, firstDraw: 0, targetDraw: 0, cfiMs: 0, svgMs: 0, cfiCalls: 0,
      };
      const start = performance.now();
      proto.getCFI = function (...args) {
        const now = performance.now();
        const result = cfi.apply(this, args);
        stats.cfiMs += performance.now() - now;
        stats.cfiCalls++;
        return result;
      };
      layer.add = function (key, range, ...args) {
        const now = performance.now();
        const result = add.call(this, key, range, ...args);
        const end = performance.now();
        entries.add(key);
        stats.svgMs += end - now;
        stats.added++;
        if (!stats.firstDraw) stats.firstDraw = end - start;
        if (range?.startContainer?.parentElement?.id === targetId) stats.targetDraw = end - start;
        return result;
      };
      layer.remove = function (key) {
        if (entries.delete(key)) stats.removed++;
        return remove.call(this, key);
      };
    }, 'p-' + (count - 1));
    const start = performance.now();
    await send({ type: 'init', bookData: data, dyn: full });
    await page.waitForFunction(n => {
      const view = document.querySelector('foliate-view');
      const paragraph = view?.renderer?.getContents()?.[0]?.doc?.getElementById('p-' + (n - 1));
      return paragraph && view.lastLocation?.range?.intersectsNode(paragraph) && window.annotationCalls.added >= n;
    }, count);
    const elapsed = Math.round(performance.now() - start);
    await page.waitForTimeout(180);
    const initial = await stats();
    if (shots) await page.screenshot({ path: join(shots, 'notes-last.png') });
    if (process.env.QY_WEBVIEW_BENCH_ONLY) {
      console.log(JSON.stringify({ count, elapsed, firstPaintCalls: initial.added,
        targetDraw: Math.round(initial.targetDraw), cfiCalls: initial.cfiCalls }));
      assert.equal(initial.added, count);
      assert.deepEqual(errors, []);
      return;
    }
    // 模拟旧宿主重发完整数据。兼容旧消息时，也不应重复删除、绘制已有的划线。
    const changed = { type: 'syncProps', dyn: { ...full, bookmarkedCardIds: ['raw'] } };
    await send(changed);
    await page.waitForTimeout(160);
    const afterBookmark = await stats();
    const removal = { type: 'patchDyn', patch: { notesRevision: 1 },
      notesChange: { revision: 0, length: count, start: 0, remove: 1, items: [] } };
    await send(removal);
    await page.waitForFunction(previous => window.annotationCalls.removed > previous, afterBookmark.removed);
    await page.waitForTimeout(160);
    const afterRemoval = await stats();
    const item = { ...notes[1], highlight: { ...notes[1].highlight, color: 'mint', style: 'underline' } };
    const edit = { type: 'patchDyn', patch: { notesRevision: 2 },
      notesChange: { revision: 1, length: count - 1, start: 0, remove: 1, items: [item] } };
    await send(edit);
    await page.waitForFunction(() => document.querySelector('foliate-view').renderer
      .getContents()[0].overlayer.element.innerHTML.includes('#2E9B6E'));
    const afterEdit = await stats();
    assert.equal(afterEdit.added - afterRemoval.added, 1);
    assert.equal(afterEdit.removed, afterRemoval.removed + 1, '改色替换一个图形');
    // 假设上一次更新丢失，宿主发来的下一次删除必须被拒绝。
    await send({ type: 'patchDyn', patch: { notesRevision: 4 },
      notesChange: { revision: 3, length: count - 1, start: 0, remove: 1, items: [] } });
    await page.waitForFunction(() => window.hostEvents.some(event => event.type === 'refreshNotes'));
    await page.waitForTimeout(80);
    assert.deepEqual(await stats(), afterEdit, '版本不同步时不能误删');
    await send({ type: 'patchDyn', patch: { notesRevision: 4, bookReadingNotes: notes.slice(2) } });
    await page.waitForFunction(previous => window.annotationCalls.removed > previous, afterEdit.removed);
    assert.equal((await stats()).removed, afterEdit.removed + 1);
    const result = {
      count, elapsed, firstPaintCalls: initial.added,
      firstDraw: Math.round(initial.firstDraw), targetDraw: Math.round(initial.targetDraw),
      cfiCalls: initial.cfiCalls, cfiMs: Math.round(initial.cfiMs), svgMs: Math.round(initial.svgMs),
      bookmarkAdds: afterBookmark.added - initial.added, bookmarkDeletes: afterBookmark.removed - initial.removed,
      deleteAdds: afterRemoval.added - afterBookmark.added, deleteRemovals: afterRemoval.removed - afterBookmark.removed,
      fullBytes: Buffer.byteLength(JSON.stringify(changed)),
      patchBytes: Buffer.byteLength(JSON.stringify({ type: 'patchDyn', patch: { bookmarkedCardIds: ['raw'] } })),
      changeBytes: Buffer.byteLength(JSON.stringify(edit)),
      deleteBytes: Buffer.byteLength(JSON.stringify(removal)),
    };
    console.log(JSON.stringify(result));
    assert.deepEqual(errors, []);
    assert.equal(result.firstPaintCalls, count, '不应重复绘制初始笔记');
    assert.equal(result.bookmarkAdds + result.bookmarkDeletes, 0, '加书签不应重画笔记');
    assert.equal(result.deleteAdds, 0);
    assert.equal(result.deleteRemovals, 1);
  } catch (error) {
    console.error({ errors, calls: await stats() });
    throw error;
  } finally {
    await page.close();
  }
}

async function verifyToc(browser, width, height, count) {
  const currentNumber = Math.floor(count * 0.8 / 4) * 4;
  const chapterTitle = n => '第' + String(n).padStart(5, '0') + '章 · ' + (n % 2 ? '月光' : '小河') +
    (n === 1 ? '很长的章节标题🙂ABC'.repeat(24) : '');
  const toc = Array.from({ length: count }, (_, i) => ({ index: i + 1, title: chapterTitle(i + 1) }));
  const flatSections = [];
  const chapters = [];
  for (const { index, title } of toc) {
    if (index % 3 === 0 && index !== currentNumber) continue;
    const chapterId = 'ch' + index;
    const cardIds = [];
    for (let j = 0; j < (index % 4 === 0 ? 3 : 1); j++) {
      const id = chapterId + '-' + j;
      const card = { ...base, id, title: index % 4 === 0 ? '码头 ' + (j + 1) + ' 号信' : title,
        rawSourceText: '在码头寄出了第' + index + '封明信片。' };
      flatSections.push({ card, chapterId, globalIndex: flatSections.length, indexInChapter: j });
      cardIds.push(id);
    }
    chapters.push({ chapterId, cardIds, chapterIndex: index, chapterTitle: title });
  }
  const active = flatSections.find(s => s.card.id === 'ch' + currentNumber + '-2');
  const page = await browser.newPage({ viewport: { width, height }, locale: 'zh-CN', offline: true,
    hasTouch: width < 600, reducedMotion: 'reduce' });
  const capture = async label => {
    if (shots) await page.screenshot({ path: join(shots, width + '-toc-' + label + '.png') });
  };
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try {
    await page.evaluate(() => {
      window.hostEvents = [];
      window.ReactNativeWebView = { postMessage: data => window.hostEvents.push(JSON.parse(data)) };
    });
    await page.setContent(html);
    await page.waitForFunction(() => window.hostEvents.some(e => e.type === 'ready'));
    const init = {
      type: 'init',
      bookData: { book: { ...bookData.book, chapters }, flatSections,
        webnovelDirectory: { totalChapters: count, chapters: toc } },
      dyn: { ...dyn, activeCardId: active.card.id, activeChapterId: active.chapterId,
        activeGlobalIndex: active.globalIndex, bookmarkedCardIds: [active.card.id] },
    };
    await page.evaluate(data => window.__LUMITALK_READER_BRIDGE__.receive(data), init);
    await page.waitForFunction(activeIndex =>
      document.querySelector('foliate-view')?.renderer?.getContents()?.[0]?.index === activeIndex, active.globalIndex);
    await page.waitForTimeout(260);
    if (width < 600) await page.touchscreen.tap(width / 2, height / 2);
    const toggle = width < 600 ? page.locator('[data-dock-tab]').first() : page.getByLabel('展开或收起目录栏');
    await toggle.waitFor();
    const elapsed = await toggle.evaluate(button => new Promise(resolve => {
      const start = performance.now();
      button.click();
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(Math.round(performance.now() - start))));
    }));
    const currentVisible = () => {
      const el = document.querySelector('[data-toc-active]');
      if (!el) return false;
      const box = el.getBoundingClientRect();
      const area = el.closest('.lt-wr-scroll').getBoundingClientRect();
      return box.height > 16 && box.top >= area.top && box.bottom <= area.bottom &&
        el.textContent.includes('码头 3 号信');
    };
    await page.waitForTimeout(590);
    const mounted = await page.locator('.lt-toc-row').count();
    const located = await page.evaluate(currentVisible);
    console.log(JSON.stringify({ width, count, loaded: chapters.length, elapsed, mounted, located }));
    await capture('open');
    if (process.env.QY_WEBVIEW_BENCH_ONLY) return;
    assert(mounted > 0 && mounted < 160, '只挂载可见窗口及附近章节');
    assert(located, '打开时应定位到当前小节');
    const list = page.getByRole('list', { name: '章节目录' });
    const scroll = list.locator('xpath=ancestor::*[contains(@class,"lt-wr-scroll")][1]');
    const total = Number(await list.getByRole('listitem').first().getAttribute('aria-setsize'));
    const focusAt = async (key, index) => {
      await page.keyboard.press(key);
      await page.waitForFunction(pos => {
        const node = document.activeElement;
        const row = node?.closest('[data-reader-index]');
        if (Number(row?.getAttribute('aria-posinset')) !== pos) return false;
        const box = node.getBoundingClientRect();
        const area = row.closest('.lt-wr-scroll').getBoundingClientRect();
        return box.top >= area.top - 1 && box.bottom <= area.bottom + 1;
      }, index);
    };
    await page.locator('[data-toc-active]').first().focus();
    const checkShortWindow = async label => {
      await page.setViewportSize({ width, height: 380 });
      await page.waitForTimeout(370);
      assert(await page.evaluate(() => {
        const row = document.activeElement;
        const rect = row.getBoundingClientRect();
        const area = row.closest('.lt-wr-scroll')?.getBoundingClientRect();
        return area && rect.top >= area.top - 1 && rect.bottom <= area.bottom + 1;
      }), label + '缩窗后应看得到焦点所在行');
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(320);
    };
    await checkShortWindow('目录');
    await focusAt('End', total);
    await focusAt('ArrowUp', total - 1);
    await focusAt('Home', 1);
    await focusAt('ArrowUp', 1);
    for (let index = 2; index <= 46; index++) await focusAt('ArrowDown', index);
    for (const fraction of [0.5, 0.96, 0.09]) {
      await scroll.evaluate((panel, f) => { panel.scrollTop = Math.round(panel.scrollHeight * f); }, fraction);
      await page.waitForFunction(f => {
        const list = document.querySelector('div[aria-label="章节目录"]');
        const area = list.closest('.lt-wr-scroll').getBoundingClientRect();
        const el = document.elementFromPoint(area.left + area.width / 2, area.top + area.height / 2);
        const row = el?.closest('[data-reader-index]');
        return row && Math.abs(Number(row.dataset.readerIndex) / Number(row.getAttribute('aria-setsize')) - f) < .08;
      }, fraction);
    }
    assert.equal(await page.evaluate(() => window.hostEvents.filter(e => e.event === 'navigateSection').length), 0);
    assert(await scroll.evaluate(panel => panel.scrollWidth <= panel.clientWidth + 1), '长标题不能撑宽抽屉');
    await page.getByLabel('切换为倒序目录').click();
    await page.waitForFunction(currentVisible);
    await scroll.evaluate(element => { element.scrollTop = 0; });
    await page.getByText(chapterTitle(count), { exact: true }).first().waitFor();
    await capture('reverse');
    await page.getByLabel('定位到当前章节').click();
    await page.waitForFunction(currentVisible);
    await page.getByLabel('打开章节筛选').click();
    const search = page.getByLabel('输入关键词筛选章节');
    await search.fill('小河　０００１６ ２ 号信');
    await page.getByText('码头 2 号信', { exact: true }).first().waitFor();
    await page.waitForTimeout(250);
    assert.equal(await page.getByText('码头 1 号信', { exact: true }).count(), 0, '不应显示同章内无关小节');
    await capture('filtered');
    await page.getByLabel('清空章节筛选').click();
    await page.waitForTimeout(230);
    assert(await search.evaluate(input => {
      const area = input.closest('.lt-wr-scroll').getBoundingClientRect();
      const rect = input.getBoundingClientRect();
      return document.activeElement === input && rect.top >= area.top && rect.bottom <= area.bottom;
    }), '清空后输入框应仍可见并保持焦点');
    await search.fill('00016 没有这一节');
    await page.getByText('没有找到匹配的章节或小节').waitFor();
    await search.fill('');
    await page.getByLabel('收起章节筛选').click();
    await page.waitForFunction(currentVisible);
    await page.getByLabel('定位到当前章节').click();
    await page.waitForFunction(currentVisible);
    await page.getByLabel('打开章节筛选').click();
    await search.fill('月光 00003');
    await page.getByText(chapterTitle(3), { exact: true }).first().click();
    await page.waitForFunction(() => window.hostEvents.some(e => e.event === 'openWebnovelChapter' && e.args.chapterIndex === 3));
    const patch = fields => page.evaluate(patch =>
      window.__LUMITALK_READER_BRIDGE__.receive({ type: 'patchDyn', patch }), fields);
    const ids = flatSections.map(s => s.card.id);
    await patch({ bookmarkedCardIds: ids });
    if (width < 600) {
      await page.waitForTimeout(300);
      if (!await toggle.isVisible()) await page.touchscreen.tap(width / 2, height / 2);
      await toggle.evaluate(button => button.click());
    }
    await page.getByRole('tab', { name: /书签/ }).click();
    const marks = page.getByRole('list', { name: '本书书签' });
    const filter = page.getByLabel('筛选本书书签');
    await filter.waitFor();
    await page.waitForTimeout(280);
    const bookmarkRows = await marks.getByRole('listitem').count();
    assert(bookmarkRows > 0 && bookmarkRows < 120);
    assert.equal(Number(await marks.getByRole('listitem').first().getAttribute('aria-setsize')), ids.length);
    await capture('bookmarks');
    await marks.getByRole('button').first().focus();
    await focusAt('End', ids.length);
    await checkShortWindow('书签');
    await filter.fill('无关的结果');
    await page.getByText('没有匹配的书签').waitFor();
    await filter.fill('小河　０００１６ ２ 号信');
    await page.getByText('找到 1 个书签').waitFor();
    await capture('bookmarks-filtered');
    await marks.getByRole('button', { name: /^取消书签/ }).click();
    await page.waitForFunction(() => window.hostEvents.some(e => e.event === 'removeBookmark' && e.args.cardId === 'ch16-1'));
    await patch({ bookmarkedCardIds: ids.filter(id => id !== 'ch16-1') });
    await page.getByText('没有匹配的书签').waitFor();
    assert.equal(await page.evaluate(() => window.hostEvents.filter(e => e.event === 'navigateSection').length), 0);
    assert.equal(await page.evaluate(() => document.querySelector('foliate-view').renderer.getContents()[0].index),
      active.globalIndex, '取消其他书签不改变正文');
    await page.getByLabel('清空书签筛选').click();
    await filter.fill('00016 码头');
    await page.getByText('找到 2 个书签').waitFor();
    const next = flatSections.find(s => s.card.id === 'ch16-2');
    await marks.getByText('码头 3 号信', { exact: true }).click();
    await page.waitForFunction(() => window.hostEvents.some(e => e.event === 'navigateSection' && e.args.cardId === 'ch16-2'));
    await patch({ activeCardId: next.card.id, activeChapterId: next.chapterId, activeGlobalIndex: next.globalIndex });
    await page.waitForFunction(index =>
      document.querySelector('foliate-view')?.renderer?.getContents()?.[0]?.index === index, next.globalIndex);
    console.log(JSON.stringify({ width, bookmarks: ids.length, bookmarkRows, removed: 'ch16-1', selected: next.card.id }));
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error({ errors, preview: (await page.locator('body').innerText()).slice(0, 170) });
    await capture('error');
    throw error;
  } finally {
    await page.close();
  }
}

async function verifyTap(browser, width, height) {
  const checkBack = !!process.env.QY_WEBVIEW_BACK;
  const data = structuredClone(bookData);
  data.flatSections[0].card.rawSourceText = Array.from({ length: 40 }, (_, i) =>
    '写给朋友的信' + i + '，里面画了一条蜿蜒的小河。'.repeat(5)).join('\n\n');
  const page = await browser.newPage({ viewport: { width, height }, offline: true, hasTouch: true });
  const send = data => page.evaluate(message => window.__LUMITALK_READER_BRIDGE__.receive(message), data);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5500);
  try {
    const back = async expected => {
      const result = await page.evaluate(() => {
        window.__LUMITALK_READER_BRIDGE__.receive({ type: 'handleBack', requestId: 42 });
        return window.hostEvents.filter(e => e.type === 'backHandled' && e.requestId === 42).at(-1)?.handled;
      });
      assert.equal(result, expected, 'Android 返回键处理状态不符');
      await page.waitForTimeout(330);
    };
    if (checkBack) await page.evaluate(() => {
      window.hostEvents = [];
      window.ReactNativeWebView = { postMessage: data => window.hostEvents.push(JSON.parse(data)) };
    });
    await page.setContent(html);
    await page.waitForFunction(() => window.__LUMITALK_READER_BRIDGE__ && customElements.get('foliate-view'));
    await send({ type: 'init', bookData: data, dyn: checkBack
      ? { ...dyn, initialTocOpen: true, reviewPlan: { date: null, saving: false } } : dyn });
    await page.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation?.range);
    if (checkBack) {
      const tools = page.getByRole('tab', { name: '本节' });
      await tools.click();
      await page.getByRole('button', { name: '将本节加入复习' }).click();
      assert.deepEqual(await page.evaluate(() => window.hostEvents.find(e => e.event === 'reviewSection')?.args),
        { cardId: 'raw', date: null });
      await send({ type: 'patchDyn', patch: { reviewPlan: { date: '2027-01-01', saving: false } } });
      await page.getByLabel('调整复习日期，当前为 2027-01-01').waitFor();
      await back(true);
      await tools.waitFor({ state: 'hidden' });
      await back(false);
    }
    await page.evaluate(async () => {
      const view = document.querySelector('foliate-view');
      await view.next();
    });
    await page.waitForTimeout(530);
    const points = await page.evaluate(({ width, height }) => {
      const view = document.querySelector('foliate-view');
      const { doc } = view.renderer.getContents()[0];
      const frame = doc.defaultView.frameElement.getBoundingClientRect();
      const options = [];
      for (const p of doc.querySelectorAll('[data-para-idx]')) {
        const text = p.firstChild;
        if (!text || !view.lastLocation.range.intersectsNode(text)) continue;
        const range = doc.createRange();
        for (let pos = 0; pos + 2 <= text.length; pos += 2) {
          range.setStart(text, pos);
          range.setEnd(text, pos + 2);
          const boxes = range.getClientRects();
          if (boxes.length !== 1) continue;
          const rect = boxes[0];
          const x = frame.left + rect.left + rect.width / 2;
          const y = frame.top + rect.top + rect.height / 2;
          if (x < 12 || x > width - 12 || y < 110 || y > height - 110) continue;
          options.push({ x, y, node: text, pos });
        }
      }
      return [0.14, 0.49, 0.83].map((ratio, i) => {
        const score = p => Math.abs(p.x - width * ratio) + Math.abs(p.y - height / 2) * 0.3;
        const { x, y, node, pos } = options.sort((a, b) => score(a) - score(b))[0];
        const range = doc.createRange();
        range.setStart(node, pos);
        range.setEnd(node, pos + 2);
        return { x, y, note: { id: 'tap-' + i, bookId: 'synthetic', cardId: 'raw',
          chapterTitle: '邮局', chapterIndex: 1, bookTitle: '练习册', note: '第' + i + '处', passage: range.toString(),
          createdAt: '2026-01-01T00:00:00.000Z',
          highlight: { color: 'mint', style: 'highlight', cfi: view.getCFI(0, range) },
        } };
      });
    }, { width, height });
    assert(points[0].x / width < 0.28 && points[2].x / width > 0.64);
    await send({ type: 'patchDyn', patch: { bookReadingNotes: points.map(p => p.note) } });
    await page.waitForFunction(() => document.querySelector('foliate-view')
      .renderer.getContents()[0].overlayer.element.childElementCount === 3);
    const current = () => page.evaluate(() => document.querySelector('foliate-view').lastLocation.cfi);
    const before = await current();
    assert(before);
    const results = [];
    for (const i of [1, 0, 2]) {
      const { x, y } = points[i];
      await page.touchscreen.tap(x, y);
      await page.waitForTimeout(490);
      const clicked = await page.getByLabel('删除划线').isVisible();
      const menu = await page.locator('[data-dock-tab]').first().isVisible();
      const moved = (await current()) !== before;
      results.push({ width, i, x: Math.round(x), clicked, menu, moved });
      if (shots) await page.screenshot({ path: join(shots, width + '-tap-' + i + '.png') });
      if (moved) break;
      if (checkBack && i !== 2) {
        const input = page.getByTestId('thought-composer-input');
        const confirm = page.getByRole('alertdialog', { name: '放弃未保存的想法？' });
        const submitted = () => page.evaluate(() => window.hostEvents.filter(e =>
          e.event === 'updateHighlightNote' || e.event === 'saveHighlightNote'));
        await page.getByLabel('写想法', { exact: true }).click();
        await input.waitFor();
        const draft = '第' + i + '处，沿河的树影落在信纸上。';
        assert.equal(await input.inputValue(), '第' + i + '处');
        await input.fill(draft);
        await input.evaluate(el => el.setSelectionRange(2, 6, 'forward'));
        if (i === 1) await back(true);
        else await page.keyboard.press('Escape');
        await confirm.waitFor();
        await page.waitForTimeout(320);
        if (shots) await page.screenshot({ path: join(shots, width + '-confirm-thought.png') });
        await page.keyboard.press('Control+Enter');
        await page.keyboard.press('Meta+Enter');
        assert(await confirm.isVisible());
        if (i === 1) {
          assert.equal((await submitted()).length, 0);
          await back(true);
          assert.equal(await input.inputValue(), draft);
          assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [2, 6]);
          await input.evaluate(el => el.setSelectionRange(7, 7));
          await page.getByTestId('thought-composer-scrim').click({ position: { x: 5, y: 5 } });
          await confirm.getByText('继续编辑').click();
          assert.equal(await input.inputValue(), draft);
          assert.deepEqual(await input.evaluate(el => [el.selectionStart, el.selectionEnd]), [7, 7]);
          await input.press('Control+Enter');
          await page.waitForFunction(() => window.hostEvents.some(e => e.event === 'updateHighlightNote'));
          await back(true);
          await input.press('Control+Enter');
          const [first] = await submitted();
          assert.equal((await submitted()).length, 1);
          assert.equal(first.args.item.id, points[i].note.id);
          assert.equal(first.args.nextNote, draft);
          // 一组立即报告写入失败，另一组让回执超时再迟到。
          if (width === 320) await send({ type: 'resolvePromise', requestId: first.requestId, result: false });
          await page.getByRole('alert').filter({ hasText: '未确认保存，草稿已保留' })
            .waitFor({ timeout: width === 320 ? 2500 : 18000 });
          await page.waitForFunction(() => !document.querySelector('[data-testid="thought-composer-save"]')?.disabled);
          assert.equal(await input.inputValue(), draft);
          await input.press('Meta+Enter');
          await page.waitForFunction(() => window.hostEvents.filter(e => e.event === 'updateHighlightNote').length === 2);
          const [, retry] = await submitted();
          assert.equal(retry.args.nextNote, draft);
          await send({ type: 'resolvePromise', requestId: first.requestId, result: true });
          assert(await page.getByTestId('thought-composer-save').isDisabled(), '旧回执不能提前结束新的保存');
          await send({ type: 'resolvePromise', requestId: retry.requestId, result: true });
          await input.waitFor({ state: 'hidden' });
          await back(false);
        } else {
          await confirm.getByText('放弃修改').click();
          await page.getByLabel('删除划线').waitFor();
          await back(true);
          assert.equal((await submitted()).length, 2);
        }
        assert.equal(await current(), before);
        continue;
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
    }
    console.log(JSON.stringify(results));
    assert.equal(results.filter(r => r.clicked && !r.menu && !r.moved).length, 3, '点按划线不应打开阅读菜单或翻页');
    await page.touchscreen.tap(width / 2, height * 0.78);
    await page.locator('[data-dock-tab]').first().waitFor();
    if (checkBack) {
      await back(true);
      await page.locator('[data-dock-tab]').first().waitFor({ state: 'hidden' });
      await back(false);
      console.log(width, '系统返回、保存失败、重试和放弃草稿通过');
    }
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyDrawer(browser, width, height) {
  const data = structuredClone(bookData);
  const notes = Array.from({ length: 80 }, (_, index) => ({
    id: 'note-' + index, bookId: 'synthetic', cardId: 'raw', chapterTitle: '邮局', chapterIndex: 1,
    bookTitle: '练习册', passage: '第' + index + '封信', note: '归档 ' + index, createdAt: '2026-01-01T00:00:00.000Z',
  }));
  data.flatSections[0].card.rawSourceText = notes.map(n =>
    n.passage + '，给远方的朋友。' + '窗外的麻雀落在树梢。'.repeat(4)).join('\n\n');
  const index = 74;
  const phrase = '给远方的朋友';
  notes[index].passage = phrase;
  notes[index].note = '特别记录 A+7';
  const errors = [];
  async function open(initial) {
    const page = await browser.newPage({ viewport: { width, height }, offline: true, locale: 'zh-CN' });
    page.setDefaultTimeout(5600);
    page.on('pageerror', e => errors.push(e.message));
    await page.evaluate(() => {
      window.hostEvents = [];
      window.ReactNativeWebView = { postMessage: data => {
        const event = JSON.parse(data);
        window.hostEvents.push(event);
        if (event.event === 'navigateSection') {
          const activeCardId = event.args.cardId;
          window.__LUMITALK_READER_BRIDGE__.receive({ type: 'patchDyn', patch: {
            activeCardId, activeChapterId: 'ch-' + activeCardId, activeGlobalIndex: activeCardId === 'raw' ? 0 : 1,
          } });
        }
      } };
    });
    await page.setContent(html);
    await page.waitForFunction(() => window.hostEvents.some(e => e.type === 'ready'));
    await page.evaluate(m => window.__LUMITALK_READER_BRIDGE__.receive(m), {
      type: 'init', bookData: data, ...initial,
    });
    await page.waitForFunction(() => document.querySelector('foliate-view')?.lastLocation?.range);
    return page;
  }
  const page0 = await open({ dyn });
  const cfi = await page0.evaluate(({ index, phrase }) => {
    const view = document.querySelector('foliate-view');
    const doc = view.renderer.getContents()[0].doc;
    const node = doc.getElementById('p-' + index).firstChild;
    const start = node.nodeValue.indexOf(phrase);
    const range = doc.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + phrase.length);
    return view.getCFI(0, range);
  }, { index, phrase });
  await page0.close();
  notes[index].highlight = { color: 'amber', style: 'underline', cfi };
  function onTarget(cfi) {
    const view = document.querySelector('foliate-view');
    const entry = view.renderer.getContents()[0];
    if (entry?.index !== 0) return false;
    const range = view.resolveCFI(cfi).anchor(entry.doc);
    return view.lastLocation.range.comparePoint(range.startContainer, range.startOffset) === 0;
  }
  const first = await open({ dyn: { ...dyn, bookReadingNotes: notes, initialNoteId: notes[index].id } });
  await first.waitForFunction(onTarget, cfi);
  await first.close();
  for (const activeCardId of ['raw', 'guide']) {
    const page = await open({ dyn: {
      ...dyn, bookReadingNotes: notes, activeCardId, initialTocOpen: true,
      activeChapterId: 'ch-' + activeCardId, activeGlobalIndex: activeCardId === 'raw' ? 0 : 1,
    } });
    const capture = async label => {
      if (shots) await page.screenshot({ path: join(shots, width + '-' + activeCardId + '-' + label + '.png') });
    };
    try {
      await page.getByRole('tab', { name: /笔记/ }).click();
      await page.getByText('归档 0', { exact: true }).first().waitFor();
      await page.waitForTimeout(260);
      const n = await page.getByRole('button', { name: /^编辑/ }).count();
      const input = page.getByPlaceholder('筛选原文、想法或章节');
      if (await input.count()) {
        await input.fill('无结果');
        await page.getByText('没有匹配的笔记').waitFor();
        await input.fill('邮局　ａ＋７');
        await page.getByText(notes[index].note, { exact: true }).first().waitFor();
        await input.evaluate(el => el.setSelectionRange(1, 4));
        for (const size of [{width:width >= 900 ? 390 : 1200, height:680}, {width, height}]) {
          await page.setViewportSize(size);
          await page.waitForTimeout(380);
          assert.equal(await input.inputValue(), '邮局　ａ＋７');
          assert.deepEqual(await input.evaluate(el => [el === document.activeElement, el.selectionStart, el.selectionEnd]),
            [true, 1, 4], '切换侧栏和抽屉不应丢失输入焦点与选区');
          assert.equal(await page.locator('[data-toc-drawer]').count(), 1);
        }
      }
      await capture('drawer');
      await page.getByText(notes[index].note, { exact: true }).first().click();
      await page.waitForTimeout(620);
      await capture('return');
      const jumped = await page.evaluate(onTarget, cfi);
      console.log(JSON.stringify({ width, activeCardId, firstMounted: n, jumped }));
      assert(jumped, '从侧栏点击笔记应回到重复句子中已保存的那一处');
      assert(n > 0 && n <= 20);
      assert.equal(await page.evaluate(() => window.hostEvents.filter(e => e.event === 'navigateSection').length), 1);
      await page.evaluate(() => window.__LUMITALK_READER_BRIDGE__.receive({
        type: 'patchDyn', patch: { bookmarkedCardIds: ['raw'] },
      }));
      await page.waitForTimeout(150);
      assert(await page.evaluate(onTarget, cfi));
      assert.deepEqual(errors, []);
    } catch (error) {
      await capture('error');
      console.error({ errors, text: (await page.locator('body').innerText()).slice(0, 180) });
      throw error;
    } finally {
      await page.close();
    }
  }
}

const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  if (process.env.QY_WEBVIEW_TOC) {
    const count = Number(process.env.QY_WEBVIEW_TOC);
    assert(Number.isInteger(count) && count >= 200 && count <= 20000);
    if (!process.env.QY_WEBVIEW_BENCH_ONLY) await verifyToc(browser, 320, 640, count);
    await verifyToc(browser, 390, 844, count);
    await verifyToc(browser, 1280, 820, count);
  } else if (process.env.QY_WEBVIEW_TAP) {
    await verifyTap(browser, 390, 844);
    await verifyTap(browser, 320, 640);
  } else if (process.env.QY_WEBVIEW_DRAWER) {
    await verifyDrawer(browser, 390, 844);
    await verifyDrawer(browser, 1280, 820);
  } else if (process.env.QY_WEBVIEW_NOTES) {
    const count = Number(process.env.QY_WEBVIEW_NOTES);
    assert(Number.isInteger(count) && count >= 30 && count <= 1200);
    await verifyNotes(browser, count);
  } else {
    await verify(browser, 320, 640);
    await verify(browser, 360, 740);
    await verify(browser, 820, 1024);
    await verify(browser, 1280, 820);
  }
} finally {
  await browser.close();
}
