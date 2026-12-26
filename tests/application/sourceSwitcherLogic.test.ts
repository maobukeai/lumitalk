import { describe, expect, it } from 'vitest';
import {
  buildSourceCardSubtitle,
  extractSourceMonogram,
  resolveSourceLatencyBadge,
  shouldShowCompactSearchButton,
  sortSwitchableSources,
  summarizeSourceProbeBatch,
} from '../../src/components/store/sourceSwitcherLogic';
import type { BookSourceConfig } from '../../src/domain/types';

function makeSource(id: string, name: string, lastBookCount?: number): BookSourceConfig {
  return {
    id,
    name,
    catalogUrl: `https://example.com/${id}`,
    authType: 'none',
    enabled: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    lastBookCount,
  };
}

describe('书城 ABC 融合源切换器纯函数逻辑（sourceSwitcherLogic）', () => {
  it('extractSourceMonogram 精准提取中英文、数字与官方漫剧区分印章', () => {
    expect(extractSourceMonogram('再漫画 内地国漫')).toBe('再');
    expect(extractSourceMonogram('我的成长书库')).toBe('成');
    expect(extractSourceMonogram('360 影视资源')).toBe('36');
    expect(extractSourceMonogram('IPTV 央视卫视直播')).toBe('TV');
    expect(extractSourceMonogram('红果官方短剧')).toBe('红');
    expect(extractSourceMonogram('红果官方漫剧')).toBe('漫');
    expect(extractSourceMonogram('Standard Ebooks')).toBe('S');
    expect(extractSourceMonogram('   ')).toBe('源');
  });

  it('shouldShowCompactSearchButton 仅在 3 个及以上源时显露顶部搜索图标', () => {
    expect(shouldShowCompactSearchButton(0)).toBe(false);
    expect(shouldShowCompactSearchButton(1)).toBe(false);
    expect(shouldShowCompactSearchButton(2)).toBe(false);
    expect(shouldShowCompactSearchButton(3)).toBe(true);
    expect(shouldShowCompactSearchButton(6)).toBe(true);
  });

  it('resolveSourceLatencyBadge 正确分级展示极速呼吸灯、常规、慢速与超时离线', () => {
    expect(resolveSourceLatencyBadge(null, false)).toBeNull();
    expect(resolveSourceLatencyBadge(null, true)).toEqual({
      label: '测速中',
      tone: 'probing',
      pulse: false,
    });
    expect(
      resolveSourceLatencyBadge(
        { presetId: 'a', status: 'online', latencyMs: 118, checkedAt: 1 },
        false
      )
    ).toEqual({ label: '118ms', tone: 'fast', pulse: true });
    expect(
      resolveSourceLatencyBadge(
        { presetId: 'b', status: 'online', latencyMs: 820, checkedAt: 1 },
        false
      )
    ).toEqual({ label: '820ms', tone: 'good', pulse: false });
    expect(
      resolveSourceLatencyBadge(
        { presetId: 'b2', status: 'online', latencyMs: 1120, checkedAt: 1 },
        false
      )
    ).toEqual({ label: '1.1s', tone: 'slow', pulse: false });
    expect(
      resolveSourceLatencyBadge(
        { presetId: 'c', status: 'online', latencyMs: 1840, checkedAt: 1 },
        false
      )
    ).toEqual({ label: '1.8s', tone: 'slow', pulse: false });
    expect(
      resolveSourceLatencyBadge(
        { presetId: 'd', status: 'timeout', latencyMs: null, checkedAt: 1 },
        false
      )
    ).toEqual({ label: '超时', tone: 'offline', pulse: false });
  });

  it('sortSwitchableSources 置顶当前源并在测速后按在线极速优先排序', () => {
    const list = [
      makeSource('s1', '源一'),
      makeSource('s2', '源二'),
      makeSource('s3', '源三'),
      makeSource('s4', '源四'),
    ];
    const probes = {
      s1: { presetId: 's1', status: 'online' as const, latencyMs: 280, checkedAt: 1 },
      s2: { presetId: 's2', status: 'timeout' as const, latencyMs: null, checkedAt: 1 },
      s3: { presetId: 's3', status: 'online' as const, latencyMs: 96, checkedAt: 1 },
      s4: { presetId: 's4', status: 'online' as const, latencyMs: 170, checkedAt: 1 },
    };

    const sorted = sortSwitchableSources(list, 's1', probes, true);
    expect(sorted.map((item) => item.id)).toEqual(['s1', 's3', 's4', 's2']);

    const summary = summarizeSourceProbeBatch(list, (s) => s.name, 's1', probes);
    expect(summary).toEqual({
      total: 4,
      onlineCount: 3,
      fastestSourceId: 's3',
      fastestSourceName: '源三',
      fastestLatencyMs: 96,
      canSwitchToFaster: true,
    });
  });

  it('buildSourceCardSubtitle 生成零 URL 噪音的副标题与画质文本', () => {
    const src = makeSource('b1', '我的成长书库', 160);
    expect(
      buildSourceCardSubtitle({
        channel: 'book',
        source: src,
        countUnit: '本书',
        isPremium: true,
      })
    ).toEqual({
      primaryText: '已收录 160 本书',
      qualityText: '优质源',
    });

    expect(
      buildSourceCardSubtitle({
        channel: 'video',
        source: makeSource('v1', '360 影视'),
        sectionLabels: '影视 · 动漫 · 综艺',
        resolutions: ['4K', '1080p'],
        countUnit: '条影片',
      })
    ).toEqual({
      primaryText: '影视 · 动漫 · 综艺',
      qualityText: '4K / 1080p',
    });
  });
});
