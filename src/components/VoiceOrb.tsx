import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import { DEFAULT_VOICE_ORB_STYLE, type UiPreset, type VoiceOrbStyle } from '../domain/types';
import { CheckIcon, MicOffIcon } from './Icons';
import { useReduceMotion } from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import OrbArtwork from './voiceOrb/OrbArtwork';
import { StyleAccents } from './voiceOrb/StyleAccents';
import { normalizeOrbLevel } from './voiceOrb/motion';

export type VoiceOrbState =
  | 'active'
  | 'muted'
  | 'reviewed'
  | 'listening'
  | 'recording'
  | 'idle'
  | 'connecting'
  | 'thinking'
  | 'speaking'
  | 'paused';

export type VoiceOrbVisualMode =
  | 'idle'
  | 'listening'
  | 'connecting'
  | 'thinking'
  | 'speaking'
  | 'paused'
  | 'muted'
  | 'reviewed';

export interface VoiceOrbMotionProfile {
  readonly mode: VoiceOrbVisualMode;
  readonly animateBreath: boolean;
  readonly animateWaves: boolean;
  readonly animateRipple: boolean;
  readonly animateOrbit: boolean;
  readonly animateThinkingDots: boolean;
  readonly audioReactive: boolean;
  readonly breathDurationMs: number;
  readonly showStaticReducedBadge: boolean;
}

