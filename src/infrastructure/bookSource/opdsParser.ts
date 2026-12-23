/**
 * 晴语（LumiTalk）标准 OPDS 1.2（Atom XML）与 OPDS 2.0（JSON）零依赖解析器
 *
 * 兼容：
 * - Project Gutenberg（https://m.gutenberg.org/ebooks.opds/、search.opds）
 * - Calibre-Web（/opds、/opds/new、/opds/books）
 * - Kavita / Komga / Readium / Palace Project（OPDS 1.2 & OPDS 2.0）
 *
 * 安全基线：
 * - 纯正则/状态机解析，拒绝 XML 外部实体注入（XXE）与异常超长输入；
 * - 全部提取出的下载/封面/子目录链接严格限定 http(s)，禁止携带凭证与路径穿越；
 * - 输出严格符合 `BookSourceCatalogSchema` 约束。
 */

import { hasSensitiveCredentialsInUrl } from '../../domain/serviceAddress';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCategory,
  BookSourceFormat,
  BookSourceProtocol,
  Dimension,
} from '../../domain/types';

export interface OpdsSubFeedLink {
  href: string;
  title: string;
  rel: string;
  isBookDetailStub: boolean;
  priority: number;
  /** 单书存根附带的作者信息（如 Gutenberg search.opds 中的 <content> 作者名） */
  author?: string;
  /** 若为 Gutenberg 单书存根，提取的数字书号（用于降级兜底与可读编号） */
  gutenbergId?: string;
}

export interface ParsedOpdsFeed {
  protocol: Extract<BookSourceProtocol, 'opds_1_2' | 'opds_2_0'>;
  sourceName: string;
  updatedAt: string;
  books: BookSourceBookItem[];
  categories: BookSourceCategory[];
  /** 导航目录子链接（例如 Popular / New / All Books / 热门 / 最新） */
  navigationLinks: OpdsSubFeedLink[];
  /** 单书详情 OPDS 存根链接（例如 Gutenberg search.opds 中的 /ebooks/23962.opds） */
  bookDetailLinks: OpdsSubFeedLink[];
  /** 分页下一页链接（rel="next"） */
  nextPageUrl?: string;
  /** OPDS 远程搜索 URL 模板（含 {searchTerms}） */
  searchUrlTemplate?: string;
  /** 书源声明的总书目数（opensearch:totalResults / numberOfItems） */
  totalResults?: number;
}

const DIMENSION_DEFAULT_CATEGORY: Readonly<
  Record<Dimension, { id: string; label: string }>
> = {
  sunshine: { id: 'opds-sunshine', label: '阳光与成长' },
  expression: { id: 'opds-expression', label: '语言与表达' },
  empathy: { id: 'opds-empathy', label: '心理与共情' },
  cognition: { id: 'opds-cognition', label: '思想与经典' },
  charm: { id: 'opds-charm', label: '人文与社会' },
  care: { id: 'opds-care', label: '文学与情感' },
};

const ARXIV_SUBJECT_CATEGORY_RULES: ReadonlyArray<
  readonly [pattern: RegExp, category: BookSourceCategory]
> = [
  [/^cs\.AI$/i, { id: 'arxiv-ai', label: '人工智能', dimension: 'cognition' }],
  [/^cs\.CL$/i, { id: 'arxiv-cl', label: '大模型与 NLP', dimension: 'expression' }],
  [/^cs\.LG$/i, { id: 'arxiv-lg', label: '机器学习', dimension: 'cognition' }],
  [/^q-fin(?:\.|$)/i, { id: 'arxiv-qfin', label: '量化金融', dimension: 'cognition' }],
];

function resolveArxivSubjectCategory(subjectLabels: readonly string[]): BookSourceCategory | null {
  for (const label of subjectLabels) {
    const trimmed = label.trim();
    for (const [pattern, category] of ARXIV_SUBJECT_CATEGORY_RULES) {
      if (pattern.test(trimmed)) return category;
    }
  }
  return null;
}

const NOISE_CATEGORY_PATTERN =
  /^(?:text|ebooks?|books?|public\s+domain|dcmit?ype|general|misc|uncategorized|free|unknown|all)$/i;

const FORMAT_MIME_MAP: ReadonlyArray<
  readonly [pattern: RegExp, format: BookSourceFormat, baseScore: number]
> = [
  [/^application\/vnd\.comicbook\+zip\b|^application\/x-cbz\b|^application\/cbz\b/i, 'cbz', 95],
  [/^application\/epub\+zip\b|^application\/epub\b/i, 'epub', 90],
  [/^application\/pdf\b/i, 'pdf', 70],
  [
    /^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document\b/i,
    'docx',
    60,
  ],
  [/^text\/markdown\b|^text\/x-markdown\b/i, 'md', 50],
  [/^text\/plain\b/i, 'txt', 40],
];

// ---------------------------------------------------------------------------
// 1. 通用工具：实体解码、HTML 清理、安全 URL 解析与维度映射
// ---------------------------------------------------------------------------

