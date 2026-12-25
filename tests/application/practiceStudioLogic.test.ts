import { describe, expect, it } from 'vitest';
import type { KnowledgeItem } from '../../src/domain/types';
import {
  buildCleanPracticeSummary,
  computeScenarioProgressSummary,
  filterMeaningfulPracticeCards,
  formatCompactBookTitle,
  formatCompactQuizTag,
  groupPracticeQuizCardsByBook,
  isLowValuePracticeSection,
} from '../../src/components/knowledge/practiceStudioLogic';

function makeItem(partial: Partial<KnowledgeItem> & { id: string; title: string }): KnowledgeItem {
  return {
    dimension: 'empathy',
    source: 'user',
    sourceLabel: '本地导入',
    summary: '正文核心观点摘要，帮助你更好地在沟通中表达理解。',
    coreMechanism: '',
    commonPitfall: '',
    mantra: '',
    exampleDialogue: '',
    userNote: '',
    mastery: 'new',
    reviewCount: 0,
    nextReviewAt: null,
    bookmarked: false,
    createdAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    rawSourceText: '',
    sourceGroupId: 'book-1',
    bookTitle: '爱情的逻辑：破除亲密关系中的认知陷阱',
    sectionTitle: partial.title,
    sectionIndex: 0,
    contentHash: null,
    lastReviewedDate: null,
    localOnly: true,
    ...partial,
  };
}

describe('practiceStudioLogic 书架练习馆纯逻辑', () => {
  it('过滤「第1页 / 目录 / 版权页」等非正文杂项，同时在全为前置页时安全回退不出现假空态', () => {
    const cover = makeItem({ id: '1', title: '第1页', summary: '爱情的逻辑 破除亲密关系中的认知陷阱' });
    const toc = makeItem({ id: '2', title: '目录', summary: '目录 前言 为什么你必须读完这本书' });
    const introLeak = makeItem({
      id: '2b',
      title: '爱情的逻辑：破除亲密关系中的认知陷阱 · 导语',
      summary: '第1页 爱情的逻辑 破除亲密关系中的认知陷阱',
    });
    const ch1 = makeItem({ id: '3', title: '第一章概念 搞懂基础问题 · 第 5/7 节' });
    const ch3 = makeItem({ id: '4', title: '第三章 权衡 打破金钱困局' });

    expect(isLowValuePracticeSection(cover)).toBe(true);
    expect(isLowValuePracticeSection(toc)).toBe(true);
    expect(isLowValuePracticeSection(introLeak)).toBe(true);
    expect(isLowValuePracticeSection(ch1)).toBe(false);

    const cleaned = filterMeaningfulPracticeCards([cover, toc, introLeak, ch1, ch3]);
    expect(cleaned.map((i) => i.id)).toEqual(['3', '4']);

    // 自动剥离摘要开头与标题重复的章节名
    expect(
      buildCleanPracticeSummary(
        makeItem({
          id: 'dup',
          title: '第四章 沟通 表达真实需求',
          summary: '第四章 沟通 表达真实需求 很多关系里的委屈并不是对方不在乎。',
        })
      )
    ).toBe('很多关系里的委屈并不是对方不在乎。');

    // 全是前置页时安全回退，避免空列表
    expect(filterMeaningfulPracticeCards([cover, toc]).map((i) => i.id)).toEqual(['1', '2']);
  });

  it('精简长书名与冗长题型标签，并按书合并分组避免重复打印长书名', () => {
    expect(formatCompactBookTitle('《爱情的逻辑：破除亲密关系中的认知陷阱》')).toBe('爱情的逻辑');
    expect(formatCompactBookTitle('非暴力沟通（修订版）')).toBe('非暴力沟通');
    expect(formatCompactBookTitle('', '沟通练习')).toBe('沟通练习');

    expect(formatCompactQuizTag({ type: 'choice', tag: '误区辨别选择' })).toBe('误区辨别');
    expect(formatCompactQuizTag({ type: 'open', tag: '真实话术改写' })).toBe('话术改写');
    expect(formatCompactQuizTag({ type: 'open', tag: '情景实战表达' })).toBe('情景实战');
    expect(formatCompactQuizTag({ type: 'open', tag: '核心原理转述' })).toBe('原理转述');

    const a1 = makeItem({ id: 'a1', title: '第一章 概念' });
    const b1 = makeItem({ id: 'b1', title: '第二章 聆听', bookTitle: '非暴力沟通' });
    const a2 = makeItem({ id: 'a2', title: '第三章 权衡' });

    const groups = groupPracticeQuizCardsByBook(
      [a1, b1, a2],
      (item) =>
        item.id === 'a1'
          ? { type: 'choice', typeLabel: '情景选择', tag: '误区辨别选择' }
          : { type: 'open', typeLabel: '开放问答', tag: '真实话术改写' },
      () => '共情表达'
    );

    expect(groups).toHaveLength(2);
    expect(groups[0]?.shortBookTitle).toBe('爱情的逻辑');
    expect(groups[0]?.entries.map((e) => [e.item.id, e.globalIndex, e.compactTag])).toEqual([
      ['a1', 1, '误区辨别'],
      ['a2', 3, '话术改写'],
    ]);
    expect(groups[1]?.shortBookTitle).toBe('非暴力沟通');
    expect(groups[1]?.entries[0]?.globalIndex).toBe(2);
  });

  it('准确统计情景闯关通关数量与百分比', () => {
    const progress = new Map([
      ['s1', { attempts: 2, completed: true }],
      ['s2', { attempts: 1, completed: false }],
      ['s3', { attempts: 1, completed: true }],
    ]);
    expect(computeScenarioProgressSummary(['s1', 's2', 's3', 's4'], progress)).toEqual({
      completedCount: 2,
      totalCount: 4,
      percent: 50,
    });
    expect(computeScenarioProgressSummary([], progress)).toEqual({
      completedCount: 0,
      totalCount: 0,
      percent: 0,
    });
  });
});
