import type { KnowledgeItem } from './types';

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

type ReadableCard = Pick<KnowledgeItem, 'rawSourceText' | 'title' | 'summary' | 'coreMechanism' |
  'lifeCase' | 'commonPitfall' | 'exampleDialogue' | 'mantra'>;

/** Search and read-aloud use exactly the same visible paragraph indices. */
export function sectionReadingContent(
  card: ReadableCard,
  titleCandidates: readonly string[],
  includeSupplement = true,
) {
  const raw = card.rawSourceText?.trim();
  const displayed = raw ? buildDisplayRawParagraphs(splitRawTextIntoParagraphs(raw), titleCandidates) : [];
  const core = includeSupplement || !displayed.length ? splitRawTextIntoParagraphs(card.coreMechanism) : [];
  if (displayed.length) return { displayed, core, paragraphs: displayed.map(row => row.text) };
  const paragraphs = [
    card.title.trim(), card.summary.trim(), ...core, card.lifeCase?.trim() || '',
    card.commonPitfall.trim() ? '常见踩坑：' + card.commonPitfall.trim() : '',
    card.exampleDialogue.trim() ? '正确示范：' + card.exampleDialogue.trim() : '',
    card.mantra.trim() ? '记忆口诀：' + card.mantra.trim() : '',
  ].filter(Boolean);
  return { displayed, core, paragraphs };
}

export interface ParagraphHit {
  index: number;
  before: string;
  matched: string;
  after: string;
}

/** Plain-text, local search. Return bounded context, one result per paragraph.
 * The caller can stop on a page boundary without indexing the entire book. */
export function* matchingParagraphs(paragraphs: readonly string[], term: string): Generator<ParagraphHit> {
  const query = term.trim();
  if (!query) return;
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(literal, 'iu');
  for (const [index, text] of paragraphs.entries()) {
    const match = pattern.exec(text);
    if (!match) continue;
    const start = match.index;
    const end = start + match[0].length;
    let from = Math.max(0, start - 26);
    let to = Math.min(text.length, end + 45);
    if (from > 0 && /[\uDC00-\uDFFF]/.test(text[from]!)) from--;
    if (to < text.length && /[\uDC00-\uDFFF]/.test(text[to]!)) to++;
    yield { index, matched: match[0],
      before: (from ? '…' : '') + text.slice(from, start),
      after: text.slice(end, to) + (to < text.length ? '…' : ''),
    };
  }
}

export function sectionExcerpt(
  card: Pick<KnowledgeItem, 'rawSourceText' | 'title' | 'bookTitle' | 'chapterTitle'>, limit = 850,
) {
  const raw = card.rawSourceText?.trim();
  if (!raw) return '';
  const titles = [card.bookTitle, card.chapterTitle, card.title].filter((v): v is string => !!v);
  const rows = buildDisplayRawParagraphs(splitRawTextIntoParagraphs(raw), titles);
  return rows.map(row => row.text).join('\n').trim().slice(0, limit);
}
