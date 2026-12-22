import { describe, expect, it, vi } from 'vitest';
import { CURATED_BOOK_SOURCE_PRESETS } from '../../src/content/curatedBookSources';
import { fetchCatalog, fetchNextCatalogPage, resolveBookCoverUrl } from '../../src/infrastructure/bookSource/bookSourceClient';
import { getChineseWikisourceCategory } from '../../src/infrastructure/bookSource/wikisourceCatalogParser';

const preset = CURATED_BOOK_SOURCE_PRESETS.find((item) => item.id === 'wikisource-zh-ming-novels')!;

describe('Chinese Wikisource category catalog', () => {
  it('reads ebook entries, skips non-books and uses the official Wikisource export host', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ query: { categorymembers: [
      { ns: 0, pageid: 7223, title: '三國演義' },
      { ns: 0, pageid: 7223, title: '三國演義' },
      { ns: 0, pageid: 1, title: '三國演義/第一回' },
      { ns: 0, pageid: 2, title: '三國演義 (消歧義)' },
      { ns: 14, pageid: 3, title: '分類:明代小說' },
      { ns: 0, pageid: 4, title: '如意君傳' },
    ] } }));
    const { catalog } = await fetchCatalog({ catalogUrl: preset.catalogUrl, authType: 'none', fetchImpl });
    expect(catalog.protocol).toBe('wikisource_zh_category');
    expect(catalog.books).toHaveLength(1);
    const [book] = catalog.books;
    expect(book).toMatchObject({ id: 'wikisource-zh-7223', title: '三國演義', format: 'epub', sizeBytes: 0 });
    const download = new URL(book!.downloadUrl!);
    expect(download.origin).toBe('https://ws-export.wmcloud.org');
    expect(Object.fromEntries(download.searchParams)).toEqual({ lang: 'zh', page: '三國演義', format: 'epub-3' });
    expect(fetchImpl).toHaveBeenCalledWith(preset.catalogUrl, expect.objectContaining({
      headers: { Accept: 'application/json' }, credentials: 'omit', redirect: 'error',
    }));
  });

  it('follows the official continuation cursor on the same host and stops repeated pagination', async () => {
    const response = { query: { categorymembers: [{ pageid: 302, ns: 0, title: '三教偶拈' }] },
      continue: { cmcontinue: 'page|e589aae7|302', continue: '-||' } };
    const fetchImpl = vi.fn(async () => Response.json(response));
    const first = await fetchCatalog({ catalogUrl: preset.catalogUrl, authType: 'none', fetchImpl });
    const nextPageUrl = first.catalog.nextPageUrl!;
    expect(new URL(nextPageUrl).searchParams.get('cmcontinue')).toBe('page|e589aae7|302');
    const second = await fetchNextCatalogPage({ catalogUrl: preset.catalogUrl, nextPageUrl, authType: 'none', fetchImpl });
    expect(second.catalog.books).toHaveLength(1);
    expect(second.catalog.nextPageUrl).toBeUndefined();
    await expect(fetchNextCatalogPage({
      catalogUrl: preset.catalogUrl, nextPageUrl: 'https://example.com/w/api.php', authType: 'none', fetchImpl,
    })).rejects.toThrow(/同源/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('attaches verified Commons scans by exact Wikisource title and page ID without fetching any ebooks', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ query: { categorymembers: [
      { ns: 0, pageid: 172070, title: '三國志後傳' },
      { ns: 0, pageid: 108817, title: '剪燈新話' },
      { ns: 0, pageid: 108816, title: '其他作品' },
      { ns: 0, pageid: 318708, title: '三教偶拈' },
    ] } }));
    const { catalog } = await fetchCatalog({ catalogUrl: preset.catalogUrl, authType: 'none', fetchImpl });
    const [history, shortStories, renamed, unmatched] = catalog.books;
    expect(new URL(resolveBookCoverUrl(preset.catalogUrl, history!, catalog)!).origin).toBe('https://thumb.wikimedia.org');
    expect(decodeURIComponent(history!.coverUrl!)).toContain('/page1-250px-NCL-08621_01_新刻續編三國志後傳.pdf.jpg');
    expect(decodeURIComponent(shortStories!.coverUrl!)).toContain('/page2-250px-NLC416-16jh004539-90756_剪燈新話_第1卷.pdf.jpg');
    expect(renamed!.coverUrl).toBeUndefined();
    expect(unmatched!.coverUrl).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('recognizes only the predefined Chinese novel query and rejects credentials', async () => {
    const extraParameter = new URL(preset.catalogUrl);
    extraParameter.searchParams.set('callback', 'read');
    expect(getChineseWikisourceCategory(extraParameter)).toBeNull();
    const wrongEndpoint = preset.catalogUrl.replace('/w/api.php', '/wrong/api.php');
    expect(getChineseWikisourceCategory(new URL(wrongEndpoint))).toBeNull();
    const fetchImpl = vi.fn();
    await expect(fetchCatalog({ catalogUrl: preset.catalogUrl, authType: 'bearer', secret: 'fixture', fetchImpl }))
      .rejects.toThrow(/匿名/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps only the verified editions in the adult classics catalog', async () => {
    const adult = CURATED_BOOK_SOURCE_PRESETS.find((item) => item.id === 'wikisource-adult-classics-zh')!;
    const fetchImpl = vi.fn(async () => Response.json({ query: { pages: [
      { ns: 0, pageid: 1052810, title: '金瓶梅詞話（萬曆本）' },
      { ns: 0, pageid: 172060, title: '浪史奇觀' },
      { ns: 0, pageid: 108688, title: '其他作品' },
      { ns: 0, pageid: 7223, title: '三國演義' },
    ] } }));
    const { catalog } = await fetchCatalog({ catalogUrl: adult.catalogUrl, authType: 'none', fetchImpl });
    expect(catalog.books.map(({ title }) => title)).toEqual(['金瓶梅詞話（萬曆本）', '浪史奇觀']);
    expect(new URL(catalog.books[0]!.downloadUrl!).searchParams.get('page')).toBe('金瓶梅詞話（萬曆本）');
    const differentPages = new URL(adult.catalogUrl);
    differentPages.searchParams.set('pageids', '7223');
    expect(getChineseWikisourceCategory(differentPages)).toBeNull();
  });
});
