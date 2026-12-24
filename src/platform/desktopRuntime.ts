/**
 * Tauri 2.0 桌面端运行态探测与 IPC/自定义协议桥接。
 *
 * - 浏览器 / Expo Go / Android / iOS 环境下 `isTauriDesktop()` 恒返回 `false`，零副作用；
 * - Tauri Windows WebView2 中，自定义协议通过 `http://<scheme>.localhost` 暴露，
 *   天然避开非标准 scheme 在 `fetch` / `<img>` / `<video>` / HLS.js 下的 CORS 限制。
 */

export const DESKTOP_PROXY_ORIGIN = 'http://qingyu-proxy.localhost';
export const DESKTOP_MEDIA_ORIGIN = 'http://qingyu-media.localhost';

interface TauriInternalsLike {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: (
    callback: (response: unknown) => void,
    once?: boolean
  ) => number;
  unregisterCallback?: (id: number) => void;
}

interface GlobalWithTauriLike {
  window?: {
    __TAURI_INTERNALS__?: TauriInternalsLike;
    location?: {
      origin?: string;
      hostname?: string;
      protocol?: string;
    };
  };
}

function getGlobalWindow(): GlobalWithTauriLike['window'] {
  return (globalThis as GlobalWithTauriLike).window;
}

/** 当前是否运行在 Tauri 2.0 桌面壳内。 */
export function isTauriDesktop(): boolean {
  const win = getGlobalWindow();
  return Boolean(win && typeof win.__TAURI_INTERNALS__?.invoke === 'function');
}

/** Tauri 桌面端本地跨域代理基址；非桌面环境返回 `null`。 */
export function getDesktopProxyBaseUrl(): string | null {
  return isTauriDesktop() ? DESKTOP_PROXY_ORIGIN : null;
}

/**
 * 统一的本地代理 origin 解析：
 * - Tauri 桌面端（开发与生产包均生效）→ `http://qingyu-proxy.localhost`
 * - 开发态本地浏览器（`__DEV__` 且 localhost/127.0.0.1/[::1]）→ `window.location.origin`
 * - 其他环境（生产网页 / 原生 App / Node 单测）→ `null`
 */
export function getLocalProxyOrigin(options?: { strictDev?: boolean }): string | null {
  if (isTauriDesktop()) return DESKTOP_PROXY_ORIGIN;
  if (options?.strictDev) {
    if (typeof __DEV__ === 'undefined' || !__DEV__) return null;
    if (typeof document === 'undefined') return null;
  } else if (typeof __DEV__ === 'boolean' && !__DEV__) {
    return null;
  }
  const loc = getGlobalWindow()?.location;
  if (!loc?.origin) return null;
  let host = loc.hostname?.toLowerCase() ?? '';
  if (!host) {
    try {
      host = new URL(loc.origin).hostname.toLowerCase();
    } catch {
      return null;
    }
  }
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return loc.origin;
  }
  return null;
}

/** 构造经本地代理转发的完整 URL（含桌面端 `qingyu-proxy.localhost` 与开发态 `/__dev_opds_proxy`）。 */
export function buildLocalProxyUrl(
  targetUrl: string,
  options?: { redirect?: 'error'; rewrite?: 'hls'; strictDev?: boolean }
): string | null {
  const origin = getLocalProxyOrigin({ strictDev: options?.strictDev });
  if (!origin) return null;
  const params: string[] = [`url=${encodeURIComponent(targetUrl)}`];
  if (options?.redirect === 'error') params.push('redirect=error');
  if (options?.rewrite === 'hls') params.push('rewrite=hls');
  return `${origin}/__dev_opds_proxy?${params.join('&')}`;
}

/** 判断 URL 是否已指向本机或 Tauri 桌面代理端点。 */
export function isLocalProxyEndpointUrl(rawUrl: string): boolean {
  return /^https?:\/\/(?:(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?|qingyu-proxy\.localhost)\/__dev_opds_proxy/i.test(
    rawUrl
  );
}

/** 调用 Tauri 后端 Rust command。 */
export async function invokeDesktop<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const invoke = getGlobalWindow()?.__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== 'function') {
    throw new Error(`当前不是 Tauri 桌面环境，无法调用 ${cmd}`);
  }
  return invoke<T>(cmd, args);
}

/** 订阅 Tauri 2.0 后端事件（零额外 npm 依赖；非桌面环境安全返回空卸载函数）。 */
export async function listenDesktopEvent<T>(
  event: string,
  handler: (payload: T) => void
): Promise<() => void> {
  const internals = getGlobalWindow()?.__TAURI_INTERNALS__;
  if (
    !internals ||
    typeof internals.invoke !== 'function' ||
    typeof internals.transformCallback !== 'function'
  ) {
    return () => {};
  }
  const callbackId = internals.transformCallback((rawEvent: unknown) => {
    const payload =
      rawEvent && typeof rawEvent === 'object' && 'payload' in rawEvent
        ? (rawEvent as { payload: T }).payload
        : (rawEvent as T);
    handler(payload);
  });
  let unlistenId: number | null = null;
  try {
    unlistenId = await internals.invoke<number>('plugin:event|listen', {
      event,
      target: { kind: 'Any' },
      handler: callbackId,
    });
  } catch {
    internals.unregisterCallback?.(callbackId);
    return () => {};
  }
  return () => {
    if (unlistenId !== null) {
      void internals
        .invoke?.('plugin:event|unlisten', { event, eventId: unlistenId })
        .catch(() => {});
      unlistenId = null;
    }
    internals.unregisterCallback?.(callbackId);
  };
}

/**
 * 将本地受控缓存目录中的绝对路径映射为零拷贝流地址（支持 HTTP Range 206）。
 * 若传入已是 `http://`、`https://`、`data:`、`blob:` 或 `file://` 则原样返回。
 */
export function toDesktopMediaUrl(pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  if (
    !trimmed ||
    /^(?:https?:|data:|blob:|file:)/i.test(trimmed)
  ) {
    return trimmed;
  }
  return `${DESKTOP_MEDIA_ORIGIN}/file?path=${encodeURIComponent(trimmed)}`;
}
