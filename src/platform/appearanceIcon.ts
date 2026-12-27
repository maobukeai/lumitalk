import { Platform } from 'react-native';
import type { UiPreset, UiThemeMode } from '../domain/types';
import { invokeDesktop, isTauriDesktop } from './desktopRuntime';

interface IconModule {
  setIconAsync(name: UiPreset): Promise<boolean>;
  setSplashAsync?(preset: UiPreset, mode: UiThemeMode, icon: UiPreset): Promise<boolean>;
}

// 预览页不会改变全局配色。只有配置确实更新后才为下次启动设置系统首帧。
export async function syncAndroidLaunch(preset: UiPreset, mode: UiThemeMode, icon: UiPreset) {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return;
  try {
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    await requireOptionalNativeModule<IconModule>('QingyuAppearance')?.setSplashAsync?.(preset, mode, icon);
  } catch {
    // 个别启动器不支持替换系统首帧，应用内开屏依旧使用已保存的搭配。
  }
}

export async function applyLauncherIcon(icon: UiPreset): Promise<'applied' | 'unsupported' | 'failed'> {
  if (Platform.OS === 'web') return 'applied';
  try {
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    const launcher = requireOptionalNativeModule<IconModule>('QingyuAppearance');
    if (!launcher) return 'unsupported';
    return await launcher.setIconAsync(icon) ? 'applied' : 'unsupported';
  } catch {
    return 'failed';
  }
}

// Tauri 的运行中窗口支持 RGBA 图标。安装程序和快捷方式继续使用打包时的默认图标。
async function setWindowIcon(url: string, signal: AbortSignal) {
  const image = new Image();
  image.src = url;
  await image.decode();
  if (signal.aborted) return;
  const canvas = document.createElement('canvas');
  const size = 64;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.beginPath();
  ctx.roundRect(2, 2, 60, 60, 14);
  ctx.clip();
  ctx.drawImage(image, 2, 2, 60, 60);
  const bytes = ctx.getImageData(0, 0, size, size).data;
  await invokeDesktop('plugin:window|set_icon', {
    value: { rgba: Array.from(bytes), width: size, height: size },
  });
}

export function syncWebIcon(icon: UiPreset) {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  const tile = icon === 'iris' ? '/apple-touch-icon.png' : `/styles/${icon}.png`;
  const mark = icon === 'iris' ? '/qingyu.svg?v=iris' : `/styles/${icon}.svg`;
  const head = document.head;
  const favicon = head.querySelector<HTMLLinkElement>('link[rel="icon"][type="image/svg+xml"]');
  if (favicon) {
    favicon.href = mark;
    // Expo 可能在模板末尾追加默认 ICO，保持当前矢量图标的优先级。
    head.appendChild(favicon);
  }
  const touch = head.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (touch) touch.href = tile;
  if (!isTauriDesktop()) return;
  const request = new AbortController();
  void setWindowIcon(tile, request.signal).catch(() => {});
  return () => request.abort();
}
