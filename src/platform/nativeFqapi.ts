/**
 * 原生平台嵌入式红果/番茄短剧引擎与黄果封面 AES 解密桥接（Android）。
 * Web 端由同目录 `nativeFqapi.web.ts` 恒返回 null，继续走 Metro 开发代理 `/__fqapi`。
 */

export interface NativeFqapiModuleLike {
  isAvailable(): boolean;
  initEngine(): Promise<boolean>;
  dispatchJson(path: string, query: string): Promise<string>;
  resolveMp4FileUri(itemId: string, srcPath: string): Promise<string>;
  decryptHuangguoCover(coverUrl: string): Promise<string>;
}

let cachedModule: NativeFqapiModuleLike | null | undefined;

export function tryLoadNativeFqapi(): NativeFqapiModuleLike | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const expoModules = require('expo-modules-core') as {
        requireOptionalNativeModule?: <T>(name: string) => T | null;
      };
      const mod = expoModules?.requireOptionalNativeModule?.<NativeFqapiModuleLike>('QingyuFqapi') ?? null;
      if (
        mod &&
        typeof mod.isAvailable === 'function' &&
        typeof mod.dispatchJson === 'function' &&
        typeof mod.resolveMp4FileUri === 'function' &&
        mod.isAvailable()
      ) {
        cachedModule = mod;
        return mod;
      }
    }
  } catch {
    // 测试环境、Expo Go 或未内置该原生库的安装包安全降级
  }
  cachedModule = null;
  return null;
}

export function resetNativeFqapiCacheForTest(): void {
  cachedModule = undefined;
}
