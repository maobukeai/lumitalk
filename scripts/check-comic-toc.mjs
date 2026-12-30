/** 仅在 check-offline-downloads 启动的临时浏览器里复用合成画页。 */
import assert from 'node:assert/strict';

export async function verifyComicToc({ page, origin, capture, width, count }) {
  assert(Number.isInteger(count) && count >= 200 && count <= 20000);
  const current = count - 90;
  const url = await page.evaluate(async ({ count, current }) => {
    const db = await new Promise((resolve, reject) => {
      const opening = indexedDB.open('lumitalk_v2');
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    try {
      const bookId = await new Promise((resolve, reject) => {
        const tx = db.transaction('knowledge_items', 'readwrite');
        const store = tx.objectStore('knowledge_items');
        const request = store.getAll();
        let id;
        request.onsuccess = () => {
          const first = request.result.find(item => item.rawSourceText?.startsWith('<!--LUMITALK_COMIC_V1-->'));
          if (!first) { tx.abort(); return; }
          id = first.bookId;
          const [prefix, json] = first.rawSourceText.split('\n');
          const manifest = JSON.parse(json);
          manifest.pages = manifest.pages.slice(0, 4);
          store.delete(first.id);
          for (let i = 1; i <= count; ++i) {
            const title = '第 ' + i + ' 话 ' + (i === count ? '晴空邮局' : '沿海列车');
            store.put({
              ...first, title, id: 'vol-' + i, chapterId: id + '-' + i, chapterIndex: i, chapterTitle: title,
              sectionTitle: title, contentHash: null, rawSourceText: prefix + '\n' + JSON.stringify(manifest),
              sectionIndex: 0,
            });
          }
        };
        tx.oncomplete = () => resolve(id);
        tx.onabort = () => reject(tx.error || new Error('未找到合成漫画'));
      });
      return '/book/' + encodeURIComponent(bookId) + '?cardId=vol-' + current;
    } finally { db.close(); }
  }, { count, current });
  page.setDefaultTimeout(14000);
  await page.goto(origin + url);
  const toggle = page.getByRole('button', { name:'章节目录', exact:true });
  await toggle.waitFor();
  await page.waitForFunction(() => [...document.images].some(img => img.naturalWidth === 336));
  const mark = page.getByRole('button', {name:'添加书签', exact:true});
  const marked = page.getByRole('button', {name:'取消书签', exact:true});
  await mark.click();
  await marked.waitFor();
  const drawer = page.locator('.lt-comic-drawer');
  const rows = drawer.locator('button').filter({hasText:/第 \d+ 话/});
  const opens = [];
  let mounted;
  for (let i = 0; i < 5; ++i) {
    const ms = await toggle.evaluate(async button => {
      const start = performance.now();
      button.click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Math.round(performance.now() - start);
    });
    await drawer.waitFor();
    mounted = await rows.count();
    opens.push(ms);
    if (i < 4) {
      await page.keyboard.press('Escape');
      await drawer.waitFor({state:'hidden'});
    }
  }
  const active = rows.filter({hasText:'第 ' + current + ' 话'});
  const located = await active.count() > 0 && await active.first().evaluate(b => {
    const r = b.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight;
  });
  const median = [...opens].sort((a,b) => a-b)[2];
  console.log(JSON.stringify({width, count, mounted, located, median, opens}));
  await capture('comic-toc-current');
  if (process.env.QY_COMIC_TOC_BASELINE) return;
  assert(mounted > 10 && mounted < 65 && located);
  const viewport = page.viewportSize();
  const short = {width:Math.max(width, 692), height:320};
  const fullyVisible = async button => button.first().evaluate(b => {
    const r = b.getBoundingClientRect();
    const list = b.closest('.lt-wr-scroll').getBoundingClientRect();
    return r.top >= list.top && r.bottom <= list.bottom;
  });
  await page.setViewportSize(short);
  await page.waitForTimeout(360);
  assert(await fullyVisible(active), '横屏后当前话应留在可见区域');
  await page.setViewportSize(viewport);
  const filter = drawer.getByLabel('搜索漫画章节');
  await filter.fill('不存在的章节');
  await drawer.getByText('没有匹配的章节', {exact:true}).waitFor();
  await filter.fill(String(count).replace(/\d/g, d => String.fromCharCode(65296 + Number(d))) + '　邮局');
  await rows.filter({hasText:'晴空邮局'}).waitFor();
  assert.equal(await rows.count(), 1);
  await capture('comic-toc-filter');
  await filter.press('Escape');
  assert.equal(await filter.inputValue(), '');
  await active.first().waitFor();
  await active.first().focus();
  await page.keyboard.press('Home');
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('第 1 话'));
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.activeElement?.textContent?.includes('晴空邮局'));
  await page.keyboard.press('Enter');
  await drawer.waitFor({state:'hidden'});
  await mark.click();
  await marked.waitFor();
  await toggle.click();
  await drawer.locator('button[aria-current="true"]').filter({hasText:'晴空邮局'}).waitFor();
  const last = rows.filter({hasText:'晴空邮局'});
  await page.setViewportSize(short);
  await page.waitForTimeout(260);
  assert(await fullyVisible(last), '转屏后末话不应消失');
  await capture('comic-toc-landscape');
  await drawer.locator('.lt-wr-scroll').evaluate(list => { list.scrollTop = 0; });
  const first = rows.filter({hasText:'第 1 话'});
  await first.waitFor();
  await page.setViewportSize(viewport);
  await page.waitForTimeout(270);
  assert(await fullyVisible(first), '手动滚动到开头后不应强行回到当前话');
  await drawer.getByRole('button', {name:'定位当前章节'}).click();
  await last.waitFor();
  await drawer.getByRole('button', {name:'仅看书签'}).click();
  await active.waitFor();
  assert.equal(await rows.count(), 2);
  await capture('comic-toc-bookmarks');
  await page.keyboard.press('Escape');
  await drawer.waitFor({state:'hidden'});
  assert(await toggle.evaluate(node => node === document.activeElement));
  console.log(width, '漫画目录定位、书签、筛选、键盘跳转通过');
}
