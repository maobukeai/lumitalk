// 仅比较顶层字段。笔记由 store 不可变更新，翻页时原有的笔记对象会被复用。
function sameField(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, index) => Object.is(value, b[index]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(b, key) &&
    Object.is((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** 桥接消息为 JSON。清空可选字段需显式发 null，否则接收端会继续保留旧值。 */
export function readerDynamicPatch(
  previous: Readonly<Record<string, unknown>>,
  current: Readonly<Record<string, unknown>>,
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(current)) {
    if (!sameField(previous[key], current[key])) patch[key] = current[key] ?? null;
  }
  if (!Object.keys(patch).length) return null;
  // 包括只切换配色、不切换明暗模式的情况，旧版 WebView 也能同步。
  if ('hostThemeMode' in patch || 'hostPreset' in patch) {
    patch.hostThemeMode = current.hostThemeMode;
    patch.hostPreset = current.hostPreset;
  }
  return patch;
}

export type ReaderNotesChange<T> = {
  revision: number;
  length: number;
  start: number;
  remove: number;
  items: T[];
};

/** 同一本书的常见操作只改一条。只传两端未变部分之间的记录，整批替换时仍发完整列表。 */
export function readerNotesChange<T>(
  before: readonly T[], after: readonly T[], revision: number,
): ReaderNotesChange<T> | undefined {
  const length = before.length;
  let start = 0;
  let end = 0;
  const shared = Math.min(length, after.length);
  while (start < shared && before[start] === after[start]) start++;
  while (end < shared - start && before[length - end - 1] === after[after.length - end - 1]) end++;
  if (start + end === 0 || (start === length && length === after.length)) return;
  return { revision, length, start, remove: length - start - end, items: after.slice(start, after.length - end) };
}

export function applyReaderNotesChange<T>(
  notes: readonly T[], revision: number, change: ReaderNotesChange<T>,
): T[] | null {
  const { length, start, remove, items } = change;
  if (change.revision !== revision || length !== notes.length ||
      !Number.isInteger(start) || !Number.isInteger(remove) ||
      start < 0 || remove < 0 || start + remove > length || !Array.isArray(items)) return null;
  return notes.slice(0, start).concat(items, notes.slice(start + remove));
}
