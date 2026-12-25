import { describe, expect, it } from 'vitest';
import {
  buildGroundingCoverLines,
  cleanGroundingExcerpt,
  formatGroundingBookMeta,
  getGroundingScopeIndex,
  getGroundingScopeMeta,
} from '../../src/components/groundingScopeSheetLogic';

describe('groundingScopeSheetLogic 方案 A 依据范围与原文纯逻辑', () => {
  it('正确映射三档范围元数据与滑块索引', () => {
    expect(getGroundingScopeIndex('section_only')).toBe(0);
    expect(getGroundingScopeIndex('book_only')).toBe(1);
    expect(getGroundingScopeIndex('all')).toBe(2);

    expect(getGroundingScopeMeta('section_only')).toMatchObject({
      label: '仅本节',
      badge: '单节精准',
    });
    expect(getGroundingScopeMeta('book_only')).toMatchObject({
      label: '仅本书',
      badge: '整书贯通',
    });
    expect(getGroundingScopeMeta('all')).toMatchObject({
      label: '允许跨书',
      badge: '全库跨书',
    });
  });

  it('智能去重书名与章节副标题，杜绝在《沟通的艺术》下重复显示沟通的艺术', () => {
    expect(
      formatGroundingBookMeta({
        hasBook: true,
        bookTitle: '沟通的艺术',
        bookAuthor: '[美] 罗纳德·阿德勒 / 拉塞尔·普罗克特',
        chapterTitle: '沟通的艺术',
        bookSource: 'user',
      })
    ).toEqual({
      displayTitle: '《沟通的艺术》',
      secondaryLine: '[美] 罗纳德·阿德勒 / 拉塞尔·普罗克特',
      sourceBadge: '已入架',
      isShelfBook: true,
    });

    expect(
      formatGroundingBookMeta({
        hasBook: true,
        bookTitle: '掌控谈话',
        bookAuthor: '克里斯·沃斯',
        chapterTitle: '第一章 校准问题笔记',
        bookSource: 'user',
      })
    ).toEqual({
      displayTitle: '《掌控谈话》',
      secondaryLine: '第一章 校准问题笔记',
      sourceBadge: '已入架',
      isShelfBook: true,
    });

    expect(
      formatGroundingBookMeta({
        hasBook: false,
      })
    ).toEqual({
      displayTitle: '自由练习',
      secondaryLine: '未绑定书籍 · 可随时点「换本书」加入依据',
      sourceBadge: '自由练习',
      isShelfBook: false,
    });
  });

  it('清洗原文摘录开头的作者行与孤立「简介」标签并生成封面双行字标', () => {
    const dirty =
      '[美] 罗纳德 · 阿德勒 / 拉塞尔 · 普罗克特\n简介\n本书分为“看入人里”、“看出人外”和“看人之间”三部分。';
    expect(
      cleanGroundingExcerpt(dirty, '[美] 罗纳德·阿德勒 / 拉塞尔·普罗克特')
    ).toBe('本书分为“看入人里”、“看出人外”和“看人之间”三部分。');

    expect(cleanGroundingExcerpt('内容简介\n用校准问题替代直接对抗。')).toBe(
      '用校准问题替代直接对抗。'
    );
    expect(cleanGroundingExcerpt('简介')).toBe('简介');
    expect(cleanGroundingExcerpt('')).toBe('');

    expect(buildGroundingCoverLines('沟通的艺术')).toEqual(['沟通的', '艺术']);
    expect(buildGroundingCoverLines('《掌控谈话》')).toEqual(['掌控', '谈话']);
  });
});
