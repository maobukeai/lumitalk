import type { BookSourceBookItem, BookSourceCatalog } from '../../domain/types';
import { decodeXmlEntities } from './opdsParser';

const ORIGIN = 'https://dsltools.net';
export const XINGCHAKE_CATALOG_URL = `${ORIGIN}/novel/`;

const LABEL = '星槎客小说连载';
const AUTHOR = '星槎客';
const BOOK_PATH = /^\/novel\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/;
const CHAPTER_PATH = /^\/novel\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(\d{2,4})\/$/;
const CATEGORY_ID = 'xingchake-serials';

function matchesOrigin(url: URL): boolean {
  return url.origin === ORIGIN && !url.username && !url.password && !url.hash;
}

function matchesCatalogUrl(url: URL): boolean {
  return matchesOrigin(url) && url.pathname === '/novel/' && !url.search;
}

function matchesBookUrl(url: URL): boolean {
  return matchesOrigin(url) && BOOK_PATH.test(url.pathname) &&
    (!url.search || url.search === '?lumitalk_preview=1');
}

function matchesChapterUrl(url: URL): boolean {
  return matchesOrigin(url) && CHAPTER_PATH.test(url.pathname) && !url.search;
}

function readAttribute(attributes: string, name: string): string {
  const found = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return decodeXmlEntities(found?.[1] ?? found?.[2] ?? found?.[3] ?? '');
}

function hasClass(attributes: string, className: string): boolean {
  return readAttribute(attributes, 'class').split(/\s+/).includes(className);
}

function elementWithClass(markup: string, tag: string, className: string): string | undefined {
  const pattern = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)<\/${tag}\\s*>`, 'gi');
  for (const match of markup.matchAll(pattern)) {
    if (hasClass(match[1] ?? '', className)) return match[2];
  }
  return undefined;
}

function cleanText(markup = ''): string {
  return decodeXmlEntities(
    markup.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/gi, ' ')
  ).replace(/\r\n?/g, '\n').trim();
}

function resolveLink(value: string, base: URL): URL | null {
  if (!value || /[\\\r\n\t]|(?:^|\/)(?:\.|%2e){1,2}(?=[/?#]|$)/i.test(value)) return null;
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

function parseCatalog(markup: string, url: URL): BookSourceCatalog {
  const books = new Map<string, BookSourceBookItem>();
  for (const anchor of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const attributes = anchor[1] ?? '';
    if (!hasClass(attributes, 'nv-card')) continue;
    const bookUrl = resolveLink(readAttribute(attributes, 'href'), url);
    if (!bookUrl || !matchesBookUrl(bookUrl) || bookUrl.search) continue;
    const slug = bookUrl.pathname.match(BOOK_PATH)?.[1];
    if (!slug || slug.length > 45 || books.has(slug)) continue;
    const card = anchor[2] ?? '';
    const title = cleanText(card.match(/<h2\b[^>]*>([\s\S]*?)<\/h2\s*>/i)?.[1]);
    const latest = cleanText(elementWithClass(card, 'p', 'latest'));
    if (!title || !latest) continue;
    const cover = resolveLink(readAttribute(card.match(/<img\b([^>]*)>/i)?.[1] ?? '', 'src'), bookUrl);
    const coverUrl = cover && matchesOrigin(cover) && !cover.search &&
      cover.pathname.startsWith(bookUrl.pathname) && /\.(?:jpe?g|png|webp)$/i.test(cover.pathname)
      ? cover.href : undefined;
    books.set(slug, {
      id: `xingchake-${slug}`,
      code: `xingchake-${slug}`,
      title: title.slice(0, 120),
      author: AUTHOR,
      categoryId: CATEGORY_ID,
      dimension: 'expression',
      format: 'txt',
      path: `xingchake/${slug}.txt`,
      downloadUrl: bookUrl.href,
      preview: { url: `${bookUrl.href}?lumitalk_preview=1`, format: 'txt', sizeBytes: 0 },
      sizeBytes: 0,
      description: [cleanText(elementWithClass(card, 'p', 'sub')), latest].filter(Boolean).join(' · ').slice(0, 480),
      ...(coverUrl ? { coverUrl } : {}),
    });
  }
  if (!books.size) throw new Error('星槎客目录暂无已发布章节的作品。');
  return {
    schemaVersion: 1,
    sourceName: LABEL,
    updatedAt: new Date().toISOString(),
    basePath: XINGCHAKE_CATALOG_URL,
    categories: [{ id: CATEGORY_ID, label: '原创连载', dimension: 'expression' }],
    books: [...books.values()],
  };
}

function parseBook(markup: string, url: URL) {
  const title = cleanText(markup.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i)?.[1]);
  const chapters = new Map<string, { id: string; title: string; url: string }>();
  const toc = elementWithClass(markup, 'ol', 'nv-toc') ?? '';
  for (const anchor of toc.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const chapterUrl = resolveLink(readAttribute(anchor[1] ?? '', 'href'), url);
    if (!chapterUrl || !matchesChapterUrl(chapterUrl) ||
      !chapterUrl.pathname.startsWith(url.pathname)) continue;
    const id = chapterUrl.pathname.match(CHAPTER_PATH)?.[2];
    if (!id || chapters.has(id)) continue;
    const heading = (anchor[2] ?? '').replace(
      /<span\b[^>]*\bclass\s*=\s*["'](?:ex|nv-new)["'][^>]*>[\s\S]*?<\/span\s*>/gi,
      ''
    );
    const label = cleanText(elementWithClass(heading, 'span', 'lb'));
    const chapterTitle = cleanText(elementWithClass(heading, 'span', 'ti'));
    const headingText = [label, chapterTitle].filter(Boolean).join(' ') || cleanText(heading);
    chapters.set(id, { id, title: headingText || `第${Number(id)}章`, url: chapterUrl.href });
  }
  if (!title || !chapters.size) throw new Error('星槎客作品暂无公开正文目录。');
  return { title, author: AUTHOR, chapters: [...chapters.values()] };
}

function parseChapterBody(markup: string): string {
  const article = elementWithClass(markup, 'article', 'nv-text') ?? '';
  const content = article.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  return [...content.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi)]
    .map((paragraph) => cleanText(paragraph[1]))
    .filter(Boolean)
    .join('\n\n');
}

export const xingchakeWebnovelSource = {
  supportsChapterContinuation: true,
  label: LABEL,
  matchesCatalogUrl,
  matchesBookUrl,
  matchesChapterUrl,
  parseCatalog,
  parseBook,
  parseChapterBody,
};
