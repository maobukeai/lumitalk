import { describe, expect, it } from 'vitest';
import {
  buildMiniCoverLines,
  buildSectionConsentModel,
  getConsentPrimaryCtaLabel,
  resolveEffectiveConsentScope,
} from '../../src/components/SectionConsentLogic';

describe('SectionConsentLogic 方案 A 章节隐私授权双选逻辑', () => {
  it('正确计算单节与整本书授权模型、封面双行字标与章节计数', () => {
    const model = buildSectionConsentModel({
      bookTitle: '《掌控谈话》',
      chapterTitle: '第一章 校准问题笔记',
      hasBook: true,
      chapterCount: 2,
      totalCardCount: 2,
      lockedCardCount: 2,
    });

    expect(model.displayBookTitle).toBe('掌控谈话');
    expect(model.displayChapterTitle).toBe('第一章 校准问题笔记');
    expect(model.coverShortLines).toEqual(['掌控', '谈话']);
    expect(model.canGrantWholeBook).toBe(true);
    expect(model.bookCountBadge).toBe('共 2 节');

    const multiChapter = buildSectionConsentModel({
      bookTitle: '爱情的逻辑：破除亲密关系中的认知陷阱',
      chapterTitle: '第二章 边界',
      hasBook: true,
      chapterCount: 4,
      totalCardCount: 12,
      lockedCardCount: 10,
    });
    expect(multiChapter.bookCountBadge).toBe('4 章 · 12 节');
    expect(multiChapter.coverShortLines).toEqual(['爱情的', '逻辑']);
    expect(buildMiniCoverLines('原则')).toEqual(['原则']);
  });

  it('仅单节或无锁定章节时自动收敛为仅本节授权，并输出匹配的主按钮文案', () => {
    const single = buildSectionConsentModel({
      bookTitle: '',
      chapterTitle: '',
      hasBook: true,
      chapterCount: 1,
      totalCardCount: 1,
      lockedCardCount: 1,
    });
    expect(single.displayBookTitle).toBe('选中资料');
    expect(single.displayChapterTitle).toBe('当前小节');
    expect(single.canGrantWholeBook).toBe(false);

    expect(resolveEffectiveConsentScope('book', false)).toBe('section');
    expect(resolveEffectiveConsentScope('book', true)).toBe('book');

    expect(getConsentPrimaryCtaLabel('section', true, 2, false)).toBe('允许本节在线使用');
    expect(getConsentPrimaryCtaLabel('book', true, 2, false)).toBe('允许整本书在线使用（2 节）');
    expect(getConsentPrimaryCtaLabel('book', false, 1, false)).toBe('允许本节在线使用');
    expect(getConsentPrimaryCtaLabel('book', true, 2, true)).toBe('正在更新权限…');
  });
});