export interface VoiceOrbProps {
  orbStyle?: VoiceOrbStyle;
  preset?: UiPreset;
  idleGlyph?: React.ReactNode;
  /**
   * 声环状态：
   * - 向后兼容：active / muted / reviewed
   * - 核心四态：idle（呼吸待机）、listening / recording（收音波纹）、thinking（翻书思考）、speaking（教练回答）
   * - 辅助状态：connecting（连接中）、paused（已暂停）
   */
  state: VoiceOrbState;
  /** 语音球基准尺寸（默认 152） */
  diameter?: number;
  /** 可选音量强度（0..1，向后兼容旧属性名） */
  level?: number;
  /** 麦克风或扬声器音量（0..1），未传时由预览节奏驱动 */
  audioLevel?: number;
  /** 暂停态：全部动效静止、显示暂停图标与明确视觉状态 */
  paused?: boolean;
  /** 降低动效模式（向后兼容旧属性名） */
  reducedMotion?: boolean;
  /** 减少动态效果开关（默认自动监听系统设置，显式传入可覆盖） */
  reduceMotion?: boolean;
  /** 可选状态文案（严格位于球体下方显示，永不遮挡球体） */
  statusLabel?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function resolveVoiceOrbVisualMode(
  state: VoiceOrbState,
  paused?: boolean,
): VoiceOrbVisualMode {
  if (paused || state === 'paused') {
    return 'paused';
  }
  if (state === 'reviewed') {
    return 'reviewed';
  }
  if (state === 'muted') {
    return 'muted';
  }
  if (state === 'idle') {
    return 'idle';
  }
  if (state === 'connecting') {
    return 'connecting';
  }
  if (state === 'thinking') {
    return 'thinking';
  }
  if (state === 'speaking') {
    return 'speaking';
  }
  return 'listening';
}

/** 根据视觉模式与减动效开关计算动画策略（纯函数，便于单测验证） */
export function resolveVoiceOrbMotionProfile(
  mode: VoiceOrbVisualMode,
  reduceMotion: boolean,
): VoiceOrbMotionProfile {
  if (reduceMotion) {
    return {
      mode,
      animateBreath: false,
      animateWaves: false,
      animateRipple: false,
      animateOrbit: false,
      animateThinkingDots: false,
      audioReactive: false,
      breathDurationMs: 0,
      showStaticReducedBadge: true,
    };
  }

  switch (mode) {
    case 'idle':
      return {
        mode,
        animateBreath: true,
        animateWaves: false,
        animateRipple: false,
        animateOrbit: false,
        animateThinkingDots: false,
        audioReactive: false,
        breathDurationMs: 2800,
        showStaticReducedBadge: false,
      };
    case 'listening':
      return {
        mode,
        animateBreath: true,
        animateWaves: true,
        animateRipple: true,
        animateOrbit: true,
        animateThinkingDots: false,
        audioReactive: true,
        breathDurationMs: 1200,
        showStaticReducedBadge: false,
      };
    case 'connecting':
      return {
        mode,
        animateBreath: true,
        animateWaves: false,
        animateRipple: false,
        animateOrbit: false,
        animateThinkingDots: false,
        audioReactive: false,
        breathDurationMs: 2100,
        showStaticReducedBadge: false,
      };
    case 'thinking':
      return {
        mode,
        animateBreath: true,
        animateWaves: false,
        animateRipple: true,
        animateOrbit: true,
        animateThinkingDots: true,
        audioReactive: false,
        breathDurationMs: 1650,
        showStaticReducedBadge: false,
      };
    case 'speaking':
      return {
        mode,
        animateBreath: true,
        animateWaves: true,
        animateRipple: true,
        animateOrbit: true,
        animateThinkingDots: false,
        audioReactive: false,
        breathDurationMs: 1500,
        showStaticReducedBadge: false,
      };
    case 'paused':
    case 'muted':
    case 'reviewed':
    default:
      return {
        mode,
        animateBreath: false,
        animateWaves: false,
        animateRipple: false,
        animateOrbit: false,
        animateThinkingDots: false,
        audioReactive: false,
        breathDurationMs: 0,
        showStaticReducedBadge: false,
      };
  }
}

function PauseGlyph({
  size,
  color = '#FFFFFF',
}: {
  size: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1="8.5"
        y1="6"
        x2="8.5"
        y2="18"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
      <Line
        x1="15.5"
        y1="6"
        x2="15.5"
        y2="18"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export interface OrbPalette {
  readonly haloStart: string;
  readonly haloMid: string;
  readonly haloEnd: string;
  readonly haloStartOpacity: number;
  readonly haloMidOpacity: number;
  readonly outerFill: string;
  readonly outerStroke: string;
  readonly innerFill: string;
  readonly innerStroke: string;
  readonly coreTop: string;
  readonly coreMid: string;
  readonly coreBottom: string;
  readonly coreRingBorder: string;
  readonly ripplePrimary: string;
  readonly rippleSecondary: string;
  readonly shadowColor: string;
  readonly sideBarColor: string;
  readonly sideBarAltColor: string;
  readonly badgeBg: string;
  readonly badgeBorder: string;
  readonly badgeText: string;
  readonly defaultStatusLabel: string;
  readonly accessibilityLabel: string;
}

/** 1A 朝霞书语 · 纯净暖朝霞色板（杜绝绿压橙导致的泥褐混色） */
export const VOICE_ORB_PALETTES: Record<VoiceOrbVisualMode, OrbPalette> = {
  idle: {
    haloStart: '#FFA46E',
    haloMid: '#FFBE9E',
    haloEnd: '#FFD7A8',
    haloStartOpacity: 0.30,
    haloMidOpacity: 0.14,
    outerFill: 'rgba(255, 190, 158, 0.08)',
    outerStroke: 'rgba(242, 122, 63, 0.16)',
    innerFill: 'rgba(255, 249, 242, 0.28)',
    innerStroke: 'rgba(255, 255, 255, 0.72)',
    coreTop: '#FFF9F2',
    coreMid: '#FFB07C',
    coreBottom: '#FF8E6D',
    coreRingBorder: 'rgba(242, 122, 63, 0.34)',
    ripplePrimary: 'rgba(255, 138, 91, 0.36)',
    rippleSecondary: 'rgba(255, 190, 158, 0.28)',
    shadowColor: '#F27A3F',
    sideBarColor: '#FFBA8E',
    sideBarAltColor: '#FFD1B0',
    badgeBg: '#FAF1E5',
    badgeBorder: 'rgba(242, 122, 63, 0.26)',
    badgeText: '#8E4720',
    defaultStatusLabel: '待机呼吸',
    accessibilityLabel: '等待开始语音练习',
  },
  listening: {
    haloStart: '#FF9A5C',
    haloMid: '#FFBC90',
    haloEnd: '#FFE0BD',
    haloStartOpacity: 0.38,
    haloMidOpacity: 0.18,
    outerFill: 'rgba(255, 154, 92, 0.10)',
    outerStroke: 'rgba(238, 107, 56, 0.28)',
    innerFill: 'rgba(255, 247, 234, 0.30)',
    innerStroke: 'rgba(255, 255, 255, 0.80)',
    coreTop: '#FFF7EA',
    coreMid: '#FF9A5C',
    coreBottom: '#EE6B38',
    coreRingBorder: 'rgba(238, 107, 56, 0.50)',
    ripplePrimary: 'rgba(255, 138, 91, 0.46)',
    rippleSecondary: 'rgba(255, 180, 128, 0.36)',
    shadowColor: '#EE6B38',
    sideBarColor: '#EE7842',
    sideBarAltColor: '#FFA46E',
    badgeBg: '#FFF1E4',
    badgeBorder: 'rgba(238, 107, 56, 0.32)',
    badgeText: '#B84408',
    defaultStatusLabel: '正在收音',
    accessibilityLabel: '正在听你说话',
  },
  connecting: {
    haloStart: '#FFBA86',
    haloMid: '#FFD4B3',
    haloEnd: '#FFECDA',
    haloStartOpacity: 0.30,
    haloMidOpacity: 0.14,
    outerFill: 'rgba(255, 186, 134, 0.08)',
    outerStroke: 'rgba(243, 150, 96, 0.22)',
    innerFill: 'rgba(255, 248, 238, 0.30)',
    innerStroke: 'rgba(255, 255, 255, 0.76)',
    coreTop: '#FFF8EE',
    coreMid: '#FFBA86',
    coreBottom: '#F39660',
    coreRingBorder: 'rgba(243, 150, 96, 0.36)',
    ripplePrimary: 'rgba(243, 150, 96, 0.36)',
    rippleSecondary: 'rgba(255, 212, 179, 0.28)',
    shadowColor: '#E8854B',
    sideBarColor: '#F3AE82',
    sideBarAltColor: '#FFD1B2',
    badgeBg: '#FFF2E6',
    badgeBorder: 'rgba(243, 150, 96, 0.30)',
    badgeText: '#A84E1B',
    defaultStatusLabel: '正在连接',
    accessibilityLabel: '正在连接语音通道',
  },
  thinking: {
    // 纯净琥珀晨光球体 + 细巧松木青轨道指示，球体内部绝不混入深绿以免发灰发褐
    haloStart: '#F8C984',
    haloMid: '#FFE0B5',
    haloEnd: '#EBF5F0',
    haloStartOpacity: 0.32,
    haloMidOpacity: 0.16,
    outerFill: 'rgba(25, 94, 71, 0.05)',
    outerStroke: 'rgba(25, 94, 71, 0.24)',
    innerFill: 'rgba(255, 251, 242, 0.32)',
    innerStroke: 'rgba(242, 159, 88, 0.42)',
    coreTop: '#FFFBF2',
    coreMid: '#F8C984',
    coreBottom: '#E5A258',
    coreRingBorder: 'rgba(229, 162, 88, 0.50)',
    ripplePrimary: 'rgba(25, 94, 71, 0.42)',
    rippleSecondary: 'rgba(242, 159, 88, 0.46)',
    shadowColor: '#D99346',
    sideBarColor: '#195E47',
    sideBarAltColor: '#E5A258',
    badgeBg: '#EBF5F0',
    badgeBorder: 'rgba(25, 94, 71, 0.30)',
    badgeText: '#195E47',
    defaultStatusLabel: '翻书思考中',
    accessibilityLabel: '晴语正在翻书思考',
  },
  speaking: {
    // 柔暖蜜桃朝霞球体 + 外圈温润暖橙与松木青交替波纹
    haloStart: '#FFA972',
    haloMid: '#FFD0B0',
    haloEnd: '#EAF5F0',
    haloStartOpacity: 0.34,
    haloMidOpacity: 0.16,
    outerFill: 'rgba(255, 169, 114, 0.08)',
    outerStroke: 'rgba(46, 134, 106, 0.26)',
    innerFill: 'rgba(255, 248, 240, 0.32)',
    innerStroke: 'rgba(255, 255, 255, 0.80)',
    coreTop: '#FFF8F0',
    coreMid: '#FFA972',
    coreBottom: '#F2845C',
    coreRingBorder: 'rgba(242, 132, 92, 0.46)',
    ripplePrimary: 'rgba(242, 132, 92, 0.48)',
    rippleSecondary: 'rgba(46, 134, 106, 0.40)',
    shadowColor: '#DF784A',
    sideBarColor: '#F2845C',
    sideBarAltColor: '#3B8B6F',
    badgeBg: '#F4F7F2',
    badgeBorder: 'rgba(25, 94, 71, 0.28)',
    badgeText: '#195E47',
    defaultStatusLabel: '教练回应中',
    accessibilityLabel: '晴语正在回应你',
  },
  paused: {
    haloStart: '#D8CCBD',
    haloMid: '#E6DDD2',
    haloEnd: '#F2ECE4',
    haloStartOpacity: 0.24,
    haloMidOpacity: 0.10,
    outerFill: 'rgba(208, 195, 180, 0.10)',
    outerStroke: 'rgba(184, 173, 160, 0.28)',
    innerFill: 'rgba(239, 231, 220, 0.34)',
    innerStroke: 'rgba(255, 255, 255, 0.72)',
    coreTop: '#EFE7DC',
    coreMid: '#D0C3B4',
    coreBottom: '#B8ADA0',
    coreRingBorder: 'rgba(164, 152, 138, 0.40)',
    ripplePrimary: 'rgba(184, 173, 160, 0.28)',
    rippleSecondary: 'rgba(208, 195, 180, 0.20)',
    shadowColor: '#9C9082',
    sideBarColor: '#C9BEB0',
    sideBarAltColor: '#DBD2C7',
    badgeBg: '#F3ECE1',
    badgeBorder: 'rgba(164, 152, 138, 0.30)',
    badgeText: '#6B5D51',
    defaultStatusLabel: '已暂停',
    accessibilityLabel: '语音练习已暂停',
  },
  muted: {
    haloStart: '#CFC9C2',
    haloMid: '#DFDAD4',
    haloEnd: '#EEEBE7',
    haloStartOpacity: 0.22,
    haloMidOpacity: 0.10,
    outerFill: 'rgba(190, 184, 176, 0.10)',
    outerStroke: 'rgba(164, 157, 149, 0.28)',
    innerFill: 'rgba(228, 223, 217, 0.30)',
    innerStroke: 'rgba(255, 255, 255, 0.74)',
    coreTop: '#E4DFD9',
    coreMid: '#BEB8B0',
    coreBottom: '#A49D95',
    coreRingBorder: 'rgba(150, 144, 136, 0.38)',
    ripplePrimary: 'rgba(164, 157, 149, 0.24)',
    rippleSecondary: 'rgba(190, 184, 176, 0.18)',
    shadowColor: '#8A837A',
    sideBarColor: '#BEB8B0',
    sideBarAltColor: '#CFCAC3',
    badgeBg: '#F0ECE6',
    badgeBorder: 'rgba(150, 144, 136, 0.30)',
    badgeText: '#6E665E',
    defaultStatusLabel: '已静音',
    accessibilityLabel: '语音练习已静音',
  },
  reviewed: {
    haloStart: '#8ACBB3',
    haloMid: '#C5E6D8',
    haloEnd: '#EAF6F1',
    haloStartOpacity: 0.30,
    haloMidOpacity: 0.14,
    outerFill: 'rgba(59, 139, 111, 0.08)',
    outerStroke: 'rgba(59, 139, 111, 0.26)',
    innerFill: 'rgba(232, 245, 239, 0.36)',
    innerStroke: 'rgba(255, 255, 255, 0.80)',
    coreTop: '#C5E6D8',
    coreMid: '#5AA98C',
    coreBottom: '#3B8B6F',
    coreRingBorder: 'rgba(59, 139, 111, 0.44)',
    ripplePrimary: 'rgba(59, 139, 111, 0.32)',
    rippleSecondary: 'rgba(138, 203, 179, 0.24)',
    shadowColor: '#2E725A',
    sideBarColor: '#76B79F',
    sideBarAltColor: '#9FD0BD',
    badgeBg: '#EDF5EF',
    badgeBorder: 'rgba(59, 139, 111, 0.30)',
    badgeText: '#195E47',
    defaultStatusLabel: '已完成复盘',
    accessibilityLabel: '语音练习已完成',
  },
};

export function VoiceOrb({
  state,
  orbStyle = DEFAULT_VOICE_ORB_STYLE,
  preset,
  idleGlyph,
  diameter = 152,
  level,
  audioLevel,
  paused,
  reducedMotion,
  reduceMotion,
  statusLabel,
  style,
  accessibilityLabel,
}: VoiceOrbProps): React.JSX.Element {
  const mode = resolveVoiceOrbVisualMode(state, paused);
  const { preset: activePreset } = useAppTheme();
  const reduced = useReduceMotion(reduceMotion ?? reducedMotion);
  const motion = resolveVoiceOrbMotionProfile(mode, reduced);
  const palette = VOICE_ORB_PALETTES[mode];
  const label = statusLabel ?? (motion.showStaticReducedBadge ? palette.defaultStatusLabel : undefined);
  const badge = mode === 'muted' || mode === 'paused' || mode === 'reviewed';
  const customGlyph = mode === 'idle' && idleGlyph != null;
  const iconSize = Math.max(14, Math.round(diameter * 0.19));
  const badgeSize = Math.round(iconSize * 1.44);
  const dim = mode === 'paused' || mode === 'muted';

  return (
    <View
      style={[styles.root, style]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? palette.accessibilityLabel}
    >
      <View
        pointerEvents="none"
        style={[styles.stage, { width: Math.round(diameter * 1.41), height: Math.round(diameter * 1.34) }]}
      >
        {mode === 'idle' && !customGlyph && diameter >= 84 && orbStyle !== 'sunny' && (
          <StyleAccents preset={preset ?? activePreset} />
        )}
        <View style={[styles.artwork, dim && styles.dim]}>
          <OrbArtwork
            orbStyle={orbStyle}
            preset={preset ?? activePreset}
            mode={mode}
            diameter={diameter}
            audioLevel={normalizeOrbLevel(audioLevel ?? level)}
            animated={motion.animateBreath}
            hideGlyph={badge || customGlyph}
          />
        </View>
        {customGlyph && <View style={styles.overlay}>{idleGlyph}</View>}
        {badge && (
          <View style={[styles.overlay, {
            width: badgeSize,
            height: badgeSize,
            borderRadius: badgeSize / 2,
            backgroundColor: mode === 'reviewed' ? '#14634F' : '#64594F',
            // A corner badge keeps the character's face unobstructed.
            transform: orbStyle === 'sunny'
              ? [{ translateX: diameter * 0.32 }, { translateY: diameter * 0.25 }]
              : undefined,
          }]}>
            {mode === 'reviewed' ? (
              <CheckIcon size={iconSize} color="#FFFFFF" strokeWidth={2.3} />
            ) : mode === 'paused' ? (
              <PauseGlyph size={iconSize} />
            ) : (
              <MicOffIcon size={iconSize} color="#FFFFFF" strokeWidth={1.8} />
            )}
          </View>
        )}
      </View>
      {label ? (
        <View style={[styles.statusPill, {
          backgroundColor: palette.badgeBg, borderColor: palette.badgeBorder, borderWidth: reduced ? 1 : 0.75,
        }]}>
          <View style={[styles.statusDot, { backgroundColor: palette.coreBottom }]} />
          <Text style={[styles.statusText, { color: palette.badgeText }]}>{label}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center' },
  stage: { alignItems: 'center', justifyContent: 'center', overflow: 'visible' },
  artwork: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.5 },
  overlay: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  statusPill: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: 999,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
  },
});