export function decodeXmlEntities(raw: string): string {
  if (!raw || !raw.includes('&')) return raw;
  return raw
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return '';
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff) return '';
      try {
        return String.fromCodePoint(cp);
      } catch {
        return '';
      }
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function unwrapCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function stripHtmlTags(raw: string): string {
  const unwrapped = unwrapCdata(raw);
  const decodedOnce = decodeXmlEntities(unwrapped);
  const withoutTags = decodedOnce
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(?:p|div|li|br|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeXmlEntities(withoutTags)
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function extractCleanDescription(rawContent: string): string | undefined {
  if (!rawContent.trim()) return undefined;
  const plain = stripHtmlTags(rawContent);
  if (!plain) return undefined;

  // Gutenberg XHTML 详情块中往往包含 "Summary: ..." 段落，随后紧跟 "Author: / EBook No.: / Published: ..."
  // 优先精确提取正文摘要，并剥离尾部结构化元数据块
  const summaryMatch = plain.match(
    /(?:^|\n|\s)Summary:\s*([\s\S]+?)(?=(?:\s|\n)(?:Author|EBook No\.|Published|Downloads|Language|Subject|LoCC|Category|Rights):|$)/i
  );
  const chosen = (summaryMatch?.[1] ?? plain)
    .replace(/\s*\(This is an automatically generated summary\.\)\s*/gi, '')
    .replace(
      /\s*(?:Author|EBook No\.|Published|Downloads|Language|Subject|LoCC|Category|Rights):\s*[\s\S]*$/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (!chosen) return undefined;
  return chosen.length > 1500 ? `${chosen.slice(0, 1497).trimEnd()}…` : chosen;
}

function cleanOpdsBookTitle(rawTitle: string): string {
  const plain = stripHtmlTags(rawTitle)
    .replace(/\s*\((?:Chinese|English|Traditional Chinese|Simplified Chinese|Mandarin)\)\s*$/i, '')
    .trim();
  return clampString(plain || stripHtmlTags(rawTitle), 200);
}

function extractGutenbergIdFromText(raw: string): string | null {
  const urnMatch = raw.match(/urn:gutenberg:(\d+)(?::\d+)?/i);
  if (urnMatch?.[1]) return urnMatch[1];
  const pathMatch = raw.match(/\/ebooks\/(\d+)(?:\.opds|\b)/i);
  if (pathMatch?.[1]) return pathMatch[1];
  return null;
}

function buildSafeSearchUrlTemplate(
  rawHref: string | undefined | null,
  baseUrl: string
): string | null {
  const trimmed = rawHref?.trim() ?? '';
  if (!trimmed || trimmed.length > 1000) return null;
  const normalized = trimmed.replace(/\{(?:searchTerms|query)\??\}/gi, '{searchTerms}');
  if (!normalized.includes('{searchTerms}')) return null;
  const probe = normalized.replace(/\{searchTerms\}/g, 'lumitalk_probe');
  const resolvedProbe = resolveSafeOpdsUrl(probe, baseUrl);
  if (!resolvedProbe) return null;
  const finalTemplate = resolvedProbe.replace(/lumitalk_probe/g, '{searchTerms}');
  return finalTemplate.length <= 1000 ? finalTemplate : null;
}

export function inferDefaultSearchTemplateForFeed(feedUrl: string): string | null {
  try {
    const parsed = new URL(feedUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'www.gutenberg.org' || host === 'gutenberg.org' || host === 'm.gutenberg.org') {
      const existingQuery = parsed.searchParams.get('query')?.trim() ?? '';
      const langTokens = existingQuery
        .split(/\s+/)
        .filter((tok) => /^l\.[a-z]{2,3}$/i.test(tok));
      const prefix = langTokens.length > 0 ? `${langTokens.join(' ')} ` : '';
      return `https://www.gutenberg.org/ebooks/search.opds/?query=${encodeURIComponent(prefix).replace(/%20/g, '+')}{searchTerms}`;
    }
    if (host === 'opds.wol.moe') {
      const lang = parsed.pathname.toLowerCase().includes('/zh_tw')
        ? 'zh_TW'
        : 'zh_CN';
      return `https://opds.wol.moe/${lang}/search.opds?q={searchTerms}`;
    }
    if (host === 'export.arxiv.org') {
      return 'https://export.arxiv.org/api/query?search_query=all:{searchTerms}&max_results=20';
    }
  } catch {
    // 忽略非法 URL
  }
  return null;
}

function parsePositiveInt(raw?: string | number | null): number | undefined {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 && raw <= 10_000_000 ? raw : undefined;
  }
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const val = Number.parseInt(trimmed, 10);
  return Number.isFinite(val) && val >= 0 && val <= 10_000_000 ? val : undefined;
}

export function synthesizeBookFromOpdsStub(
  stub: OpdsSubFeedLink
): BookSourceBookItem | null {
  const gutenbergId =
    stub.gutenbergId ?? extractGutenbergIdFromText(stub.href);
  if (!gutenbergId) return null;

  const title = cleanOpdsBookTitle(stub.title);
  if (!title) return null;
  const author = clampString(stub.author?.trim() || '佚名', 160);
  const dimension = inferDimension(`${title} ${author}`);
  const defaultCat = DIMENSION_DEFAULT_CATEGORY[dimension];
  const dedupKey = `gutenberg:${gutenbergId}`;
  const hash = stableShortHash(dedupKey);
  const code = `PG-${gutenbergId}`;

  return {
    id: `opds-book-${hash}`,
    code,
    title,
    author,
    categoryId: defaultCat.id,
    dimension,
    format: 'epub',
    path: `opds/${code}.epub`,
    downloadUrl: `https://www.gutenberg.org/ebooks/${gutenbergId}.epub3.images`,
    sizeBytes: 0,
    parseStatus: 'ok',
    coverColor: pickBookCoverColor(dedupKey),
    coverUrl: `https://www.gutenberg.org/cache/epub/${gutenbergId}/pg${gutenbergId}.cover.medium.jpg`,
  };
}

export function resolveSafeOpdsUrl(
  rawHref: string | undefined | null,
  baseUrl: string
): string | null {
  const trimmed = rawHref?.trim() ?? '';
  if (!trimmed || trimmed.length > 1000) return null;
  if (/^(?:data|javascript|vbscript|file|mailto):/i.test(trimmed)) return null;
  if (/[\0\r\n\\]/.test(trimmed)) return null;

  let resolved: URL;
  try {
    resolved = new URL(trimmed, baseUrl);
  } catch {
    return null;
  }

  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return null;
  }
  if (resolved.username || resolved.password) {
    return null;
  }
  const finalStr = resolved.toString();
  if (finalStr.length > 1000) return null;
  if (hasSensitiveCredentialsInUrl(finalStr)) {
    return null;
  }
  if (finalStr.includes('..')) {
    return null;
  }
  return finalStr;
}

function parseYear(raw?: string | null): number | null {
  if (!raw) return null;
  const match = raw.match(/\b(1\d{3}|20\d{2})\b/);
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  return year >= 1000 && year <= 2999 ? year : null;
}

function stableShortHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return (
    h1.toString(36).padStart(7, '0') + h2.toString(36).padStart(7, '0')
  ).slice(0, 12);
}

const OPDS_BOOK_COVER_PALETTE: readonly string[] = [
  '#C85A28', // 暖陶橙
  '#2A6F68', // 青瓷绿
  '#4A5D7E', // 黛青蓝
  '#B84B59', // 胭脂木
  '#6D7F53', // 松烟绿
  '#A66A2E', // 琥珀褐
];

