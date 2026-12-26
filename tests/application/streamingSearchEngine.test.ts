import { describe, expect, it } from 'vitest';
import {
  createTimedSearchCache,
  orderStreamedSearchGroups,
  prioritizeSourcesForSearch,
  resolveAutoSearchDebounceMs,
  runStreamingSearchPool,
} from '../../src/application/streamingSearchEngine';
import type { SourceProbeResult } from '../../src/application/sourceRecommendationEngine';

describe('streamingSearchEngine 实时流式多源搜索引擎', () => {
  it('resolveAutoSearchDebounceMs 对 >=2 字使用 200ms、单字使用 480ms、空串不触发', () => {
    expect(resolveAutoSearchDebounceMs('')).toBeNull();
    expect(resolveAutoSearchDebounceMs('   ')).toBeNull();
    expect(resolveAutoSearchDebounceMs('猫')).toBe(480);
    expect(resolveAutoSearchDebounceMs('等等')).toBe(200);
    expect(resolveAutoSearchDebounceMs('三体')).toBe(200);
  });

  it('prioritizeSourcesForSearch 优先派发当前源与快源，且保留超时/离线源在末尾不漏搜', () => {
    const sources = [
      { id: 'timeout-src' },
      { id: 'untested-src' },
      { id: 'slow-src' },
      { id: 'active-src' },
      { id: 'fast-src' },
      { id: 'offline-src' },
    ];
    const probes: Record<string, SourceProbeResult> = {
      'timeout-src': { presetId: 'timeout-src', status: 'timeout', latencyMs: null, checkedAt: 1 },
      'slow-src': { presetId: 'slow-src', status: 'online', latencyMs: 1200, checkedAt: 1 },
      'active-src': { presetId: 'active-src', status: 'online', latencyMs: 900, checkedAt: 1 },
      'fast-src': { presetId: 'fast-src', status: 'online', latencyMs: 180, checkedAt: 1 },
      'offline-src': { presetId: 'offline-src', status: 'offline', latencyMs: null, checkedAt: 1 },
    };

    const prioritized = prioritizeSourcesForSearch(sources, 'active-src', (s) => probes[s.id]);
    expect(prioritized.map((s) => s.id)).toEqual([
      'active-src',
      'fast-src',
      'slow-src',
      'untested-src',
      'timeout-src',
      'offline-src',
    ]);
  });

  it('runStreamingSearchPool 零队头阻塞：慢源绝不拖住快源实时上屏，并对偶发失败源自动补搜一次不漏结果', async () => {
    const sources = [
      { id: 'slow-1' },
      { id: 'fast-1' },
      { id: 'flaky-1' },
      { id: 'fast-2' },
      { id: 'dead-1' },
    ];

    const streamedOrder: string[] = [];
    const seenPhases: Array<{ id: string; phase: string; ok: boolean }> = [];
    let flakyAttempts = 0;

    const summary = await runStreamingSearchPool({
      sources,
      concurrency: 4,
      retryFailedOnce: true,
      searchOne: async (src, phase) => {
        if (src.id === 'fast-1') {
          await new Promise((r) => setTimeout(r, 10));
          return { ok: true, result: ['结果-fast-1'] };
        }
        if (src.id === 'fast-2') {
          await new Promise((r) => setTimeout(r, 20));
          return { ok: true, result: ['结果-fast-2'] };
        }
        if (src.id === 'slow-1') {
          await new Promise((r) => setTimeout(r, 90));
          return { ok: true, result: ['结果-slow-1'] };
        }
        if (src.id === 'flaky-1') {
          flakyAttempts += 1;
          await new Promise((r) => setTimeout(r, 15));
          if (phase === 'primary') {
            return { ok: false, result: null };
          }
          return { ok: true, result: ['结果-flaky-补搜成功'] };
        }
        await new Promise((r) => setTimeout(r, 12));
        throw new Error('offline');
      },
      onSourceResult: (ev) => {
        seenPhases.push({ id: ev.source.id, phase: ev.phase, ok: ev.ok });
        if (ev.ok && ev.result && ev.result.length > 0) {
          streamedOrder.push(ev.source.id);
        }
      },
    });

    // 快源必须在 slow-1 之前先回调上屏（零队头阻塞）
    expect(streamedOrder.indexOf('fast-1')).toBeLessThan(streamedOrder.indexOf('slow-1'));
    expect(streamedOrder.indexOf('fast-2')).toBeLessThan(streamedOrder.indexOf('slow-1'));
    // flaky-1 首轮失败后在 retry 轮次补搜成功，不漏结果
    expect(flakyAttempts).toBe(2);
    expect(streamedOrder).toContain('flaky-1');
    expect(seenPhases.some((e) => e.id === 'flaky-1' && e.phase === 'retry' && e.ok)).toBe(true);
    // 只有真正不可用的 dead-1 留在最终 failedSources
    expect(summary.succeededCount).toBe(4);
    expect(summary.failedCount).toBe(1);
    expect(summary.failedSources.map((s) => s.id)).toEqual(['dead-1']);
    expect(summary.aborted).toBe(false);
  });

  it('runStreamingSearchPool 响应 AbortSignal 立即停止派发新源并抑制过期回调', async () => {
    const controller = new AbortController();
    const sources = Array.from({ length: 10 }, (_, idx) => ({ id: `s-${idx}` }));
    const received: string[] = [];

    const summary = await runStreamingSearchPool({
      sources,
      concurrency: 2,
      signal: controller.signal,
      searchOne: async (src) => {
        await new Promise((r) => setTimeout(r, 15));
        if (src.id === 's-0') controller.abort();
        return { ok: true, result: [src.id] };
      },
      onSourceResult: (ev) => {
        received.push(ev.source.id);
      },
    });

    expect(summary.aborted).toBe(true);
    expect(received.length).toBeLessThan(sources.length);
  });

  it('orderStreamedSearchGroups 置顶当前源并锁定已到达顺序，避免流式结果插队抖动', () => {
    const groups = [
      { sourceId: 's-1', items: [1] },
      { sourceId: 's-2', items: [2] },
      { sourceId: 's-active', items: [3] },
      { sourceId: 's-3', items: [4] },
    ];
    const ordered = orderStreamedSearchGroups(groups, 's-active', ['s-3', 's-1']);
    expect(ordered.map((g) => g.sourceId)).toEqual(['s-active', 's-3', 's-1', 's-2']);
  });

  it('createTimedSearchCache 支持 TTL 过期与容量上限淘汰', () => {
    const cache = createTimedSearchCache<string[]>(1000, 2);
    cache.set('k1', ['a'], 100);
    cache.set('k2', ['b'], 100);
    expect(cache.get('k1', 500)).toEqual(['a']);
    // 写入第 3 条淘汰最早的 k1
    cache.set('k3', ['c'], 200);
    expect(cache.get('k1', 500)).toBeUndefined();
    expect(cache.get('k2', 500)).toEqual(['b']);
    expect(cache.get('k3', 500)).toEqual(['c']);
    // 超过 TTL 过期
    expect(cache.get('k2', 1200)).toBeUndefined();
  });
});
