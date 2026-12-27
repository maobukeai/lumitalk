import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { UI_PRESETS, UI_THEMES } from '../../src/domain/types';
import { getAppPalette, dawnPalette, obsidianPalette } from '../../src/theme/tokens';
import { iconFor, presets } from '../../src/theme/presets';
import { orbInk } from '../../src/components/voiceOrb/orbPalette';

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const n = parseInt(hex.slice(i, i + 2), 16) / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('风格与图标', () => {
  it.each(UI_PRESETS)('%s 浅深两种模式可以复用，文字和按钮保持可读', key => {
    expect(iconFor(key, 'auto')).toBe(key);
    expect(iconFor(key, 'iris')).toBe('iris');
    for (const mode of UI_THEMES) {
      const p = getAppPalette(mode, key);
      expect(getAppPalette(mode, key)).toBe(p);
      expect(p.preset).toBe(key);
      expect(p.isDark).toBe(mode === 'obsidian');
      expect(contrast('#FFFFFF', p.primarySolid)).toBeGreaterThanOrEqual(4.5);
      for (const fg of [p.ink, p.muted, p.pine, p.navInactive]) {
        for (const bg of [p.canvas, p.surface]) {
          expect(contrast(fg, bg), [mode, fg, bg].join(' ')).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });

  it('保留原配色、透明度和独立的图标选择', () => {
    expect(getAppPalette('dawn', 'classic')).toBe(dawnPalette);
    expect(getAppPalette('obsidian', 'classic')).toBe(obsidianPalette);
    expect(orbInk('classic', '#6cccb9')).toBe('#6cccb9');
    expect(orbInk('iris', '#6cccb91f')).toMatch(/^#[0-9a-f]{6}1f$/i);
    expect(new Set(UI_PRESETS.map(key => presets[key].name)).size).toBe(UI_PRESETS.length);
    expect(new Set(UI_PRESETS.map(key => presets[key].iconName)).size).toBe(UI_PRESETS.length);
  });

  it.each(UI_PRESETS.filter(k => k !== 'iris'))('为 %s 打包完整的应用内、Web 和原生资源', key => {
    const bytes = (file: string) => readFileSync(new URL('../../' + file, import.meta.url));
    const base = 'assets/brand/presets/' + key;
    for (const [file, size] of [
      [base + '/icon.png', 1024], [base + '/adaptive.png', 432],
      [base + '/signature.png', 384], ['public/styles/' + key + '.png', 180],
      [base + '/monochrome.png', 432], [base + '/splash.png', 1152], [base + '/background.png', 432],
    ] as const) {
      const image = bytes(file);
      expect(image.readUInt32BE(16)).toBe(size);
      expect(image.readUInt32BE(20)).toBe(size);
      if (size === 1024) expect(image[25]).toBe(2);
    }
    expect(bytes('public/styles/' + key + '.svg').toString()).toContain('<svg');
  });

  it('所有预设、明暗与自定义图标的首帧都和保存的配置一致', () => {
    const bootCode = new Script(readFileSync(new URL('../../public/appearance.js', import.meta.url), 'utf8'));
    const plugin = createRequire(import.meta.url)('../../scripts/with-appearance-icons.cjs');
    const androidXml: string = plugin.androidLaunchThemes();
    const combinations = UI_PRESETS.length ** 2 * UI_THEMES.length;
    expect(androidXml.match(/<style name=/g)).toHaveLength(combinations);
    for (const uiPreset of UI_PRESETS) for (const uiTheme of UI_THEMES) {
      const expected = uiPreset === 'iris' && uiTheme === 'dawn' ? '#F7F5FF' : getAppPalette(uiTheme, uiPreset).canvas;
      for (const uiIcon of [...UI_PRESETS, 'auto'] as const) {
        const image = { src: '/qingyu.svg?v=iris' };
        const boot = { style: { backgroundColor: '' }, querySelector: (s: string) => s === 'img' ? image : { style: {} } };
        bootCode.runInNewContext({
          localStorage: { getItem: () => JSON.stringify({ uiPreset, uiTheme, uiIcon }) },
          document: {
            getElementById: () => boot, head: { querySelector: () => null },
            documentElement: { style: { setProperty: () => {} } },
          },
        });
        const icon = iconFor(uiPreset, uiIcon);
        expect(image.src).toBe(icon === 'iris' ? '/qingyu.svg?v=iris' : '/styles/' + icon + '.svg');
        expect(boot.style.backgroundColor).toBe(expected);
        const theme = androidXml.split('name="QyLaunch_' + uiPreset + '_' + uiTheme + '_' + icon + '"')[1]?.split('</style>')[0];
        expect(theme).toContain(expected);
        expect(theme).toContain('@drawable/' + (icon === 'iris' ? 'splashscreen_logo' : 'qy_' + icon + '_splash'));
      }
    }
  });

  it('Android 重复执行预构建仍只有一个默认桌面入口，保留原有深链', () => {
    const { configureAliases } = createRequire(import.meta.url)('../../scripts/with-appearance-icons.cjs');
    const deepLink = { action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }] };
    const launcher = {
      action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
      category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
    };
    const main = { $: { 'android:name': '.MainActivity' }, 'intent-filter': [deepLink, launcher] };
    const application = {
      $: { 'android:name': '.MainApplication' }, activity: [main],
      'activity-alias': [] as Array<{ $: Record<string, string> }>,
    };
    const manifest = { manifest: { application: [application] } };
    configureAliases(configureAliases(manifest));
    expect(main['intent-filter']).toEqual([deepLink]);
    const entries = application['activity-alias'].map(a => a.$);
    expect(entries.map(a => a['android:name'])).toEqual(
      UI_PRESETS.map(key => '.Launcher' + key.charAt(0).toUpperCase() + key.slice(1)));
    const router = 'com.lumitalk.appearance.LauncherActivity';
    expect(application.activity.map(a => a.$['android:name'])).toEqual(['.MainActivity', router]);
    expect(application.activity[1]?.$).toMatchObject({
      'android:exported': 'false',
      'android:relinquishTaskIdentity': 'true',
      'android:theme': '@style/Theme.App.SplashScreen',
    });
    expect(entries.every(a => a['android:targetActivity'] === router)).toBe(true);
    expect(entries.filter(a => a['android:enabled'] === 'true').map(a => a['android:name'])).toEqual(['.LauncherIris']);
  });
});
