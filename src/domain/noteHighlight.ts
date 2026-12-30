export const HIGHLIGHT_COLOR_KEYS = ['amber', 'pink', 'mint', 'blue'] as const;
export const HIGHLIGHT_STYLE_KEYS = ['squiggly', 'highlight', 'underline'] as const;
export type HighlightColorKey = (typeof HIGHLIGHT_COLOR_KEYS)[number];
export type HighlightStyleKey = (typeof HIGHLIGHT_STYLE_KEYS)[number];

export interface NoteHighlightAppearance {
  color: HighlightColorKey;
  style: HighlightStyleKey;
  /** 在该节中的精确位置。旧笔记可能只保存了摘录和颜色。 */
  cfi?: string;
}

export function isHlColor(value: unknown): value is HighlightColorKey {
  return HIGHLIGHT_COLOR_KEYS.includes(value as HighlightColorKey);
}

export function isHlStyle(value: unknown): value is HighlightStyleKey {
  return HIGHLIGHT_STYLE_KEYS.includes(value as HighlightStyleKey);
}

export function isNoteCfi(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1024 &&
    value.startsWith('epubcfi(') && value.endsWith(')') && value.length > 9;
}

export function noteHighlight(value: unknown): NoteHighlightAppearance | undefined {
  const input = value as Partial<NoteHighlightAppearance> | null;
  if (!input || !isHlColor(input.color) || !isHlStyle(input.style)) return;
  return {
    color: input.color, style: input.style,
    ...(isNoteCfi(input.cfi) ? { cfi: input.cfi } : {}),
  };
}
