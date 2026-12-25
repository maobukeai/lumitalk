import { describe, expect, it } from 'vitest';
import {
  buildPresetMetaHint,
  formatReadTogetherSubtitle,
  formatTextConnectionSubtitle,
  resolvePresetVisualTone,
} from '../../src/components/quietTextStudioLogic';

describe('quietTextStudioLogic 方案 A 朝霞冰透写作台纯逻辑', () => {
  it('智能去重书名与章节名，彻底消除「沟通的艺术 · 沟通的艺术」重复文案', () => {
    expect(
      formatReadTogetherSubtitle('沟通的艺术', '沟通的艺术', '沟通的艺术')
    ).toBe('《沟通的艺术》 · 结合书中要点实战');

    expect(
      formatReadTogetherSubtitle('《掌控谈话》', '第一章 校准问题笔记', '校准问题')
    ).toBe('《掌控谈话》 · 第一章 校准问题笔记');

    expect(
      formatReadTogetherSubtitle('非暴力沟通', '非暴力沟通 · 译序', '')
    ).toBe('《非暴力沟通》 · 译序');

    expect(formatReadTogetherSubtitle('', '译序', '')).toBe(
      '《译序》 · 结合本节正文实战'
    );
    expect(formatReadTogetherSubtitle('', '', '')).toBe(
      '结合当前在读小节进行实战打字对话'
    );
  });

  it('正确映射情景维度视觉色系、离线/在线提示与连接状态副标题', () => {
    expect(resolvePresetVisualTone('charm')).toBe('pine');
    expect(resolvePresetVisualTone('empathy')).toBe('warm');
    expect(resolvePresetVisualTone('expression')).toBe('sky');
    expect(resolvePresetVisualTone('care')).toBe('rose');

    expect(buildPresetMetaHint(true)).toBe('支持离线练 · 含复盘');
    expect(buildPresetMetaHint(false)).toBe('在线模型对练 · 含复盘');

    expect(formatTextConnectionSubtitle(true, 'DeepSeek')).toBe(
      '已连 DeepSeek · 选场景直接开聊'
    );
    expect(formatTextConnectionSubtitle(false, 'DeepSeek')).toBe(
      '安静推敲措辞 · 选场景后连接 AI'
    );
  });
});
