import { afterEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createKnowledgeUseCases } from '../../src/application/knowledgeUseCases';
import { IndexedDbRepository } from '../../src/infrastructure/database/indexedDbRepository';
import * as assetStore from '../../src/infrastructure/storage/comicAssetStore';
import {
  LocalEndpointConfigStore, MemorySecretStore, createMemoryKeyValueStorage,
} from '../../src/infrastructure/storage/secretStore';
import {
  buildComicSpreads,
  clampComicPageIndex,
  clearComicPageProgress,
  clearMangaDexChapterPagesCache,
  COMIC_PAGE_PROGRESS_STORAGE_KEY,
  findSpreadIndexForPage,
  getCachedMangaDexChapterPages,
  isComicManifestText,
  loadComicPageProgress,
  MANGADEX_CHAPTER_CACHE_MAX_ENTRIES,
  MANGADEX_CHAPTER_CACHE_TTL_MS,
  MAX_COMIC_PAGE_PROGRESS_BOOKS,
  parseComicChapterManifest,
  resolveComicImageUrlForWeb,
  resolveMangaDexChapterPagesCached,
  resolveRecommendedComicPrefs,
  saveComicPageProgress,
  serializeComicChapterManifest,
  setCachedMangaDexChapterPages,
  shouldPreloadNextChapter,
} from '../../src/components/reader/comicManifest';
import {
  buildComicRssVolumePayload,
  buildPepperCarrotVolumePayload,
  downloadMangaDexVolumePayload,
  enhanceMangaDexCatalogUrl,
  parseComicRssOrAtomCatalog,
  parseMangaDexCatalog,
  parsePepperCarrotCatalog,
  resolveMangaDexChapterPages,
} from '../../src/infrastructure/bookSource/comicSourceParser';
import { fetchCatalog, downloadBookBytes, resolveBookItemDownloadUrl } from '../../src/infrastructure/bookSource/bookSourceClient';
import { resolveMainlandComicDevUrl } from '../../src/infrastructure/bookSource/mainlandComicWebTransport';
import { resolveMangaDexDevApiUrl } from '../../src/infrastructure/bookSource/mangaDexWebTransport';
import {
  COMIC_PREVIEW_TIMEOUT_MS,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
  resolveMangaDexChapterPagesCached as resolvePreviewPagesCached,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import { parseOpds12AtomXml } from '../../src/infrastructure/bookSource/opdsParser';
import { extractCbzPreview } from '../../src/infrastructure/documents/cbzParser';
import { extractZipEntryBytes, parseDocument, parseZipEntries } from '../../src/infrastructure/documents/documentParser';
import {
  clearAllComicAssets,
  deleteComicAssetsForBook,
  getComicAssetRecord,
  getComicAssetUrl,
  saveComicAssets,
} from '../../src/infrastructure/storage/comicAssetStore';

/** 构造合法最小未压缩 ZIP / CBZ 归档字节（含 Local File Header + Central Directory + EOCD） */
function buildStoredZipBytes(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.bytes;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, 0, true); // stored
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, data);
    cdParts.push(cdh);
    offset += lfh.length + data.length;
  }

  const cdOffset = offset;
  const cdSize = cdParts.reduce((s, p) => s + p.length, 0);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/** 构造带 IHDR 宽高的最小合法 PNG 文件头 */
function makeMinimalPng(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(8, 13, false);
  buf.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  clearComicPageProgress();
  clearMangaDexChapterPagesCache();
  await clearAllComicAssets();
});

describe('comic manifest & dual-mode RTL/Webtoon spread layout', () => {
  it('serializes and parses comic chapter manifest cleanly', () => {
    const raw = serializeComicChapterManifest({
      v: 1,
      layoutHint: 'manga_rtl',
      chapterTitle: '第 1 话',
      assetBookId: 'book-123',
      pages: [
        { index: 0, assetKey: 'p0001', mimeType: 'image/png', width: 800, height: 1200 },
        { index: 1, assetKey: 'p0002', mimeType: 'image/png', width: 1600, height: 1100 },
      ],
    });
    expect(isComicManifestText(raw)).toBe(true);
    const parsed = parseComicChapterManifest(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.layoutHint).toBe('manga_rtl');
    expect(parsed?.assetBookId).toBe('book-123');
    expect(parsed?.pages).toHaveLength(2);
    expect(parsed?.pages[1]?.width).toBe(1600);
  });

  it('builds RTL manga spreads with cover-alone offset and wide-spread isolation', () => {
    const pages = [
      { width: 800, height: 1200 }, // 0: 封面
      { width: 800, height: 1200 }, // 1: 页 2
      { width: 800, height: 1200 }, // 2: 页 3
      { width: 1800, height: 1200 }, // 3: 跨页宽图（ratio=1.5 >= 1.15）
      { width: 800, height: 1200 }, // 4: 页 5
      { width: 800, height: 1200 }, // 5: 页 6
    ];

    const spreads = buildComicSpreads(pages, {
      mode: 'spread',
      direction: 'rtl',
      coverAlone: true,
    });

    expect(spreads).toHaveLength(4);
    // 封面独页
    expect(spreads[0]!.pageIndices).toEqual([0]);
    expect(spreads[0]!.displayOrderIndices).toEqual([0]);
    // 日漫 RTL 对开：逻辑 [1, 2]，屏幕从左到右为 [2, 1]（右页先看）
    expect(spreads[1]!.pageIndices).toEqual([1, 2]);
    expect(spreads[1]!.displayOrderIndices).toEqual([2, 1]);
    // 横向跨页宽图强制独屏完整显示
    expect(spreads[2]!.pageIndices).toEqual([3]);
    expect(spreads[2]!.isWideSpread).toBe(true);
    // 后续恢复正常 RTL 对开 [4, 5] -> 渲染 [5, 4]
    expect(spreads[3]!.pageIndices).toEqual([4, 5]);
    expect(spreads[3]!.displayOrderIndices).toEqual([5, 4]);

    expect(findSpreadIndexForPage(spreads, 2)).toBe(1);
    expect(findSpreadIndexForPage(spreads, 3)).toBe(2);
  });

  it('recommends webtoon for Korean/Chinese strips and RTL spread for desktop manga', () => {
    expect(resolveRecommendedComicPrefs('webtoon', true)).toEqual({
      mode: 'webtoon',
      direction: 'rtl',
    });
    expect(resolveRecommendedComicPrefs('manga_rtl', true)).toEqual({
      mode: 'spread',
      direction: 'rtl',
    });
    expect(resolveRecommendedComicPrefs('manga_rtl', false)).toEqual({
      mode: 'single',
      direction: 'rtl',
    });
  });
});

