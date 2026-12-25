export type ConsentGrantScope = 'section' | 'book';

export interface SectionConsentInput {
  bookTitle?: string | null;
  chapterTitle?: string | null;
  hasBook: boolean;
  chapterCount: number;
  totalCardCount: number;
  lockedCardCount: number;
}

export interface SectionConsentModel {
  displayBookTitle: string;
  displayChapterTitle: string;
  coverShortLines: readonly [string, string?];
  canGrantWholeBook: boolean;
  bookCountBadge: string;
}

export function formatConsentBookTitle(raw?: string | null): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/^[《「『]+|[》」』]+$/g, '')
    .trim();
  return cleaned || '选中资料';
}

export function buildMiniCoverLines(bookTitle: string): readonly [string, string?] {
  const primary = formatConsentBookTitle(bookTitle)
    .split(/[：:—–\-（(]/)[0]
    ?.replace(/\s+/g, '')
    .trim() || '书稿';
  if (primary.length <= 2) return [primary];
  if (primary.length <= 4) return [primary.slice(0, 2), primary.slice(2)];
  return [primary.slice(0, 3), primary.slice(3, 6)];
}

export function buildSectionConsentModel(
  input: SectionConsentInput
): SectionConsentModel {
  const displayBookTitle = formatConsentBookTitle(input.bookTitle);
  const displayChapterTitle = (input.chapterTitle ?? '').trim() || '当前小节';
  const totalCards = Math.max(0, Math.floor(input.totalCardCount));
  const chapters = Math.max(0, Math.floor(input.chapterCount));
  const lockedCards = Math.max(0, Math.floor(input.lockedCardCount));
  const canGrantWholeBook = Boolean(input.hasBook && totalCards > 1 && lockedCards > 0);
  const bookCountBadge =
    chapters > 0 && chapters !== totalCards
      ? `${chapters} 章 · ${totalCards} 节`
      : `共 ${totalCards} 节`;

  return {
    displayBookTitle,
    displayChapterTitle,
    coverShortLines: buildMiniCoverLines(displayBookTitle),
    canGrantWholeBook,
    bookCountBadge,
  };
}

export function resolveEffectiveConsentScope(
  selected: ConsentGrantScope,
  canGrantWholeBook: boolean
): ConsentGrantScope {
  return selected === 'book' && canGrantWholeBook ? 'book' : 'section';
}

export function getConsentPrimaryCtaLabel(
  scope: ConsentGrantScope,
  canGrantWholeBook: boolean,
  totalCardCount: number,
  granting: boolean
): string {
  if (granting) return '正在更新权限…';
  const effective = resolveEffectiveConsentScope(scope, canGrantWholeBook);
  if (effective === 'book') {
    return `允许整本书在线使用（${Math.max(1, Math.floor(totalCardCount))} 节）`;
  }
  return '允许本节在线使用';
}
