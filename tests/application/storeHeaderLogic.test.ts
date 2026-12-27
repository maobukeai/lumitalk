import { describe, expect, it } from 'vitest';
import {
  buildCompactResumeDisplay,
  formatCompactStoreSourceLabel,
  isCoralChannelAccent,
  storeHeaderLayout,
} from '../../src/components/store/storeHeaderLogic';

describe('书城单行顶栏', () => {
  it('漫画和影视的下载按钮不会挤掉频道文字或选源入口', () => {
    for (let width = 320; width <= 860; width++) {
      const padding = width < 600 ? 16 : 24;
      const h = storeHeaderLayout(width, padding, width >= 840, true);
      const room = width - 2 * (padding + h.margin);
      const island = 7 + 2 * h.islandPadding + (h.downloadTool ? 4 : 3) * h.toolWidth + h.sourceMaxWidth;
      expect(h.slot * 4 + h.gap + island).toBeLessThanOrEqual(room);
      if (h.downloadTool) expect(h.sourceMaxWidth - 2 * h.sourcePadding - 12).toBeGreaterThanOrEqual(36);
      if (width >= 390) expect(h.downloadTool).toBe(true);
    }
  });

  it('同一行容纳四个频道、完整的选源入口与三个图标', () => {
    for (let width = 320; width <= 860; width += 1) {
      const padding = width < 600 ? 16 : 24;
      const h = storeHeaderLayout(width, padding, width >= 840);
      const room = width - 2 * (padding + h.margin);
      const island = 2 + 5 + 2 * h.islandPadding + 3 * h.toolWidth + h.sourceMaxWidth;
      expect(h.slot * 4 + h.gap + island).toBeLessThanOrEqual(room);
      expect(2 * h.activeSize).toBeLessThan(h.slot);
      expect(h.sourceMaxWidth - 2 * h.sourcePadding - 12).toBeGreaterThanOrEqual(36);
      expect(h.toolWidth).toBeGreaterThanOrEqual(28);
    }
  });
});

describe('书城四频道 AC-2 极简灵动岛与续看微丸逻辑（storeHeaderLogic）', () => {
  it('formatCompactStoreSourceLabel 精简常见源名且不丢失辨识度', () => {
    expect(
      formatCompactStoreSourceLabel({ sourceName: '我的成长书库', channel: 'book' })
    ).toBe('成长书库');
    expect(
      formatCompactStoreSourceLabel({ sourceName: '360 影视资源', channel: 'video' })
    ).toBe('360影视');
    expect(
      formatCompactStoreSourceLabel({ sourceName: '光速漫剧 & 短剧', channel: 'drama' })
    ).toBe('光速短剧');
    expect(
      formatCompactStoreSourceLabel({
        sourceName: '红果官方短剧',
        channel: 'drama',
        maxLength: 4,
      })
    ).toBe('红果短剧');
    expect(
      formatCompactStoreSourceLabel({
        sourceName: '红果官方漫剧',
        channel: 'drama',
        maxLength: 4,
      })
    ).toBe('红果漫剧');
    expect(
      formatCompactStoreSourceLabel({ sourceName: '再漫画 内地国漫', channel: 'comic' })
    ).toBe('再漫画');
    expect(
      formatCompactStoreSourceLabel({
        sourceName: '我的成长书库',
        channel: 'book',
        isAllSources: true,
      })
    ).toBe('全站书源');
    expect(
      formatCompactStoreSourceLabel({ sourceName: null, channel: 'drama' })
    ).toBe('选剧源');
    expect(
      formatCompactStoreSourceLabel({
        sourceName: '一个名字非常特别超级长的定制影视聚合源',
        channel: 'video',
        maxLength: 7,
      })
    ).toBe('一个名字非常…');
  });

  it('buildCompactResumeDisplay 去重与书名重复的副文案，并格式化各频道单行进度', () => {
    // 复现并修复旧版痛点：progressText 与书名重复时不再二次展示书名，改展示百分比
    expect(
      buildCompactResumeDisplay('book', {
        title: '说话的力量：有效说服他人的策略和技巧',
        progressText: '说话的力量：有效说服他人的策略和技巧',
        progressPercent: 38,
      })
    ).toEqual({
      kicker: '续读',
      title: '说话的力量：有效说服他人的策略和技巧',
      suffix: '38%',
      accessibilityLabel: '续读《说话的力量：有效说服他人的策略和技巧》，38%',
    });

    // 漫画展示话数，短剧展示集数
    expect(
      buildCompactResumeDisplay('comic', {
        title: '下垂眼小剧场',
        progressText: '第 09 话 · 8/22页',
        progressPercent: 36,
      })
    ).toEqual({
      kicker: '续漫',
      title: '下垂眼小剧场',
      suffix: '第 09 话',
      accessibilityLabel: '续漫《下垂眼小剧场》，第 09 话',
    });

    expect(
      buildCompactResumeDisplay('drama', {
        title: '闪婚老公动了心',
        progressText: '第 6 集 · 01:12 / 02:30',
        progressPercent: 48,
      })
    ).toEqual({
      kicker: '续刷',
      title: '闪婚老公动了心',
      suffix: '第 6 集',
      accessibilityLabel: '续刷《闪婚老公动了心》，第 6 集',
    });
  });

  it('isCoralChannelAccent 正确区隔短剧珊瑚色与其他三频道松绿色', () => {
    expect(isCoralChannelAccent('drama')).toBe(true);
    expect(isCoralChannelAccent('book')).toBe(false);
    expect(isCoralChannelAccent('comic')).toBe(false);
    expect(isCoralChannelAccent('video')).toBe(false);
  });
});
