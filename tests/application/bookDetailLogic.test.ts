import { describe, expect, it } from 'vitest';
import {
  buildBookDetailHeroSummary,
  buildMergedBookPracticeItems,
  formatBookDetailFileSize,
} from '../../src/components/store/bookDetailLogic';

describe('bookDetailLogic (Scheme A Ice-Glass Hardcover Detail Sheet)', () => {
  it('distills format, chapters, file size, author, category, year, and source cleanly', () => {
    expect(formatBookDetailFileSize(685 * 1024)).toBe('685 KB');
    expect(formatBookDetailFileSize(2.4 * 1024 * 1024)).toBe('2.4 MB');
    expect(formatBookDetailFileSize(0)).toBe('');

    expect(
      buildBookDetailHeroSummary({
        format: 'epub',
        chapterCount: 77,
        sizeBytes: 685 * 1024,
        author: '莉尔·朗兹',
        categoryLabel: '社交魅力',
        year: 2020,
        sourceName: '我的成长书库',
      })
    ).toEqual({
      formatBadge: 'EPUB · 77 章',
      byline: '莉尔·朗兹 · 社交魅力 · 2020',
      sourceLine: '我的成长书库 · 685 KB',
    });

    expect(
      buildBookDetailHeroSummary({
        format: 'pdf',
        sizeBytes: 1.5 * 1024 * 1024,
        sourceName: '个人书库',
        protocolLabel: 'OPDS',
      })
    ).toEqual({
      formatBadge: 'PDF · 1.5 MB',
      byline: '',
      sourceLine: '个人书库 (OPDS)',
    });
  });

  it('merges firstPractice method hint into first scenario card without duplicating prompt text', () => {
    const scenarios = [
      {
        id: 's1',
        tag: '读书会',
        role: '读书会的朋友',
        promptLine1: '这一节里，有哪句话让你停下来想了想？',
        promptLine2: '说说原句的意思，再讲你自己的看法。',
      },
      {
        id: 's2',
        tag: '读书会',
        role: '第一次接触这个话题的同学',
        promptLine1: '能给我举个例子吗？',
        promptLine2: '把文中的一个细节讲成听得懂的小故事。',
      },
    ];
    const firstPractice = {
      eyebrow: '练习预览',
      heading: '这一节里，有哪句话让你停下来想了想？',
      methodLine: '以本节的一个具体细节为依据，在读书会中与对方交换看法。',
    };

    const merged = buildMergedBookPracticeItems(scenarios, firstPractice);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      id: 's1',
      badge: '读书会 · 面对读书会的朋友',
      methodHint: '以本节的一个具体细节为依据，在读书会中与对方交换看法。',
      isRecommended: true,
    });
    expect(merged[1]).toMatchObject({
      id: 's2',
      isRecommended: false,
    });
    expect(merged[1]?.methodHint).toBeUndefined();
  });

  it('falls back cleanly to a single firstPractice card when scenario list is empty', () => {
    const merged = buildMergedBookPracticeItems([], {
      eyebrow: '从第一章开始',
      heading: '聊一聊职场第一印象',
      methodLine: '结合书里的具体技巧练习 1 分钟表达。',
    });
    expect(merged).toEqual([
      {
        id: 'default-first-practice',
        scenario: null,
        badge: '从第一章开始',
        prompt: '聊一聊职场第一印象',
        methodHint: '结合书里的具体技巧练习 1 分钟表达。',
        isRecommended: true,
      },
    ]);
  });
});
