import { describe, expect, it } from 'vitest';
import {
  favoriteSourceName,
  localMatcher,
  shelfSectionLookup,
} from '../../src/application/librarySearch';

describe('书架与笔记本地搜索', () => {
  it('跨字段匹配所有词，支持空白、大小写和全半角，不解释正则', () => {
    expect(localMatcher(' 　\t ')).toBeNull();
    expect(localMatcher()).toBeNull();
    const test = localMatcher('　＋７  午后\tＡ[Ｃ] 午后')!;
    expect(test('a[c]', null, undefined, '周六午后', '房间+7')).toBe(true);
    expect(test('ac', '午后', '房间+7')).toBe(false);
    expect(test('a[c]', '房间+7')).toBe(false);
    expect(localMatcher('b2')!('ab', '2次')).toBe(false);
    expect(localMatcher('😊')!('练习 😊')).toBe(true);
  });

  it('按书隔离同名小节，只读一次需要查询的目录，丢失原书时可单独显示摘录', () => {
    const reads: string[] = [];
    const lookup = shelfSectionLookup(['a', 'b', 'c'].map(id => ({
      id, title: id.toUpperCase(),
      get chapters() {
        reads.push(id);
        return [{ chapterTitle: id + ' 章', cards: [
          { id: '1', title: '标题', sectionTitle: '　第一节　' },
          { id: '2', title: '第二节', sectionTitle: '  ' },
        ] }];
      },
    })));
    expect(lookup('deleted', '1')).toBeUndefined();
    expect(lookup('a', '')).toBeUndefined();
    expect(reads).toEqual([]);
    expect(lookup('a', '1')).toEqual({ bookTitle: 'A', chapterTitle: 'a 章', sectionTitle: '第一节' });
    expect(lookup('b', '1')?.chapterTitle).toBe('b 章');
    expect(lookup('a', '2')?.sectionTitle).toBe('第二节');
    expect(lookup('b', 'absent')).toBeUndefined();
    expect(reads).toEqual(['a', 'b']);
  });

  it('收藏可按来源名称查找', () => {
    expect((['voice', 'advisor', 'roleplay'] as const).map(favoriteSourceName))
      .toEqual(['语音对话', '回复建议', '文字对练']);
  });
});
