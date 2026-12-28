import { afterEach, describe, expect, it } from 'vitest';
import {
  AUTO_READ_MODE_OPTIONS,
  AUTO_READ_SPEED_MAX,
  AUTO_READ_SPEED_MIN,
  DEFAULT_AUTO_READ_SPEED,
  DEFAULT_READER_VISUAL_PREFS,
  PAGE_TURN_OPTIONS,
  READER_IMMERSIVE_WEB_TOP_PAD,
  clampAutoReadSpeed,
  computeAutoPageSeconds,
  computeAutoScrollPxPerSec,
  computeAutoSweepPxPerSec,
  loadReaderVisualPrefs,
  resolveReaderImmersiveStatusBar,
  saveReaderVisualPrefs,
} from '../../src/components/reader/readerVisualPrefs';
import {
  getReaderStatusBarState,
  resetReaderStatusBarState,
  setReaderStatusBarState,
} from '../../src/components/reader/readerStatusBarController';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

const origWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  if (origWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = origWindow;
  }
});

describe('reader page-turn & mainstream sweep auto-read prefs', () => {
  it('exposes expected default presets and monotonic speed curves', () => {
    expect(DEFAULT_READER_VISUAL_PREFS.pageTurnMode).toBe('slide');
    expect(DEFAULT_READER_VISUAL_PREFS.autoReadMode).toBe('sweep');
    expect(DEFAULT_READER_VISUAL_PREFS.autoReadSpeed).toBe(DEFAULT_AUTO_READ_SPEED);

    expect(PAGE_TURN_OPTIONS.map((o) => o.key)).toEqual(['slide', 'cover', 'curl', 'none']);
    expect(AUTO_READ_MODE_OPTIONS.map((o) => o.key)).toEqual(['sweep', 'paged']);

    expect(clampAutoReadSpeed(-5)).toBe(AUTO_READ_SPEED_MIN);
    expect(clampAutoReadSpeed(99)).toBe(AUTO_READ_SPEED_MAX);
    expect(clampAutoReadSpeed(Number.NaN)).toBe(DEFAULT_AUTO_READ_SPEED);

    // Higher speed => higher sweep/scroll px/s, fewer seconds per page
    expect(computeAutoSweepPxPerSec(1)).toBeLessThan(computeAutoSweepPxPerSec(8));
    expect(computeAutoSweepPxPerSec(8)).toBeLessThan(computeAutoSweepPxPerSec(20));
    expect(computeAutoScrollPxPerSec(1)).toBeLessThan(computeAutoScrollPxPerSec(20));
    expect(computeAutoPageSeconds(1)).toBeGreaterThan(computeAutoPageSeconds(8));
    expect(computeAutoPageSeconds(8)).toBeGreaterThan(computeAutoPageSeconds(20));
    expect(computeAutoPageSeconds(20)).toBeGreaterThanOrEqual(4);
  });

  it('persists and reloads valid page-turn and auto-read prefs', () => {
    (globalThis as { window?: unknown }).window = { localStorage: createMemoryStorage() };
    saveReaderVisualPrefs({
      ...DEFAULT_READER_VISUAL_PREFS,
      pageTurnMode: 'curl',
      autoReadMode: 'paged',
      autoReadSpeed: 14,
    });
    const loaded = loadReaderVisualPrefs();
    expect(loaded.pageTurnMode).toBe('curl');
    expect(loaded.autoReadMode).toBe('paged');
    expect(loaded.autoReadSpeed).toBe(14);
  });

  it('falls back safely on legacy or invalid stored values', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      'lumitalk.reader.visualPrefs.v1',
      JSON.stringify({
        dayPaperTheme: 'sepia',
        pageTurnMode: 'bogus',
        autoReadMode: 'unknown',
        autoReadSpeed: 999,
      }),
    );
    (globalThis as { window?: unknown }).window = { localStorage: storage };
    const loaded = loadReaderVisualPrefs();
    expect(loaded.dayPaperTheme).toBe('sepia');
    expect(loaded.pageTurnMode).toBe('slide');
    expect(loaded.autoReadMode).toBe('sweep');
    expect(loaded.autoReadSpeed).toBe(AUTO_READ_SPEED_MAX);
    expect(loaded.hideStatusBar).toBe(true);
  });

  it('defaults to immersive hidden status bar and persists user override', () => {
    expect(DEFAULT_READER_VISUAL_PREFS.hideStatusBar).toBe(true);
    (globalThis as { window?: unknown }).window = { localStorage: createMemoryStorage() };
    saveReaderVisualPrefs({
      ...DEFAULT_READER_VISUAL_PREFS,
      hideStatusBar: false,
    });
    expect(loadReaderVisualPrefs().hideStatusBar).toBe(false);
  });

  it('resolves immersive status bar policy cleanly across framed preview, native cutouts, and chrome toggle', () => {
    // 非阅读页与漫画页保持状态栏常驻
    expect(
      resolveReaderImmersiveStatusBar({
        onBookRoute: false,
        hideStatusBarPref: true,
        chromeVisible: false,
        systemSafeTop: 44,
        isFramedWebMobile: true,
      })
    ).toEqual({ hidden: false, contentTopInset: 44, chromeTopInset: 44 });

    expect(
      resolveReaderImmersiveStatusBar({
        onBookRoute: true,
        isComic: true,
        hideStatusBarPref: true,
        chromeVisible: false,
        systemSafeTop: 44,
        isFramedWebMobile: true,
      })
    ).toEqual({ hidden: false, contentTopInset: 44, chromeTopInset: 44 });

    // Web 手机预览壳：默认隐藏状态栏并释放顶距；点屏唤出菜单时恢复状态栏，但正文顶距纹丝不动（防跳动重排）
    const framedHidden = resolveReaderImmersiveStatusBar({
      onBookRoute: true,
      hideStatusBarPref: true,
      chromeVisible: false,
      systemSafeTop: 44,
      isFramedWebMobile: true,
    });
    const framedChromeOpen = resolveReaderImmersiveStatusBar({
      onBookRoute: true,
      hideStatusBarPref: true,
      chromeVisible: true,
      systemSafeTop: 44,
      isFramedWebMobile: true,
    });
    expect(framedHidden).toEqual({
      hidden: true,
      contentTopInset: READER_IMMERSIVE_WEB_TOP_PAD,
      chromeTopInset: 44,
    });
    expect(framedChromeOpen).toEqual({
      hidden: false,
      contentTopInset: READER_IMMERSIVE_WEB_TOP_PAD,
      chromeTopInset: 44,
    });

    // 关闭偏好时恢复常驻状态栏与完整顶距
    expect(
      resolveReaderImmersiveStatusBar({
        onBookRoute: true,
        hideStatusBarPref: false,
        chromeVisible: false,
        systemSafeTop: 44,
        isFramedWebMobile: true,
      })
    ).toEqual({ hidden: false, contentTopInset: 44, chromeTopInset: 44 });

    // 原生真机（iPhone 灵动岛 / Android 挖孔 / 无挖孔）：隐藏状态栏同时保留物理挖孔避让顶距
    expect(
      resolveReaderImmersiveStatusBar({
        onBookRoute: true,
        hideStatusBarPref: true,
        chromeVisible: false,
        systemSafeTop: 59,
        isFramedWebMobile: false,
        isNativeDevice: true,
      })
    ).toEqual({ hidden: true, contentTopInset: 53, chromeTopInset: 59 });

    expect(
      resolveReaderImmersiveStatusBar({
        onBookRoute: true,
        hideStatusBarPref: true,
        chromeVisible: false,
        systemSafeTop: 42,
        isFramedWebMobile: false,
        isNativeDevice: true,
      })
    ).toEqual({ hidden: true, contentTopInset: 36, chromeTopInset: 42 });

    expect(
      resolveReaderImmersiveStatusBar({
        onBookRoute: true,
        hideStatusBarPref: true,
        chromeVisible: false,
        systemSafeTop: 0,
        isFramedWebMobile: false,
        isNativeDevice: true,
      })
    ).toEqual({ hidden: true, contentTopInset: READER_IMMERSIVE_WEB_TOP_PAD, chromeTopInset: 0 });
  });

  it('tracks and resets reader status bar controller state cleanly', () => {
    resetReaderStatusBarState();
    expect(getReaderStatusBarState()).toEqual({ active: false, hidden: false, hidePref: true });

    setReaderStatusBarState({ active: true, hidden: true, hidePref: true });
    expect(getReaderStatusBarState()).toEqual({ active: true, hidden: true, hidePref: true });

    setReaderStatusBarState({ active: true, hidden: false, hidePref: true });
    expect(getReaderStatusBarState()).toEqual({ active: true, hidden: false, hidePref: true });

    resetReaderStatusBarState();
    expect(getReaderStatusBarState()).toEqual({ active: false, hidden: false, hidePref: true });
  });
});
