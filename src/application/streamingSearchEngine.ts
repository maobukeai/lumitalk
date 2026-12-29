import type { SourceProbeResult } from './sourceRecommendationEngine';

export type StoreSearchScope = 'current' | 'all';

export function searchSourcesInScope<T extends { id: string }>(
  scope: StoreSearchScope,
  sources: readonly T[],
  activeSourceId: string | null,
) {
  return scope === 'all' ? sources : sources.filter(source => source.id === activeSourceId);
}

/** 只有频道、范围和目标地址都没变，才可对旧词继续实时检索。 */
export function storeSearchContext(
  channel: string,
  selected: StoreSearchScope | undefined,
  sources: readonly { id: string; catalogUrl: string }[],
  activeSourceId: string | null,
) {
  const scope = selected ?? (sources.length <= 1 ? 'current' : 'all');
  const targets = searchSourcesInScope(scope, sources, activeSourceId);
  const key = JSON.stringify([channel, scope, targets.map(({ id, catalogUrl }) => [id, catalogUrl])]);
  return { scope, key };
}

export interface StreamingSearchSettledEvent<TSource, TResult> {
  readonly source: TSource;
  readonly ok: boolean;
  readonly result: TResult | null;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly failedCount: number;
  readonly phase: 'primary' | 'retry';
}

export interface StreamingSearchSummary<TSource> {
  readonly totalCount: number;
  readonly completedCount: number;
  readonly succeededCount: number;
  readonly failedCount: number;
  readonly failedSources: readonly TSource[];
  readonly aborted: boolean;
}

export interface TimedSearchCache<T> {
  get(key: string, now?: number): T | undefined;
  set(key: string, value: T, now?: number): void;
  delete(key: string): void;
  clear(): void;
}

/**
 * 自适应自动搜索防抖耗时：
 * - >= 2 个字：200ms 极速起搜（告别 420ms 明显等待感）；
 * - 1 个字：480ms 补搜（兼顾中文输入法打字前缀不误发与单字片名/书名不漏搜）；
 * - 空串：不触发。
 */
export function resolveAutoSearchDebounceMs(rawQuery: string): number | null {
  const len = rawQuery.trim().length;
  if (len <= 0) return null;
  return len >= 2 ? 200 : 480;
}

/**
 * 为多源实时搜索排定发包优先级（确保快源毫秒级先出结果，慢源/历史超时源放后兜底、绝不漏搜）：
 * 1. 当前使用源最优先；
 * 2. 已有实测在线记录的源按延迟从低到高优先；
 * 3. 未测速源保持原始顺序居中；
 * 4. 历史超时/离线源排最后，但仍然完整检索以防线路恢复被漏掉。
 */
export function prioritizeSourcesForSearch<T extends { readonly id: string }>(
  sources: readonly T[],
  activeSourceId: string | null | undefined,
  getProbe?: (source: T) => SourceProbeResult | null | undefined
): T[] {
  const indexById = new Map(sources.map((src, idx) => [src.id, idx]));
  const probeById = new Map<string, SourceProbeResult | null | undefined>();
  if (getProbe) {
    for (const src of sources) {
      probeById.set(src.id, getProbe(src));
    }
  }

  return [...sources].sort((left, right) => {
    if (activeSourceId) {
      const lActive = Number(left.id === activeSourceId);
      const rActive = Number(right.id === activeSourceId);
      if (lActive !== rActive) return rActive - lActive;
    }

    const lp = probeById.get(left.id);
    const rp = probeById.get(right.id);
    const rankOf = (p?: SourceProbeResult | null) =>
      p?.status === 'online' ? 0 : !p ? 1 : p.status === 'timeout' ? 2 : 3;
    const lr = rankOf(lp);
    const rr = rankOf(rp);
    if (lr !== rr) return lr - rr;
    if (lp?.status === 'online' && rp?.status === 'online') {
      const lMs = lp.latencyMs ?? 99999;
      const rMs = rp.latencyMs ?? 99999;
      if (lMs !== rMs) return lMs - rMs;
    }

    return (indexById.get(left.id) ?? 0) - (indexById.get(right.id) ?? 0);
  });
}

/**
 * 流式结果分组排序：
 * - 当前源（若有命中）置顶；
 * - 其余分组严格按“命中到达顺序”依次追加，避免后返回的结果插队把用户正准备点开的卡片顶跑。
 */
export function orderStreamedSearchGroups<T extends { readonly sourceId: string }>(
  groups: readonly T[],
  activeSourceId: string | null | undefined,
  arrivalOrder: readonly string[]
): T[] {
  if (groups.length <= 1) return [...groups];
  const arrivalIndex = new Map<string, number>();
  arrivalOrder.forEach((id, idx) => {
    if (!arrivalIndex.has(id)) arrivalIndex.set(id, idx);
  });
  const originalIndex = new Map(groups.map((g, idx) => [g.sourceId, idx]));

  return [...groups].sort((left, right) => {
    if (activeSourceId) {
      const lActive = Number(left.sourceId === activeSourceId);
      const rActive = Number(right.sourceId === activeSourceId);
      if (lActive !== rActive) return rActive - lActive;
    }
    const lArr = arrivalIndex.get(left.sourceId);
    const rArr = arrivalIndex.get(right.sourceId);
    if (lArr !== undefined && rArr !== undefined && lArr !== rArr) {
      return lArr - rArr;
    }
    if (lArr !== undefined && rArr === undefined) return -1;
    if (lArr === undefined && rArr !== undefined) return 1;
    return (originalIndex.get(left.sourceId) ?? 0) - (originalIndex.get(right.sourceId) ?? 0);
  });
}

