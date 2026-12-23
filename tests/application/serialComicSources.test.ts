import { describe, expect, it } from 'vitest';
import {
  WOIMH_CATALOG_URL,
  buildWoimhChapterUrl,
  buildWoimhCoverUrl,
  buildWoimhWorkUrl,
  isWoimhCatalogUrl,
  isWoimhImageUrl,
  parseWoimhCatalog,
  parseWoimhChapterPages,
  parseWoimhChapters,
  resolveWoimhWorkId,
} from '../../src/infrastructure/bookSource/woimhComicSource';
import {
  GODA_CATALOG_URL,
  buildGodaChapterApiUrl,
  buildGodaMangaApiUrl,
  buildGodaWorkUrl,
  decodeGodaChapterImages,
  extractGodaMidFromDetail,
  isGodaCatalogUrl,
  isGodaImageUrl,
  parseGodaCatalog,
  parseGodaChapterPagesJson,
  parseGodaChaptersJson,
  resolveGodaWorkSlug,
} from '../../src/infrastructure/bookSource/godaComicSource';
import { normalizeBookSourceCatalogUrl } from '../../src/infrastructure/bookSource/bookSourceClient';

function encodeGodaSample(items: Array<{ order: number; url: string }>): string {
  const b64Alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const subAlpha = '_-9876543210abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const b64 = Buffer.from(JSON.stringify(items), 'utf8').toString('base64url');
  let mapped = '';
  for (const ch of b64) {
    mapped += subAlpha[b64Alpha.indexOf(ch)]!;
  }
  let blocked = '';
  for (let i = 0, idx = 0; i < mapped.length; i += 7, idx += 1) {
    const chunk = mapped.slice(i, i + 7);
    blocked += idx % 2 === 1 ? chunk.split('').reverse().join('') : chunk;
  }
  const total = blocked.length;
  const part3Len = Math.floor(total / 3);
  const part1Len = Math.floor((total - part3Len) / 2);
  const p3 = blocked.slice(0, part3Len);
  const p1 = blocked.slice(part3Len, part3Len + part1Len);
  const p2 = blocked.slice(part3Len + part1Len);
  return `J7r${p1}kD${p2}W4s${p3}nQ`;
}

