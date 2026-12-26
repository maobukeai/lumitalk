import { Platform } from 'react-native';
import { loadLivePcm } from './livePcm';
import {
  computeSoftwareDimmerOpacity,
  MAX_WINDOW_BRIGHTNESS,
  MIN_WINDOW_BRIGHTNESS,
  shouldApplySoftwareBrightnessDimmer,
} from '../components/video/videoGestureEngine';

export {
  computeSoftwareDimmerOpacity,
  MAX_WINDOW_BRIGHTNESS,
  MIN_WINDOW_BRIGHTNESS,
  shouldApplySoftwareBrightnessDimmer,
};

/**
 * 同步探测当前原生壳是否具备窗口硬件亮度调节能力，用于初始化状态并避免首次拖动闪现软件暗幕。
 */
export function hasNativeWindowBrightnessSupport(): boolean {
  if (Platform.OS === 'web') return false;
  const mod = loadLivePcm();
  return Boolean(mod?.setWindowBrightness);
}

/**
 * 读取当前播放窗口亮度（0.08..1.0）。
 * - Android / iOS 真机：通过原生 QingyuVoice 模块读取当前窗口/屏幕亮度（零额外敏感权限）；
 * - Web / 无原生模块环境：返回 1.0（配合软暗幕调光层实现平滑亮度调节）。
 */
export async function getPlayerWindowBrightness(): Promise<number> {
  if (Platform.OS === 'web') return 1;
  const mod = loadLivePcm();
  if (!mod?.getWindowBrightness) return 0.72;
  try {
    const val = await mod.getWindowBrightness();
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return Math.max(MIN_WINDOW_BRIGHTNESS, Math.min(MAX_WINDOW_BRIGHTNESS, val));
    }
  } catch {
    // ignore native read failure
  }
  return 0.72;
}

/**
 * 设置当前播放窗口独立亮度（0.08..1.0），不修改系统全局设置，无需 WRITE_SETTINGS 权限。
 * 返回 true 表示已通过原生窗口硬件调节，false 表示应由页面柔光暗幕层接管。
 */
export async function setPlayerWindowBrightness(level: number): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const mod = loadLivePcm();
  if (!mod?.setWindowBrightness) return false;
  const clamped = Math.max(MIN_WINDOW_BRIGHTNESS, Math.min(MAX_WINDOW_BRIGHTNESS, level));
  try {
    return Boolean(await mod.setWindowBrightness(clamped));
  } catch {
    return false;
  }
}

/**
 * 退出视频播放页时恢复系统默认亮度策略（Android 写回 BRIGHTNESS_OVERRIDE_NONE；iOS 恢复进入前亮度）。
 */
export async function resetPlayerWindowBrightness(): Promise<void> {
  if (Platform.OS === 'web') return;
  const mod = loadLivePcm();
  if (!mod?.resetWindowBrightness) return;
  try {
    await mod.resetWindowBrightness();
  } catch {
    // ignore native reset failure
  }
}