describe('CBZ archive parser & comicAssetStore persistence', () => {
  it('漫画图片写入或入架失败时清理临时图片，重试后才显示在书架上', async () => {
    const repository = new IndexedDbRepository({ indexedDB: new IDBFactory(), dbName: 'comic-import' });
    const knowledge = createKnowledgeUseCases({
      repository,
      secretStore: new MemorySecretStore(),
      endpointConfigStore: new LocalEndpointConfigStore({ storage: createMemoryKeyValueStorage() }),
    });
    await repository.initialize();
    try {
      const preview = await knowledge.previewDocumentImport({
        fileName: 'test.cbz', localOnly: true,
        bytes: buildStoredZipBytes([{ name: '1.png', bytes: makeMinimalPng(800, 1200) }]),
      });
      const manifest = parseComicChapterManifest(preview.cards[0]!.rawSourceText)!;
      const readPage = () => getComicAssetRecord(manifest.assetBookId!, manifest.pages[0]!.assetKey!);
      const commit = () => knowledge.commitDocumentImport({ cards: preview.cards, skipDuplicates: true });
      vi.spyOn(assetStore, 'saveComicAssets').mockRejectedValueOnce(new Error('空间不足'));
      await expect(commit()).rejects.toThrow('空间不足');
      expect(await repository.knowledgeRepo.listItems()).toHaveLength(0);

      vi.spyOn(repository, 'runInTransaction').mockRejectedValueOnce(new Error('数据库繁忙'));
      await expect(commit()).rejects.toThrow('数据库繁忙');
      expect(await readPage()).toBeNull();
      expect((await commit()).createdItems).toHaveLength(1);
      expect(await readPage()).toBeTruthy();
      expect(await repository.knowledgeRepo.listItems()).toHaveLength(1);
    } finally {
      vi.restoreAllMocks();
      await repository.close();
    }
  });

  it('previews the first valid CBZ page in natural order', async () => {
    const firstValid = makeMinimalPng(720, 1080);
    const bytes = buildStoredZipBytes([
      { name: '10.png', bytes: makeMinimalPng(900, 1600) },
      { name: '1.png', bytes: new Uint8Array([1, 2, 3]) },
      { name: '2.png', bytes: firstValid },
    ]);
    const preview = await extractCbzPreview(bytes, { parseZipEntries, extractZipEntryBytes });
    expect(preview).toEqual({ bytes: firstValid, mimeType: 'image/png', totalPages: 3 });
  });

  it('parses multi-chapter CBZ archive with natural page ordering, ComicInfo.xml, and stores/deletes assets', async () => {
    const comicInfo = new TextEncoder().encode(
      `<ComicInfo><Series>剑风传奇</Series><Writer>三浦建太郎</Writer><Manga>YesAndRightToLeft</Manga></ComicInfo>`
    );
    const zipBytes = buildStoredZipBytes([
      { name: 'ComicInfo.xml', bytes: comicInfo },
      { name: 'ch02/10.png', bytes: makeMinimalPng(800, 1200) },
      { name: 'ch02/2.png', bytes: makeMinimalPng(800, 1200) },
      { name: 'ch01/1.png', bytes: makeMinimalPng(800, 1200) },
      { name: 'ch01/2.png', bytes: makeMinimalPng(1600, 1100) },
      { name: '__MACOSX/ch01/._1.png', bytes: new Uint8Array([1, 2, 3]) },
    ]);

    const parsed = await parseDocument({
      fileName: 'berserk-vol1.cbz',
      bytes: zipBytes,
    });

    expect(parsed.format).toBe('cbz');
    expect(parsed.isEmpty).toBe(false);
    expect(parsed.bookTitle).toBe('剑风传奇');
    expect(parsed.bookAuthor).toBe('三浦建太郎');
    expect(parsed.comicLayoutHint).toBe('manga_rtl');
    expect(parsed.chapters).toHaveLength(2);
    expect(parsed.chapters?.[0]?.chapterTitle).toBe('ch01');
    expect(parsed.chapters?.[1]?.chapterTitle).toBe('ch02');
    expect(parsed.comicAssets).toHaveLength(4);
    expect(parsed.coverImageUri).toMatch(/^data:image\/png;base64,/);

    const ch1Manifest = parseComicChapterManifest(parsed.chapters?.[0]?.rawSourceText);
    expect(ch1Manifest?.pages).toHaveLength(2);
    expect(ch1Manifest?.pages[1]?.width).toBe(1600);

    // 资产存取与彻底删除
    const nsId = parsed.comicAssetNamespaceId!;
    await saveComicAssets(nsId, parsed.comicAssets!);
    const rec = await getComicAssetRecord(nsId, ch1Manifest!.pages[0]!.assetKey!);
    expect(rec).not.toBeNull();
    const url = await getComicAssetUrl(nsId, ch1Manifest!.pages[0]!.assetKey!);
    expect(url).toBeTruthy();

    await deleteComicAssetsForBook(nsId);
    const afterDelete = await getComicAssetRecord(nsId, ch1Manifest!.pages[0]!.assetKey!);
    expect(afterDelete).toBeNull();
  });
});

