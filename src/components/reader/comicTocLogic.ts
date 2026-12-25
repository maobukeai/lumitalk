import type { ComicPreviewChapter } from '../../infrastructure/bookSource/comicPreviewClient';
import { buildTocRangeBuckets, type TocRangeBucket } from './frostedGlass';

export interface ParsedTocChapterLabel {
  readonly badge: string;
  readonly cleanTitle: string;
}

/**
 * 将章节标题拆分为左侧紧凑序号徽标（如 `09`）与右侧纯净标题（如 `一些节约`），
 * 避免双列卡片内出现 `09 | 09 一些节约` 这类冗余重复编号。
 */
export function parseChapterBadgeAndTitle(
  chapter: Pick<ComicPreviewChapter, 'title' | 'chapterNumber'>,
  zeroBasedIndex: number
): ParsedTocChapterLabel {
  const rawTitle = (chapter.title ?? '').trim();
  const rawNum = (chapter.chapterNumber ?? '').trim();

  // 1. 提取展示用序号徽标
  const leadingNumMatch = rawTitle.match(/^(?:第\s*)?(\d+(?:\.\d+)?)\s*(?:话|話|回|章|集)?(?:\s*[:：\-—·.、]|\s+)(.+)$/);
  if (leadingNumMatch) {
    const numStr = leadingNumMatch[1] ?? '';
    const rest = (leadingNumMatch[2] ?? '').trim();
    const badge = /^\d+$/.test(numStr) && numStr.length < 2 ? numStr.padStart(2, '0') : numStr;
    return {
      badge: badge || String(zeroBasedIndex + 1).padStart(2, '0'),
      cleanTitle: rest || rawTitle,
    };
  }

  const badgeFromNumber = rawNum && /^[\d.]+$/.test(rawNum)
    ? (rawNum.length < 2 && /^\d+$/.test(rawNum) ? rawNum.padStart(2, '0') : rawNum)
    : String(zeroBasedIndex + 1).padStart(2, '0');

  if (rawTitle) {
    return { badge: badgeFromNumber, cleanTitle: rawTitle };
  }
  if (rawNum) {
    return { badge: badgeFromNumber, cleanTitle: `第 ${rawNum} 话` };
  }
  return {
    badge: String(zeroBasedIndex + 1).padStart(2, '0'),
    cleanTitle: `第 ${zeroBasedIndex + 1} 话`,
  };
}

export interface TocFilteredEntry {
  readonly chapter: ComicPreviewChapter;
  readonly idx: number;
}

export function filterAndOrderTocChapters(
  chapters: readonly ComicPreviewChapter[],
  options: {
    readonly query: string;
    readonly rangeKey: string;
    readonly rangeBuckets?: readonly TocRangeBucket[];
    readonly order: 'asc' | 'desc';
  }
): TocFilteredEntry[] {
  const q = options.query.trim().toLowerCase();
  const buckets = options.rangeBuckets ?? buildTocRangeBuckets(chapters.length);
  const bucket = buckets.find((b) => b.key === options.rangeKey);

  const list: TocFilteredEntry[] = [];
  for (let idx = 0; idx < chapters.length; idx += 1) {
    const chapter = chapters[idx]!;
    if (!q && bucket && bucket.key !== 'all') {
      if (idx < bucket.start || idx >= bucket.end) continue;
    }
    if (q) {
      const titleLower = (chapter.title ?? '').toLowerCase();
      const numLower = (chapter.chapterNumber ?? '').toLowerCase();
      const idxStr = String(idx + 1);
      const padStr = idxStr.padStart(2, '0');
      if (
        !titleLower.includes(q) &&
        !numLower.includes(q) &&
        !idxStr.includes(q) &&
        !padStr.includes(q)
      ) {
        continue;
      }
    }
    list.push({ chapter, idx });
  }
  return options.order === 'desc' ? list.reverse() : list;
}

export function computeTocReadingProgressPct(
  activeChapterIdx: number,
  totalChapters: number
): number {
  if (totalChapters <= 0) return 0;
  const clamped = Math.max(0, Math.min(totalChapters - 1, activeChapterIdx));
  return Math.max(4, Math.min(100, Math.round(((clamped + 1) / totalChapters) * 100)));
}

export function estimateTocScrollOffset(
  visualIndex: number,
  viewMode: 'grid' | 'list'
): number {
  const safeIdx = Math.max(0, visualIndex);
  if (viewMode === 'grid') {
    const row = Math.floor(safeIdx / 2);
    return Math.max(0, row * 50 - 72);
  }
  return Math.max(0, safeIdx * 52 - 72);
}
