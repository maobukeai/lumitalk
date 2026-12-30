import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

const origin = 'https://test.invalid';
const worker = readFileSync(new URL('../../scripts/offline-app-worker.js', import.meta.url), 'utf8');
const assets = ['/index.html', '/vendor/foliate-js/view.js', '/assets/mark.png', '/qingyu.svg'];
type RequestOptions = { mode?: string; method?: string; range?: string };

function fixture() {
  const fetch = vi.fn(async () => new Response('server'));
  const match = vi.fn(async (path: string) => new Response('cached:' + path));
  const listeners: Record<string, (event: unknown) => void> = {};
  runInNewContext(worker, {
    build: { version: 'fixture', assets }, URL, Response, fetch,
    caches: { open: async () => ({ match }) },
    self: {
      location: { origin },
      addEventListener: (name: string, listener: (event: unknown) => void) => { listeners[name] = listener; },
    },
  });
  const request = (path: string, options: RequestOptions = {}) => {
    let response: Promise<Response> | undefined;
    listeners.fetch!({
      request: {
        url: new URL(path, origin).href, mode: options.mode ?? 'cors', method: options.method ?? 'GET',
        headers: new Headers(options.range ? { Range: options.range } : {}),
      },
      respondWith: (pending: Promise<Response>) => { response = pending; },
    });
    return response;
  };
  return { request, fetch, match };
}

describe('Web offline app shell', () => {
  it('keeps successful online navigation and falls back to the shell only for offline or unavailable pages', async () => {
    const { request, fetch, match } = fixture();
    const navigate = (path: string) => request(path, { mode: 'navigate' })!;
    expect(await (await navigate('/book/test?at=1')).text()).toBe('server');
    fetch.mockResolvedValueOnce(new Response('', { status: 403 }));
    expect((await navigate('/knowledge')).status).toBe(403);
    expect(match).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(new Response('', { status: 503 }));
    expect(await (await navigate('/downloads')).text()).toBe('cached:/index.html');
    fetch.mockRejectedValue(new Error('offline'));
    for (const route of ['/knowledge?tab=shelf', '/book/test?at=1', '/knowledge/card', '/speak', '/quiz?kbId=test', '/quiz/']) {
      expect(await (await navigate(route)).text()).toBe('cached:/index.html');
    }
  });

  it('serves packaged reader modules even with a numeric version suffix', async () => {
    const { request, fetch } = fixture();
    for (const path of ['/vendor/foliate-js/view.js?v=51608', '/assets/mark.png', '/qingyu.svg?v=iris']) {
      expect(await (await request(path)!).text()).toEqual('cached:' + path.split('?')[0]);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('ignores unrelated paths, runtime responses, non-GET methods and ranged content', () => {
    const { request, match, fetch } = fixture();
    for (const path of ['/api/book', '/book/a/b', '/__dev_opds_proxy?url=test', 'https://media.invalid/assets/mark.png',
      '/vendor/foliate-js/other.js', '/vendor/foliate-js/view.js?v=1&extra=1', '/assets/mark.png?other=1']) {
      expect(request(path, { mode: 'navigate' })).toBeUndefined();
    }
    expect(request('/book/test')).toBeUndefined();
    expect(request('/assets/mark.png', { method: 'POST' })).toBeUndefined();
    expect(request('/assets/mark.png', { range: 'bytes=0-100' })).toBeUndefined();
    expect(match).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('browser shell installation', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('已由本应用控制的离线页面立即可用，不等待断网注册回调', async () => {
    const controller = {state:'activated', scriptURL:'https://local.test/qingyu-offline.js'};
    const register = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('document', {querySelector:() => ({})});
    vi.stubGlobal('navigator', {onLine:false, serviceWorker:{controller,register}});
    const { prepareBrowserShell, browserShellState } = await import('../../src/infrastructure/offline/browserShell');
    prepareBrowserShell();
    expect(browserShellState()).toBe('ready');
    expect(register).not.toHaveBeenCalled();
  });

  it('其他离线脚本不能替本应用报告安装成功', async () => {
    const controller = {state:'activated', scriptURL:'https://local.test/other.js'};
    vi.stubGlobal('document', {querySelector:() => ({})});
    vi.stubGlobal('navigator', {serviceWorker:{controller,register:vi.fn().mockRejectedValue(new Error('offline'))}});
    const { prepareBrowserShell, browserShellState } = await import('../../src/infrastructure/offline/browserShell');
    prepareBrowserShell();
    await Promise.resolve();
    await Promise.resolve();
    expect(browserShellState()).toBe('failed');
  });

  it('waits for activation, shares the current attempt and retries after an incomplete install', async () => {
    const worker = Object.assign(new EventTarget(), { state: 'installing' });
    const register = vi.fn(async () => ({ installing: worker }));
    vi.stubGlobal('document', { querySelector: () => ({}) });
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    const { prepareBrowserShell, browserShellState, subscribeBrowserShell } =
      await import('../../src/infrastructure/offline/browserShell');
    const updates: string[] = [];
    const unsubscribe = subscribeBrowserShell(() => updates.push(browserShellState()));
    prepareBrowserShell();
    prepareBrowserShell();
    await Promise.resolve();
    expect(register).toHaveBeenCalledOnce();
    expect(browserShellState()).toBe('preparing');
    worker.state = 'redundant';
    worker.dispatchEvent(new Event('statechange'));
    expect(browserShellState()).toBe('failed');
    worker.state = 'activated';
    prepareBrowserShell();
    await Promise.resolve();
    expect(browserShellState()).toBe('ready');
    prepareBrowserShell();
    expect(register).toHaveBeenCalledTimes(2);
    expect(updates).toEqual(['preparing', 'failed', 'preparing', 'ready']);
    unsubscribe();
  });

  it('does not start in development and reports missing browser support only in a production shell', async () => {
    const { prepareBrowserShell, browserShellState } = await import('../../src/infrastructure/offline/browserShell');
    vi.stubGlobal('document', { querySelector: () => null });
    vi.stubGlobal('navigator', {});
    prepareBrowserShell();
    expect(browserShellState()).toBe('idle');
    vi.stubGlobal('document', { querySelector: () => ({}) });
    prepareBrowserShell();
    expect(browserShellState()).toBe('unavailable');
  });

  it('lets a user retry a stalled install and ignores late completion of an older attempt', async () => {
    vi.useFakeTimers();
    const worker = Object.assign(new EventTarget(), { state: 'installing' });
    const register = vi.fn(async () => ({ installing: worker }));
    vi.stubGlobal('document', { querySelector: () => ({}) });
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    const { prepareBrowserShell, browserShellState } = await import('../../src/infrastructure/offline/browserShell');
    prepareBrowserShell();
    await vi.advanceTimersByTimeAsync(46000);
    expect(browserShellState()).toBe('failed');
    register.mockRejectedValueOnce(new Error('offline'));
    prepareBrowserShell();
    await vi.advanceTimersByTimeAsync(1);
    worker.state = 'activated';
    worker.dispatchEvent(new Event('statechange'));
    expect(browserShellState()).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
  });
});
