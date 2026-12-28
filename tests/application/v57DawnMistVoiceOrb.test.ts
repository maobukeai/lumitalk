import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

// Mock React Native & SVG shells so VoiceOrb pure palettes and motion profiles run in Node Vitest
vi.mock('react-native', () => ({
  Animated: {
    Value: class {},
    View: 'Animated.View',
    loop: vi.fn(),
    sequence: vi.fn(),
    timing: vi.fn(),
    spring: vi.fn(),
    multiply: vi.fn(),
  },
  Easing: {
    linear: (v: number) => v,
    sin: (v: number) => v,
    quad: (v: number) => v,
    inOut: (fn: (v: number) => number) => fn,
    out: (fn: (v: number) => number) => fn,
  },
  Platform: { OS: 'web' },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T): T => s,
    absoluteFill: {},
  },
  Text: 'Text',
  View: 'View',
}));

vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Circle: 'Circle',
  Defs: 'Defs',
  Ellipse: 'Ellipse',
  Line: 'Line',
  LinearGradient: 'LinearGradient',
  Path: 'Path',
  RadialGradient: 'RadialGradient',
  Stop: 'Stop',
}));

vi.mock('../../src/components/Icons', () => ({
  CheckIcon: 'CheckIcon',
  MicIcon: 'MicIcon',
  MicOffIcon: 'MicOffIcon',
}));

vi.mock('../../src/components/ScreenShell', () => ({
  useReduceMotion: (explicit?: boolean) => Boolean(explicit),
}));

import {
  VOICE_ORB_PALETTES,
  resolveVoiceOrbMotionProfile,
  resolveVoiceOrbVisualMode,
  type VoiceOrbVisualMode,
} from '../../src/components/VoiceOrb';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

describe('v5.7 Page 1 — 1A 朝霞书语 (Dawn Mist) VoiceOrb 色板与动效回归', () => {
  it('1. 朝霞四态（idle / listening / connecting / thinking / speaking）球心全部采用暖亮朝霞色系，杜绝绿压橙发褐混色', () => {
    const sunriseModes: VoiceOrbVisualMode[] = [
      'idle',
      'listening',
      'connecting',
      'thinking',
      'speaking',
    ];
    for (const mode of sunriseModes) {
      const p = VOICE_ORB_PALETTES[mode];
      for (const hex of [p.coreTop, p.coreMid, p.coreBottom]) {
        const [r, g, b] = hexToRgb(hex);
        expect(r, `${mode} ${hex} red channel should lead warm sunrise palette`).toBeGreaterThanOrEqual(g);
        expect(g, `${mode} ${hex} green channel should stay above blue`).toBeGreaterThanOrEqual(b);
      }
    }
  });

  it('2. 四大核心状态拥有可区分的底色、状态文案与无障碍标签，且双波纹环配色各异', () => {
    const coreModes: VoiceOrbVisualMode[] = [
      'idle',
      'listening',
      'thinking',
      'speaking',
    ];
    expect(new Set(coreModes.map((m) => VOICE_ORB_PALETTES[m].coreBottom)).size).toBe(4);
    expect(new Set(coreModes.map((m) => VOICE_ORB_PALETTES[m].defaultStatusLabel)).size).toBe(4);
    expect(new Set(coreModes.map((m) => VOICE_ORB_PALETTES[m].accessibilityLabel)).size).toBe(4);
    expect(VOICE_ORB_PALETTES.thinking.coreBottom).not.toBe(
      VOICE_ORB_PALETTES.connecting.coreBottom,
    );
    expect(VOICE_ORB_PALETTES.thinking.ripplePrimary).not.toBe(
      VOICE_ORB_PALETTES.thinking.rippleSecondary,
    );
    expect(VOICE_ORB_PALETTES.speaking.ripplePrimary).not.toBe(
      VOICE_ORB_PALETTES.speaking.rippleSecondary,
    );
  });

  it('3. reduceMotion 开启时全部动效冻结并启用静态视觉角标，paused 始终优先于其他状态', () => {
    expect(resolveVoiceOrbVisualMode('speaking', true)).toBe('paused');
    expect(resolveVoiceOrbVisualMode('recording', false)).toBe('listening');

    const modes: VoiceOrbVisualMode[] = [
      'idle',
      'listening',
      'connecting',
      'thinking',
      'speaking',
      'paused',
      'muted',
      'reviewed',
    ];
    for (const mode of modes) {
      expect(resolveVoiceOrbMotionProfile(mode, true)).toEqual({
        mode,
        animateBreath: false,
        animateWaves: false,
        animateRipple: false,
        animateOrbit: false,
        animateThinkingDots: false,
        audioReactive: false,
        breathDurationMs: 0,
        showStaticReducedBadge: true,
      });
    }
  });

  it('4. Web 搜索框聚焦时外层胶囊仅微调边框，内层 input 禁用浏览器默认方框 outline', () => {
    const themeSrc = fs.readFileSync(
      path.resolve(__dirname, '../../src/components/useAppTheme.ts'),
      'utf8'
    );
    expect(themeSrc).toContain('[data-search-shell] :is(input, textarea)');
    expect(themeSrc).toContain('outline: none !important;');

    const storeSrc = fs.readFileSync(
      path.resolve(__dirname, '../../app/(tabs)/store.tsx'),
      'utf8'
    );
    expect(storeSrc).toContain('dataSet: { searchShell:');
  });
});
