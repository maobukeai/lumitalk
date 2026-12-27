import { isTauriDesktop } from '../../platform/desktopRuntime';

let registration: Promise<ServiceWorkerRegistration> | undefined;

/** 只在用户主动保存内容时给浏览器正式构建安装离线入口。原生和桌面已有本地包。 */
export function prepareBrowserShell() {
  if (typeof document === 'undefined' || isTauriDesktop() ||
      !document.querySelector('meta[name="qingyu-offline-app"]')) return;
  if (registration) return;
  try {
    if (navigator.serviceWorker) {
      registration = navigator.serviceWorker.register('/qingyu-offline.js', { scope: '/' });
      void registration.catch(() => { registration = undefined; });
    }
  } catch {
    // 浏览器可能禁用服务工作线程。用户仍可在已打开的页面中使用本机内容。
  }
}
