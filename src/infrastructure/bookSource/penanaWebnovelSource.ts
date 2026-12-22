import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import type { MainlandNovelChapterRef } from './mainlandNovelSources';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://www.penana.com';
const LABEL = 'Penana';
const SEARCH_PATH = '/search.php';
const BOOK_PATH = /^\/story\/([1-9]\d{0,9})$/;
const CHAPTER_PATH = /^\/story\/([1-9]\d{0,9})\/([^/]+)\/issue\/([1-9]\d{0,5})$/;
const TAG_PAGE_SIZE = 12;
const CATALOG_CATEGORY = { id: 'penana-r18', label: '成人向中文小說', dimension: 'sunshine' } as const;
const SEARCH_CATEGORY = { id: 'penana-r18-search', label: '搜索结果', dimension: 'sunshine' } as const;

export const PENANA_CATALOG_URL = `${ORIGIN}/tag/r18?l=zh`;
const SEARCH_TEMPLATE = `${ORIGIN}${SEARCH_PATH}?search={searchTerms}&l=zh`;

function isSourceUrl(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  if (!isSourceUrl(url) || url.searchParams.get('l') !== 'zh') return false;
  const size = [...url.searchParams].length;
  if (url.pathname === '/tag/r18') return size === 1 ||
    (size === 2 && /^[1-9]\d?$/.test(url.searchParams.get('page') ?? ''));
  const query = url.searchParams.get('search') ?? '';
  return url.pathname === SEARCH_PATH && size === 2 && query.length >= 1 && query.length <= 100 &&
    query === query.trim() && !/[\u0000-\u001f\u007f]/.test(query);
}

function matchesBookUrl(url: URL): boolean {
  return isSourceUrl(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  if (!isSourceUrl(url) || url.search) return false;
  const slug = CHAPTER_PATH.exec(url.pathname)?.[2];
  if (!slug) return false;
  try {
    return /^[\p{L}\p{N}\p{M}_-]{1,180}$/u.test(decodeURIComponent(slug));
  } catch {
    return false;
  }
}

function attribute(markup: string, name: string): string {
  return new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, 'i').exec(markup)?.[2] ?? '';
}

function hasClass(attributes: string, name: string): boolean {
  return attribute(attributes, 'class').split(/\s+/).includes(name);
}

function cleanText(markup = ''): string {
  return decodeXmlEntities(markup.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' '))
    .replace(/\s+/g, ' ').trim();
}

function* divBlocks(markup: string, className: string) {
  let start = 0;
  let depth = 0;
  let attributes = '';
  for (const tag of markup.matchAll(/<(\/?)div\b([^>]*)>/gi)) {
    const closing = Boolean(tag[1]);
    if (depth > 0) {
      depth += closing ? -1 : 1;
      if (depth === 0) yield { attributes, content: markup.slice(start, tag.index) };
    } else if (!closing && hasClass(tag[2] ?? '', className)) {
      attributes = tag[2] ?? '';
      start = tag.index + tag[0].length;
      depth = 1;
    }
  }
}

function hasAdultTag(markup: string): boolean {
  return Array.from(markup.matchAll(/<a\b([^>]*)>/gi)).some((match) => {
    const href = decodeXmlEntities(attribute(match[1] ?? '', 'href'));
    return href === '/tag/r18' || href === '/tag?name=r18';
  });
}