function pickBookCoverColor(seedKey: string): string {
  const hash = stableShortHash(seedKey);
  let acc = 0;
  for (let i = 0; i < hash.length; i += 1) {
    acc = (acc * 31 + hash.charCodeAt(i)) >>> 0;
  }
  return OPDS_BOOK_COVER_PALETTE[acc % OPDS_BOOK_COVER_PALETTE.length]!;
}

function inferDimension(textBlob: string): Dimension {
  const lower = textBlob.toLowerCase();
  if (
    /沟通|口才|演讲|表达|谈判|辩论|写作|修辞|rhetoric|speech|debate|communication|persuasion/.test(
      lower
    )
  ) {
    return 'expression';
  }
  if (
    /心理|共情|情绪|治愈|自我|冥想|哲学|佛|道|禅|論語|道德|孟子|莊子|庄子|中庸|大學|psychology|empathy|mindfulness|mental|emotion|therapy|self-help|philosophy|confucian|taoism/.test(
      lower
    )
  ) {
    return 'empathy';
  }
  if (
    /亲密|爱情|婚姻|家庭|恋爱|情感|小说|诗|紅樓|红楼|西廂|牡丹亭|聊齋|聊斋|水滸|水浒|西遊|西游|儒林|封神|romance|love|marriage|family|poetry|relationship|domestic|fiction|novel/.test(
      lower
    )
  ) {
    return 'care';
  }
  if (
    /社交|职场|管理|领导|商业|经济|社会|政治|历史|传记|三國|三国|史記|史记|資治|资治|兵法|social|business|leadership|management|economics|history|biography|society|politics/.test(
      lower
    )
  ) {
    return 'charm';
  }
  if (/励志|习惯|幸福|阳光|积极|positive|happiness|habit|inspiration/.test(lower)) {
    return 'sunshine';
  }
  return 'cognition';
}