/**
 * 轻量带过期时间与上限淘汰的检索结果缓存（默认 3 分钟 / 320 条），
 * 用于「当前源 <-> 全源聚合」瞬时共享已命中结果，避免重复等待。
 */
export function createTimedSearchCache<T>(
  ttlMs = 3 * 60 * 1000,
  maxEntries = 320
): TimedSearchCache<T> {
  const map = new Map<string, { value: T; expiresAt: number }>();

  return {
    get(key: string, now = Date.now()): T | undefined {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= now) {
        map.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T, now = Date.now()): void {
      if (map.has(key)) map.delete(key);
      map.set(key, { value, expiresAt: now + ttlMs });
      if (map.size > maxEntries) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) map.delete(oldestKey);
      }
    },
    delete(key: string): void {
      map.delete(key);
    },
    clear(): void {
      map.clear();
    },
  };
}

/**
 * 真正的零队头阻塞流式并发搜索池：
 * - 任一源返回立即通过 onSourceResult 回调，第一时间上屏，绝不等慢源拖住整批；
 * - 任一 Worker 空闲立刻领取下一个源，彻底消除 batch-of-5 队头阻塞；
 * - 可选自动对首轮超时/异常的源补跑一轮静默重试（retryFailedOnce），降低弱网漏源率。
 */
export async function runStreamingSearchPool<
  TSource extends { readonly id: string },
  TResult,
>(params: {
  readonly sources: readonly TSource[];
  readonly concurrency: number;
  readonly signal?: AbortSignal;
  readonly retryFailedOnce?: boolean;
  readonly retryConcurrency?: number;
  readonly searchOne: (
    source: TSource,
    phase: 'primary' | 'retry'
  ) => Promise<{ ok: boolean; result: TResult | null }>;
  readonly onSourceResult?: (event: StreamingSearchSettledEvent<TSource, TResult>) => void;
  readonly onRetryStart?: (retryCount: number) => void;
}): Promise<StreamingSearchSummary<TSource>> {
  const {
    sources,
    concurrency,
    signal,
    retryFailedOnce = true,
    retryConcurrency,
    searchOne,
    onSourceResult,
    onRetryStart,
  } = params;

  const totalCount = sources.length;
  if (totalCount === 0) {
    return {
      totalCount: 0,
      completedCount: 0,
      succeededCount: 0,
      failedCount: 0,
      failedSources: [],
      aborted: Boolean(signal?.aborted),
    };
  }

  let completedCount = 0;
  let succeededCount = 0;
  const primaryFailed: TSource[] = [];

  const runWorkerPool = async (
    queue: readonly TSource[],
    limit: number,
    onWorkerItem: (src: TSource) => Promise<void>
  ) => {
    const workerCount = Math.max(1, Math.min(limit, queue.length));
    let cursor = 0;
    const worker = async () => {
      while (cursor < queue.length) {
        if (signal?.aborted) return;
        const src = queue[cursor++]!;
        await onWorkerItem(src);
      }
    };
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
  };

  await runWorkerPool(sources, concurrency, async (src) => {
    let ok = false;
    let result: TResult | null = null;
    try {
      const outcome = await searchOne(src, 'primary');
      ok = outcome.ok;
      result = outcome.result;
    } catch {
      ok = false;
      result = null;
    }
    if (signal?.aborted) return;
    completedCount += 1;
    if (ok) {
      succeededCount += 1;
    } else {
      primaryFailed.push(src);
    }
    onSourceResult?.({
      source: src,
      ok,
      result,
      completedCount,
      totalCount,
      failedCount: primaryFailed.length,
      phase: 'primary',
    });
  });

  if (signal?.aborted) {
    return {
      totalCount,
      completedCount,
      succeededCount,
      failedCount: primaryFailed.length,
      failedSources: primaryFailed,
      aborted: true,
    };
  }

  let finalFailed: TSource[] = primaryFailed;
  if (retryFailedOnce && primaryFailed.length > 0) {
    onRetryStart?.(primaryFailed.length);
    const retryRemaining = new Set(primaryFailed.map((s) => s.id));
    const retryPoolLimit = retryConcurrency ?? Math.min(4, Math.max(1, concurrency));
    await runWorkerPool(primaryFailed, retryPoolLimit, async (src) => {
      let ok = false;
      let result: TResult | null = null;
      try {
        const outcome = await searchOne(src, 'retry');
        ok = outcome.ok;
        result = outcome.result;
      } catch {
        ok = false;
        result = null;
      }
      if (signal?.aborted) return;
      if (ok) {
        succeededCount += 1;
        retryRemaining.delete(src.id);
      }
      onSourceResult?.({
        source: src,
        ok,
        result,
        completedCount,
        totalCount,
        failedCount: retryRemaining.size,
        phase: 'retry',
      });
    });
    finalFailed = primaryFailed.filter((s) => retryRemaining.has(s.id));
  }

  return {
    totalCount,
    completedCount,
    succeededCount,
    failedCount: finalFailed.length,
    failedSources: finalFailed,
    aborted: Boolean(signal?.aborted),
  };
}
