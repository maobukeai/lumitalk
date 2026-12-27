import { describe, expect, it } from 'vitest';
import {
  hexToRgbaSafe,
  mixHexColor,
  resolveVoiceWaveBars,
  resolveVoiceWaveCadence,
  resolveVoiceWaveGeometry,
} from '../../src/components/livingVoiceWaveLogic';

describe('livingVoiceWaveLogic 活体声纹图标纯函数逻辑', () => {
  it('按音色性格精准匹配温暖 / 清亮 / 松弛 / 灵动四种呼吸节律', () => {
    expect(resolveVoiceWaveCadence('Sulafat')).toBe('warm');
    expect(resolveVoiceWaveCadence('marin')).toBe('warm');
    expect(resolveVoiceWaveCadence('Zephyr')).toBe('bright');
    expect(resolveVoiceWaveCadence('shimmer')).toBe('bright');
    expect(resolveVoiceWaveCadence('Enceladus')).toBe('calm');
    expect(resolveVoiceWaveCadence('Orus')).toBe('calm');
    expect(resolveVoiceWaveCadence('Leda')).toBe('lively');
    expect(resolveVoiceWaveCadence('Puck')).toBe('lively');
    expect(resolveVoiceWaveCadence(undefined)).toBe('warm');
  });

  it('为所有规格输出固定零抖动尺寸与 5 根雕塑感非等宽声纹柱', () => {
    const heroGeom = resolveVoiceWaveGeometry('hero');
    const pillGeom = resolveVoiceWaveGeometry('pill');
    expect(heroGeom.boxWidth).toBeGreaterThan(pillGeom.boxWidth);
    expect(heroGeom.boxHeight).toBeGreaterThan(pillGeom.boxHeight);

    const ambientBars = resolveVoiceWaveBars({
      voiceId: 'Sulafat',
      size: 'hero',
      mode: 'ambient',
    });
    expect(ambientBars).toHaveLength(5);
    // 中心柱最宽最亮，外侧最柔和
    expect(ambientBars[2]?.isCore).toBe(true);
    expect(ambientBars[2]!.widthPx).toBeGreaterThan(ambientBars[0]!.widthPx);
    expect(ambientBars[2]!.opacity).toBe(1);
    expect(ambientBars[0]!.opacity).toBeLessThan(ambientBars[1]!.opacity);
    // 左到右波浪式错峰延迟严格递增
    for (let i = 1; i < ambientBars.length; i += 1) {
      expect(ambientBars[i]!.delayMs).toBeGreaterThan(ambientBars[i - 1]!.delayMs);
    }
    // 所有柱高严格落在容器范围之内
    for (const bar of ambientBars) {
      expect(bar.heightPx).toBeGreaterThanOrEqual(heroGeom.minBarHeight);
      expect(bar.heightPx).toBeLessThanOrEqual(heroGeom.maxBarHeight);
    }
  });

  it('播放态（playing）比常驻呼吸态（ambient）更敏捷且振幅更大', () => {
    const ambient = resolveVoiceWaveBars({ voiceId: 'Sulafat', size: 'pill', mode: 'ambient' });
    const playing = resolveVoiceWaveBars({ voiceId: 'Sulafat', size: 'pill', mode: 'playing' });
    expect(playing[2]!.durationMs).toBeLessThan(ambient[2]!.durationMs);
    expect(playing[2]!.maxScaleY - playing[2]!.minScaleY).toBeGreaterThan(
      ambient[2]!.maxScaleY - ambient[2]!.minScaleY
    );
  });

  it('颜色工具安全处理标准与异常 hex 值', () => {
    expect(hexToRgbaSafe('#D96D3B', 0.25)).toBe('rgba(217, 109, 59, 0.25)');
    expect(hexToRgbaSafe('#fff', 0.5)).toBe('rgba(255, 255, 255, 0.5)');
    expect(hexToRgbaSafe('invalid', 0.3)).toBe('rgba(217, 109, 59, 0.3)');
    expect(mixHexColor('#000000', '#ffffff', 0.5)).toBe('#808080');
  });
});
