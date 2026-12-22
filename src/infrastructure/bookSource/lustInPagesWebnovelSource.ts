import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://lustinpages.wordpress.com';
const LABEL = 'Lust In Pages';
const AUTHOR = 'Zayen Ziven';
const CATALOG_PATH = '/realm/stories/';
const PAGE_KEY = 'query-55-page';
const BOOK_PATH = /^\/20\d\d\/\d\d\/\d\d\/[a-z0-9][a-z0-9·-]{0,190}\/$/;
const FICTION_CLASSES = ['category-story', 'category-gothic-romance', 'category-dark-romance',
  'category-primal-romance', 'category-psychological-romance'];
const SEARCH_TEMPLATE = `${ORIGIN}/?s={searchTerms}`;
export const LUST_IN_PAGES_CATALOG_URL = `${ORIGIN}${CATALOG_PATH}`;

function isSourceUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSourceUrl(url)) return false;
  const params = [...url.searchParams];
  if (url.pathname === CATALOG_PATH) {
    return !url.search || (params.length === 1 && /^[1-9]\d{0,2}$/.test(url.searchParams.get(PAGE_KEY) ?? ''));
  }
  const term = url.searchParams.get('s');
  return url.pathname === '/' && params.length === 1 && Boolean(term && term === term.trim() &&
    term.length <= 100 && !/[\u0000-\u001f\u007f]/.test(term));
}

function matchesBookUrl(url: URL): boolean {
  if (!isSourceUrl(url) || (url.search && url.search !== '?lumitalk_preview=1')) return false;
  try {
    return BOOK_PATH.test(decodeURIComponent(url.pathname));
  } catch {
    return false;
  }
}

function attr(attrs: string, name: string): string {
  return new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'is').exec(attrs)?.[2] ?? '';
}

function hasClass(attrs: string, name: string): boolean {
  return attr(attrs, 'class').split(/\s+/).includes(name);
}

function plainText(html = ''): string {
  return decodeXmlEntities(html.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ')).replace(/\s+/g, ' ').trim();
}

function readLink(href: string, base: URL): URL | undefined {
  try {
    return new URL(decodeXmlEntities(href), base);
  } catch {
    return undefined;
  }
}

function parseCatalog(markup: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('Lust In Pages 的目录地址不正确。');
  const isSearch = url.pathname === '/';
  const category = { id: 'lust-in-pages-stories', label: isSearch ? '搜索结果' : '最新出版', dimension: 'sunshine' } as const;
  const books = new Map<string, BookSourceBookItem>();
  for (const [, attrs = '', row = ''] of markup.matchAll(/<li\b([^>]*)>([\s\S]*?)<\/li>/gi)) {
    const classes = attr(attrs, 'class').split(/\s+/);
    if (!classes.includes('type-post') || !classes.includes('status-publish') ||
        !FICTION_CLASSES.some((categoryClass) => classes.includes(categoryClass)) ||
        classes.includes('category-task')) continue;
    const postId = /\bpost-([1-9]\d{0,9})\b/.exec(attr(attrs, 'class'))?.[1];
    const titleBlock = row.match(/<h[1-6]\b[^>]*class=["'][^"']*\bwp-block-post-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1];
    const link = titleBlock?.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
    const title = plainText(link?.[2]);
    const target = readLink(attr(link?.[1] ?? '', 'href'), url);
    if (!postId || !title || !target || target.search || !matchesBookUrl(target)) continue;
    const id = `lust-in-pages-${postId}`;
    const date = row.match(/<time\b[^>]*datetime=["'](\d{4}-\d{2}-\d{2})T/i)?.[1];
    books.set(id, {
      id, code: id, title: title.slice(0, 120), author: AUTHOR,
      categoryId: category.id, dimension: category.dimension,
      description: date ? `${date} 发布 · 英文` : '英文原创小说',
      format: 'txt', path: `lust-in-pages/${postId}.txt`, sizeBytes: 0,
      downloadUrl: target.href,
      preview: { format: 'txt', sizeBytes: 0, url: `${target.href}?lumitalk_preview=1` },
    });
  }
  if (!books.size && (!isSearch || !/<title>\s*Search Results/i.test(markup))) {
    throw new Error('Lust In Pages 暂未返回可识别的书目。');
  }
  let nextPageUrl: string | undefined;
  if (!isSearch) {
    const expectedPage = Number(url.searchParams.get(PAGE_KEY) ?? '1') + 1;
    for (const [, attrs = ''] of markup.matchAll(/<a\b([^>]*)>/gi)) {
      if (!hasClass(attrs, 'wp-block-query-pagination-next')) continue;
      const next = readLink(attr(attrs, 'href'), url);
      if (next && matchesCatalogUrl(next) && Number(next.searchParams.get(PAGE_KEY)) === expectedPage) {
        nextPageUrl = next.href;
        break;
      }
    }
  }
  return {
    schemaVersion: 1,
    sourceName: LABEL,
    updatedAt: new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    categories: [nextPageUrl ? { ...category, nextPageUrl } : category],
    books: [...books.values()],
    searchUrlTemplate: SEARCH_TEMPLATE,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function getStoryContent(markup: string): string {
  let start = 0;
  let depth = 0;
  for (const tag of markup.matchAll(/<(\/?)div\b([^>]*)>/gi)) {
    if (depth) {
      depth += tag[1] ? -1 : 1;
      if (!depth) return markup.slice(start, tag.index);
    } else if (!tag[1] && hasClass(tag[2] ?? '', 'wp-block-post-content')) {
      start = tag.index + tag[0].length;
      depth = 1;
    }
  }
  return '';
}

function parseBook(markup: string, url: URL) {
  if (!matchesBookUrl(url)) throw new Error('Lust In Pages 的作品地址不正确。');
  const content = getStoryContent(markup).replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const adultFreeNotice = /Adults\s+18\+\s*[·.]\s*(?:100%\s+)?Free to read/i;
  if (!adultFreeNotice.test(plainText(markup))) {
    throw new Error('未确认该作品向成人读者免费开放。');
  }
  const title = plainText(markup.match(/<h1\b[^>]*class=["'][^"']*\bwp-block-post-title\b[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1]);
  const headings = [...content.matchAll(/<h([2-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)];
  const chapters: MainlandNovelChapterRef[] = [];
  for (const [index, heading] of headings.entries()) {
    const match = /^Chapter\s+(\d+)\s*[:–—.-]?\s*(.*)$/i.exec(plainText(heading[2]));
    if (!match) continue;
    const [, number = '', chapterTitle = ''] = match;
    if (Number(number) !== chapters.length + 1) throw new Error('小说章节顺序不完整。');
    const block = content.slice(heading.index + heading[0].length, headings[index + 1]?.index ?? content.length);
    const body = [...block.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map(([, paragraph]) => plainText(paragraph)).filter(Boolean).join('\n\n');
    if (!body) throw new Error(`第 ${number} 章缺少正文。`);
    chapters.push({ id: number, title: `Chapter ${number}${chapterTitle ? `: ${chapterTitle}` : ''}`, url: url.href, inlineBody: body });
  }
  if (url.pathname.endsWith('-ten-chapter-dark-romance/') && chapters.length !== 10) {
    throw new Error('原站标注为十章的小说缺少完整正文。');
  }
  return { title: title || LABEL, author: AUTHOR, chapters };
}

export const lustInPagesWebnovelSource = {
  label: LABEL,
  completeBookInPage: true,
  searchUrlTemplate: SEARCH_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl: () => false,
  parseCatalog,
  parseBook,
  parseChapterBody: () => '',
};
