import { describe, expect, it, vi } from 'vitest';
import {
  downloadBookBytes,
  fetchCatalog,
  normalizeBookSourceCatalogUrl,
  resolveBookItemDownloadUrl,
} from '../../src/infrastructure/bookSource/bookSourceClient';
import {
  extractGitHubWebCommitOid,
  isGitHubRawEpubUrl,
  isGitHubWebFallbackUrl,
  parseGitHubEpubTreeSource,
} from '../../src/infrastructure/bookSource/githubEpubTreeParser';

const catalogUrl = 'https://api.github.com/repos/JINGBODAI/ChineseClassicaPublicBooks/git/trees/main?recursive=1';
const blobSha = 'a'.repeat(40);

function treeItem(overrides: Record<string, unknown> = {}) {
  return { path: '古籍/文始 真经.epub', type: 'blob', mode: '100644', sha: blobSha, size: 61177, ...overrides };
}

describe('GitHub public EPUB tree sources', () => {
  it('converts regular EPUB files to safe anonymous download links without accepting remote URL fields', async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      truncated: false,
      tree: [
        treeItem({ url: 'https://untrusted.example/file' }),
        treeItem({ path: '同一份书.epub' }),
        treeItem({ path: 'pointer.epub', size: 132, sha: 'b'.repeat(40) }),
        treeItem({ path: 'link.epub', mode: '120000', sha: 'c'.repeat(40) }),
        treeItem({ path: '../escape.epub', sha: 'd'.repeat(40) }),
        treeItem({ path: '%2E%2E/file.epub', sha: 'e'.repeat(40) }),
        treeItem({ path: '/absolute.epub', sha: 'f'.repeat(40) }),
        treeItem({ path: 'invalid.epub', size: 2.5, sha: '1'.repeat(40) }),
        treeItem({ path: '太大了.epub', size: 200_000_001, sha: '2'.repeat(40) }),
        treeItem({ path: '说明.md', sha: '3'.repeat(40) }),
      ],
    }));
    expect(normalizeBookSourceCatalogUrl(catalogUrl)).toBe(catalogUrl);
    const { catalog } = await fetchCatalog({ catalogUrl, authType: 'none', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(catalogUrl, expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/vnd.github+json' },
    }));
    expect(catalog.protocol).toBe('github_epub_tree');
    expect(catalog.books).toHaveLength(1);
    const book = catalog.books[0]!;
    expect(book).toMatchObject({ title: '文始 真经', format: 'epub', sizeBytes: 61177 });
    expect(resolveBookItemDownloadUrl(catalogUrl, catalog, book)).toBe(
      `https://api.github.com/repos/JINGBODAI/ChineseClassicaPublicBooks/git/blobs/${blobSha}`
    );
  });

  it('does not recognize untrusted URLs or requests carrying extra options', () => {
    for (const candidate of [
      catalogUrl.replace('api.github.com', 'api.github.com.evil.example'),
      catalogUrl.replace('https:', 'http:'),
      catalogUrl.replace('api.github.com', 'api.github.com:8080'),
      catalogUrl.replace('api.github.com', 'login:password@api.github.com'),
      catalogUrl.replace('/main?', '/main%2Fnested?'),
      catalogUrl.replace('recursive=1', 'recursive=0'),
      catalogUrl + '&recursive=1',
      catalogUrl + '&per_page=100',
      catalogUrl + '#fragment',
    ]) {
      expect(parseGitHubEpubTreeSource(new URL(candidate))).toBeNull();
    }
    expect(() => normalizeBookSourceCatalogUrl(catalogUrl.replace('/main?', '/some/../main?'))).toThrow(/路径穿越/);
  });

  it('uses directory labels to distinguish generic EPUB filenames', async () => {
    const { catalog } = await fetchCatalog({
      catalogUrl,
      authType: 'none',
      fetchImpl: async () => Response.json({
        truncated: false,
        tree: [
          treeItem({ path: 'java/ibook.epub' }),
          treeItem({ path: 'database/postgresql/ibook.epub', sha: 'e'.repeat(40) }),
          treeItem({ path: 'examples/命名案例.epub', sha: 'f'.repeat(40) }),
        ],
      }),
    });
    expect(catalog.books.map(({ title }) => title)).toEqual(['java', 'database / postgresql', '命名案例']);
  });

  it('rejects credentials before contacting public GitHub', async () => {
    const fetchImpl = vi.fn();
    await expect(fetchCatalog({ catalogUrl, authType: 'bearer', secret: 'dummy', fetchImpl }))
      .rejects.toThrow('仅支持匿名访问');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('requests GitHub EPUB blobs as binary data without credentials or redirects', async () => {
    const url = `https://api.github.com/repos/JINGBODAI/ChineseClassicaPublicBooks/git/blobs/${blobSha}`;
    const fetchImpl = vi.fn(async () => new Response(null, { status: 429 }));
    await expect(downloadBookBytes({ url, catalogUrl, format: 'epub', authType: 'none', fetchImpl }))
      .rejects.toThrow('达到频率上限');
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/vnd.github.raw+json' },
    }));
    fetchImpl.mockClear();
    await expect(downloadBookBytes({ url, catalogUrl, format: 'epub', authType: 'bearer', secret: 'dummy', fetchImpl }))
      .rejects.toThrow('仅支持匿名');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports truncated directories, empty files, redirects and anonymous limits explicitly', async () => {
    const variants: [Response, string][] = [
      [Response.json({ truncated: true, tree: [treeItem()] }), '被截断'],
      [Response.json({ truncated: false, tree: [treeItem({ size: 132 })] }), '没有可直接下载的 EPUB'],
      [Response.redirect('https://example.org/redirected'), 'HTTP 302'],
      [new Response(null, { status: 403, headers: { 'X-RateLimit-Remaining': '0' } }), '达到频率上限'],
    ];
    for (const [response, message] of variants) {
      await expect(fetchCatalog({ catalogUrl, authType: 'none', fetchImpl: async () => response }))
        .rejects.toThrow(message);
    }
  });

  it('automatically falls back to GitHub web tree-list and raw.githubusercontent.com when api.github.com is rate-limited', async () => {
    const oid = 'b65e7f35f8b0506bd43c4b4c4f93c5491b3336af';
    const treePageUrl = 'https://github.com/JINGBODAI/ChineseClassicaPublicBooks/tree/main';
    const treeListUrl = `https://github.com/JINGBODAI/ChineseClassicaPublicBooks/tree-list/${oid}`;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === catalogUrl) {
        return new Response(null, { status: 403, headers: { 'X-RateLimit-Remaining': '0' } });
      }
      if (url === treePageUrl) {
        return new Response(`<script>{"currentOid":"${oid}"}</script>`, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      if (url === treeListUrl) {
        return Response.json({
          paths: [
            '技术/深入理解 Linux.epub',
            '../escape.epub',
            'README.md',
            'python/ibook.epub',
          ],
        });
      }
      return new Response(null, { status: 404 });
    });

    const { catalog } = await fetchCatalog({ catalogUrl, authType: 'none', fetchImpl });
    expect(catalog.protocol).toBe('github_epub_tree');
    expect(catalog.books.map((b) => b.title)).toEqual(['深入理解 Linux', 'python']);

    const firstDownload = resolveBookItemDownloadUrl(catalogUrl, catalog, catalog.books[0]!);
    expect(firstDownload).toBe(
      `https://raw.githubusercontent.com/JINGBODAI/ChineseClassicaPublicBooks/${oid}/${encodeURIComponent('技术')}/${encodeURIComponent('深入理解 Linux.epub')}`
    );
    expect(isGitHubRawEpubUrl(new URL(firstDownload))).toBe(true);
    expect(isGitHubWebFallbackUrl(new URL(treePageUrl))).toBe(true);
    expect(isGitHubWebFallbackUrl(new URL(treeListUrl))).toBe(true);
    expect(extractGitHubWebCommitOid(`&quot;currentOid&quot;:&quot;${oid}&quot;`)).toBe(oid);

    // Reject untrusted raw/fallback URLs
    expect(isGitHubRawEpubUrl(new URL(`https://raw.githubusercontent.com.evil.example/a/b/${oid}/x.epub`))).toBe(false);
    expect(isGitHubRawEpubUrl(new URL(`https://raw.githubusercontent.com/a/b/${oid}/x.pdf`))).toBe(false);
    expect(isGitHubRawEpubUrl(new URL(`https://raw.githubusercontent.com/a/b/not-a-sha/x.epub`))).toBe(false);

    // Downloading raw GitHub EPUB stays anonymous and rejects redirects/credentials
    const epubMagic = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    const rawFetch = vi.fn(async () => new Response(epubMagic, {
      status: 200,
      headers: { 'Content-Type': 'application/octet-stream' },
    }));
    const downloaded = await downloadBookBytes({
      url: firstDownload,
      catalogUrl,
      format: 'epub',
      authType: 'none',
      fetchImpl: rawFetch,
    });
    expect(downloaded.bytes.byteLength).toBe(epubMagic.byteLength);
    expect(rawFetch).toHaveBeenCalledExactlyOnceWith(firstDownload, expect.objectContaining({
      credentials: 'omit',
      redirect: 'error',
    }));
    await expect(downloadBookBytes({
      url: firstDownload,
      catalogUrl,
      format: 'epub',
      authType: 'bearer',
      secret: 'dummy',
      fetchImpl: rawFetch,
    })).rejects.toThrow('仅支持匿名');
  });
});
