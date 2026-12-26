export function checkDramaAbort(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error('Aborted');
  error.name = 'AbortError';
  throw error;
}

// 已完成的结果可共享，但可取消的预取不能控制另一个播放请求的生命周期。
export async function runDramaRequest<T>(
  pending: Map<string, Promise<T>>,
  key: string | null,
  options: {
    signal?: AbortSignal;
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  } | undefined,
  request: () => Promise<T>,
): Promise<T> {
  checkDramaAbort(options?.signal);
  if (!key || options?.fetchImpl) return request();
  const existing = pending.get(key);
  const signal = options?.signal;
  if (existing) {
    if (!signal) return existing;
    // 共享不会被上一个页面取消的分集请求。单个订阅者离开时只结束自己的等待。
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        const error = new Error('Aborted');
        error.name = 'AbortError';
        reject(error);
      };
      signal.addEventListener('abort', abort, { once: true });
      const clean = () => signal.removeEventListener('abort', abort);
      existing.then(resolve, reject).then(clean, clean);
    });
  }
  if (signal) return request();

  const task = request();
  pending.set(key, task);
  try {
    return await task;
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}
