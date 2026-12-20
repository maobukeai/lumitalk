import { describe, expect, it } from 'vitest';
import { matchingEdition, selectImportSections } from '../../src/application/importSelection';

const input = (hash: string, ...ids: string[]) => ({
  contentHash: hash, duplicateOfIds: ids, isDuplicate: ids.length > 0,
});
const book = { id: 'one', title: '朗读', chapters: [{ cards: [{ id: 'a' }] }, { cards: [{ id: 'b' }] }] };
const first = input('1', 'a', 'other-volume');
const second = input('2', 'b');
const third = input('3');

describe('导入章节与已有版本', () => {
  it('只有可见的同一册、相同顺序且完整匹配才可直接打开', () => {
    expect(matchingEdition([first, second], [book], new Set())?.title).toBe('朗读');
    expect(matchingEdition([first, second], [book], new Set(['one']))).toBeUndefined();
    expect(matchingEdition([first], [book], new Set())).toBeUndefined();
    expect(matchingEdition([second, first], [book], new Set())).toBeUndefined();
    expect(matchingEdition([first, input('2', 'different')], [book], new Set())).toBeUndefined();
    expect(matchingEdition([first, third], [book], new Set())).toBeUndefined();
  });
  it('部分重复默认保留章节，主动开启去重时才跳过已有小节和文内重复', () => {
    const source = [first, third, second, { ...third }];
    expect(selectImportSections(source, false)).toEqual(source);
    expect(selectImportSections(source, true)).toEqual([third]);
  });
});
