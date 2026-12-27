import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { expo } from '../../app.json';
import { LAUNCH_MARK_SIZE } from '../../src/components/launch/launchTiming';

const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url));
const text = (path: string) => read(path).toString('utf8').replaceAll('\r\n', '\n');

describe('晴语品牌资源', () => {
  const adaptive = expo.android.adaptiveIcon;
  const [, splash] = expo.plugins.find(p => Array.isArray(p) && p[0] === 'expo-splash-screen') as
    [string, { backgroundColor: string; imageWidth: number; image: string }];

  it('在网页首屏、系统启动图和动画之间保持相同底色和图形比例', () => {
    const html = text('public/index.html');
    expect(text('public/qingyu.svg')).toBe(text('assets/brand/mark.svg'));
    expect(html).toMatch(/rel="apple-touch-icon"[^>]+href="\/apple-touch-icon\.png"/);
    expect(html).toContain(splash.backgroundColor.toLowerCase());
    expect(text('src/components/launch/AppLaunch.tsx')).toContain(splash.backgroundColor);
    expect(adaptive.backgroundColor).toBe(splash.backgroundColor);
    expect(LAUNCH_MARK_SIZE).toBeCloseTo(splash.imageWidth * 3.35 / 4);
    expect(html).toContain(LAUNCH_MARK_SIZE + 'px');
  });

  it('每个开屏图层都使用当前矢量稿的路径和渐变', () => {
    const mark = text('assets/brand/mark.svg');
    const layers = text('src/components/launch/markLayers.generated.tsx');
    const attributes = (source: string) =>
      Array.from(source.matchAll(/\b(?:d|fill|stop-color|stopColor)="([^"]+)"/g), match => match[1]);
    expect(attributes(layers)).toEqual(attributes(mark));
  });

  it.each([
    [adaptive.backgroundImage, 1024, 1024, 2],
    [splash.image, 768, 768, 6],
    ['public/apple-touch-icon.png', 180, 180, 2],
    ['assets/brand/signature.png', 384, 384, 6],
    ['assets/brand/play.png', 512, 512, 6],
    ['assets/brand/feature.zh-CN.png', 1024, 500, 2],
    ['desktop/src-tauri/icons/32x32.png', 32, 32, 6],
    ['desktop/src-tauri/icons/128x128.png', 128, 128, 6],
    ['desktop/src-tauri/icons/icon.png', 512, 512, 6],
  ] as const)('%s 保留平台要求的尺寸和透明通道设置', (file, width, height, colorType) => {
    const bytes = read(file);
    expect(bytes.toString('ascii', 1, 4)).toBe('PNG');
    expect(bytes.readUInt32BE(16)).toBe(width);
    expect(bytes.readUInt32BE(20)).toBe(height);
    expect(bytes[25]).toBe(colorType); // PNG 色彩类型 2 为 RGB，6 为 RGBA。
  });

  it('Windows 安装包图标包含高分屏和任务栏所需的尺寸', () => {
    const ico = read('desktop/src-tauri/icons/icon.ico');
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256);
    expect(sizes).toEqual([16, 24, 32, 48, 64, 128, 256]);
    for (const size of [32, 128]) {
      const entry = 6 + sizes.indexOf(size) * 16;
      const length = ico.readUInt32LE(entry + 8);
      const offset = ico.readUInt32LE(entry + 12);
      const png = read(`desktop/src-tauri/icons/${size}x${size}.png`);
      expect(ico.subarray(offset, offset + length).equals(png)).toBe(true);
    }
  });
});
