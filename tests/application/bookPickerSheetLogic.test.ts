import { describe, expect, it } from 'vitest';
import {
  buildBookPickerCoverLines,
  formatBookPickerCardMeta,
  formatBookPickerProgressTag,
  formatBookPickerSheetSubtitle,
} from '../../src/components/bookPickerSheetLogic';

describe('bookPickerSheetLogic 方案 A 朝霞冰透精装书卡纯逻辑', () => {
  it('清晰区分同名书籍（仅本机笔记 vs 书架整书 vs 内置精选）并去除无意义已入架标签', () => {
    const localCopy = formatBookPickerCardMeta({
      title: '《掌控谈话》',
      author: '',
      categoryLabel: '高情商沟通',
      source: 'user',
      privacyScope: 'all_local',
      chapterCount: 1,
      totalCards: 2,
      readProgressPercent: 0,
    });
    expect(localCopy).toMatchObject({
      displayTitle: '掌控谈话',
      secondaryLine: '高情商沟通',
      detailLabel: '仅本机 · 2 节',
      isLocalOnly: true,
      isBuiltin: false,
      progressPercent: 0,
      progressBarWidth: 6,
    });

    const shelfCopy = formatBookPickerCardMeta({
      title: '掌控谈话',
      author: '克里斯·沃斯',
      categoryLabel: '高情商沟通',
      source: 'user',
      privacyScope: 'all_online',
      chapterCount: 12,
      totalCards: 24,
      readProgressPercent: 34,
    });
    expect(shelfCopy).toMatchObject({
      displayTitle: '掌控谈话',
      secondaryLine: '克里斯·沃斯',
      detailLabel: '12 章',
      isLocalOnly: false,
      progressPercent: 34,
      progressBarWidth: 34,
    });

    const builtinCopy = formatBookPickerCardMeta({
      title: '非暴力沟通',
      author: '',
      categoryLabel: '',
      source: 'builtin',
      privacyScope: 'all_online',
      chapterCount: 6,
      totalCards: 12,
      readProgressPercent: 18,
    });
    expect(builtinCopy).toMatchObject({
      secondaryLine: '内置精选',
      detailLabel: '内置 · 6 章',
      isBuiltin: true,
    });
  });

  it('正确输出无重复副标题、在聊/进度标签与封面双行字标', () => {
    expect(formatBookPickerSheetSubtitle(false, 4)).toBe(
      '共 4 本 · 点选书籍聚焦章节或整本开聊'
    );
    expect(formatBookPickerSheetSubtitle(true, 4)).toBe(
      '选一章聚焦练习，或直接用整本书开聊'
    );
    expect(formatBookPickerSheetSubtitle(false, 0)).toBe(
      '导入本地书或去书城添加后即可开聊'
    );

    expect(formatBookPickerProgressTag(true, 12)).toBe('在聊');
    expect(formatBookPickerProgressTag(false, 45)).toBe('45%');
    expect(formatBookPickerProgressTag(false, 0)).toBe('未读');

    expect(buildBookPickerCoverLines('浪漫爱情心理学')).toEqual(['浪漫爱', '情心']);
    expect(buildBookPickerCoverLines('深度共情')).toEqual(['深度', '共情']);
  });
});