function detectBookFormat(
  mimeType: string | undefined,
  href: string,
  title?: string
): { format: BookSourceFormat; score: number } | null {
  const cleanMime = (mimeType ?? '').trim().toLowerCase();
  const cleanHref = href.toLowerCase();
  const cleanTitle = (title ?? '').toLowerCase();

  let matched: { format: BookSourceFormat; score: number } | null = null;
  for (const [pattern, format, baseScore] of FORMAT_MIME_MAP) {
    if (pattern.test(cleanMime)) {
      matched = { format, score: baseScore };
      break;
    }
  }

  if (!matched) {
    // 排除明确不支持的电子书格式（Kindle mobi/kf8/azw/html/zip 音频等）
    if (
      /mobipocket|kindle|azw|djvu|audio|mpeg|mp3|ogg|text\/html|xhtml/i.test(
        cleanMime
      )
    ) {
      return null;
    }
    if (/\.cbz(?:[?#]|$)/i.test(cleanHref)) {
      matched = { format: 'cbz', score: 94 };
    } else if (/\.epub(?:3)?(?:\.(?:images|noimages))?(?:[?#]|$)/i.test(cleanHref)) {
      matched = { format: 'epub', score: 88 };
    } else if (/\.pdf(?:[?#]|$)/i.test(cleanHref)) {
      matched = { format: 'pdf', score: 68 };
    } else if (/\.docx(?:[?#]|$)/i.test(cleanHref)) {
      matched = { format: 'docx', score: 58 };
    } else if (/\.md(?:[?#]|$)/i.test(cleanHref)) {
      matched = { format: 'md', score: 48 };
    } else if (/\.txt(?:\.utf-?8)?(?:[?#]|$)/i.test(cleanHref)) {
      matched = { format: 'txt', score: 38 };
    }
  }

  if (!matched) return null;

  if (matched.format === 'epub') {
    if (/epub3/i.test(cleanHref) || /epub3/i.test(cleanTitle)) {
      matched.score += 8;
    }
    if (/noimages|no\s+images/i.test(cleanHref) || /no\s+images/i.test(cleanTitle)) {
      matched.score -= 6;
    } else if (/images/i.test(cleanHref)) {
      matched.score += 3;
    }
  }

  return matched;
}

function clampString(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen).trim();
}

function cleanSubjectLabel(raw: string): string | null {
  const clean = raw
    .replace(/\s*--\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length < 2 || clean.length > 48) return null;
  if (NOISE_CATEGORY_PATTERN.test(clean)) return null;
  // 跳过过长的图书馆分类编码（如 "PL", "PR" 两字母代码）
  if (/^[A-Z]{1,3}$/.test(clean)) return null;
  return clean;
}

function canonicalBookDedupKey(
  rawId: string,
  title: string,
  author: string
): string {
  // Gutenberg 同一本书的不同版本常有 urn:gutenberg:23962:2 或 /ebooks/23962.opds
  const gutenbergId = extractGutenbergIdFromText(rawId);
  if (gutenbergId) {
    return `gutenberg:${gutenbergId}`;
  }
  const cleanTitle = title.toLowerCase().replace(/[\s\-_:：()（）【】]+/g, '');
  const cleanAuthor = author.toLowerCase().replace(/[\s,，.。]+/g, '');
  return `${cleanTitle}::${cleanAuthor}`;
}

function scoreSubFeedLink(href: string, title: string, rel: string): {
  isBookDetailStub: boolean;
  priority: number;
} {
  const lowerHref = href.toLowerCase();
  const lowerTitle = title.toLowerCase();
  const lowerRel = rel.toLowerCase();

  // Gutenberg 等单书存根链接（如 /ebooks/23962.opds）
  const isBookDetailStub =
    /\/ebooks\/\d+\.opds(?:[?#]|$)/i.test(lowerHref) ||
    /\/book\/\d+\.(?:opds|xml|atom)(?:[?#]|$)/i.test(lowerHref);

  if (isBookDetailStub) {
    return { isBookDetailStub: true, priority: 50 };
  }

  let priority = 10;
  if (lowerRel.includes('sort/popular') || /popular|热门|排行|downloads/i.test(lowerTitle + ' ' + lowerHref)) {
    priority = 100;
  } else if (lowerRel.includes('sort/new') || /new|latest|recent|最新|新书/i.test(lowerTitle + ' ' + lowerHref)) {
    priority = 90;
  } else if (/all\s*books?|catalog|featured|推荐|全部|书库/i.test(lowerTitle + ' ' + lowerHref)) {
    priority = 80;
  } else if (/chinese|中文|zh|mandarin/i.test(lowerTitle + ' ' + lowerHref)) {
    priority = 95;
  } else if (/author|subject|language|search|series|tag|shelf|bookshelf|分类|作者|搜索/i.test(lowerTitle + ' ' + lowerHref)) {
    priority = 20;
  }
  return { isBookDetailStub: false, priority };
}

// ---------------------------------------------------------------------------
// 2. OPDS 1.2 Atom XML 解析器
// ---------------------------------------------------------------------------

interface XmlLinkTag {
  href: string;
  rel: string;
  type: string;
  title: string;
  length?: number;
}

function parseXmlAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrSource)) !== null) {
    const key = match[1]!.toLowerCase();
    const val = decodeXmlEntities(match[2] ?? match[3] ?? '');
    attrs[key] = val;
  }
  return attrs;
}

function extractFirstTagText(xml: string, localTagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    'i'
  );
  const match = regex.exec(xml);
  if (!match) return null;
  return decodeXmlEntities(unwrapCdata(match[1] ?? '')).trim();
}

function extractAllBlocks(xml: string, localTagName: string): string[] {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    'gi'
  );
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    results.push(match[1] ?? '');
  }
  return results;
}

function extractLinkTags(xml: string): XmlLinkTag[] {
  const regex = /<(?:[a-zA-Z0-9_-]+:)?link\b([^>]*?)\/?\s*>/gi;
  const links: XmlLinkTag[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(xml)) !== null) {
    const attrs = parseXmlAttributes(match[1] ?? '');
    if (!attrs.href) continue;
    const rawLen = attrs.length ? Number.parseInt(attrs.length, 10) : NaN;
    links.push({
      href: attrs.href.trim(),
      rel: (attrs.rel ?? '').trim(),
      type: (attrs.type ?? '').trim(),
      title: (attrs.title ?? '').trim(),
      ...(Number.isFinite(rawLen) && rawLen >= 0 ? { length: rawLen } : {}),
    });
  }
  return links;
}

function extractCategoryLabelsFromEntry(entryXml: string): string[] {
  const regex = /<(?:[a-zA-Z0-9_-]+:)?category\b([^>]*?)\/?\s*>/gi;
  const labels: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(entryXml)) !== null) {
    const attrs = parseXmlAttributes(match[1] ?? '');
    const candidate = cleanSubjectLabel(attrs.label || attrs.term || '');
    if (candidate && !labels.includes(candidate)) {
      labels.push(candidate);
    }
  }
  return labels;
}

function extractAuthorsFromEntry(entryXml: string): string {
  const authorBlocks = extractAllBlocks(entryXml, 'author');
  const names: string[] = [];
  for (const block of authorBlocks) {
    const name = extractFirstTagText(block, 'name');
    if (name && !names.includes(name)) {
      names.push(name);
    }
  }
  if (names.length > 0) {
    return clampString(names.join(' / '), 160);
  }
  const dcCreator = extractFirstTagText(entryXml, 'creator');
  if (dcCreator) {
    return clampString(dcCreator, 160);
  }
  return '';
}

function pickBestCoverFromLinks(
  links: readonly XmlLinkTag[],
  baseUrl: string,
  imageCollection = false
): string | null {
  let bestUrl: string | null = null;
  let bestScore = -1;

  for (const link of links) {
    const relations = link.rel.toLowerCase().split(/\s+/);
    const typeLower = link.type.toLowerCase();
    const isFullCover = relations.some((rel) => /^https?:\/\/opds-spec\.org\/image$/.test(rel) || rel === 'cover');
    const isStanzaCover = relations.includes('x-stanza-cover-image');
    const isThumbnail = relations.some((rel) =>
      /^https?:\/\/opds-spec\.org\/(?:image\/)?thumbnail$/.test(rel) ||
      rel === 'x-stanza-cover-image-thumbnail' || rel === 'thumbnail'
    );
    const isImageType = typeLower.startsWith('image/');
    if (!isFullCover && !isStanzaCover && !isThumbnail && !isImageType && !(imageCollection && !typeLower)) continue;

    const resolved = resolveSafeOpdsUrl(link.href, baseUrl);
    if (!resolved) continue;

    const score = isFullCover ? 100 : isStanzaCover ? 90 : isThumbnail ? 60 : 10;
    if (score > bestScore) {
      bestScore = score;
      bestUrl = resolved;
    }
  }
  return bestUrl;
}

function pickBestAcquisitionFromLinks(
  links: readonly XmlLinkTag[],
  baseUrl: string,
  sample = false
): { url: string; format: BookSourceFormat; sizeBytes: number; score: number } | null {
  let best: {
    url: string;
    format: BookSourceFormat;
    sizeBytes: number;
    score: number;
  } | null = null;

  for (const link of links) {
    const relLower = link.rel.toLowerCase();
    const isSample = relLower.split(/\s+/).some((relation) =>
      relation === 'preview' || relation === 'sample' ||
      /^https?:\/\/opds-spec\.org\/acquisition\/sample$/.test(relation)
    );
    if (isSample !== sample) continue;
    const isAcquisition =
      isSample ||
      relLower.includes('opds-spec.org/acquisition') ||
      relLower === 'acquisition' ||
      relLower === 'enclosure' ||
      (relLower === 'related' &&
        (link.type.toLowerCase().includes('application/pdf') ||
          link.type.toLowerCase().includes('application/epub')));
    if (!isAcquisition) continue;

    const resolved = resolveSafeOpdsUrl(link.href, baseUrl);
    if (!resolved) continue;

    const detected = detectBookFormat(link.type, resolved, link.title);
    if (!detected) continue;

    // 正文和样章分别选取，防止仅有试读的条目被当成完整原书。
    let score = detected.score;
    if (relLower.includes('open-access')) score += 5;
    if (relLower.includes('buy')) score -= 40;

    if (!best || score > best.score) {
      best = {
        url: resolved,
        format: detected.format,
        sizeBytes:
          typeof link.length === 'number' &&
          Number.isFinite(link.length) &&
          link.length >= 0 &&
          link.length <= 100_000_000
            ? link.length
            : 0,
        score,
      };
    }
  }
  return best;
}

function pickOpdsPreview(links: readonly XmlLinkTag[], baseUrl: string): BookSourceBookItem['preview'] {
  const selected = pickBestAcquisitionFromLinks(links, baseUrl, true);
  return selected && selected.url.length <= 1000
    ? { url: selected.url, format: selected.format, sizeBytes: selected.sizeBytes }
    : undefined;
}

export function looksLikeOpdsXml(
  text: string,
  contentType?: string | null
): boolean {
  const ct = (contentType ?? '').toLowerCase();
  if (
    ct.includes('application/atom+xml') ||
    ct.includes('opds-catalog') ||
    ct.includes('application/xml') ||
    ct.includes('text/xml')
  ) {
    return /<(?:[a-zA-Z0-9_-]+:)?feed\b/i.test(text.slice(0, 2048));
  }
  const head = text.replace(/^\uFEFF/, '').trimStart().slice(0, 1024);
  return (
    /^<\?xml\b/i.test(head) && /<(?:[a-zA-Z0-9_-]+:)?feed\b/i.test(head)
  ) || /^<(?:[a-zA-Z0-9_-]+:)?feed\b/i.test(head);
}

export function parseOpds12AtomXml(
  xmlText: string,
  feedUrl: string
): ParsedOpdsFeed {
  const cleanedXml = xmlText.replace(/^\uFEFF/, '');
  // 取首个 <entry> 之前的头部区域解析 feed 标题与更新时间
  const firstEntryIdx = cleanedXml.search(/<(?:[a-zA-Z0-9_-]+:)?entry\b/i);
  const feedHead =
    firstEntryIdx >= 0 ? cleanedXml.slice(0, firstEntryIdx) : cleanedXml;

  const sourceName = clampString(
    extractFirstTagText(feedHead, 'title') || new URL(feedUrl).hostname,
    120
  );
  const updatedAt = clampString(
    extractFirstTagText(feedHead, 'updated') || new Date().toISOString(),
    64
  );

  // 解析 feed 级分页（rel="next"）、总条数（opensearch:totalResults）与搜索模板
  const feedLinks = extractLinkTags(feedHead);
  let nextPageUrl: string | undefined;
  let searchUrlTemplate: string | undefined;
  for (const link of feedLinks) {
    const relTokens = link.rel
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!nextPageUrl && relTokens.includes('next')) {
      const resolvedNext = resolveSafeOpdsUrl(link.href, feedUrl);
      if (resolvedNext && resolvedNext !== feedUrl) {
        nextPageUrl = resolvedNext;
      }
    }
    if (!searchUrlTemplate && relTokens.includes('search')) {
      const template = buildSafeSearchUrlTemplate(link.href, feedUrl);
      if (template) {
        searchUrlTemplate = template;
      }
    }
  }
  if (!searchUrlTemplate) {
    searchUrlTemplate = inferDefaultSearchTemplateForFeed(feedUrl) ?? undefined;
  }
  const totalResults = parsePositiveInt(
    extractFirstTagText(feedHead, 'totalResults')
  );
  // arXiv OpenSearch 分页自动合成 nextPageUrl
  if (!nextPageUrl) {
    try {
      const parsedFeed = new URL(feedUrl);
      if (parsedFeed.hostname.toLowerCase() === 'export.arxiv.org') {
        const startIdx = parsePositiveInt(
          extractFirstTagText(feedHead, 'startIndex')
        );
        const perPage = parsePositiveInt(
          extractFirstTagText(feedHead, 'itemsPerPage')
        );
        if (
          startIdx !== undefined &&
          perPage !== undefined &&
          perPage > 0 &&
          (totalResults === undefined || startIdx + perPage < totalResults)
        ) {
          parsedFeed.searchParams.set('start', String(startIdx + perPage));
          parsedFeed.searchParams.set('max_results', String(perPage));
          nextPageUrl = parsedFeed.toString();
        }
      }
    } catch {
      // 忽略
    }
  }

  const isArxivFeed = (() => {
    try {
      return new URL(feedUrl).hostname.toLowerCase() === 'export.arxiv.org';
    } catch {
      return false;
    }
  })();
  const rawEntries = extractAllBlocks(cleanedXml, 'entry');
  const bookByDedup = new Map<
    string,
    { book: BookSourceBookItem; score: number }
  >();
  const categoryMap = new Map<string, BookSourceCategory>();
  const navigationLinks: OpdsSubFeedLink[] = [];
  const bookDetailLinks: OpdsSubFeedLink[] = [];
  const seenSubHref = new Set<string>();

  for (let i = 0; i < rawEntries.length; i += 1) {
    const entryXml = rawEntries[i]!;
    const rawTitle = extractFirstTagText(entryXml, 'title') || '';
    const title = cleanOpdsBookTitle(rawTitle);
    if (!title) continue;

    const rawId =
      extractFirstTagText(entryXml, 'id') || `${feedUrl}#entry-${i + 1}`;
    const links = extractLinkTags(entryXml);
    const acquisition = pickBestAcquisitionFromLinks(links, feedUrl);

    if (acquisition) {
      const author = extractAuthorsFromEntry(entryXml) || '佚名';
      const summaryRaw =
        extractFirstTagText(entryXml, 'summary') ||
        extractFirstTagText(entryXml, 'content') ||
        '';
      const description = extractCleanDescription(summaryRaw);
      const year = parseYear(
        extractFirstTagText(entryXml, 'published') ||
          extractFirstTagText(entryXml, 'issued') ||
          extractFirstTagText(entryXml, 'updated')
      );
      const subjectLabels = extractCategoryLabelsFromEntry(entryXml);
      const dimension = inferDimension(
        `${title} ${subjectLabels.join(' ')} ${description ?? ''}`
      );
      const coverUrl = pickBestCoverFromLinks(links, feedUrl);
      const preview = pickOpdsPreview(links, feedUrl);

      // arXiv 多学科合并目录优先按官方学科标签归类，其余源保持晴语维度归类
      const arxivCat = isArxivFeed ? resolveArxivSubjectCategory(subjectLabels) : null;
      const defaultCat = arxivCat ?? DIMENSION_DEFAULT_CATEGORY[dimension];
      const categoryId = defaultCat.id;
      if (!categoryMap.has(categoryId)) {
        categoryMap.set(categoryId, {
          id: categoryId,
          label: defaultCat.label,
          dimension: arxivCat?.dimension ?? dimension,
        });
      }

      const dedupKey = canonicalBookDedupKey(rawId, title, author);
      const hash = stableShortHash(dedupKey);
      const gutenbergId =
        extractGutenbergIdFromText(rawId) ??
        extractGutenbergIdFromText(acquisition.url);
      const code = gutenbergId
        ? `PG-${gutenbergId}`
        : `opds-${hash}`.slice(0, 60);

      const candidateBook: BookSourceBookItem = {
        id: `opds-book-${hash}`,
        code,
        title,
        author,
        ...(year !== null ? { year } : {}),
        categoryId,
        dimension,
        format: acquisition.format,
        path: `opds/${code}.${acquisition.format}`,
        downloadUrl: acquisition.url,
        ...(preview ? { preview } : {}),
        sizeBytes: acquisition.sizeBytes,
        parseStatus: 'ok',
        ...(description ? { description } : {}),
        coverColor: pickBookCoverColor(dedupKey),
        ...(coverUrl ? { coverUrl } : {}),
      };

      const prev = bookByDedup.get(dedupKey);
      if (!prev || acquisition.score > prev.score) {
        bookByDedup.set(dedupKey, {
          book: candidateBook,
          score: acquisition.score,
        });
      }
      continue;
    }

    // 非直接可下载条目 -> 检查是否为 OPDS 导航子目录或单书存根
    const stubAuthor =
      extractAuthorsFromEntry(entryXml) ||
      clampString(stripHtmlTags(extractFirstTagText(entryXml, 'content') || ''), 160) ||
      undefined;
    for (const link of links) {
      const relLower = link.rel.toLowerCase();
      const typeLower = link.type.toLowerCase();
      if (
        relLower === 'self' ||
        relLower === 'start' ||
        relLower === 'search' ||
        relLower === 'alternate' ||
        relLower === 'related' ||
        relLower === 'up' ||
        relLower === 'previous' ||
        relLower === 'first' ||
        relLower === 'last' ||
        relLower === 'next' ||
        relLower.includes('image') ||
        relLower.includes('thumbnail')
      ) {
        continue;
      }
      const isCatalogLink =
        typeLower.includes('opds-catalog') ||
        typeLower.includes('application/atom+xml') ||
        typeLower.includes('application/opds+json') ||
        relLower === 'subsection' ||
        relLower.includes('opds-spec.org/sort/') ||
        /\.opds(?:\/|[?#]|$)/i.test(link.href);
      if (!isCatalogLink) continue;

      const resolved = resolveSafeOpdsUrl(link.href, feedUrl);
      if (!resolved || resolved === feedUrl || seenSubHref.has(resolved)) {
        continue;
      }
      seenSubHref.add(resolved);

      const { isBookDetailStub, priority } = scoreSubFeedLink(
        resolved,
        title || link.title,
        link.rel
      );
      const gutenbergId = isBookDetailStub
        ? extractGutenbergIdFromText(resolved) ??
          extractGutenbergIdFromText(rawId) ??
          undefined
        : undefined;
      const subItem: OpdsSubFeedLink = {
        href: resolved,
        title: title || link.title || '子目录',
        rel: link.rel,
        isBookDetailStub,
        priority,
        ...(isBookDetailStub && stubAuthor ? { author: stubAuthor } : {}),
        ...(gutenbergId ? { gutenbergId } : {}),
      };
      if (isBookDetailStub) {
        bookDetailLinks.push(subItem);
      } else {
        navigationLinks.push(subItem);
      }
      break;
    }
  }

  navigationLinks.sort((a, b) => b.priority - a.priority);

  const books = Array.from(bookByDedup.values()).map((entry) => entry.book);
  const categories = Array.from(categoryMap.values());

  return {
    protocol: 'opds_1_2',
    sourceName,
    updatedAt,
    books,
    categories,
    navigationLinks,
    bookDetailLinks,
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(searchUrlTemplate ? { searchUrlTemplate } : {}),
    ...(totalResults !== undefined ? { totalResults } : {}),
  };
}

// ---------------------------------------------------------------------------
// 3. OPDS 2.0 JSON 解析器
// ---------------------------------------------------------------------------

export function looksLikeOpds20Json(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (!obj.metadata || typeof obj.metadata !== 'object') return false;
  return (
    Array.isArray(obj.publications) ||
    Array.isArray(obj.navigation) ||
    Array.isArray(obj.groups)
  );
}

function extractOpds20Author(rawAuthor: unknown): string {
  if (typeof rawAuthor === 'string') return clampString(rawAuthor, 160);
  if (Array.isArray(rawAuthor)) {
    const names = rawAuthor
      .map((item) => extractOpds20Author(item))
      .filter(Boolean);
    return clampString(names.join(' / '), 160);
  }
  if (rawAuthor && typeof rawAuthor === 'object') {
    const name = (rawAuthor as Record<string, unknown>).name;
    if (typeof name === 'string') return clampString(name, 160);
    if (name && typeof name === 'object') {
      const firstVal = Object.values(name as Record<string, unknown>).find(
        (v): v is string => typeof v === 'string' && v.trim().length > 0
      );
      if (firstVal) return clampString(firstVal, 160);
    }
  }
  return '';
}

function extractOpds20LocalizedString(raw: unknown): string {
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    for (const key of ['zh', 'zh-CN', 'zh-Hans', 'en', 'en-US']) {
      const val = rec[key];
      if (typeof val === 'string' && val.trim()) return val.trim();
    }
    const first = Object.values(rec).find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    if (first) return first.trim();
  }
  return '';
}

function extractOpds20Subjects(rawSubject: unknown): string[] {
  const list = Array.isArray(rawSubject)
    ? rawSubject
    : rawSubject
      ? [rawSubject]
      : [];
  const out: string[] = [];
  for (const item of list) {
    let label = '';
    if (typeof item === 'string') label = item;
    else if (item && typeof item === 'object') {
      label = extractOpds20LocalizedString(
        (item as Record<string, unknown>).name
      );
    }
    const clean = cleanSubjectLabel(label);
    if (clean && !out.includes(clean)) out.push(clean);
  }
  return out;
}

function parseOpds20Links(rawLinks: unknown): XmlLinkTag[] {
  if (!Array.isArray(rawLinks)) return [];
  const out: XmlLinkTag[] = [];
  for (const item of rawLinks) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const href = typeof rec.href === 'string' ? rec.href.trim() : '';
    if (!href) continue;
    const relRaw = rec.rel;
    const rel = Array.isArray(relRaw)
      ? relRaw.filter((r): r is string => typeof r === 'string').join(' ')
      : typeof relRaw === 'string'
        ? relRaw
        : '';
    const type = typeof rec.type === 'string' ? rec.type.trim() : '';
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const props =
      rec.properties && typeof rec.properties === 'object'
        ? (rec.properties as Record<string, unknown>)
        : null;
    const lenCandidate =
      typeof rec.length === 'number'
        ? rec.length
        : typeof props?.length === 'number'
          ? props.length
          : undefined;
    out.push({
      href,
      rel,
      type,
      title,
      ...(typeof lenCandidate === 'number' && Number.isFinite(lenCandidate)
        ? { length: lenCandidate }
        : {}),
    });
  }
  return out;
}

export function parseOpds20Json(
  rawJson: Record<string, unknown>,
  feedUrl: string
): ParsedOpdsFeed {
  const metadata = (rawJson.metadata ?? {}) as Record<string, unknown>;
  const sourceName = clampString(
    extractOpds20LocalizedString(metadata.title) || new URL(feedUrl).hostname,
    120
  );
  const updatedAt = clampString(
    (typeof metadata.modified === 'string' && metadata.modified.trim()) ||
      new Date().toISOString(),
    64
  );

  const rawPublications: unknown[] = [];
  if (Array.isArray(rawJson.publications)) {
    rawPublications.push(...rawJson.publications);
  }
  if (Array.isArray(rawJson.groups)) {
    for (const group of rawJson.groups) {
      if (group && typeof group === 'object') {
        const groupPubs = (group as Record<string, unknown>).publications;
        if (Array.isArray(groupPubs)) {
          rawPublications.push(...groupPubs);
        }
      }
    }
  }

  const bookByDedup = new Map<
    string,
    { book: BookSourceBookItem; score: number }
  >();
  const categoryMap = new Map<string, BookSourceCategory>();

  for (let i = 0; i < rawPublications.length; i += 1) {
    const pub = rawPublications[i];
    if (!pub || typeof pub !== 'object') continue;
    const pubRec = pub as Record<string, unknown>;
    const pubMeta = (pubRec.metadata ?? {}) as Record<string, unknown>;
    const title = clampString(
      stripHtmlTags(extractOpds20LocalizedString(pubMeta.title)),
      200
    );
    if (!title) continue;

    const links = parseOpds20Links(pubRec.links);
    const acquisition = pickBestAcquisitionFromLinks(links, feedUrl);
    if (!acquisition) continue;
    const preview = pickOpdsPreview(links, feedUrl);

    const imageLinks = parseOpds20Links(pubRec.images);
    const coverUrl =
      pickBestCoverFromLinks(imageLinks, feedUrl, true) ??
      pickBestCoverFromLinks(links, feedUrl);

    const author = extractOpds20Author(pubMeta.author) || '佚名';
    const rawDesc = extractOpds20LocalizedString(pubMeta.description);
    const description = extractCleanDescription(rawDesc);
    const year = parseYear(
      typeof pubMeta.published === 'string' ? pubMeta.published : undefined
    );
    const subjects = extractOpds20Subjects(pubMeta.subject);
    const dimension = inferDimension(
      `${title} ${subjects.join(' ')} ${description ?? ''}`
    );

    const defaultCat = DIMENSION_DEFAULT_CATEGORY[dimension];
    if (!categoryMap.has(defaultCat.id)) {
      categoryMap.set(defaultCat.id, {
        id: defaultCat.id,
        label: defaultCat.label,
        dimension,
      });
    }

    const rawId =
      (typeof pubMeta.identifier === 'string' && pubMeta.identifier.trim()) ||
      `${feedUrl}#pub-${i + 1}`;
    const dedupKey = canonicalBookDedupKey(rawId, title, author);
    const hash = stableShortHash(dedupKey);
    const code = `opds-${hash}`.slice(0, 60);

    const candidateBook: BookSourceBookItem = {
      id: `opds-book-${hash}`,
      code,
      title,
      author,
      ...(year !== null ? { year } : {}),
      categoryId: defaultCat.id,
      dimension,
      format: acquisition.format,
      path: `opds/${code}.${acquisition.format}`,
      downloadUrl: acquisition.url,
      ...(preview ? { preview } : {}),
      sizeBytes: acquisition.sizeBytes,
      parseStatus: 'ok',
      ...(description ? { description } : {}),
      coverColor: pickBookCoverColor(dedupKey),
      ...(coverUrl ? { coverUrl } : {}),
    };

    const prev = bookByDedup.get(dedupKey);
    if (!prev || acquisition.score > prev.score) {
      bookByDedup.set(dedupKey, {
        book: candidateBook,
        score: acquisition.score,
      });
    }
  }

  const navigationLinks: OpdsSubFeedLink[] = [];
  const seenHref = new Set<string>();
  const rawNavList = parseOpds20Links(rawJson.navigation);
  for (const nav of rawNavList) {
    const resolved = resolveSafeOpdsUrl(nav.href, feedUrl);
    if (!resolved || resolved === feedUrl || seenHref.has(resolved)) continue;
    seenHref.add(resolved);
    const { isBookDetailStub, priority } = scoreSubFeedLink(
      resolved,
      nav.title,
      nav.rel
    );
    navigationLinks.push({
      href: resolved,
      title: nav.title || '子目录',
      rel: nav.rel,
      isBookDetailStub,
      priority,
    });
  }
  navigationLinks.sort((a, b) => b.priority - a.priority);

  const rootLinks = parseOpds20Links(rawJson.links);
  let nextPageUrl: string | undefined;
  let searchUrlTemplate: string | undefined;
  for (const link of rootLinks) {
    const relTokens = link.rel
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!nextPageUrl && relTokens.includes('next')) {
      const resolvedNext = resolveSafeOpdsUrl(link.href, feedUrl);
      if (resolvedNext && resolvedNext !== feedUrl) {
        nextPageUrl = resolvedNext;
      }
    }
    if (!searchUrlTemplate && relTokens.includes('search')) {
      const template = buildSafeSearchUrlTemplate(link.href, feedUrl);
      if (template) {
        searchUrlTemplate = template;
      }
    }
  }
  const totalResults = parsePositiveInt(
    typeof metadata.numberOfItems === 'number' ? metadata.numberOfItems : undefined
  );

  return {
    protocol: 'opds_2_0',
    sourceName,
    updatedAt,
    books: Array.from(bookByDedup.values()).map((entry) => entry.book),
    categories: Array.from(categoryMap.values()),
    navigationLinks,
    bookDetailLinks: [],
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(searchUrlTemplate ? { searchUrlTemplate } : {}),
    ...(totalResults !== undefined ? { totalResults } : {}),
  };
}

/**
 * 将单次或合并后的 OPDS 解析结果封装为标准 `BookSourceCatalog` 结构。
 */
export function buildCatalogFromOpdsFeeds(
  root: Pick<
    ParsedOpdsFeed,
    | 'protocol'
    | 'sourceName'
    | 'updatedAt'
    | 'nextPageUrl'
    | 'searchUrlTemplate'
    | 'totalResults'
  >,
  feeds: readonly ParsedOpdsFeed[],
  extraBooks: readonly BookSourceBookItem[] = []
): BookSourceCatalog {
  const bookById = new Map<string, BookSourceBookItem>();
  const categoryById = new Map<string, BookSourceCategory>();

  let nextPageUrl = root.nextPageUrl;
  let searchUrlTemplate = root.searchUrlTemplate;
  let totalResults = root.totalResults;

  for (const feed of feeds) {
    if (!nextPageUrl && feed.nextPageUrl) {
      nextPageUrl = feed.nextPageUrl;
    }
    if (!searchUrlTemplate && feed.searchUrlTemplate) {
      searchUrlTemplate = feed.searchUrlTemplate;
    }
    if (totalResults === undefined && feed.totalResults !== undefined) {
      totalResults = feed.totalResults;
    }
    for (const cat of feed.categories) {
      if (!categoryById.has(cat.id)) {
        categoryById.set(cat.id, cat);
      }
    }
    for (const book of feed.books) {
      if (!bookById.has(book.id)) {
        bookById.set(book.id, book);
      }
    }
  }

  for (const book of extraBooks) {
    if (!bookById.has(book.id)) {
      bookById.set(book.id, book);
      const defaultCat = DIMENSION_DEFAULT_CATEGORY[book.dimension];
      if (!categoryById.has(defaultCat.id)) {
        categoryById.set(defaultCat.id, {
          id: defaultCat.id,
          label: defaultCat.label,
          dimension: book.dimension,
        });
      }
    }
  }

  const books = Array.from(bookById.values());
  const categories = Array.from(categoryById.values());

  return {
    schemaVersion: 1,
    protocol: root.protocol,
    sourceName: root.sourceName,
    updatedAt: root.updatedAt,
    basePath: './',
    ...(nextPageUrl ? { nextPageUrl } : {}),
    ...(searchUrlTemplate ? { searchUrlTemplate } : {}),
    ...(totalResults !== undefined ? { totalResults } : {}),
    categories:
      categories.length > 0
        ? categories
        : [
            {
              id: 'opds-cognition',
              label: '思想与经典',
              dimension: 'cognition',
            },
          ],
    books,
  };
}

/**
 * 合并分页拉取的下一页 OPDS 目录（按 book.id 与 category.id 去重，更新 nextPageUrl）。
 */
export function mergeBookSourceCatalogPages(
  current: BookSourceCatalog,
  nextPage: BookSourceCatalog,
  options?: { targetCategoryId?: string }
): { catalog: BookSourceCatalog; addedCount: number } {
  const targetCategoryId = options?.targetCategoryId?.trim() || undefined;
  const targetCategory = targetCategoryId
    ? current.categories.find((cat) => cat.id === targetCategoryId)
    : undefined;

  const categoryById = new Map<string, BookSourceCategory>();
  for (const cat of current.categories) {
    if (targetCategory && cat.id === targetCategory.id) {
      const nextCatUrl =
        nextPage.nextPageUrl && nextPage.nextPageUrl !== cat.nextPageUrl
          ? nextPage.nextPageUrl
          : undefined;
      const { nextPageUrl: _dropCatNext, ...restCat } = cat;
      categoryById.set(cat.id, {
        ...restCat,
        ...(nextCatUrl ? { nextPageUrl: nextCatUrl } : {}),
      });
    } else {
      categoryById.set(cat.id, cat);
    }
  }
  if (!targetCategory) {
    for (const cat of nextPage.categories) {
      if (!categoryById.has(cat.id)) {
        categoryById.set(cat.id, cat);
      }
    }
  }

  const seenBookIds = new Set<string>(current.books.map((b) => b.id));
  const mergedBooks: BookSourceBookItem[] = [...current.books];
  let addedCount = 0;
  for (const book of nextPage.books) {
    if (!seenBookIds.has(book.id)) {
      seenBookIds.add(book.id);
      mergedBooks.push(
        targetCategory
          ? {
              ...book,
              categoryId: targetCategory.id,
              dimension: targetCategory.dimension,
            }
          : book
      );
      addedCount += 1;
    }
  }

  // 指定子分类翻页时仅更新该分类自身的 nextPageUrl，保留主目录 nextPageUrl
  const resolvedNextPageUrl = targetCategory
    ? current.nextPageUrl
    : nextPage.nextPageUrl && nextPage.nextPageUrl !== current.nextPageUrl
      ? nextPage.nextPageUrl
      : undefined;

  const { nextPageUrl: _prevNext, ...restCurrent } = current;
  return {
    addedCount,
    catalog: {
      ...restCurrent,
      updatedAt: nextPage.updatedAt || current.updatedAt,
      ...(resolvedNextPageUrl ? { nextPageUrl: resolvedNextPageUrl } : {}),
      ...(nextPage.searchUrlTemplate || current.searchUrlTemplate
        ? {
            searchUrlTemplate:
              nextPage.searchUrlTemplate ?? current.searchUrlTemplate,
          }
        : {}),
      ...(nextPage.totalResults !== undefined || current.totalResults !== undefined
        ? { totalResults: nextPage.totalResults ?? current.totalResults }
        : {}),
      categories: Array.from(categoryById.values()),
      books: mergedBooks,
    },
  };
}
