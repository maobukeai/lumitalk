import type { KnowledgeItem } from './types';

export const COMIC_MANIFEST_PREFIX = '<!--LUMITALK_COMIC_V1-->';
export const COMIC_DISCUSSION_GUIDE = '本节是漫画，未提供画面和剧情。请引导读者描述细节，只根据读者的讲述讨论表达，不虚构或评判剧情。';
export const MAINLAND_NOVEL_TRAILER_BLOCK_RE =
  /---\s*\n本次已抓取前\s*(\d+)\s*章(?:（全书共\s*(\d+)\s*章）)?，[^\n]*?(https:\/\/[^\s]+)\s*$/;

export function isComicManifestText(raw: string | null | undefined): boolean {
  return Boolean(raw?.trimStart().startsWith(COMIC_MANIFEST_PREFIX));
}

export function stripMainlandNovelTrailer(text: string) {
  return (text.includes('本次已抓取前') ? text.replace(MAINLAND_NOVEL_TRAILER_BLOCK_RE, '') : text).trimEnd();
}

/** 练习和摘录只使用可阅读的文字。漫画清单和连载下载提示仍保留在原始数据中。 */
export function readingPracticeText(raw: string | null | undefined): string {
  return !raw || isComicManifestText(raw) ? '' : stripMainlandNovelTrailer(raw).trimStart();
}

/** 长章节优先展示题干附近的文字，保留打开完整原文的入口。 */
export function readingComparisonExcerpt(text: string, scenario: string, limit = 220): string {
  limit = Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 220;
  if (text.length <= limit) return text;
  const quote = scenario.trim().slice(0, limit);
  const match = quote ? text.indexOf(quote) : -1;
  let start = Math.max(0, Math.min(text.length - limit, match - Math.floor((limit - quote.length) / 2)));
  let end = start + limit;
  if (start > 0 && /[\uDC00-\uDFFF]/.test(text[start]!)) start--;
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end]!)) end++;
  return (start ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
}

type ReadingChapter = { chapterTitle: string; chapterIndex: number };

export function formatChapterHeading(chapter: ReadingChapter): string {
  const title = chapter.chapterTitle.trim();
  if (!title) return '第 ' + chapter.chapterIndex + ' 章';
  if (/^第\s*[0-9一二三四五六七八九十百千万零〇两]+\s*[章回节卷部篇]/.test(title) ||
      /^(序|前言|引言|导读|导言|后记|结语|尾声|附录|番外|自序|译序)/.test(title)) return title;
  return '第 ' + chapter.chapterIndex + ' 章 · ' + title;
}

export function readingTitleCandidates(book: string, card: string, chapter: ReadingChapter) {
  return [book, card, chapter.chapterTitle, formatChapterHeading(chapter)];
}

export interface DisplayRawParagraph {
  text: string;
  rawText: string;
  isHeading: boolean;
  headingLevel: number;
}

export function normalizeHeadingForCompare(text: string): string {
  return text
    .replace(/^#{1,6}\s+/, '')
    .trim()
    .replace(/[\s《》「」『』【】""''.,。，、：:;；!！?？—\-·•]+/g, '')
    .toLowerCase();
}

function parseDisplayParagraph(raw: string): DisplayRawParagraph {
  const trimmed = raw.trim();
  const match = trimmed.match(/^(#{1,6})\s+(.+)$/s);
  if (match && match[1] && match[2]) {
    return {
      text: match[2].trim(),
      rawText: raw,
      isHeading: true,
      headingLevel: match[1].length,
    };
  }
  return {
    text: trimmed,
    rawText: raw,
    isHeading: false,
    headingLevel: 0,
  };
}

/** Suppress only a repeated, complete title at the beginning of a section.
 * Keep standalone numbers and partial headings when they could be the text.
 * Reading playback, highlights and saved notes share this paragraph order.
 */
export function buildDisplayRawParagraphs(
  paragraphs: readonly string[],
  titleCandidates: readonly string[]
): DisplayRawParagraph[] {
  const rawRows = paragraphs.map(parseDisplayParagraph).filter(row => row.text);
  const titles = new Set(titleCandidates.map(normalizeHeadingForCompare).filter(Boolean));
  if (!rawRows.length || !titles.size) return rawRows;

  // 若首段内部以单换行粘连着重复章节标题（例如 "第一章 校准问题笔记\n正文..."），先剥离首行重复标题
  const rows = rawRows.map((row, idx) => {
    if (idx === 0 && row.text.includes('\n')) {
      const nlIdx = row.text.indexOf('\n');
      const firstLine = row.text.slice(0, nlIdx).trim();
      const rest = row.text.slice(nlIdx + 1).trim();
      if (firstLine && rest && titles.has(normalizeHeadingForCompare(firstLine))) {
        return parseDisplayParagraph(rest);
      }
    }
    return row;
  });
  if (rows.length < 2) return rows;

  let start = 0;
  while (start < 4 && start + 1 < rows.length) {
    const pageNumber = /^\d{1,4}$/.test(rows[start]!.text);
    let end = start;
    // A PDF may split one known heading into "3", "模块一", "语音基础训练".
    for (const offset of pageNumber ? [start, start + 1] : [start]) {
      let combined = '';
      for (let i = offset; i < Math.min(rows.length - 1, offset + 3); i += 1) {
        const part = normalizeHeadingForCompare(rows[i]!.text);
        if (!part || part.length > 90) break;
        combined += part;
        if (titles.has(combined) && (!pageNumber || combined.length > 4)) {
          end = Math.max(end, i + 1);
        }
      }
    }
    if (end === start) break;
    start = end;
  }
  // A prefatory book title can differ from its file name. Keep that title,
  // suppress the following chapter label only when we can identify it.
  if (start === 0 && rows.length > 2 && rows[0]!.text.length <= 46 &&
      !/[。？！.!?]/.test(rows[0]!.text) &&
      (rows[1]!.isHeading || /^第\s*[零〇一二三四五六七八九十百千\d]+\s*[章节篇部回]/.test(rows[1]!.text)) &&
      titles.has(normalizeHeadingForCompare(rows[1]!.text))) {
    return [rows[0]!, ...rows.slice(2)];
  }
  return rows.slice(start);
}

export function splitRawTextIntoParagraphs(rawText: string): string[] {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];

  const doubleNewlineParts = normalized
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+\n/g, '\n').trim())
    .filter((p) => p.length > 0);

  if (doubleNewlineParts.length > 1) {
    return doubleNewlineParts;
  }

  const singleNewlineParts = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  return singleNewlineParts.length > 0 ? singleNewlineParts : [normalized];
}

