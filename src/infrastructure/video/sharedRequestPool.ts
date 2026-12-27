type Flight<T> = {
  controller: AbortController;
  result: Promise<T>;
  consumers: number;
};

function cancelled(): Error {
  const error = new Error('请求已取消');
  error.name = 'AbortError';
  return error;
}

/** 只合并正在执行的相同请求。每个调用方可以独立取消，最后一个离开时释放底层网络。 */
export class SharedRequestPool<T> {
  private readonly pending = new Map<string, Flight<T>>();

  has(key: string): boolean {
    return this.pending.has(key);
  }

  run(key: string, signal: AbortSignal | undefined, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (signal?.aborted) return Promise.reject(cancelled());
    let flight = this.pending.get(key);
    if (!flight) {
      const controller = new AbortController();
      let result: Promise<T>;
      try {
        result = start(controller.signal);
      } catch (error) {
        return Promise.reject(error);
      }
      flight = { controller, result, consumers: 0 };
      this.pending.set(key, flight);
      const clear = () => {
        if (this.pending.get(key) === flight) this.pending.delete(key);
      };
      void result.then(clear, clear);
    }
    const active = flight;
    active.consumers++;
    if (!signal) return active.result;

    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (--active.consumers === 0 && this.pending.get(key) === active) {
          this.pending.delete(key);
          active.controller.abort();
        }
        reject(cancelled());
      };
      // 传输层可能在同步准备请求时就收到一次切源或页面关闭。
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
      active.result.then(
        (value) => {
          signal.removeEventListener('abort', abort);
          resolve(value);
        },
        (error) => {
          signal.removeEventListener('abort', abort);
          reject(error);
        }
      );
    });
  }
}
