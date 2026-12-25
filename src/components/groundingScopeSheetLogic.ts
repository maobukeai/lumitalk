import type { VoiceBookScope } from '../domain/voiceSessionEngine';

export interface GroundingScopeMeta {
  readonly scope: VoiceBookScope;
  readonly label: string;
  readonly badge: string;
  readonly desc: string;
}

export const GROUNDING_SCOPE_ITEMS: readonly GroundingScopeMeta[] = [
  {
    scope: 'section_only',
    label: '仅本节',
    badge: '单节精准',
    desc: '严格限定当前小节与选段，未提及会如实告知',
  },
  {
    scope: 'book_only',
    label: '仅本书',
    badge: '整书贯通',
    desc: '可关联当前这本书的其他章节，不串到别的书',
  },
  {
    scope: 'all',
    label: '允许跨书',
    badge: '全库跨书',
    desc: '可参考你书架与知识库中全部公开内容',
  },
];

export function getGroundingScopeMeta(scope: VoiceBookScope): GroundingScopeMeta {
  return (
    GROUNDING_SCOPE_ITEMS.find((item) => item.scope === scope) ??
    GROUNDING_SCOPE_ITEMS[1]!
  );
}

export function getGroundingScopeIndex(scope: VoiceBookScope): number {
  const idx = GROUNDING_SCOPE_ITEMS.findIndex((item) => item.scope === scope);
  return idx >= 0 ? idx : 1;
}

function stripBrackets(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .replace(/^[《「『【]+|[》」』】]+$/gu, '')
    .trim();
}

function normalizeCompare(raw: string): string {
  return raw.replace(/[\s·•:：\-—_/|]+/gu, '').toLowerCase();
}

export interface GroundingBookMetaInput {
  hasBook: boolean;
  bookTitle?: string | null;
  bookAuthor?: string | null;
  chapterTitle?: string | null;
  bookSource?: 'builtin' | 'user' | null;
}

export interface GroundingBookMetaView {
  displayTitle: string;
  secondaryLine: string;
  sourceBadge: string;
  isShelfBook: boolean;
}

export function formatGroundingBookMeta(
  input: GroundingBookMetaInput
): GroundingBookMetaView {
  if (!input.hasBook) {
    return {
      displayTitle: '自由练习',
      secondaryLine: '未绑定书籍 · 可随时点「换本书」加入依据',
      sourceBadge: '自由练习',
      isShelfBook: false,
    };
  }

  const cleanBook = stripBrackets(input.bookTitle) || '当前书籍';
  const cleanAuthor = (input.bookAuthor ?? '').trim();
  let cleanChapter = stripBrackets(input.chapterTitle);

  if (cleanChapter && normalizeCompare(cleanChapter) === normalizeCompare(cleanBook)) {
    cleanChapter = '';
  } else if (cleanChapter && cleanChapter.startsWith(cleanBook)) {
    cleanChapter = cleanChapter
      .slice(cleanBook.length)
      .replace(/^[\s·•:：\-—]+/u, '')
      .trim();
  }

  const secondaryLine = cleanChapter || cleanAuthor || '当前在读小节';
  const isShelfBook = input.bookSource !== 'builtin';

  return {
    displayTitle: `《${cleanBook}》`,
    secondaryLine,
    sourceBadge: isShelfBook ? '已入架' : '内置精选',
    isShelfBook,
  };
}

const NOISE_HEADING_LINE_RE =
  /^(?:内容)?(?:简介|提要|导语|前言|序言|序|目录|推荐序|译序|作者简介)[：:\s]*$/u;
const AUTHOR_CREDIT_LINE_RE =
  /^(?:[\[【（(][^\]】）)]{1,4}[\]】）)]\s*|作者[：:]\s*|著[：:]\s*).{1,38}$/u;

/**
 * 清洗原书摘录开头的作者署名行与孤立「简介」标签，让书摘卡片呈现干净、高雅的阅读引文。
 */
export function cleanGroundingExcerpt(
  rawExcerpt?: string | null,
  bookAuthor?: string | null
): string {
  const raw = (rawExcerpt ?? '').trim();
  if (!raw) return '';

  const normAuthor = normalizeCompare((bookAuthor ?? '').trim());
  const rawLines = raw
    .split(/\r?\n+/u)
    .map((line) => line.trim())
    .filter(Boolean);

  let startIdx = 0;
  // 最多剥离前 2 行元信息（如作者行 + 「简介」标题行）
  let stripped = 0;
  while (startIdx < rawLines.length - 1 && stripped < 2) {
    const line = rawLines[startIdx]!;
    const isNoiseHeading = NOISE_HEADING_LINE_RE.test(line);
    const isDuplicateAuthor =
      Boolean(normAuthor) && normalizeCompare(line) === normAuthor;
    const isCreditLine = line.length <= 42 && AUTHOR_CREDIT_LINE_RE.test(line);

    if (isNoiseHeading || isDuplicateAuthor || isCreditLine) {
      startIdx += 1;
      stripped += 1;
    } else {
      break;
    }
  }

  const cleaned = rawLines
    .slice(startIdx)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();

  return cleaned || raw.replace(/\s+/gu, ' ').trim();
}

export function buildGroundingCoverLines(bookTitle?: string | null): string[] {
  const clean = stripBrackets(bookTitle)
    .replace(/[：:·•\-—（(].*$/u, '')
    .trim();
  if (!clean) return ['晴语', '精选'];
  const chars = Array.from(clean);
  if (chars.length <= 2) return [clean];
  if (chars.length <= 4) {
    return [chars.slice(0, 2).join(''), chars.slice(2).join('')];
  }
  return [chars.slice(0, 3).join(''), chars.slice(3, 5).join('')];
}