describe('新增连载与完结漫画源适配器（我爱漫画 / GoDa 漫画）', () => {
  it('normalizeBookSourceCatalogUrl 不会给两家新连载源追加 /catalog.json', () => {
    for (const url of [WOIMH_CATALOG_URL, GODA_CATALOG_URL, 'https://baozimh.org/s/%E6%B5%B7%E8%B4%BC']) {
      expect(normalizeBookSourceCatalogUrl(url)).not.toContain('catalog.json');
    }
  });

  it('我爱漫画：封面直走 tu.petatt.cn 并过滤非当前作品广告图', () => {
    const url = new URL(WOIMH_CATALOG_URL);
    expect(isWoimhCatalogUrl(url)).toBe(true);
    expect(isWoimhCatalogUrl(new URL('https://www.woimh.com/search?keyword=%E6%B5%B7%E8%B4%BC'))).toBe(true);
    expect(isWoimhImageUrl(new URL('https://tu.petatt.cn/book/11747/cover.jpg/0'))).toBe(true);
    expect(isWoimhImageUrl(new URL('https://evil.example/book/11747/cover.jpg/0'))).toBe(false);
    expect(buildWoimhCoverUrl('11747')).toBe('https://tu.petatt.cn/book/11747/cover.jpg/0');

    const catalog = parseWoimhCatalog(`
      <div class="mh-item">
        <a href="/book/mh11747" title="我要终结这场附身">
          <p class="mh-cover" style="background-image: url(https://pic.woimh.com/book/11747/cover.jpg/0)"></p>
        </a>
        <div class="mh-item-detali"><h2 class="title"><a href="/book/mh11747">我要终结这场附身</a></h2></div>
      </div>
      <a href="/booklist?page=2">2</a>
      <a href="/booklist?page=304">304</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://tu.petatt.cn/book/11747/cover.jpg/0');
    expect(catalog.nextPageUrl).toBe('https://www.woimh.com/booklist?page=2');
    expect(resolveWoimhWorkId(WOIMH_CATALOG_URL, catalog.books[0]!)).toBe('11747');
    expect(buildWoimhWorkUrl('11747')).toBe('https://www.woimh.com/book/mh11747');
    expect(buildWoimhChapterUrl('406291-4219537')).toBe('https://www.woimh.com/chapter/406291-4219537');

    const chapters = parseWoimhChapters(`
      <ul id="detail-list-select">
        <li><a href="/chapter/406291-4219537">第01话</a></li>
        <li><a href="/chapter/406292-4219538">第02话</a></li>
      </ul>
    `);
    expect(chapters.map((c) => c.id)).toEqual(['406291-4219537', '406292-4219538']);

    const pages = parseWoimhChapterPages(`
      <img src="http://tu.petatt.cn/book/11833918.jpg/0"/>
      <img src="http://tu.petatt.cn/book/11747/cover.jpg/0"/>
      <img src="http://tu.petatt.cn/book/11747/406291/12477230.jpg/0"/>
    `, '11747');
    expect(pages).toEqual([{ index: 0, src: 'https://tu.petatt.cn/book/11747/406291/12477230.jpg/0' }]);
  });

  it('GoDa 漫画：解析目录、纯 TS 解码页图封包并生成备用线路', () => {
    const url = new URL(GODA_CATALOG_URL);
    expect(isGodaCatalogUrl(url)).toBe(true);
    expect(isGodaCatalogUrl(new URL('https://baozimh.org/s/%E6%B5%B7%E8%B4%BC'))).toBe(true);
    expect(isGodaImageUrl(new URL('https://c-nd2-1.6wm.top/scomic/test/0/0/1.webp'))).toBe(true);
    expect(isGodaImageUrl(new URL('https://evil.example/test.webp'))).toBe(false);

    const catalog = parseGodaCatalog(`
      <a href="/manga/test-slug">
        <div><img src="https://c-nc-1.6wm.top/manga/test-slug/cover.webp"/></div>
        <h3>测试日漫</h3>
      </a>
      <a href="/manga-genre/jp/page/2">2</a>
    `, url);
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]?.coverUrl).toBe('https://c-nc-1.6wm.top/manga/test-slug/cover.webp');
    expect(catalog.nextPageUrl).toBe('https://baozimh.org/manga-genre/jp/page/2');
    expect(resolveGodaWorkSlug(GODA_CATALOG_URL, catalog.books[0]!)).toBe('test-slug');
    expect(buildGodaWorkUrl('test-slug')).toBe('https://baozimh.org/manga/test-slug');
    expect(extractGodaMidFromDetail('<div id="chapterContent" data-ms="7875"></div>')).toBe('7875');
    expect(buildGodaMangaApiUrl('7875')).toBe('https://v2.apikk.top/api/manga/get?mid=7875&mode=all');
    expect(buildGodaChapterApiUrl('7875', '907630')).toBe('https://v2.apikk.top/api/v2/chapter/getinfo?m=7875&c=907630');

    const chapters = parseGodaChaptersJson(JSON.stringify({
      code: 200,
      data: { chapters: [{ id: '907630', attributes: { title: '第1话 启程', order: 1 } }] },
    }));
    expect(chapters).toEqual([{ id: '907630', title: '第1话 启程', chapterNumber: '1' }]);

    const enc = encodeGodaSample([
      { order: 1, url: '/scomic/test-slug/0/0/1.webp' },
      { order: 2, url: '/scomic/test-slug/0/0/2.webp' },
    ]);
    expect(decodeGodaChapterImages(enc)).toHaveLength(2);
    const pages = parseGodaChapterPagesJson(JSON.stringify({
      code: 200,
      data: { info: { images: { line: 2, images: enc } } },
    }));
    expect(pages).toEqual([
      {
        index: 0,
        src: 'https://c-nd2-1.6wm.top/scomic/test-slug/0/0/1.webp',
        fallbackSrc: 'https://t-nd2-1.6wm.top/scomic/test-slug/0/0/1.webp',
      },
      {
        index: 1,
        src: 'https://c-nd2-1.6wm.top/scomic/test-slug/0/0/2.webp',
        fallbackSrc: 'https://t-nd2-1.6wm.top/scomic/test-slug/0/0/2.webp',
      },
    ]);
  });
});
