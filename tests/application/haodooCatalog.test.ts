import { describe, expect, it, vi } from 'vitest';
import { fetchCatalog, normalizeBookSourceCatalogUrl } from '../../src/infrastructure/bookSource/bookSourceClient';
import { HAODOO_CATALOG_URL, parseHaodooCatalog } from '../../src/infrastructure/bookSource/haodooCatalogParser';

const header = 'book_code,book_title,author_name,category_name,book_type,bin_loc,file_epub,cover_image';
const quotedRow = '0101,"散花,\r\n""女俠""",梁羽生,武俠小說,text,I,0101.epub,covers/0101.jpg';

describe('Haodoo public novel catalog', () => {
  it('reads quoted titles and confines book and cover links to the publisher', () => {
    const parsed = parseHaodooCatalog([
      `\uFEFF${header}`,
      quotedRow,
      '0102,冒充,作者,奇幻小說,text,../A,0102.epub,https://example.com/cover.jpg',
      '0103,外站,作者,奇幻小說,text,Z,https://example.com/0103.epub,',
      '0104,重複孤本,作者,[NA],text,Z,0104.epub,',
      '0101,重複編號,作者,小說園地,text,X,0101.epub,',
      '246,《紅樓夢》,曹雪芹,小說園地,text,H,246.epub,../covers/x.jpg',
    ].join('\r\n'));
    expect(parsed.totalResults).toBe(2);
    expect(parsed.books[0]).toMatchObject({
      title: '散花, "女俠"', author: '梁羽生', downloadUrl: 'https://haodoo.net/PDB/I/0101.epub',
      coverUrl: 'https://haodoo.net/covers/0101.jpg', sizeBytes: 0,
    });
    expect(parsed.books[1]).not.toHaveProperty('coverUrl');
    expect(parsed.books[1]?.title).toBe('紅樓夢');
    expect(parsed.categories.map((category) => category.label)).toEqual(['武俠小說', '小說園地']);
  });

  it('rejects malformed quotes, missing columns and catalogs without usable novel entries', () => {
    expect(() => parseHaodooCatalog(`${header}\n0101,"unterminated`)).toThrow(/引號/);
    expect(() => parseHaodooCatalog(`${header}\n0101,"broken"suffix`)).toThrow(/引號/);
    expect(() => parseHaodooCatalog('not_a_catalog\nvalue')).toThrow(/欄位/);
    expect(() => parseHaodooCatalog(header)).toThrow(/EPUB/);
  });

  it('uses the bounded anonymous GitHub raw response only for the canonical catalog', async () => {
    expect(normalizeBookSourceCatalogUrl(HAODOO_CATALOG_URL)).toBe(HAODOO_CATALOG_URL);
    const fetchImpl = vi.fn(async () => new Response(`${header}\r\n${quotedRow}`));
    const { catalog } = await fetchCatalog({ catalogUrl: HAODOO_CATALOG_URL, authType: 'none', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledWith(HAODOO_CATALOG_URL, expect.objectContaining({
      method: 'GET', headers: { Accept: 'text/csv, text/plain;q=0.9' }, credentials: 'omit', redirect: 'error',
    }));
    expect(catalog.protocol).toBe('haodoo_csv');
    await expect(fetchCatalog({ catalogUrl: HAODOO_CATALOG_URL, authType: 'bearer', secret: 'test', fetchImpl }))
      .rejects.toThrow(/匿名/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
