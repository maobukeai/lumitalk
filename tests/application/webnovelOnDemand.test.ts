import { describe, expect, it, vi } from 'vitest';
import {
  downloadMainlandNovelChapterBatch,
  downloadMainlandNovelTxtBytes,
  MAINLAND_NOVEL_ON_DEMAND_INITIAL_CHAPTERS,
} from '../../src/infrastructure/bookSource/mainlandNovelSources';
import {
  MIAOSHUGE_CATALOG_URL,
  miaoshugeWebnovelSource,
} from '../../src/infrastructure/bookSource/miaoshugeWebnovelSource';
import {
  LUOBA_CATALOG_URL,
  luobaWebnovelSource,
} from '../../src/infrastructure/bookSource/luobaWebnovelSource';

describe('在线网文实时单章加载与目录直抓加速', () => {
  it('支持按需加载的网文首次导入仅抓第 1 章（秒开），不阻塞下载 24 章', async () => {
    const bookUrl = 'https://zaobook.com/xuanhuan/t9001';
    const chapterHtml = (n: number) =>
      `<div class="chapter-content"><h1>第${n}章 开篇</h1><p>这是第 ${n} 章的真实正文内容。</p></div>`;
    const listHtml = `
      <meta property="og:novel:book_name" content="实时加载测试书" />
      <meta property="og:novel:author" content="作者甲" />
      <meta property="og:novel:latest_chapter_url" content="${bookUrl}/30" />
      <ul class="catalog-page-list">
        ${Array.from({ length: 30 }, (_, i) => `<li><a href="/xuanhuan/t9001/${i + 1}">第${i + 1}章 标题${i + 1}</a></li>`).join('')}
      </ul>
    `;
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      requested.push(url);
      if (url === bookUrl) return new Response(listHtml, { status: 200 });
      const m = url.match(/\/xuanhuan\/t9001\/(\d+)$/);
      if (m) return new Response(chapterHtml(Number(m[1])), { status: 200 });
      return new Response('not found', { status: 404 });
    });

    const bytes = await downloadMainlandNovelTxtBytes({ url: bookUrl, fetchImpl });
    const text = new TextDecoder().decode(bytes);

    expect(MAINLAND_NOVEL_ON_DEMAND_INITIAL_CHAPTERS).toBe(1);
    expect(requested).toEqual([bookUrl, `${bookUrl}/1`]);
    expect(text).toContain('这是第 1 章的真实正文内容');
    expect(text).not.toContain('这是第 2 章的真实正文内容');
  });

  it('传入 knownDirectory 时直接请求目标章节页（1 次 HTTP），跳过重复拉书页和目录分页', async () => {
    const bookUrl = 'https://zaobook.com/xuanhuan/t9002';
    const targetUrl = `${bookUrl}/150`;
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      requested.push(url);
      if (url === targetUrl) {
        return new Response(
          `<div class="chapter-content"><h1>第150章 破境</h1><p>精准单章直抓正文。</p></div>`,
          { status: 200 }
        );
      }
      return new Response('unexpected', { status: 404 });
    });

    const chapters = Array.from({ length: 200 }, (_, i) => ({
      id: String(i + 1),
      title: `第${i + 1}章 标题${i + 1}`,
      url: `${bookUrl}/${i + 1}`,
    }));

    const batch = await downloadMainlandNovelChapterBatch({
      url: bookUrl,
      startChapterIndex: 149,
      chapterCount: 1,
      knownDirectory: {
        bookTitle: '直抓测试',
        bookAuthor: '作者乙',
        totalChapters: 200,
        chapters,
      },
      fetchImpl,
    });

    expect(requested).toEqual([targetUrl]);
    expect(batch.chapters).toHaveLength(1);
    expect(batch.chapters[0]).toMatchObject({
      chapterIndex: 150,
      title: '第150章 标题150',
      body: '精准单章直抓正文。',
    });
  });

  it('knownDirectory 缓存链接失效时自动回退到书页重抓', async () => {
    const bookUrl = 'https://zaobook.com/xuanhuan/t9003';
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      requested.push(url);
      if (url === `${bookUrl}/99999`) return new Response('', { status: 404 });
      if (url === bookUrl) {
        return new Response(
          `<meta property="og:novel:book_name" content="回退测试" />
           <meta property="og:novel:author" content="作者丙" />
           <meta property="og:novel:latest_chapter_url" content="${bookUrl}/2" />
           <ul class="catalog-page-list">
             <li><a href="/xuanhuan/t9003/1">第1章</a></li>
             <li><a href="/xuanhuan/t9003/2">第2章 新地址</a></li>
           </ul>`,
          { status: 200 }
        );
      }
      if (url === `${bookUrl}/2`) {
        return new Response(
          `<div class="chapter-content"><h1>第2章 新地址</h1><p>回退后的真实正文。</p></div>`,
          { status: 200 }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const batch = await downloadMainlandNovelChapterBatch({
      url: bookUrl,
      startChapterIndex: 1,
      chapterCount: 1,
      knownDirectory: {
        bookTitle: '回退测试',
        bookAuthor: '作者丙',
        totalChapters: 2,
        chapters: [
          { id: '1', title: '第1章', url: `${bookUrl}/1` },
          { id: '99999', title: '第2章 旧地址', url: `${bookUrl}/99999` },
        ],
      },
      fetchImpl,
    });

    expect(requested).toContain(`${bookUrl}/99999`);
    expect(requested).toContain(bookUrl);
    expect(requested).toContain(`${bookUrl}/2`);
    expect(batch.chapters[0]?.body).toBe('回退后的真实正文。');
  });

  it('妙书阁分类书库页提取真实封面、估算总量与翻页链接，并自动升级旧根路径入口', () => {
    expect(MIAOSHUGE_CATALOG_URL).toBe('https://www.miaodong.cc/sort/all.html');
    expect(miaoshugeWebnovelSource.resolveFetchUrl(new URL('https://www.miaodong.cc/'))).toBe(
      'https://www.miaodong.cc/sort/all.html'
    );
    const sortHtml = `
      <div class="list">
        <dl>
          <dt><a href="/b_91390/"><img src="/public/cover/2c/74/ef/2c74ef01257830595c48e320fdab7ec8.jpg" alt="海南王：杜城"></a></dt>
          <dd><h3><a href="/b_91390/">海南王：杜城</a></h3></dd>
          <dd class="book_other">作者：<span>大魏庄的老四</span></dd>
          <dd class="book_other">状态：连载</dd>
          <dd class="book_other">更新时间：12-23 02:57</dd>
          <dd class="book_other">最新章节：<a href="/b_91390/434.html">第433章 老崔背后的人</a></dd>
        </dl>
      </div>
      <div class="pages">
        <ul class="pagination">
          <li class="page-item disabled"><a class="page-link">3047</a></li>
          <li class="page-item"><a class="page-link" href="/sort/all/2.html">2</a></li>
          <li class="page-item"><a class="page-link" href="/sort/all/50.html">&raquo;</a></li>
        </ul>
      </div>
    `;
    const catalog = miaoshugeWebnovelSource.parseCatalog(sortHtml, new URL(MIAOSHUGE_CATALOG_URL));
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]).toMatchObject({
      title: '海南王：杜城',
      author: '大魏庄的老四',
      coverUrl: 'https://www.miaodong.cc/public/cover/2c/74/ef/2c74ef01257830595c48e320fdab7ec8.jpg',
    });
    expect(catalog.totalResults).toBe(3047);
    expect(catalog.nextPageUrl).toBe('https://www.miaodong.cc/sort/all/2.html');
    expect(miaoshugeWebnovelSource.matchesCatalogUrl(new URL('https://www.miaodong.cc/sort/all/2.html'))).toBe(true);
  });

  it('落吧小说网正确提取真实封面，不被 onerror 中的 this.src 兜底图抢匹配', () => {
    const html = `
      <dl>
        <dt><a href="/134/134540/">
          <img src="/images/134/134540/134540s.jpg" onerror="this.src='/images/nocover.jpg';" alt="夺春情">
        </a></dt>
        <dd><h3><a href="/134/134540/">[言情]夺春情</a></h3></dd>
        <dd class="book_other">作者：<span>锦一</span></dd>
        <dd class="book_other">更新时间：06-08 02:27:11</dd>
        <dd class="book_other">最新章节：<a href="/134/134540/398.html">第398章</a></dd>
      </dl>
    `;
    const catalog = luobaWebnovelSource.parseCatalog(html, new URL(LUOBA_CATALOG_URL));
    expect(catalog.books[0]?.coverUrl).toBe('https://www.luo8.cc/images/134/134540/134540s.jpg');
  });
});