describe('Comic source protocol parsers (MangaDex, Pepper&Carrot, RSS, OPDS CBZ)', () => {
  it('uses HTTPS for Dinosaur Comics images from its legacy RSS links', () => {
    const feedUrl = 'https://www.qwantz.com/rssfeed.php';
    const rss = '<rss><channel><title>Dinosaur Comics</title><item><title>Example</title>' +
      '<description><![CDATA[<img src="http://www.qwantz.com/comics/example.png">]]></description>' +
      '</item></channel></rss>';
    const item = parseComicRssOrAtomCatalog(rss, feedUrl)?.books[1];
    expect(item?.coverUrl).toBe('https://www.qwantz.com/comics/example.png');
    const payload = buildComicRssVolumePayload(rss, item!.downloadUrl!);
    expect(payload.chapters[0]?.pages[0]?.src).toBe('https://www.qwantz.com/comics/example.png');
  });

  it('keeps adult ratings and limits simplified catalogs to zh chapters', async () => {
    const catalogUrl = 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh&contentRating[]=erotica&contentRating[]=pornographic';
    const catalog = parseMangaDexCatalog({
      data: [{ id: 'adult-preview', attributes: { title: { en: 'Example' } }, relationships: [] }],
    }, catalogUrl);
    const requests: URL[] = [];
    const preview = await fetchComicChapterPreviewList({
      book: catalog.books[0]!,
      source: { id: 'adult-preview-example', catalogUrl, mediaKind: 'comic' },
      catalog,
      fetchImpl: async (value) => {
        requests.push(new URL(value));
        return Response.json({ data: [
          { id: 'english', attributes: { chapter: '1', pages: 12, translatedLanguage: 'en' } },
          { id: 'traditional', attributes: { chapter: '1', pages: 4, translatedLanguage: 'zh-hk' } },
          { id: 'readable', attributes: { chapter: '2', pages: 3, translatedLanguage: 'zh' } },
        ] });
      },
    });

    expect(requests.map((url) => url.searchParams.getAll('contentRating[]'))).toEqual([
      ['erotica', 'pornographic'],
    ]);
    expect(requests.map((url) => url.searchParams.getAll('translatedLanguage[]'))).toEqual([
      ['zh'],
    ]);
    expect(preview.chapters.map(({ id }) => id)).toEqual(['readable']);
  });

  it('returns the first readable MangaDex page without waiting for subsequent requests', async () => {
    const catalogUrl = 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh-hk';
    const catalog = parseMangaDexCatalog({
      data: [{ id: 'preview-cursor', attributes: { title: { en: 'Example' } } }],
    }, catalogUrl);
    const source = { id: 'preview-cursor', catalogUrl, mediaKind: 'comic' as const };
    const row = (id: string, chapter: string, translatedLanguage: string, externalUrl?: string) =>
      ({ id, attributes: { chapter, pages: 8, translatedLanguage, externalUrl } });
    const upstream = [
      row('outside', '1', 'zh-hk', 'https://publisher.example/a'),
      {
        ...row('chapter-one-traditional', '2', 'zh-hk'),
        relationships: [
          { type: 'scanlation_group', attributes: { name: ' 译制组甲 ' } },
          { type: 'scanlation_group', attributes: { name: '译制组甲' } },
          { type: 'scanlation_group', attributes: { name: '译制组乙' } },
          { type: 'scanlation_group' },
          { type: 'user', attributes: { name: 'Uploader' } },
        ],
      },
      {
        ...row('chapter-one-simplified', '2', 'zh'),
        relationships: [{ type: 'scanlation_group', attributes: { name: '另一版本' } }],
      },
      row('chapter-two', '3', 'zh-hk'),
      row('chapter-three', '4', 'zh'),
    ];
    const fetchImpl = vi.fn(async (value: string) => {
      const request = new URL(value);
      expect(request.searchParams.get('includeExternalUrl')).toBe('0');
      expect(request.searchParams.getAll('translatedLanguage[]')).toEqual(['zh-hk']);
      expect(request.searchParams.getAll('includes[]')).toEqual(['scanlation_group']);
      const offset = Number(request.searchParams.get('offset') ?? 0);
      const limit = Number(request.searchParams.get('limit'));
      return Response.json({ data: upstream.slice(offset, offset + limit), total: upstream.length });
    });
    const preview = await fetchComicChapterPreviewList({ book: catalog.books[0]!, catalog, source, limit: 3, fetchImpl });
    expect(preview.chapters.map(({ id }) => id)).toEqual(['chapter-one-traditional']);
    expect(preview.chapters[0]?.scanlationCredit).toBe('译制组甲、译制组乙');
    expect(preview.nextOffset).toBe(3);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const next = await fetchComicChapterPreviewList({ book: catalog.books[0]!, catalog, source, offset: preview.nextOffset, limit: 3, fetchImpl });
    expect(next.chapters.map(({ id }) => id)).toEqual(['chapter-two']);
    expect(next.chapters[0]?.scanlationCredit).toBeUndefined();
    expect(next.hasMoreChapters).toBe(false);
  });

  it('bounds the whole MangaDex chapter lookup when an unusable page is followed by a stalled request', async () => {
    vi.useFakeTimers();
    try {
      const catalogUrl = 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh';
      const catalog = parseMangaDexCatalog({
        data: [{ id: 'preview-deadline', attributes: { title: { en: 'Example' } }, relationships: [] }],
      }, catalogUrl);
      const fetchImpl = vi.fn((value: string, _init?: RequestInit) => new Promise<Response>((resolve) => {
        if (new URL(value).searchParams.has('offset')) return;
        setTimeout(() => resolve(Response.json({
          total: 2,
          data: [{ id: 'external', attributes: { translatedLanguage: 'zh', pages: 0 } }],
        })), 6_000);
      }));
      const pending = fetchComicChapterPreviewList({
        book: catalog.books[0]!, catalog, limit: 1, fetchImpl,
        source: { id: 'preview-deadline', catalogUrl, mediaKind: 'comic' },
      });
      const result = expect(pending).rejects.toThrow(/在线章节预览超时/);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(COMIC_PREVIEW_TIMEOUT_MS - 6_000);
      await result;
      expect(fetchImpl.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the same local backend for MangaDex catalog, feed and page nodes without retrying an HTTP refusal', async () => {
    const catalogUrl = 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh';
    const mangaId = '6e5ddee5-eccb-48cc-b6bb-43488cc9791f';
    const chapterId = '37ca4917-8d4a-46e9-8396-47c556d4fb20';
    const catalog = parseMangaDexCatalog({
      data: [{ id: mangaId, attributes: { title: { en: 'Example' } }, relationships: [] }],
    }, catalogUrl);
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8091' } });
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', true);
    const fetchImpl = vi.fn(async (_url: string, _request?: RequestInit) => new Response(null, { status: 403 }));
    vi.stubGlobal('fetch', fetchImpl);
    await expect(fetchCatalog({ catalogUrl, authType: 'none' })).rejects.toThrow(/HTTP 403/);
    await expect(fetchComicChapterPreviewList({
      book: catalog.books[0]!, catalog,
      source: { id: 'preview-browser', catalogUrl, mediaKind: 'comic' },
    })).rejects.toThrow(/HTTP 403/);
    await expect(resolveMangaDexChapterPages({ chapterId })).rejects.toThrow(/HTTP 403/);
    await expect(downloadBookBytes({
      url: catalog.books[0]!.downloadUrl!, format: 'comic', catalogUrl, authType: 'none',
    })).rejects.toThrow(/HTTP 403/);

    expect(fetchImpl).toHaveBeenCalledTimes(4);
    const targets = fetchImpl.mock.calls.map(([address, request]) => {
      const relay = new URL(address);
      expect(relay.origin).toBe('http://localhost:8091');
      expect(relay.pathname).toBe('/__dev_opds_proxy');
      expect(request?.credentials).toBe('omit');
      const target = new URL(relay.searchParams.get('url')!);
      expect(target.origin).toBe('https://api.mangadex.org');
      return target.pathname;
    });
    expect(targets).toEqual(['/manga', `/manga/${mangaId}/feed`, `/at-home/server/${chapterId}`, `/manga/${mangaId}/feed`]);
  });

  it('does not send nonpublic MangaDex requests through the local backend', () => {
    const catalogUrl = 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh';
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8091' } });
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', true);
    expect(resolveMangaDexDevApiUrl(catalogUrl)).toContain('/__dev_opds_proxy?url=');
    expect(resolveMangaDexDevApiUrl('https://api.mangadex.org/user/me')).toBeUndefined();
    expect(resolveMangaDexDevApiUrl('https://api.mangadex.org.example/manga')).toBeUndefined();
    expect(resolveMangaDexDevApiUrl('https://api.mangadex.org/manga?access_token=secret')).toBeUndefined();
    expect(resolveMangaDexDevApiUrl(catalogUrl, { method: 'POST' })).toBeUndefined();
    expect(resolveMangaDexDevApiUrl(catalogUrl, { headers: { Authorization: 'Bearer fixture' } })).toBeUndefined();
    expect(resolveMangaDexDevApiUrl(catalogUrl, { credentials: 'include' })).toBeUndefined();
    vi.stubGlobal('window', { location: { hostname: 'review.example', origin: 'https://review.example' } });
    expect(resolveMangaDexDevApiUrl(catalogUrl)).toBeUndefined();
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8091' } });
    vi.stubGlobal('__DEV__', false);
    expect(resolveMangaDexDevApiUrl(catalogUrl)).toBeUndefined();
    vi.stubGlobal('__DEV__', undefined);
    expect(resolveMangaDexDevApiUrl(catalogUrl)).toBeUndefined();
  });

  it('relays only public Mainland comic HTML in local Web development', () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost', origin: 'http://localhost:8091' } });
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', true);
    const catalogUrl = 'https://comic.bh3.com/book';
    for (const url of [
      catalogUrl,
      `${catalogUrl}/1007/get_chapter`,
      `${catalogUrl}/1007/3`,
      'https://www.manhuazhijia.cc/comic/douluodaluiijueshitangmen',
      'https://www.manhuazhijia.cc/chapter/8694402',
      'https://www.manhuazhijia.cc/category?region=%E5%9B%BD%E6%BC%AB&page=2',
    ]) {
      const relay = new URL(resolveMainlandComicDevUrl(url)!);
      expect(relay.pathname).toBe('/__dev_opds_proxy');
      expect(relay.searchParams.get('url')).toBe(url);
    }
    expect(resolveMainlandComicDevUrl('https://comic.bh3.com.example/book')).toBeUndefined();
    expect(resolveMainlandComicDevUrl('https://comic.bh3.com/book?token=secret')).toBeUndefined();
    expect(resolveMainlandComicDevUrl('https://www.manhuazhijia.cc/search?q=漫画')).toBeUndefined();
    expect(resolveMainlandComicDevUrl('https://www.manhuazhijia.cc/category?region=日本')).toBeUndefined();
    expect(resolveMainlandComicDevUrl('https://www.manhuazhijia.cc/category?region=国漫&page=2&other=x')).toBeUndefined();
    expect(resolveMainlandComicDevUrl(catalogUrl, { headers: { Cookie: 'session=example' } })).toBeUndefined();
    expect(resolveMainlandComicDevUrl(catalogUrl, { credentials: 'include' })).toBeUndefined();
    vi.stubGlobal('__DEV__', false);
    expect(resolveMainlandComicDevUrl(catalogUrl)).toBeUndefined();
  });

  it('obtains a new MangaDex page address on manual retry', async () => {
    let version = 0;
    const fetchImpl = async () => Response.json({
      baseUrl: 'https://img.mangadex.network',
      chapter: { hash: `release${++version}`, data: ['p.jpg'], dataSaver: ['s.jpg'] },
    });
    const opts = { chapterId: 'manual-preview-refresh', fetchImpl };
    const [first, parallel] = await Promise.all([resolvePreviewPagesCached(opts), resolvePreviewPagesCached(opts)]);
    expect(parallel).toEqual(first);
    expect(version).toBe(1);
    expect(await resolvePreviewPagesCached(opts)).toEqual(first);
    const retry = await resolvePreviewPagesCached({ ...opts, forceRefresh: true });
    expect(retry[0]?.src).toContain('/release2/');
  });

  it('does not let an old MangaDex request overwrite an explicitly refreshed chapter', async () => {
    let finishOld!: (response: Response) => void;
    const old = new Promise<Response>((resolve) => { finishOld = resolve; });
    const result = (hash: string) => Response.json({
      baseUrl: 'https://img.mangadex.network', chapter: { hash, data: ['sample.jpg'] },
    });
    const chapterId = 'refresh-not-overwritten';
    const pending = resolvePreviewPagesCached({ chapterId, fetchImpl: () => old });
    const refreshed = await resolvePreviewPagesCached({ chapterId, fetchImpl: async () => result('new'), forceRefresh: true });
    finishOld(result('old'));
    await pending;
    const unexpectedNetwork = vi.fn(async () => result('unexpected'));
    expect(await resolvePreviewPagesCached({ chapterId, fetchImpl: unexpectedNetwork })).toEqual(refreshed);
    expect(unexpectedNetwork).not.toHaveBeenCalled();
  });

  it('honors the MangaDex image cooldown before another network request', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2000-01-01T00:00:00Z'));
    try {
      const reset = Math.floor(Date.now() / 1000) + 5;
      const fetchImpl = vi.fn(async () => new Response(null, {
        status: 429, headers: { 'X-RateLimit-Retry-After': String(reset) },
      }));
      await expect(resolveMangaDexChapterPages({ chapterId: 'limited', fetchImpl })).rejects.toThrow(/5 秒/);
      await expect(resolveMangaDexChapterPages({ chapterId: 'during-cooldown', fetchImpl })).rejects.toThrow(/HTTP 429/);
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(5000);
      const retry = vi.fn(async () => Response.json({
        baseUrl: 'https://img.mangadex.network', chapter: { hash: 'ok', data: ['p.jpg'] },
      }));
      await expect(resolveMangaDexChapterPages({ chapterId: 'after-cooldown', fetchImpl: retry })).resolves.toHaveLength(1);
      expect(retry).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a single RSS comic attached to its original item after the feed reorders', async () => {
    const url = 'https://comic.example/feed/';
    const item = (id: string) => `<item><title>${id}</title><guid>${id}</guid>` +
      `<description><![CDATA[<img src="https://comic.example/${id}.png">]]></description></item>`;
    const rss = (...ids: string[]) => `<rss><channel><title>Comic</title>${ids.map(item).join('')}</channel></rss>`;
    const catalog = parseComicRssOrAtomCatalog(rss('original', 'next'), url)!;
    const book = catalog.books[1]!;
    const source = { id: 'stable-rss-test', catalogUrl: url, mediaKind: 'comic' as const };
    const reordered = rss('new', 'next', 'original');
    const fetchImpl = vi.fn(async (address: string) => {
      expect(address).toBe(url);
      return new Response(reordered, { headers: { 'content-type': 'application/rss+xml' } });
    });
    const preview = await fetchComicChapterPreviewList({ book, source, catalog, fetchImpl });
    expect(preview.chapters[0]).toMatchObject({ id: 'original', title: 'original', pagesCount: 1 });
    const pages = await resolveOnlineComicChapterPages({ book, source, chapter: preview.chapters[0]!, fetchImpl });
    expect(pages[0]?.src).toBe('https://comic.example/original.png');
    const downloaded = await downloadBookBytes({ url: book.downloadUrl!, format: 'comic', catalogUrl: url, authType: 'none', fetchImpl });
    expect(JSON.parse(new TextDecoder().decode(downloaded.bytes)).title).toBe('original');
    const legacyUrl = new URL(book.downloadUrl!);
    legacyUrl.searchParams.delete('lumitalk_rss_item');
    const legacyDownloadUrl = resolveBookItemDownloadUrl(url, catalog, { ...book, downloadUrl: legacyUrl.href });
    const legacyDownloaded = await downloadBookBytes({ url: legacyDownloadUrl, format: 'comic', catalogUrl: url, authType: 'none', fetchImpl });
    expect(JSON.parse(new TextDecoder().decode(legacyDownloaded.bytes)).title).toBe('original');
    expect(() => buildComicRssVolumePayload(rss('new', 'next'), book.downloadUrl!)).toThrow(/移出订阅目录/);
  });

  it('loads every MangaDex feed page before filtering and deduplicating chapters', async () => {
    const requests: URL[] = [];
    const chapter = (id: string, number: string, pages: number) => ({
      id, attributes: { chapter: number, translatedLanguage: 'zh', pages },
    });
    const payload = await downloadMangaDexVolumePayload({
      feedUrl: 'https://api.mangadex.org/manga/example/feed?limit=2&translatedLanguage[]=zh&contentRating[]=pornographic',
      fetchImpl: async (input) => {
        const url = new URL(input);
        requests.push(url);
        const offset = Number(url.searchParams.get('offset'));
        const data = offset === 0
          ? [chapter('external', '0', 0), chapter('first', '1', 4)]
          : [chapter('better-copy', '1', 8), chapter('second', '2', 5)];
        return new Response(JSON.stringify({ data, total: 4 }), { status: 200 });
      },
    });
    expect(requests.map((url) => url.searchParams.get('offset'))).toEqual(['0', '2']);
    expect(requests.every((url) => url.searchParams.get('contentRating[]') === 'pornographic')).toBe(true);
    expect(payload.chapters.map((ch) => ch.remoteResolver?.chapterId)).toEqual(['better-copy', 'second']);
  });

  it('checks later pages before falling back to another language', async () => {
    const requests: URL[] = [];
    const payload = await downloadMangaDexVolumePayload({
      feedUrl: 'https://api.mangadex.org/manga/example/feed?limit=1&translatedLanguage[]=zh',
      fetchImpl: async (input) => {
        const url = new URL(input);
        requests.push(url);
        const second = url.searchParams.get('offset') === '1';
        return new Response(JSON.stringify({ total: 2, data: [{
          id: second ? 'readable' : 'external',
          attributes: { chapter: second ? '2' : '1', translatedLanguage: 'zh', pages: second ? 1 : 0 },
        }] }), { status: 200 });
      },
    });
    expect(requests).toHaveLength(2);
    expect(requests.every((url) => url.searchParams.getAll('translatedLanguage[]').join() === 'zh')).toBe(true);
    expect(payload.chapters[0]!.remoteResolver?.chapterId).toBe('readable');
  });

  it('does not fall back from simplified to traditional chapters and retains the adult rating', async () => {
    const requests: URL[] = [];
    await expect(downloadMangaDexVolumePayload({
      feedUrl: 'https://api.mangadex.org/manga/example/feed?limit=2&translatedLanguage[]=zh&contentRating[]=pornographic',
      fetchImpl: async (input) => {
        const url = new URL(input);
        requests.push(url);
        return new Response(JSON.stringify({ data: [], total: 0 }));
      },
    })).rejects.toThrow('中文章节');
    expect(requests.map((url) => url.searchParams.get('offset'))).toEqual(['0']);
    expect(requests.every((url) => url.searchParams.get('contentRating[]') === 'pornographic')).toBe(true);
    expect(requests.every((url) => url.searchParams.getAll('translatedLanguage[]').join() === 'zh')).toBe(true);
  });

  it('stops before requesting another page when cancelled', async () => {
    const controller = new AbortController();
    let requests = 0;
    await expect(downloadMangaDexVolumePayload({
      feedUrl: 'https://api.mangadex.org/manga/example/feed?limit=1',
      signal: controller.signal,
      fetchImpl: async () => {
        requests += 1;
        controller.abort();
        return new Response(JSON.stringify({ data: [{ id: 'one' }], total: 2 }));
      },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(requests).toBe(1);
  });

  it('keeps MangaDex content ratings and rejects an English-only response for a Chinese catalog', async () => {
    const catalog = parseMangaDexCatalog({
      data: [{ id: 'adult-id', attributes: { title: { en: 'Example' }, tags: [] }, relationships: [] }],
    }, 'https://api.mangadex.org/manga?availableTranslatedLanguage[]=zh&contentRating[]=pornographic');
    const feedUrl = catalog.books[0]!.downloadUrl!;
    expect(new URL(feedUrl).searchParams.getAll('contentRating[]')).toEqual(['pornographic']);
    expect(new URL(catalog.searchUrlTemplate!).searchParams.getAll('contentRating[]')).toEqual(['pornographic']);

    const requests: string[] = [];
    await expect(downloadMangaDexVolumePayload({
      feedUrl,
      fetchImpl: async (url) => {
        requests.push(url);
        return new Response(JSON.stringify({ data: requests.length === 1 ? [] : [
          { id: 'chapter', attributes: { chapter: '1', translatedLanguage: 'en', pages: 1 } },
        ] }), { status: 200 });
      },
    })).rejects.toThrow('中文章节');
    expect(requests).toHaveLength(1);
    for (const url of requests) {
      expect(new URL(url).searchParams.getAll('contentRating[]')).toEqual(['pornographic']);
      expect(new URL(url).searchParams.getAll('translatedLanguage[]')).not.toContain('en');
    }
  });

  it('keeps legacy Chinese originals in Chinese when an older cached book still asks for English', async () => {
    const catalogUrl = 'https://api.mangadex.org/manga?originalLanguage[]=zh&order[followedCount]=desc';
    const catalog = parseMangaDexCatalog({ data: [
      { id: 'legacy-cn', attributes: { title: { zh: '原创漫画' }, availableTranslatedLanguages: ['zh', 'zh-hk', 'en'] } },
      { id: 'en-only', attributes: { title: { en: 'No Chinese chapters' }, availableTranslatedLanguages: ['en'] } },
    ] }, catalogUrl);
    expect(catalog.books.map(({ id }) => id)).toEqual(['md-legacy-cn']);
    const book = catalog.books[0]!;
    expect(new URL(book.downloadUrl!).searchParams.getAll('translatedLanguage[]')).toEqual(['zh']);
    const legacyUrl = `${book.downloadUrl}&translatedLanguage[]=en`;
    const fetchImpl = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.getAll('translatedLanguage[]')).toEqual(['zh']);
      return Response.json({ data: [
        { id: 'english', attributes: { chapter: '1', pages: 12, translatedLanguage: 'en' } },
        { id: 'chinese', attributes: { chapter: '1', pages: 4, translatedLanguage: 'zh-hk' } },
        { id: 'simplified', attributes: { chapter: '2', pages: 5, translatedLanguage: 'zh' } },
      ] });
    });

    const preview = await fetchComicChapterPreviewList({
      book: { ...book, downloadUrl: legacyUrl },
      source: { id: 'legacy-cn-source', catalogUrl, mediaKind: 'comic' },
      catalog,
      fetchImpl,
    });
    const downloaded = await downloadBookBytes({
      url: legacyUrl, catalogUrl, format: 'comic', authType: 'none', fetchImpl,
    });
    const payload = JSON.parse(new TextDecoder().decode(downloaded.bytes));
    expect(preview.chapters.map(({ id }) => id)).toEqual(['simplified']);
    expect(payload.chapters.map((chapter: { remoteResolver: { chapterId: string } }) =>
      chapter.remoteResolver.chapterId)).toEqual(['simplified']);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('preserves the existing fallback for a custom English MangaDex feed', async () => {
    const requests: string[][] = [];
    const payload = await downloadMangaDexVolumePayload({
      feedUrl: 'https://api.mangadex.org/manga/custom/feed?translatedLanguage[]=en',
      fetchImpl: async (url) => {
        requests.push(new URL(url).searchParams.getAll('translatedLanguage[]'));
        return Response.json({ data: requests.length === 1 ? [] : [
          { id: 'en-custom', attributes: { chapter: '1', pages: 3, translatedLanguage: 'en' } },
        ] });
      },
    });
    expect(requests).toEqual([['en'], ['zh', 'zh-hk', 'en']]);
    expect(payload.chapters[0]?.remoteResolver?.chapterId).toBe('en-custom');
  });

  it('enhances and parses MangaDex API v5 catalog, chapters, and at-home pages', async () => {
    const rawUrl =
      'https://api.mangadex.org/manga?limit=24&availableTranslatedLanguage[]=zh&status[]=ongoing&order[followedCount]=desc';
    const enhanced = enhanceMangaDexCatalogUrl(rawUrl);
    expect(enhanced).toContain('includes%5B%5D=cover_art');
    expect(enhanced).toContain('includes%5B%5D=author');

    const catalog = parseMangaDexCatalog(
      {
        result: 'ok',
        response: 'collection',
        limit: 24,
        offset: 0,
        total: 100,
        data: [
          {
            id: 'manga-uuid-1',
            type: 'manga',
            attributes: {
              title: { en: 'Frieren' },
              altTitles: [{ zh: '葬送的芙莉莲' }],
              description: { zh: '勇者一行打倒魔王后的旅程。' },
              originalLanguage: 'ja',
              year: 2020,
              tags: [],
            },
            relationships: [
              { type: 'author', attributes: { name: '山田钟人' } },
              { type: 'cover_art', attributes: { fileName: 'cover1.jpg' } },
            ],
          },
        ],
      },
      enhanced
    );

    expect(catalog.protocol).toBe('mangadex_v5');
    expect(catalog.books).toHaveLength(1);
    expect(catalog.books[0]!.title).toBe('葬送的芙莉莲');
    expect(catalog.books[0]!.author).toBe('山田钟人');
    expect(catalog.books[0]!.format).toBe('comic');
    expect(catalog.books[0]!.comicReadingHint).toBe('manga_rtl');
    expect(catalog.books[0]!.coverUrl).toContain('uploads.mangadex.org/covers/manga-uuid-1/cover1.jpg.512.jpg');
    expect(catalog.nextPageUrl).toContain('offset=24');
    expect(catalog.searchUrlTemplate).toContain('title={searchTerms}');

    const mockFetch = async (url: string) => {
      if (url.includes('/manga/manga-uuid-1/feed')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'ch-uuid-1',
                attributes: { chapter: '1', title: '冒险的终结', translatedLanguage: 'zh', pages: 18 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          baseUrl: 'https://img.mangadex.network',
          chapter: {
            hash: 'abc123',
            data: ['p1.jpg', 'p2.jpg'],
            dataSaver: ['s1.jpg', 's2.jpg'],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const volume = await downloadMangaDexVolumePayload({
      feedUrl: catalog.books[0]!.downloadUrl!,
      bookTitle: catalog.books[0]!.title,
      fetchImpl: mockFetch,
    });
    expect(volume.chapters).toHaveLength(1);
    expect(volume.chapters[0]!.remoteResolver?.chapterId).toBe('ch-uuid-1');

    const pages = await resolveMangaDexChapterPages({
      chapterId: 'ch-uuid-1',
      fetchImpl: mockFetch,
    });
    expect(pages).toHaveLength(2);
    expect(pages[0]!.src).toBe('https://img.mangadex.network/data/abc123/p1.jpg');
    expect(pages[0]!.fallbackSrc).toBe('https://img.mangadex.network/data-saver/abc123/s1.jpg');
  });

  it('parses Pepper&Carrot episodes.json via fetchCatalog & builds Chinese volume via downloadBookBytes', async () => {
    const episodes = [
      { name: 'ep01_Potion-of-Flight', total_pages: 4, translated_languages: ['cn', 'en'] },
      { name: 'ep02_Rainbow-potions', total_pages: 5, translated_languages: ['en'] },
      { name: 'ep03_Another-adventure', total_pages: 5, translated_languages: ['en', 'cn'] },
    ];
    const mockFetch = vi.fn(async () =>
      new Response(JSON.stringify(episodes), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));

    const { catalog } = await fetchCatalog({
      catalogUrl: 'https://www.peppercarrot.com/0_sources/episodes.json',
      authType: 'none',
      fetchImpl: mockFetch,
    });
    expect(catalog.protocol).toBe('peppercarrot_json');
    expect(catalog.books.map(({ id }) => id)).toEqual([
      'peppercarrot-complete-series', 'pc-ep01_Potion-of-Flight', 'pc-ep03_Another-adventure',
    ]);
    expect(catalog.books[0]!.format).toBe('comic');

    const preview = await fetchComicChapterPreviewList({
      book: catalog.books[0]!,
      source: { id: 'pepper-chinese-only', catalogUrl: 'https://www.peppercarrot.com/0_sources/episodes.json', mediaKind: 'comic' },
      catalog,
      fetchImpl: mockFetch,
    });
    expect(preview.chapters.map(({ id }) => id)).toEqual(['ep01_Potion-of-Flight', 'ep03_Another-adventure']);
    expect(mockFetch).toHaveBeenCalledOnce();

    const downloaded = await downloadBookBytes({
      url: catalog.books[0]!.downloadUrl!,
      format: 'comic',
      authType: 'none',
      fetchImpl: mockFetch,
    });
    const parsedDoc = await parseDocument({
      fileName: 'peppercarrot.comic.json',
      bytes: downloaded.bytes,
    });
    expect(parsedDoc.chapters).toHaveLength(2);
    const ch1 = parseComicChapterManifest(parsedDoc.chapters![0]!.rawSourceText);
    expect(ch1?.pages).toHaveLength(4);
    expect(ch1?.pages[0]!.src).toContain('/hi-res/cn_Pepper-and-Carrot_by-David-Revoy_E01P01.jpg');
    const ch3 = parseComicChapterManifest(parsedDoc.chapters![1]!.rawSourceText);
    expect(ch3?.pages[0]?.src).toContain('/hi-res/cn_Pepper-and-Carrot_by-David-Revoy_E03P01.jpg');
    expect(() => buildPepperCarrotVolumePayload(episodes, 'https://www.peppercarrot.com/0_sources/episodes.json?lumitalk_pc_ep=ep02_Rainbow-potions')).toThrow('简体中文');
  });

  it('downloads an RSS comic from the same host as the Pepper&Carrot JSON catalog', async () => {
    const feedUrl = 'https://www.peppercarrot.com/en/rss/miniFantasyTheater.xml';
    const feed = `<rss version="2.0"><channel><title>Mini Fantasy Theater</title>
      <item><title>First chapter</title><link>https://www.peppercarrot.com/first.html</link>
      <description><![CDATA[<img src="https://www.peppercarrot.com/first.png">]]></description></item>
      </channel></rss>`;
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe(feedUrl);
      return new Response(feed, { headers: { 'content-type': 'application/rss+xml' } });
    });
    const { catalog } = await fetchCatalog({ catalogUrl: feedUrl, authType: 'none', fetchImpl });
    const source = { id: 'same-host-rss', catalogUrl: feedUrl, mediaKind: 'comic' as const };
    const chapterList = await fetchComicChapterPreviewList({ book: catalog.books[0]!, catalog, source, fetchImpl });
    const pages = await resolveOnlineComicChapterPages({
      protocol: 'comic_rss', book: catalog.books[0]!, source, chapter: chapterList.chapters[0]!, fetchImpl,
    });
    expect(pages[0]?.src).toBe('https://www.peppercarrot.com/first.png');
    expect(fetchImpl).toHaveBeenCalledOnce();
    const { bytes } = await downloadBookBytes({
      url: catalog.books[0]!.downloadUrl!, format: 'comic', authType: 'none', fetchImpl,
    });
    const doc = await parseDocument({ fileName: 'mini-fantasy.comic.json', bytes });
    expect(parseComicChapterManifest(doc.chapters![0]!.rawSourceText)?.pages[0]?.src)
      .toBe('https://www.peppercarrot.com/first.png');
  });

  it('carries feed language to individual pages and uses an archive name without changing comic IDs', () => {
    const river = "https://rivercomic.blogspot.com/feeds/posts/default/-/River%27s%20543";
    const entry = (language: string, id: string) => `<entry ${language}>
      <id>${id}</id><title>漫畫 ${id}</title><content type="html">&lt;img src="https://rivercomic.blogspot.com/${id}.jpg" /&gt;</content>
    </entry>`;
    const atom = `<feed><title>River漫畫</title>${entry('', 'past-item')}</feed>`;
    const archived = parseComicRssOrAtomCatalog(atom, river)!;
    expect(archived.books[0]).toMatchObject({ id: 'rss-collection-rivercomic.blogspot.com',
      title: 'River漫畫 · 作品合集（1 篇）', comicLanguageTag: 'zh-tw' });
    expect(archived.books[1]).toMatchObject({ id: 'rss-0-past-item', comicLanguageTag: 'zh-tw' });
    expect(buildComicRssVolumePayload(atom, archived.books[0]!.downloadUrl!).title).toBe('River漫畫 · 作品合集');
    const mixed = `<feed xml:lang="zh-Hant"><title>Mixed</title>${entry('', 'one')}${entry("xml:lang='ja'", 'two')}</feed>`;
    const mixedBooks = parseComicRssOrAtomCatalog(mixed, 'https://example.com/atom.xml')!.books;
    expect(mixedBooks.map((book) => book.comicLanguageTag)).toEqual(['mul', 'zh-hant', 'ja']);
    const rss = `<rss><channel><title>RSS</title><language>zh-TW</language>
      <item><title>四格</title><description><![CDATA[<img src="https://example.com/example.jpg" />]]></description></item>
    </channel></rss>`;
    expect(parseComicRssOrAtomCatalog(rss, 'https://example.com/recent.xml')!.books[1]?.comicLanguageTag).toBe('zh-tw');
  });

  it('keeps the reading-size RSS page instead of repeating its explicit original media asset', () => {
    const feedUrl = 'https://maruschai.wordpress.com/category/%E9%BA%BB%E7%94%A9%E4%BB%94%E6%89%8B%E8%A8%98/feed/';
    const original = 'https://maruschai.wordpress.com/wp-content/uploads/comic.jpg';
    const second = 'https://maruschai.wordpress.com/wp-content/uploads/another-page.jpg';
    const rss = `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/">
      <channel><title>麻甩仔手記</title><language>zh-TW</language><item><title>四格</title><guid>strip-01</guid>
        <content:encoded><![CDATA[<img data-orig-file="${original}" src="${original}?w=611&amp;h=611" alt="漫画" />]]></content:encoded>
        <media:content url="${original}" /><media:content url="${original}?w=611" />
        <media:content url="${original}?crop=right" /><media:content url="${second}" />
      </item></channel></rss>`;
    const catalog = parseComicRssOrAtomCatalog(rss, feedUrl)!;
    expect(catalog.books[0]?.title).toBe('麻甩仔手記 · 作品合集（1 篇）');
    expect(catalog.books[1]?.id).toBe('rss-0-strip-01');
    expect(catalog.books[1]?.comicLanguageTag).toBe('zh-tw');
    const pages = buildComicRssVolumePayload(rss, catalog.books[1]!.downloadUrl!).chapters[0]!.pages;
    expect(pages.map((page) => page.src)).toEqual([`${original}?w=611&h=611`, `${original}?crop=right`, second]);
    expect(pages[0]?.alt).toBe('漫画');
  });

  it('parses RSS/Atom comic feeds (XKCD / SMBC) and OPDS CBZ acquisition links', () => {
    const xkcdAtom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>xkcd.com</title>
        <entry>
          <title>Backup Test</title>
          <id>https://xkcd.com/3339/</id>
          <summary type="html">&lt;img src="https://imgs.xkcd.com/comics/monthly.png" title="Hover text!" /&gt;</summary>
        </entry>
      </feed>`;
    const rssCat = parseComicRssOrAtomCatalog(xkcdAtom, 'https://xkcd.com/atom.xml');
    expect(rssCat).not.toBeNull();
    expect(rssCat?.protocol).toBe('comic_rss');
    expect(rssCat?.books).toHaveLength(2); // 合集 + 单篇

    const rssPayload = buildComicRssVolumePayload(
      xkcdAtom,
      rssCat!.books[0]!.downloadUrl!
    );
    expect(rssPayload.chapters[0]!.pages[0]!.src).toBe('https://imgs.xkcd.com/comics/monthly.png');
    expect(rssPayload.chapters[0]!.pages[0]!.alt).toBe('Hover text!');

    // Komga / Kavita OPDS 1.2 CBZ acquisition link
    const opdsCbz = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>My Komga Library</title>
        <entry>
          <id>komga:book:1</id>
          <title>Vol. 01</title>
          <author><name>Author A</name></author>
          <link rel="http://opds-spec.org/acquisition" type="application/vnd.comicbook+zip" href="/api/v1/books/1/file/vol1.cbz" />
        </entry>
      </feed>`;
    const parsedOpds = parseOpds12AtomXml(opdsCbz, 'https://komga.example.com/opds/v1.2/catalog');
    expect(parsedOpds.books).toHaveLength(1);
    expect(parsedOpds.books[0]!.format).toBe('cbz');

    // Direct helper coverage
    const pcDirect = parsePepperCarrotCatalog(
      [{ name: 'ep01_Potion-of-Flight', total_pages: 4, translated_languages: ['cn'] }],
      'https://www.peppercarrot.com/0_sources/episodes.json'
    );
    const singlePayload = buildPepperCarrotVolumePayload(
      [{ name: 'ep01_Potion-of-Flight', total_pages: 4, translated_languages: ['cn'] }],
      pcDirect.books[1]!.downloadUrl!
    );
    expect(singlePayload.chapters).toHaveLength(1);
  });
});

function createMemoryStorageStub(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('Comic per-page resume persistence & MangaDex preload cache', () => {
  it('saves, loads, and clamps comic page progress via in-memory fallback when localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    clearComicPageProgress();

    expect(loadComicPageProgress('book-mem', 'ch-1')).toBeNull();
    saveComicPageProgress('book-mem', 'ch-1', 7, 20);
    saveComicPageProgress('book-mem', 'ch-2', 999, 12);
    saveComicPageProgress('book-mem', 'ch-3', -5, 10);

    expect(loadComicPageProgress('book-mem', 'ch-1')).toMatchObject({
      pageIndex: 7,
      totalPages: 20,
    });
    expect(loadComicPageProgress('book-mem', 'ch-2')).toMatchObject({
      pageIndex: 11,
      totalPages: 12,
    });
    expect(loadComicPageProgress('book-mem', 'ch-3')).toMatchObject({
      pageIndex: 0,
      totalPages: 10,
    });
    expect(clampComicPageIndex(Number.NaN, 10)).toBe(0);
    expect(clampComicPageIndex(15, 0)).toBe(15);
  });

  it('persists to localStorage under lumitalk.comic.pageProgress.v1, survives corrupt JSON, and enforces 80-book LRU cap', () => {
    const storage = createMemoryStorageStub();
    vi.stubGlobal('localStorage', storage);
    clearComicPageProgress();

    // 损坏 JSON 不抛错
    storage.setItem(COMIC_PAGE_PROGRESS_STORAGE_KEY, '{not-json');
    expect(loadComicPageProgress('book-a', 'ch-1')).toBeNull();

    // 写入 80 本书后刷新 book-1 访问顺序，再写入 book-81..book-86（触发 6 次淘汰）
    for (let i = 1; i <= 80; i += 1) {
      saveComicPageProgress(`book-${i}`, 'ch-1', i % 10, 12);
    }
    saveComicPageProgress('book-1', 'ch-2', 4, 15);
    for (let i = 81; i <= 86; i += 1) {
      saveComicPageProgress(`book-${i}`, 'ch-1', i % 10, 12);
    }

    const raw = storage.getItem(COMIC_PAGE_PROGRESS_STORAGE_KEY);
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as Record<string, unknown>;
    expect(Object.keys(parsed)).toHaveLength(MAX_COMIC_PAGE_PROGRESS_BOOKS);

    // book-1 被刷新保留，最久未访问的 book-2..book-7 被淘汰
    expect(loadComicPageProgress('book-1', 'ch-2')).toMatchObject({
      pageIndex: 4,
      totalPages: 15,
    });
    expect(loadComicPageProgress('book-86', 'ch-1')).toMatchObject({
      pageIndex: 6,
      totalPages: 12,
    });
    for (let evicted = 2; evicted <= 7; evicted += 1) {
      expect(loadComicPageProgress(`book-${evicted}`, 'ch-1')).toBeNull();
    }
    expect(loadComicPageProgress('book-8', 'ch-1')).not.toBeNull();

    // 异常越界数据读取时自动钳制
    parsed['book-clamp'] = {
      updatedAt: Date.now() + 1000,
      seq: 9999,
      chapters: {
        'ch-over': { pageIndex: 42, totalPages: 6, updatedAt: Date.now(), seq: 9999 },
      },
    };
    storage.setItem(COMIC_PAGE_PROGRESS_STORAGE_KEY, JSON.stringify(parsed));
    expect(loadComicPageProgress('book-clamp', 'ch-over')?.pageIndex).toBe(5);
  });

  it('evaluates next-chapter preload threshold at >= 70% or last 3 pages', () => {
    expect(shouldPreloadNextChapter(0, 0)).toBe(false);
    expect(shouldPreloadNextChapter(0, 1)).toBe(true);
    // 100 页：第 69 页(69%)不触发，第 70 页(70%)触发
    expect(shouldPreloadNextChapter(68, 100)).toBe(false);
    expect(shouldPreloadNextChapter(69, 100)).toBe(true);
    // 6 页：idx=2(第3页，50%，剩3页)不触发，idx=3(第4页，66.7%，最后3页内)触发
    expect(shouldPreloadNextChapter(2, 6)).toBe(false);
    expect(shouldPreloadNextChapter(3, 6)).toBe(true);
  });

  it('caches, deduplicates, expires, force-refreshes, and LRU-bounds MangaDex chapter page lookups', async () => {
    clearMangaDexChapterPagesCache();
    let calls = 0;
    const makePages = (tag: string) => [
      { index: 0, src: `https://img.mangadex.network/data/${tag}/1.jpg` },
      { index: 1, src: `https://img.mangadex.network/data/${tag}/2.jpg` },
    ];
    const resolver = async ({ chapterId, dataSaver }: { chapterId: string; dataSaver: boolean }) => {
      calls += 1;
      await Promise.resolve();
      return makePages(`${chapterId}-${dataSaver ? 's' : 'd'}-${calls}`);
    };

    // 并发预加载 + 跳转复用同一次请求
    const [a, b] = await Promise.all([
      resolveMangaDexChapterPagesCached({
        chapterId: 'ch-100',
        dataSaver: false,
        resolver,
        now: 1000,
      }),
      resolveMangaDexChapterPagesCached({
        chapterId: 'ch-100',
        dataSaver: false,
        resolver,
        now: 1000,
      }),
    ]);
    expect(calls).toBe(1);
    expect(a).toEqual(b);

    // 命中缓存不再调用 resolver
    const cachedHit = await resolveMangaDexChapterPagesCached({
      chapterId: 'ch-100',
      dataSaver: false,
      resolver,
      now: 1000 + 60_000,
    });
    expect(calls).toBe(1);
    expect(cachedHit).toEqual(a);

    // 不同画质模式分开缓存
    await resolveMangaDexChapterPagesCached({
      chapterId: 'ch-100',
      dataSaver: true,
      resolver,
      now: 1000 + 60_000,
    });
    expect(calls).toBe(2);

    // forceRefresh 绕过缓存
    await resolveMangaDexChapterPagesCached({
      chapterId: 'ch-100',
      dataSaver: false,
      forceRefresh: true,
      resolver,
      now: 1000 + 61_000,
    });
    expect(calls).toBe(3);

    // 超过 12 分钟 TTL 自动过期
    expect(
      getCachedMangaDexChapterPages('ch-100', false, 1000 + 61_000 + MANGADEX_CHAPTER_CACHE_TTL_MS)
    ).toBeNull();

    // AbortSignal 立即中断等待者
    const controller = new AbortController();
    let release!: (pages: { index: number; src: string }[]) => void;
    const pendingPromise = resolveMangaDexChapterPagesCached({
      chapterId: 'ch-abort',
      dataSaver: false,
      signal: controller.signal,
      resolver: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    controller.abort();
    await expect(pendingPromise).rejects.toMatchObject({ name: 'AbortError' });
    release(makePages('after-abort'));

    // LRU 上限校验（24 条）
    clearMangaDexChapterPagesCache();
    for (let i = 0; i < MANGADEX_CHAPTER_CACHE_MAX_ENTRIES + 2; i += 1) {
      setCachedMangaDexChapterPages(`ch-lru-${i}`, false, makePages(`p${i}`), 100 + i);
    }
    expect(getCachedMangaDexChapterPages('ch-lru-0', false, 500)).toBeNull();
    expect(getCachedMangaDexChapterPages('ch-lru-1', false, 500)).toBeNull();
    expect(getCachedMangaDexChapterPages('ch-lru-2', false, 500)).not.toBeNull();

    // 空页数组不污染缓存
    setCachedMangaDexChapterPages('ch-empty', false, [], 500);
    expect(getCachedMangaDexChapterPages('ch-empty', false, 500)).toBeNull();
  });

  it('keeps localhost web proxy domain rules intact for mangadex, wol.moe, and unglue.it', () => {
    vi.stubGlobal('window', {
      location: {
        hostname: 'localhost',
        origin: 'http://localhost:8081',
      },
    });
    expect(
      resolveComicImageUrlForWeb('https://uploads.mangadex.org/covers/a/b.jpg')
    ).toContain('http://localhost:8081/__dev_opds_proxy?url=');
    expect(
      resolveComicImageUrlForWeb('https://cmdxd98sb0x3yprd.mangadex.network/data/h/1.jpg')
    ).toContain('http://localhost:8081/__dev_opds_proxy?url=');
    expect(
      resolveComicImageUrlForWeb('https://opds.wol.moe/cover/1973.jpg')
    ).toContain('http://localhost:8081/__dev_opds_proxy?url=');
    expect(
      resolveComicImageUrlForWeb('https://unglue.it/media/cover.jpg')
    ).toContain('http://localhost:8081/__dev_opds_proxy?url=');
    expect(
      resolveComicImageUrlForWeb('https://www.peppercarrot.com/0_sources/0ther/ep01.jpg')
    ).toBe('https://www.peppercarrot.com/0_sources/0ther/ep01.jpg');
  });
});