export type ReadableCard = Pick<KnowledgeItem, 'rawSourceText' | 'title' | 'summary' | 'coreMechanism' |
  'lifeCase' | 'commonPitfall' | 'exampleDialogue' | 'mantra'>;

/** Search and read-aloud use exactly the same visible paragraph indices. */
export function sectionReadingContent(
  card: ReadableCard,
  titleCandidates: readonly string[],
  includeSupplement = true,
) {
  const raw = readingPracticeText(card.rawSourceText);
  const displayed = raw ? buildDisplayRawParagraphs(splitRawTextIntoParagraphs(raw), titleCandidates) : [];
  const core = includeSupplement || !displayed.length ? splitRawTextIntoParagraphs(card.coreMechanism) : [];
  if (displayed.length) {
    const paragraphs = displayed.map(row => row.text);
    return { displayed, core, paragraphs, searchParagraphs: paragraphs };
  }
  const common = [
    card.title.trim(), card.summary.trim(), ...core, card.lifeCase?.trim() || '',
  ].filter(Boolean);
  // 朗读提示词在排版时是单独的标题，不能计入搜索命中的段内位置。
  const paragraphs = [...common];
  const searchParagraphs = [...common];
  for (const [label, body] of [
    ['常见踩坑：', card.commonPitfall], ['正确示范：', card.exampleDialogue], ['记忆口诀：', card.mantra],
  ] as const) {
    if (!body.trim()) continue;
    paragraphs.push(label + body.trim());
    searchParagraphs.push(body.trim());
  }
  return { displayed, core, paragraphs, searchParagraphs };
}

/** 只折叠用一个代码单元表示的全角字符，保留与原文完全相同的选区坐标。 */
export function foldSearchWidth(value: string) {
  return value.replace(/[\u3000\uff01-\uff5e]/g, char =>
    char === '\u3000' ? ' ' : String.fromCharCode(char.charCodeAt(0) - 0xfee0));
}

export interface ParagraphHit {
  index: number;
  /** UTF-16 offset, in the same units as a DOM Range in the rendered paragraph. */
  offset: number;
  before: string;
  matched: string;
  after: string;
}

/** 编译一次字面量查询，后续逐段执行。-1 表示无匹配。 */
export function paragraphMatcher(term: string) {
  const query = foldSearchWidth(term.trim());
  if (!query) return () => -1;
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(literal, 'iu');
  return (text: string) => pattern.exec(foldSearchWidth(text))?.index ?? -1;
}

export function paragraphPreview(text: string, index: number, start: number, length: number): ParagraphHit {
  const end = start + length;
  let from = Math.max(0, start - 26);
  let to = Math.min(text.length, end + 45);
  if (from > 0 && /[\uDC00-\uDFFF]/.test(text[from]!)) from--;
  if (to < text.length && /[\uDC00-\uDFFF]/.test(text[to]!)) to++;
  return { index, offset: start, matched: text.slice(start, end),
    before: (from ? '…' : '') + text.slice(from, start),
    after: text.slice(end, to) + (to < text.length ? '…' : ''),
  };
}

/** Plain-text, local search. Return bounded context, one result per paragraph. */
export function* matchingParagraphs(paragraphs: readonly string[], term: string): Generator<ParagraphHit> {
  const match = paragraphMatcher(term);
  const length = term.trim().length;
  for (const [index, text] of paragraphs.entries()) {
    const start = match(text);
    if (start >= 0) yield paragraphPreview(text, index, start, length);
  }
}

export function sectionExcerpt(
  card: Pick<KnowledgeItem, 'rawSourceText' | 'title' | 'bookTitle' | 'chapterTitle'>, limit = 850,
) {
  const raw = readingPracticeText(card.rawSourceText);
  if (!raw) return '';
  const titles = [card.bookTitle, card.chapterTitle, card.title].filter((v): v is string => !!v);
  const rows = buildDisplayRawParagraphs(splitRawTextIntoParagraphs(raw), titles);
  return rows.map(row => row.text).join('\n').trim().slice(0, limit);
}