function parseCatalog(markup: string, url: URL): BookSourceCatalog {
  if (!matchesCatalogUrl(url)) throw new Error('Penana 的目录地址格式不正确。');
  const isSearch = url.pathname === SEARCH_PATH;
  const category = isSearch ? SEARCH_CATEGORY : CATALOG_CATEGORY;
  const books = new Map<string, BookSourceBookItem>();

  const cards = Array.from(divBlocks(markup, 'storydata')).filter((card) => hasClass(card.attributes, 'newXbox'));
  for (const card of cards) {
    const tags = divBlocks(card.content, 'storyTag').next().value?.content ?? '';
    if (!hasAdultTag(tags)) continue;
    const link = Array.from(card.content.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi))
      .find((candidate) => hasClass(candidate[1] ?? '', 'newBookTitle'));
    const bookPath = attribute(link?.[1] ?? '', 'href');
    const bookId = BOOK_PATH.exec(bookPath)?.[1];
    const title = cleanText(link?.[2]);
    if (!bookId || bookId !== attribute(card.attributes, 'data-id') || !/\p{Script=Han}/u.test(title) || books.has(bookId)) continue;

    const author = cleanText(divBlocks(card.content, 'newAuthorname').next().value?.content);
    const update = Array.from(card.content.matchAll(/<span\b([^>]*)>([^<]*)<\/span>/gi))
      .find((candidate) => attribute(candidate[1] ?? '', 'title') === '最後更新');
    const id = `penana-${bookId}`;
    const downloadUrl = `${ORIGIN}${bookPath}`;
    books.set(bookId, {
      id,
      code: id,
      title: title.slice(0, 120),
      author: (author || '未知作者').slice(0, 80),
      categoryId: category.id,
      dimension: category.dimension,
      description: cleanText(update?.[2]).slice(0, 480),
      format: 'txt',
      path: `penana/${bookId}.txt`,
      sizeBytes: 0,
      downloadUrl,
      preview: { format: 'txt', sizeBytes: 0, url: `${downloadUrl}?lumitalk_preview=1` },
    });
  }

  const isKnownPage = isSearch
    ? /(?:class=["']no_result["']|class=["'][^"']*\bsearch_term\b)/i.test(markup)
    : /load-url=["']tagbox\?name=r18["']/i.test(markup);
  if (!books.size && !isKnownPage) {
    throw new Error('Penana 暂未返回可识别的成人向书目。');
  }
  const page = Number(url.searchParams.get('page') ?? '1');
  const nextPageUrl = !isSearch && cards.length >= TAG_PAGE_SIZE && page < 99
    ? `${PENANA_CATALOG_URL}&page=${page + 1}`
    : undefined;
  return {
    schemaVersion: 1,
    sourceName: LABEL,
    updatedAt: new Date().toISOString(),
    basePath: `${ORIGIN}/`,
    searchUrlTemplate: SEARCH_TEMPLATE,
    categories: [nextPageUrl ? { ...category, nextPageUrl } : category],
    books: [...books.values()],
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}

function parseBook(markup: string, url: URL) {
  const bookId = BOOK_PATH.exec(url.pathname)?.[1];
  if (!bookId || !matchesBookUrl(url)) throw new Error('Penana 的作品地址格式不正确。');
  if (!hasAdultTag(markup)) throw new Error('Penana 未标注这本作品为 R18。');

  const title = cleanText(markup.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]).replace(/\s*\|\s*Penana$/i, '');
  const authorTag = Array.from(markup.matchAll(/<meta\b([^>]*)>/gi))
    .find((candidate) => attribute(candidate[1] ?? '', 'name') === 'author');
  const author = cleanText(attribute(authorTag?.[1] ?? '', 'content')) || '未知作者';
  const chapters = new Map<string, MainlandNovelChapterRef>();

  for (const entry of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const attributes = entry[1] ?? '';
    const row = entry[2] ?? '';
    if (!hasClass(attributes, 'twrapper') || /greylock|paywall|lockedchapter/i.test(row)) continue;
    const path = decodeXmlEntities(attribute(attributes, 'href'));
    const [, linkedId, , chapterId] = CHAPTER_PATH.exec(path) ?? [];
    if (linkedId !== bookId || !chapterId || chapters.has(chapterId) || /[\\\u0000-\u0020\u007f]/.test(path)) continue;
    const chapterUrl = new URL(path, ORIGIN);
    const chapterTitle = cleanText(divBlocks(row, 'toc1').next().value?.content);
    if (matchesChapterUrl(chapterUrl) && chapterTitle) {
      chapters.set(chapterId, { id: chapterId, title: chapterTitle.slice(0, 120), url: chapterUrl.href });
    }
  }
  return { title: title || LABEL, author, chapters: [...chapters.values()] };
}

function parseChapterBody(markup: string): string {
  for (const block of divBlocks(markup, 'readtext')) {
    if (!hasClass(block.attributes, 'autolink') || !hasClass(block.attributes, 'overflowhidden')) continue;
    const content = block.content.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    if (Array.from(content.matchAll(/<div\b([^>]*)>/gi)).some((tag) =>
      ['pay_content', 'private', 'previewblock'].some((marker) => hasClass(tag[1] ?? '', marker))
    )) return '';

    const visible = content.replace(
      /<span\b(?=[^>]*(?:\baria-hidden\s*=\s*["']true["']|\bstyle\s*=\s*["'][^"']*display\s*:\s*none|\bclass\s*=\s*["'][^"']*\bw-s-\d+\b))[^>]*>[\s\S]*?<\/span>/gi,
      '',
    );
    // The site uses HTML's optional </p> end tag in the reader.
    return visible.split(/<p\b[^>]*>/gi).slice(1)
      .map((paragraph) => cleanText(paragraph.split(/<\/p\s*>/i, 1)[0]))
      .filter(Boolean).join('\n\n');
  }
  return '';
}

export const penanaWebnovelSource = {
  label: LABEL,
  searchUrlTemplate: SEARCH_TEMPLATE,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
