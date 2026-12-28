import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({
  AccessibilityInfo: {},
  ActivityIndicator: 'ActivityIndicator',
  Animated: {
    Value: class {},
    View: 'Animated.View',
    Text: 'Animated.Text',
  },
  Easing: {},
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Modal: 'Modal',
  Platform: { OS: 'web', select: (obj: Record<string, unknown>) => obj.web ?? obj.default },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: {
    create: <T,>(styles: T): T => styles,
    flatten: (s: unknown) => s,
    absoluteFill: {},
  },
  Text: 'Text',
  View: 'View',
  useWindowDimensions: () => ({ width: 1280, height: 860, scale: 1, fontScale: 1 }),
}));

vi.mock('react-native-safe-area-context', async () => {
  const React = await import('react');
  return {
    SafeAreaInsetsContext: React.createContext(null),
    SafeAreaView: 'SafeAreaView',
  };
});

vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Path: 'Path',
}));

vi.mock('../../src/components/useAppTheme', () => ({
  useAppTheme: () => ({ palette: {}, isDark: false }),
}));

vi.mock('../../src/components/FrostedGlassBackdrop', () => ({
  FrostedGlassBackdrop: () => null,
}));

vi.mock('../../src/components/Icons', () => ({
  BackIcon: () => null,
}));

vi.mock('../../src/platform/desktopRuntime', () => ({
  isTauriDesktop: () => false,
}));

import {
  OPPO_FIND_X9_SPEC,
  resolveFramedWebMobileScale,
  resolveFramedWebMobileSpecFromSearch,
} from '../../src/components/ScreenShell';

describe('OPPO Find X9 framed mobile preview spec', () => {
  it('maps ?preview=oppox9 to real ColorOS sw360dp logical size (360x791) and Android safeInsets', () => {
    const spec = resolveFramedWebMobileSpecFromSearch('?preview=oppox9');
    expect(spec).not.toBeNull();
    expect(spec?.enabled).toBe(true);
    expect(spec?.id).toBe('oppox9');
    expect(spec?.width).toBe(360);
    expect(spec?.height).toBe(791);
    expect(spec?.cutout).toBe('punch_hole');
    // 1256x2760 机身真实长宽比 2.1975，误差控制在 0.005 以内
    expect(Math.abs(spec!.height / spec!.width - 2760 / 1256)).toBeLessThan(0.005);
    // 触发 compact 断点（<= 375dp）并注入真机顶部状态栏与底部手势条安全区
    expect(spec!.width).toBeLessThanOrEqual(375);
    expect(spec!.safeInsets).toEqual({ top: 42, right: 0, bottom: 18, left: 0 });
  });

  it('supports alias ?preview=phone&device=findx9 and custom w/h overrides', () => {
    const alias = resolveFramedWebMobileSpecFromSearch('?preview=phone&device=findx9');
    expect(alias?.id).toBe('oppox9');
    expect(alias?.width).toBe(360);
    expect(alias?.height).toBe(791);

    const custom = resolveFramedWebMobileSpecFromSearch('?preview=oppox9&w=384&h=844');
    expect(custom?.id).toBe('oppox9');
    expect(custom?.width).toBe(384);
    expect(custom?.height).toBe(844);
  });

  it('disables framed preview cleanly with ?preview=off', () => {
    const off = resolveFramedWebMobileSpecFromSearch('?preview=off');
    expect(off?.enabled).toBe(false);
    expect(resolveFramedWebMobileSpecFromSearch('')).toBeNull();
  });

  it('scales OPPO Find X9 proportionally with vertical clearance for bottom spec badge', () => {
    // 1280x860 窗口中 outerH = 791 + 14 = 805，预留 64px 留白后缩放约 98.9%，底部不裁切
    const scale860 = resolveFramedWebMobileScale(1280, 860, OPPO_FIND_X9_SPEC);
    expect(scale860).toBeGreaterThan(0.98);
    expect(scale860).toBeLessThan(1);
    const renderedH = (OPPO_FIND_X9_SPEC.height + OPPO_FIND_X9_SPEC.bezelPad * 2) * scale860;
    expect(860 - renderedH).toBeGreaterThanOrEqual(63);

    // 1280x960 及以上窗口保持 1:1 原始清晰度
    expect(resolveFramedWebMobileScale(1280, 960, OPPO_FIND_X9_SPEC)).toBe(1);
  });

  it('keeps WebViewportFrame depth invariant around appContent so orientation resize across 460px never unmounts video', () => {
    const rootLayoutPath = path.resolve(__dirname, '../../app/_layout.tsx');
    const rootLayoutSource = fs.readFileSync(rootLayoutPath, 'utf8');
    expect(rootLayoutSource).toContain('<WebViewportFrame');
    expect(rootLayoutSource).not.toContain('{useFramedWebMobile && framedSafeFrame ?');

    const sheetPath = path.resolve(__dirname, '../../src/components/video/VideoDetailSheet.tsx');
    const sheetSource = fs.readFileSync(sheetPath, 'utf8');
    expect(sheetSource).toMatch(/testID=\{testID\}\s+collapsable=\{false\}/);
    expect(sheetSource).toMatch(/key="video-primary-column"\s+collapsable=\{false\}/);
  });
});
