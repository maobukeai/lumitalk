import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { credentialStorageNotice } from '../src/platform/credentialStorage';
import {
  buildLocalProxyUrl,
  DESKTOP_MEDIA_ORIGIN,
  DESKTOP_PROXY_ORIGIN,
  getDesktopProxyBaseUrl,
  getLocalProxyOrigin,
  invokeDesktop,
  isLocalProxyEndpointUrl,
  isTauriDesktop,
  toDesktopMediaUrl,
} from '../src/platform/desktopRuntime';
import { tryLoadNativeFqapi } from '../src/platform/nativeFqapi.web';
import { getWebDevProxyOrigin } from '../src/infrastructure/video/macCmsClient';
import {
  buildLocalStreamProxyUrl,
  isLocalDevProxyWeb,
} from '../src/components/video/videoPlaybackTuning';
import { resolveComicImageUrlForWeb } from '../src/components/reader/comicManifest';
import {
  createWebDefaultSecretStore,
  TauriKeyringSecretStore,
} from '../src/infrastructure/storage/secretStore';

const originalWindow = (globalThis as { window?: unknown }).window;
const originalDev = (globalThis as { __DEV__?: boolean }).__DEV__;

function setMockWindow(win: unknown, devFlag?: boolean): void {
  Object.defineProperty(globalThis, 'window', {
    value: win,
    configurable: true,
    writable: true,
  });
  if (devFlag !== undefined) {
    Object.defineProperty(globalThis, '__DEV__', {
      value: devFlag,
      configurable: true,
      writable: true,
    });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(globalThis, 'window', {
    value: originalWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, '__DEV__', {
    value: originalDev,
    configurable: true,
    writable: true,
  });
});

describe('desktopRuntime & Tauri bridges', () => {
  it('returns false/null outside Tauri desktop environment', () => {
    setMockWindow(undefined, false);
    expect(isTauriDesktop()).toBe(false);
    expect(getDesktopProxyBaseUrl()).toBeNull();
    expect(getLocalProxyOrigin()).toBeNull();
    expect(buildLocalProxyUrl('https://example.com/a')).toBeNull();
    expect(tryLoadNativeFqapi()).toBeNull();
    expect(isLocalDevProxyWeb()).toBe(false);
    expect(getWebDevProxyOrigin()).toBeNull();
  });

  it('activates proxy, fqapi, media URL, and keyring store in Tauri even when __DEV__ is false', async () => {
    const mockInvoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'fqapi_init') return true;
      if (cmd === 'fqapi_dispatch_json') return '{"status":200,"body":"{}"}';
      if (cmd === 'fqapi_materialize_mp4') return 'C:\\Users\\test\\AppData\\Local\\LumiTalk\\cache\\fqapi_plain\\123456.mp4';
      if (cmd === 'fqapi_decrypt_huangguo_cover') return 'C:\\Users\\test\\AppData\\Local\\LumiTalk\\cache\\huangguo_covers\\abc.jpg';
      if (cmd === 'secret_get') return args?.endpointId === 'ep1' ? 'sk-demo' : null;
      if (cmd === 'secret_has') return args?.endpointId === 'ep1';
      return undefined;
    });

    setMockWindow(
      {
        __TAURI_INTERNALS__: { invoke: mockInvoke },
        location: { origin: 'http://tauri.localhost', hostname: 'tauri.localhost', protocol: 'http:' },
      },
      false
    );

    expect(isTauriDesktop()).toBe(true);
    expect(getDesktopProxyBaseUrl()).toBe(DESKTOP_PROXY_ORIGIN);
    expect(getLocalProxyOrigin()).toBe(DESKTOP_PROXY_ORIGIN);
    expect(getWebDevProxyOrigin()).toBe(DESKTOP_PROXY_ORIGIN);
    expect(isLocalDevProxyWeb()).toBe(true);

    const proxied = buildLocalProxyUrl('https://api.mangadex.org/manga', { redirect: 'error', rewrite: 'hls' });
    expect(proxied).toBe(
      `${DESKTOP_PROXY_ORIGIN}/__dev_opds_proxy?url=${encodeURIComponent('https://api.mangadex.org/manga')}&redirect=error&rewrite=hls`
    );
    expect(isLocalProxyEndpointUrl(proxied!)).toBe(true);
    expect(buildLocalStreamProxyUrl('https://cdn.example.com/a.m3u8', true)).toContain(DESKTOP_PROXY_ORIGIN);
    expect(resolveComicImageUrlForWeb('https://img.guazicdn.com/1.jpg')).toContain(DESKTOP_PROXY_ORIGIN);

    const native = tryLoadNativeFqapi();
    expect(native).not.toBeNull();
    expect(await native!.initEngine()).toBe(true);
    expect(await native!.dispatchJson('/api/v1/search', 'query=test')).toBe('{"status":200,"body":"{}"}');
    const mp4Url = await native!.resolveMp4FileUri('123456', '/src/123456.mp4');
    expect(mp4Url.startsWith(`${DESKTOP_MEDIA_ORIGIN}/file?path=`)).toBe(true);

    expect(toDesktopMediaUrl('https://example.com/a.jpg')).toBe('https://example.com/a.jpg');
    expect(await invokeDesktop<boolean>('fqapi_init')).toBe(true);

    const secretStore = createWebDefaultSecretStore();
    expect(secretStore).toBeInstanceOf(TauriKeyringSecretStore);
    expect(credentialStorageNotice(secretStore).label).toBe('Windows 凭据管理器');
    expect(credentialStorageNotice(secretStore).description).toContain('关闭窗口后仍会保留');
    expect(await secretStore.getApiKey('ep1')).toBe('sk-demo');
    expect(await secretStore.hasApiKey('ep1')).toBe(true);
    await secretStore.setApiKey('ep1', 'sk-new');
    expect(mockInvoke).toHaveBeenCalledWith('secret_set', { endpointId: 'ep1', apiKey: 'sk-new' });
  });

  it('describes the actual browser backend, including restricted storage', () => {
    setMockWindow({});
    vi.stubGlobal('location', { hostname: 'localhost' });
    vi.stubGlobal('localStorage', {});
    vi.stubGlobal('sessionStorage', {});
    expect(credentialStorageNotice(createWebDefaultSecretStore()).description).toContain('localStorage');
    vi.stubGlobal('location', { hostname: 'example.org' });
    expect(credentialStorageNotice(createWebDefaultSecretStore()).description).toContain('sessionStorage');
    vi.stubGlobal('sessionStorage', undefined);
    expect(credentialStorageNotice(createWebDefaultSecretStore()).label).toBe('临时内存');
  });

  it('prevents Tauri CSP nonce injection from disabling react-native-web runtime styles', () => {
    const confPath = resolve(process.cwd(), 'desktop/src-tauri/tauri.conf.json');
    const conf = JSON.parse(readFileSync(confPath, 'utf8')) as {
      app?: {
        security?: {
          csp?: Record<string, string> | string | null;
          dangerousDisableAssetCspModification?: boolean | string[];
        };
      };
    };
    const security = conf.app?.security;
    if (security?.csp) {
      const disabled = security.dangerousDisableAssetCspModification;
      const skipsStyleSrc =
        disabled === true || (Array.isArray(disabled) && disabled.includes('style-src'));
      expect(skipsStyleSrc).toBe(true);
      if (typeof security.csp === 'object') {
        expect(security.csp['style-src']).toContain("'unsafe-inline'");
      }
    }
  });
});
