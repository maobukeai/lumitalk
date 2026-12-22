import { afterEach, describe, expect, it, vi } from 'vitest';
import * as CryptoJS from 'crypto-js';

import { fetchCatalog, searchOpdsCatalog } from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  MANWA_ADULT_CATALOG_URL,
  isManwaPublicPageUrl,
  parseManwaAdultCatalog,
} from '../../src/infrastructure/bookSource/manwaComicSource';
import { resolveMainlandComicDevUrl } from '../../src/infrastructure/bookSource/mainlandComicWebTransport';
import { decodeManwaImage } from '../../src/infrastructure/bookSource/manwaImageDecoder';

const ORIGIN = 'https://manwa.me';
const source = { id: 'manwa-18-cn', catalogUrl: MANWA_ADULT_CATALOG_URL, mediaKind: 'comic' } as const;
const workUrl = `${ORIGIN}/book/12345`;
const chapter1Url = `${ORIGIN}/chapter/67890`;
const chapter2Url = `${ORIGIN}/chapter/67890?page=2`;
const chapterImage1 = 'https://img.example/0001.jpg';
const chapterImage2 = 'https://img.example/0002.jpg';

const listingHtml = `
  <a class="book-card" href="/book/12345" title="简中作品">
    <img alt="简中作品" data-original="https://img.example/cover.jpg">
    <span>更新至第2话</span>
  </a>
  <a href="/booklist?page=2&amp;gender=1&amp;sort=-1">下一页</a>`;
const searchHtml = `<a href="/book/12345" title="简中作品"><img alt="简中作品"></a>`;
const detailHtml = `
  <h1>简中作品</h1>
  <a href="/chapter/67890">第1话</a>
  <a href="/chapter/67891">第2话</a>`;
const chapterPage1 = `
  <div class="page-info">1 / 2</div>
  <img class="content-img" data-r-src="${chapterImage1}">
  <img class="detail-list-comment-lv-img" data-src="https://img.example/comment-avatar.jpg">
  <img src="https://img.example/site-decoration.jpg">`;
const chapterPage2 = `
  <div class="page-info">2 / 2</div>
  <img data-r-src="${chapterImage2}">`;

afterEach(() => vi.unstubAllGlobals());

describe('漫蛙中文 18+ 漫画源', () => {
  it('lists the adult Chinese catalog, searches by title, and resolves every page in the selected chapter', async () => {
    const fetchImpl = vi.fn(async (address: string) => {
      if (address === MANWA_ADULT_CATALOG_URL) return new Response(listingHtml);
      if (address === `${ORIGIN}/booklist?page=2&gender=1&sort=-1`) return new Response(listingHtml.replace('12345', '12346'));
      if (address === `${ORIGIN}/search?keyword=%E7%AE%80%E4%B8%AD%E4%BD%9C%E5%93%81&page=1`) return new Response(searchHtml);
      if (address === workUrl) return new Response(detailHtml);
      if (address === chapter1Url) return new Response(chapterPage1);
      if (address === chapter2Url) return new Response(chapterPage2);
      throw new Error(`unexpected request ${address}`);
    });

    const { catalog } = await fetchCatalog({ catalogUrl: MANWA_ADULT_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.protocol).toBe('manwa_html');
    expect(catalog.books[0]).toMatchObject({ title: '简中作品', comicLanguageTag: 'zh-CN', format: 'comic' });
    expect(catalog.nextPageUrl).toBe(`${ORIGIN}/booklist?page=2&gender=1&sort=-1`);

    const searched = await searchOpdsCatalog({
      catalogUrl: MANWA_ADULT_CATALOG_URL,
      searchUrlTemplate: catalog.searchUrlTemplate!,
      query: '简中作品',
      authType: 'none',
      fetchImpl,
    });
    expect(searched.catalog.books[0]?.title).toBe('简中作品');

    const book = catalog.books[0]!;
    expect(detectComicPreviewProtocol(book, source, catalog)).toBe('manwa_html');
    const chapterList = await fetchComicChapterPreviewList({ book, source, catalog, fetchImpl, forceRefresh: true });
    expect(chapterList).toMatchObject({
      chapters: [{ id: '67890', title: '第1话' }, { id: '67891', title: '第2话' }],
      totalCount: 2,
      isOnlineStream: true,
    });

    const pages = await resolveOnlineComicChapterPages({
      protocol: 'manwa_html',
      book,
      source,
      chapter: chapterList.chapters[0]!,
      fetchImpl,
      forceRefresh: true,
    });
    expect(pages).toEqual([
      { index: 0, src: chapterImage1, contentTransform: 'manwa_aes128_cbc' },
      { index: 1, src: chapterImage2, contentTransform: 'manwa_aes128_cbc' },
    ]);
  });

  it('decrypts a sample AES-CBC page into a recognized image and rejects invalid payloads', () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const words: number[] = [];
    for (let index = 0; index < pngBytes.length; index += 1) {
      words[index >>> 2] = (words[index >>> 2] ?? 0) | (pngBytes[index]! << (24 - (index % 4) * 8));
    }
    const key = CryptoJS.enc.Utf8.parse('my2ecret782ecret');
    const encrypted = CryptoJS.AES.encrypt(
      CryptoJS.lib.WordArray.create(words, pngBytes.length),
      key,
      { iv: key, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 },
    ).ciphertext;
    const encryptedBytes = new Uint8Array(encrypted.sigBytes);
    for (let index = 0; index < encrypted.sigBytes; index += 1) {
      encryptedBytes[index] = (encrypted.words[index >>> 2]! >>> (24 - (index % 4) * 8)) & 0xff;
    }
    expect(decodeManwaImage(encryptedBytes)).toMatchObject({ mimeType: 'image/png' });
    expect([...decodeManwaImage(encryptedBytes).bytes.slice(0, 8)]).toEqual([...pngBytes.slice(0, 8)]);
    expect(() => decodeManwaImage(new Uint8Array([1, 2, 3]))).toThrow('不完整');
  });

  it('rejects catalog lookalikes outside the approved Manwa adult routes', () => {
    expect(() => parseManwaAdultCatalog(listingHtml, new URL('https://manwa.me/booklist?page=1&gender=0')))
      .toThrow('目录地址无效');
    expect(() => parseManwaAdultCatalog(listingHtml, new URL('https://evil.example/booklist?page=1&gender=1')))
      .toThrow('目录地址无效');
  });

  it('relays only public Manwa catalog, work, and chapter routes in local web preview', () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8083' } });
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', true);
    for (const url of [MANWA_ADULT_CATALOG_URL, workUrl, chapter1Url, chapter2Url]) {
      expect(resolveMainlandComicDevUrl(url)).toContain('/__dev_opds_proxy?url=');
      expect(isManwaPublicPageUrl(new URL(url))).toBe(true);
    }
    expect(resolveMainlandComicDevUrl(`${ORIGIN}/booklist?page=1&gender=0&sort=-1`)).toBeUndefined();
    expect(resolveMainlandComicDevUrl(`${ORIGIN}/chapter/67890?token=secret`)).toBeUndefined();
    expect(resolveMainlandComicDevUrl('https://evil.example/chapter/67890')).toBeUndefined();
  });
});

