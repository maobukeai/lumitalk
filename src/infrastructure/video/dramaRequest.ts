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
  if (!key || options?.signal || options?.fetchImpl) return request();
  const existing = pending.get(key);
  if (existing) return existing;

  const task = request();
  pending.set(key, task);
  try {
    return await task;
  } finally {
    if (pending.get(key) === task) pending.delete(key);
  }
}
