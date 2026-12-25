import type { Dimension } from '../content/coachPresets';

export type PresetVisualTone = 'pine' | 'warm' | 'sky' | 'rose';

function stripBookBrackets(raw: string | null | undefined): string {
  return (raw ?? '')
    .trim()
    .replace(/^[《「『【]+|[》」』】]+$/gu, '')
    .trim();
}

function normalizeForDedupe(raw: string): string {
  return raw.replace(/[\s·•:：\-—_/|]+/gu, '').toLowerCase();
}

/**
 * 为「围绕本节打字聊」生成去重后的高雅书桌副标题，避免出现「沟通的艺术 · 沟通的艺术」。
 */
export function formatReadTogetherSubtitle(
  bookTitle?: string | null,
  chapterTitle?: string | null,
  docTitle?: string | null
): string {
  const cleanBook = stripBookBrackets(bookTitle);
  const rawDetail = stripBookBrackets(chapterTitle) || stripBookBrackets(docTitle);

  if (!cleanBook && !rawDetail) {
    return '结合当前在读小节进行实战打字对话';
  }
  if (!cleanBook) {
    return `《${rawDetail}》 · 结合本节正文实战`;
  }
  if (!rawDetail) {
    return `《${cleanBook}》 · 结合书中要点实战`;
  }

  const normBook = normalizeForDedupe(cleanBook);
  const normDetail = normalizeForDedupe(rawDetail);
  if (normBook === normDetail) {
    return `《${cleanBook}》 · 结合书中要点实战`;
  }

  // 若章节名以书名开头（如 "沟通的艺术 · 第1章"），去掉冗余书名前缀
  const strippedDetail = rawDetail.startsWith(cleanBook)
    ? rawDetail.slice(cleanBook.length).replace(/^[\s·•:：\-—]+/u, '').trim()
    : rawDetail;

  if (!strippedDetail) {
    return `《${cleanBook}》 · 结合书中要点实战`;
  }
  return `《${cleanBook}》 · ${strippedDetail}`;
}

export function resolvePresetVisualTone(dimension: Dimension): PresetVisualTone {
  switch (dimension) {
    case 'empathy':
      return 'warm';
    case 'expression':
    case 'cognition':
      return 'sky';
    case 'care':
      return 'rose';
    case 'charm':
    case 'sunshine':
    default:
      return 'pine';
  }
}

export function buildPresetMetaHint(offlineAvailable: boolean): string {
  return offlineAvailable ? '支持离线练 · 含复盘' : '在线模型对练 · 含复盘';
}

export function formatTextConnectionSubtitle(
  isTextOnlineReady: boolean,
  endpointName?: string | null
): string {
  const cleanName = (endpointName ?? '').trim();
  if (isTextOnlineReady && cleanName) {
    return `已连 ${cleanName} · 选场景直接开聊`;
  }
  return '安静推敲措辞 · 选场景后连接 AI';
}
