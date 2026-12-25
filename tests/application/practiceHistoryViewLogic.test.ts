import { describe, expect, it } from 'vitest';
import {
  computeHistoryCategoryCounts,
  formatCompactRowPreview,
  formatHistoryClock,
  formatHistoryDayLabel,
  formatHistoryWhenFull,
  groupRecordsByDay,
  parseRecordSubtitleMeta,
} from '../../src/components/practiceHistoryViewLogic';

describe('practiceHistoryViewLogic 方案 C 磨砂分组清单纯逻辑', () => {
  const now = new Date('2026-12-25T18:30:00');

  it('正确格式化今天、昨天、同年度与跨年度日期标题及纯时刻', () => {
    expect(formatHistoryDayLabel('2026-12-25T09:05:00', now)).toBe('今天');
    expect(formatHistoryDayLabel('2026-12-24T22:15:00', now)).toBe('昨天');
    expect(formatHistoryDayLabel('2026-12-19T16:50:00', now)).toBe('12 月 19 日');
    expect(formatHistoryDayLabel('2025-11-08T08:04:00', now)).toBe('2025 年 11 月 8 日');
    expect(formatHistoryDayLabel('not-a-date', now)).toBe('更早记录');

    expect(formatHistoryClock('2026-12-19T02:07:00')).toBe('02:07');
    expect(formatHistoryClock('bad')).toBe('');

    expect(formatHistoryWhenFull('2026-12-25T16:50:00', now)).toBe('今天 16:50');
    expect(formatHistoryWhenFull('2026-12-24T21:14:00', now)).toBe('昨天 21:14');
    expect(formatHistoryWhenFull('2026-12-19T02:30:00', now)).toBe('12/19 02:30');
    expect(formatHistoryWhenFull('2025-11-08T09:05:00', now)).toBe('2025/11/8 09:05');
  });

  it('准确拆解副标题中的时长、模式与章节并输出紧凑单行预览', () => {
    expect(
      parseRecordSubtitleMeta({
        kind: 'voice',
        subtitle: '语音对话 · 48:57 · 第一章 校准问题笔记',
      })
    ).toEqual({
      modeLabel: '语音对话',
      duration: '48:57',
      chapter: '第一章 校准问题笔记',
    });

    expect(
      parseRecordSubtitleMeta({
        kind: 'voice',
        subtitle: '语音对话 · 0:09',
      })
    ).toEqual({
      modeLabel: '语音对话',
      duration: '0:09',
      chapter: '',
    });

    expect(
      parseRecordSubtitleMeta({
        kind: 'text',
        subtitle: '回复建议',
      })
    ).toEqual({
      modeLabel: '回复建议',
      duration: '',
      chapter: '',
    });

    expect(
      formatCompactRowPreview({
        kind: 'voice',
        subtitle: '语音对话 · 1:05 · 译序',
        preview: '我们难得一起吃晚饭，\n你一直看手机让我有点失落。',
      })
    ).toBe('我们难得一起吃晚饭， 你一直看手机让我有点失落。');

    expect(
      formatCompactRowPreview({
        kind: 'voice',
        subtitle: '语音对话 · 1:05 · 译序',
        preview: '   ',
      })
    ).toBe('译序');
  });

  it('按自然日聚合记录并计算四分类真实条数', () => {
    const records = [
      { id: '1', kind: 'voice' as const, updatedAt: '2026-12-25T16:50:00' },
      { id: '2', kind: 'voice' as const, updatedAt: '2026-12-25T11:20:00' },
      { id: '3', kind: 'text' as const, updatedAt: '2026-12-19T02:30:00' },
    ];
    const grouped = groupRecordsByDay(records, (r) => r.updatedAt, now);
    expect(grouped).toHaveLength(2);
    expect(grouped[0]).toMatchObject({ dayKey: '2026-12-25', dayLabel: '今天' });
    expect(grouped[0]!.items.map((x) => x.id)).toEqual(['1', '2']);
    expect(grouped[1]).toMatchObject({ dayKey: '2026-12-19', dayLabel: '12 月 19 日' });
    expect(grouped[1]!.items.map((x) => x.id)).toEqual(['3']);

    expect(computeHistoryCategoryCounts(records, 2)).toEqual({
      all: 3,
      voice: 2,
      text: 1,
      favorites: 2,
    });
  });
});
