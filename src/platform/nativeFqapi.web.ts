/**
 * Web / Tauri 桌面端桥接模块：
 * - Tauri 2.0 桌面壳内：直接调用 Rust 主进程内嵌的 `fqapi_core` 命令（零 HTTP 端口、零额外进程），
 *   并将本地解密缓存路径转为 `http://qingyu-media.localhost/file?...` 零拷贝流地址；
 * - 普通浏览器本地预览：继续返回 `null`，由 `metro.config.js` 的 `/__fqapi` 代理转发。
 */

import {
  invokeDesktop,
  isTauriDesktop,
  toDesktopMediaUrl,
} from './desktopRuntime';

export interface NativeFqapiModuleLike {
  isAvailable(): boolean;
  initEngine(): Promise<boolean>;
  dispatchJson(path: string, query: string): Promise<string>;
  resolveMp4FileUri(itemId: string, srcPath: string): Promise<string>;
  decryptHuangguoCover(coverUrl: string): Promise<string>;
}

const tauriFqapiBridge: NativeFqapiModuleLike = {
  isAvailable: () => true,
  initEngine: () => invokeDesktop<boolean>('fqapi_init'),
  dispatchJson: (path, query) =>
    invokeDesktop<string>('fqapi_dispatch_json', { path, query }),
  resolveMp4FileUri: async (itemId, srcPath) => {
    const absPath = await invokeDesktop<string>('fqapi_materialize_mp4', {
      itemId,
      srcPath,
    });
    return toDesktopMediaUrl(absPath);
  },
  decryptHuangguoCover: async (coverUrl) => {
    const absPath = await invokeDesktop<string>('fqapi_decrypt_huangguo_cover', {
      coverUrl,
    });
    return toDesktopMediaUrl(absPath);
  },
};

export function tryLoadNativeFqapi(): NativeFqapiModuleLike | null {
  return isTauriDesktop() ? tauriFqapiBridge : null;
}

export function resetNativeFqapiCacheForTest(): void {}
