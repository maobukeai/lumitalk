export interface BookPickerCardInput {
  title: string;
  author?: string | null;
  categoryLabel?: string | null;
  source: 'builtin' | 'user';
  privacyScope?: 'all_local' | 'partial_local' | 'all_online' | string | null;
  chapterCount: number;
  totalCards: number;
  readProgressPercent: number;
}

export interface BookPickerCardMeta {
  displayTitle: string;
  secondaryLine: string;
  detailLabel: string;
  isLocalOnly: boolean;
  isBuiltin: boolean;
  progressPercent: number;
  progressBarWidth: number;
}

function stripBrackets(raw?: string | null): string {
  return (raw ?? '')
    .trim()
    .replace(/^[《「『【]+|[》」』】]+$/gu, '')
    .trim();
}

export function formatBookPickerSheetSubtitle(
  hasSelectedBook: boolean,
  totalBookCount: number
): string {
  if (hasSelectedBook) {
    return '选一章聚焦练习，或直接用整本书开聊';
  }
  if (totalBookCount <= 0) {
    return '导入本地书或去书城添加后即可开聊';
  }
  return `共 ${totalBookCount} 本 · 点选书籍聚焦章节或整本开聊`;
}

export function buildBookPickerCoverLines(title?: string | null): string[] {
  const clean = stripBrackets(title)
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

export function formatBookPickerCardMeta(
  input: BookPickerCardInput
): BookPickerCardMeta {
  const displayTitle = stripBrackets(input.title) || '未命名书籍';
  const isLocalOnly = input.privacyScope === 'all_local';
  const isBuiltin = input.source === 'builtin';
  const chapters = Math.max(0, input.chapterCount);
  const cards = Math.max(0, input.totalCards);

  const cleanAuthor = (input.author ?? '').trim();
  const cleanCategory = (input.categoryLabel ?? '').trim();
  const secondaryLine =
    cleanAuthor ||
    cleanCategory ||
    (isLocalOnly ? '个人读书笔记' : isBuiltin ? '内置精选' : '书架精读');

  const countText =
    chapters > 1
      ? `${chapters} 章`
      : cards > 1
        ? `${cards} 节`
        : chapters === 1
          ? '1 章'
          : `${Math.max(1, cards)} 节`;

  const detailLabel = isLocalOnly
    ? `仅本机 · ${countText}`
    : isBuiltin
      ? `内置 · ${countText}`
      : countText;

  const progressPercent = Math.max(
    0,
    Math.min(100, Math.round(Number.isFinite(input.readProgressPercent) ? input.readProgressPercent : 0))
  );
  const progressBarWidth = progressPercent > 0 ? Math.max(8, progressPercent) : 6;

  return {
    displayTitle,
    secondaryLine,
    detailLabel,
    isLocalOnly,
    isBuiltin,
    progressPercent,
    progressBarWidth,
  };
}

export function formatBookPickerProgressTag(
  isSelected: boolean,
  progressPercent: number
): string {
  if (isSelected) return '在聊';
  const pct = Math.max(0, Math.min(100, Math.round(progressPercent)));
  return pct > 0 ? `${pct}%` : '未读';
}
