import { describe, expect, it, vi } from 'vitest';
import { fetchCatalog, searchOpdsCatalog } from '../../src/infrastructure/bookSource/bookSourceClient';
import { CBETA_BOOK_CATALOG_URL, isCbetaBookCatalogUrl } from '../../src/infrastructure/bookSource/cbetaCatalogParser';

describe('CBETA whole-book catalog', () => {
  it('uses whole-work EPUBs and keeps title search inside the public catalog', async () => {
    const fetchImpl = vi.fn(async (url: string) => Response.json(url === CBETA_BOOK_CATALOG_URL
      ? [{ work: 'T2087', title: '大唐西域記', juans: Array.from({ length: 12 }, (_, index) => String(index + 1)) }]
      : { num_found: 2, results: [{ work: 'T2087', content: '大唐西域記', byline: '唐 玄奘', juan: 12 }] }));

    const { catalog } = await fetchCatalog({ catalogUrl: CBETA_BOOK_CATALOG_URL, authType: 'none', fetchImpl });
    expect(catalog.books[0]).toMatchObject({
      title: '大唐西域記', format: 'epub', description: '经号 T2087 · 全 12 卷',
      downloadUrl: 'https://cbdata.dila.edu.tw/stable/download/epub/T/T2087.epub',
    });

    const search = await searchOpdsCatalog({
      catalogUrl: CBETA_BOOK_CATALOG_URL, searchUrlTemplate: catalog.searchUrlTemplate!,
      authType: 'none', query: '大唐西域記', fetchImpl,
    });
    expect(search.catalog.books[0]).toMatchObject({ author: '唐 玄奘', downloadUrl: catalog.books[0]?.downloadUrl });
    const page = new URL(search.catalog.nextPageUrl!);
    expect(page.searchParams.get('start')).toBe('1');
    expect(isCbetaBookCatalogUrl(page)).toBe(true);
    page.searchParams.append('q', '其他书');
    expect(isCbetaBookCatalogUrl(page)).toBe(false);
  });
});
