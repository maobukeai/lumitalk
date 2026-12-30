import { isTauriDesktop } from '../../platform/desktopRuntime';

type ShellState = 'idle' | 'preparing' | 'ready' | 'failed' | 'unavailable';
let state: ShellState = 'idle';
const listeners = new Set<() => void>();

export const browserShellState = () => state;
export function subscribeBrowserShell(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(next: ShellState) {
  state = next;
  listeners.forEach(listener => listener());
}

/** 只在用户主动保存内容时给浏览器正式构建安装离线入口。原生和桌面已有本地包。 */
export function prepareBrowserShell() {
  if (typeof document === 'undefined' || isTauriDesktop() ||
      !document.querySelector('meta[name="qingyu-offline-app"]')) return;
  if (state === 'preparing' || state === 'ready') return;
  let workers: ServiceWorkerContainer;
  try {
    workers = navigator.serviceWorker;
  } catch {
    publish('unavailable');
    return;
  }
  if (!workers) {
    publish('unavailable');
    return;
  }

  // 断网刷新后页面可能已由本应用的离线脚本接管。此时再次注册可能长时间没有回调。
  const controlled = () => workers.controller?.state === 'activated' &&
    workers.controller.scriptURL.endsWith('/qingyu-offline.js');
  if (controlled()) {
    publish('ready');
    if (navigator.onLine === false) return;
  } else {
    publish('preparing');
  }
  // register 成功时静态资源可能仍在缓存，只有安装并激活后才能承诺断网重开。
  let worker: ServiceWorker | null = null;
  let finished = false;
  const finish = (ready: boolean) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    worker?.removeEventListener('statechange', check);
    publish(ready || controlled() ? 'ready' : 'failed');
  };
  const check = () => {
    if (worker?.state === 'activated') finish(true);
    else if (!worker || worker.state === 'redundant') finish(false);
  };
  const timer = setTimeout(() => finish(false), 45000);
  try {
    void workers.register('/qingyu-offline.js', { scope: '/' }).then(registration => {
      if (finished) return;
      worker = registration.active ?? registration.installing ?? registration.waiting;
      worker?.addEventListener('statechange', check);
      check();
    }).catch(() => finish(false));
  } catch {
    finish(false);
  }
}
