import React, { useEffect, useId, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  Line,
  RadialGradient,
  Stop,
} from 'react-native-svg';
import { CheckIcon, MicIcon, MicOffIcon } from './Icons';
import { useReduceMotion } from './ScreenShell';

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
  idleGlyph?: React.ReactNode;
  /**
   * 声环状态：
   * - 向后兼容：active / muted / reviewed
   * - 核心四态：idle（呼吸待机）、listening / recording（收音波纹）、thinking（翻书思考）、speaking（教练回答）
   * - 辅助状态：connecting（连接中）、paused（已暂停）
   */
  state: VoiceOrbState;
  /** 云雾朝霞球基准尺寸（默认 152） */
  diameter?: number;
  /** 可选音量强度（0..1，向后兼容旧属性名） */
  level?: number;
  /** 真实麦克风音量（0..1），收音态时波纹与声波点随音量平滑律动 */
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

// 1A 云雾朝霞球：球心 5 根柔白丝缎声纹条
const CENTER_WAVE_PEAKS = [16, 26, 36, 25, 15] as const;

const DAWN_ORB_WEB_STYLE_ID = 'lumitalk-dawn-orb-css';
const DAWN_ORB_WEB_KEYFRAMES = `
@keyframes dawnDriftA { from { transform: translate3d(0,0,0) scale(1); } to { transform: translate3d(24px,18px,0) scale(1.12); } }
@keyframes dawnDriftB { from { transform: translate3d(0,0,0) scale(1.05); } to { transform: translate3d(-26px,24px,0) scale(0.95); } }
@keyframes dawnDriftC { from { transform: translate3d(0,0,0) scale(1); } to { transform: translate3d(18px,-22px,0) scale(1.10); } }
@keyframes dawnDriftD { from { transform: translate3d(-10px,-8px,0) scale(0.95); } to { transform: translate3d(14px,12px,0) scale(1.08); } }
@keyframes dawnRippleExpand { 0% { transform: scale(1); opacity: 0.54; } 100% { transform: scale(1.56); opacity: 0; } }
@keyframes dawnRingSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
`;

function ensureWebDawnOrbStyles(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head) return;
  if (doc.getElementById(DAWN_ORB_WEB_STYLE_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = DAWN_ORB_WEB_STYLE_ID;
  styleEl.textContent = DAWN_ORB_WEB_KEYFRAMES;
  doc.head.appendChild(styleEl);
}

function springStep1A(
  value: number,
  velocity: number,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
): [number, number] {
  const nextVel =
    (velocity + (target - value) * stiffness * dt) * Math.exp(-damping * dt);
  return [value + nextVel * dt, nextVel];
}

function speechCadence1A(t: number): number {
  const burst = Math.pow(
    Math.max(0, Math.sin(t * 2.2) * 0.62 + Math.sin(t * 5.1 + 0.8) * 0.38),
    1.35,
  );
  const syl = 0.5 + 0.5 * Math.sin(t * 10.6 + Math.cos(t * 3.5) * 1.3);
  return 0.14 + burst * syl * 0.96;
}

interface CloudBlobTone {
  readonly inner: string;
  readonly mid: string;
  readonly opacity: number;
}

/** 将外部传入的 VoiceOrbState + paused 解析为清晰的内部视觉模式 */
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

function ConnectingGlyph({
  size,
  color = '#FFFFFF',
}: {
  size: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="6.5" cy="12" r="2" fill={color} opacity={0.68} />
      <Circle cx="12" cy="12" r="2.2" fill={color} />
      <Circle cx="17.5" cy="12" r="2" fill={color} opacity={0.68} />
    </Svg>
  );
}

function SpeakingGlyph({
  size,
  color = '#FFFFFF',
}: {
  size: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line
        x1="4.5"
        y1="10"
        x2="4.5"
        y2="14"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        opacity={0.82}
      />
      <Line
        x1="8.25"
        y1="7"
        x2="8.25"
        y2="17"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <Line
        x1="12"
        y1="4.5"
        x2="12"
        y2="19.5"
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap="round"
      />
      <Line
        x1="15.75"
        y1="7"
        x2="15.75"
        y2="17"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <Line
        x1="19.5"
        y1="10"
        x2="19.5"
        y2="14"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        opacity={0.82}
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

function resolveCloudBlobTones(
  mode: VoiceOrbVisualMode,
): readonly [CloudBlobTone, CloudBlobTone, CloudBlobTone, CloudBlobTone] {
  if (mode === 'paused') {
    return [
      { inner: '#FAF6F0', mid: '#EFE7DC', opacity: 0.88 },
      { inner: '#E2D7C9', mid: '#CFC2B2', opacity: 0.78 },
      { inner: '#C4B7A8', mid: '#B8ADA0', opacity: 0.72 },
      { inner: '#F7F3EE', mid: '#E3D9CD', opacity: 0.82 },
    ];
  }
  if (mode === 'muted') {
    return [
      { inner: '#F2EFEA', mid: '#E2DDD7', opacity: 0.84 },
      { inner: '#CFCAC3', mid: '#B8B2AA', opacity: 0.74 },
      { inner: '#ABA49C', mid: '#9C958D', opacity: 0.68 },
      { inner: '#ECE9E4', mid: '#D4CFC8', opacity: 0.80 },
    ];
  }
  if (mode === 'reviewed') {
    return [
      { inner: '#F2FBF7', mid: '#CBEADB', opacity: 0.86 },
      { inner: '#9FD8C1', mid: '#64B395', opacity: 0.80 },
      { inner: '#4A997C', mid: '#3B8B6F', opacity: 0.76 },
      { inner: '#E8F7F0', mid: '#B8E0CE', opacity: 0.82 },
    ];
  }
  if (mode === 'thinking') {
    return [
      { inner: '#FFFFFF', mid: '#FFF6DF', opacity: 0.90 },
      { inner: '#FFE4A8', mid: '#F6BF72', opacity: 0.84 },
      { inner: '#F2A35E', mid: '#F7C98E', opacity: 0.76 },
      { inner: '#FFFCF4', mid: '#FFE9C6', opacity: 0.84 },
    ];
  }
  // idle / listening / connecting / speaking：纯净 1A 云雾朝霞四色团
  return [
    { inner: '#FFFFFF', mid: '#FFF3DE', opacity: 0.92 },
    { inner: '#FFD7A8', mid: '#FFA46E', opacity: 0.86 },
    { inner: '#FF8566', mid: '#FFBE9E', opacity: 0.80 },
    { inner: '#FFFAF2', mid: '#FFDEBC', opacity: 0.84 },
  ];
}

export function VoiceOrb({
  state,
  idleGlyph,
  diameter = 152,
  level = 0,
  audioLevel,
  paused = false,
  reducedMotion,
  reduceMotion,
  statusLabel,
  style,
  accessibilityLabel,
}: VoiceOrbProps): React.JSX.Element {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const visualMode = resolveVoiceOrbVisualMode(state, paused);
  const isListening = visualMode === 'listening';
  const isThinking = visualMode === 'thinking';
  const isSpeaking = visualMode === 'speaking';
  const isConnecting = visualMode === 'connecting';
  const isPaused = visualMode === 'paused';
  const isMuted = visualMode === 'muted';
  const isReviewed = visualMode === 'reviewed';

  const explicitReduceMotion =
    reduceMotion !== undefined ? reduceMotion : reducedMotion;
  const effectiveReduceMotion = useReduceMotion(explicitReduceMotion);
  const motion = resolveVoiceOrbMotionProfile(
    visualMode,
    effectiveReduceMotion,
  );

  // Web 平台不支持 native driver，原生平台全部走 native driver（所有动画属性均为 transform/opacity）
  const isWeb = Platform.OS === 'web';
  const useNativeDriver = !isWeb;

  const rawLevel = typeof audioLevel === 'number' ? audioLevel : level;
  const clampedLevel = Number.isFinite(rawLevel)
    ? Math.max(0, Math.min(1, rawLevel))
    : 0;

  const breath = useRef(new Animated.Value(0)).current;
  const floatAnim = useRef(new Animated.Value(0)).current;
  const tiltXAnim = useRef(new Animated.Value(0)).current;
  const tiltYAnim = useRef(new Animated.Value(0)).current;
  const cloudPhaseA = useRef(new Animated.Value(0)).current;
  const cloudPhaseB = useRef(new Animated.Value(0)).current;
  const outerSpin = useRef(new Animated.Value(0)).current;
  const wavePhase = useRef(new Animated.Value(0)).current;
  const ripplePhase = useRef(new Animated.Value(0)).current;
  const smoothLevel = useRef(
    new Animated.Value(motion.audioReactive ? clampedLevel : 0),
  ).current;

  // 1A Web 60fps 真实弹簧物理引擎 refs（与预览页 springStep + speechCadence 1:1 完全一致）
  const webStageRef = useRef<unknown>(null);
  const webRigRef = useRef<unknown>(null);
  const webFloorRef = useRef<unknown>(null);
  const webHaloRef = useRef<unknown>(null);
  const webWaveDotRefs = useRef<(unknown | null)[]>([null, null, null, null, null]);
  const webModeRef = useRef<{
    isListening: boolean;
    isThinking: boolean;
    isSpeaking: boolean;
    animateBreath: boolean;
    reduceMotion: boolean;
    audioLevel: number;
  }>({
    isListening,
    isThinking,
    isSpeaking,
    animateBreath: motion.animateBreath,
    reduceMotion: effectiveReduceMotion,
    audioLevel: clampedLevel,
  });
  webModeRef.current = {
    isListening,
    isThinking,
    isSpeaking,
    animateBreath: motion.animateBreath,
    reduceMotion: effectiveReduceMotion,
    audioLevel: clampedLevel,
  };
  const webPhysRef = useRef({
    energy: 0.14,
    energyV: 0,
    listenMix: 0,
    listenV: 0,
    thinkMix: 0,
    thinkV: 0,
    pressScale: 1,
    pressV: 0,
    tiltX: 0,
    tiltXV: 0,
    tiltY: 0,
    tiltYV: 0,
    pointerDown: false,
  });

  useEffect(() => {
    if (!isWeb) return;
    ensureWebDawnOrbStyles();
  }, [isWeb]);

  const runWebMotion = isWeb && motion.animateBreath && !effectiveReduceMotion;
  useEffect(() => {
    if (!isWeb) return;
    if (!runWebMotion) {
      // The animation writes styles outside React. Restore a neutral pose
      // once, without polling layout or scheduling a new frame when static.
      const reset = (node: unknown, opacity?: string) => {
        const style = (node as HTMLElement | null)?.style;
        if (!style) return;
        style.transform = '';
        if (opacity) style.opacity = opacity;
      };
      reset(webRigRef.current);
      reset(webFloorRef.current, '0.74');
      reset(webHaloRef.current, '0.76');
      webWaveDotRefs.current.forEach(node => reset(node));
      Object.assign(webPhysRef.current, {
        pointerDown: false, tiltX: 0, tiltY: 0, tiltXV: 0, tiltYV: 0, pressScale: 1, pressV: 0,
      });
      return;
    }
    const raf = (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame })
      .requestAnimationFrame;
    const caf = (globalThis as { cancelAnimationFrame?: typeof cancelAnimationFrame })
      .cancelAnimationFrame;
    if (!raf || !caf) return;

    let frameId = 0;
    let animTime = 0;
    let lastTs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const cfg = webModeRef.current;
      const ph = webPhysRef.current;
      const isReduce = cfg.reduceMotion || !cfg.animateBreath;
      if (!isReduce) {
        animTime += dt;
      }

      const targetEnergy =
        cfg.isListening || cfg.isSpeaking
          ? 0.95
          : cfg.isThinking
            ? 0.52
            : 0.14;
      const targetListen = cfg.isListening || cfg.isSpeaking ? 1 : 0;
      const targetThink = cfg.isThinking ? 1 : 0;

      [ph.energy, ph.energyV] = springStep1A(ph.energy, ph.energyV, targetEnergy, 155, 13, dt);
      [ph.listenMix, ph.listenV] = springStep1A(ph.listenMix, ph.listenV, targetListen, 155, 13, dt);
      [ph.thinkMix, ph.thinkV] = springStep1A(ph.thinkMix, ph.thinkV, targetThink, 155, 13, dt);
      [ph.pressScale, ph.pressV] = springStep1A(
        ph.pressScale,
        ph.pressV,
        ph.pointerDown ? 0.92 : 1,
        320,
        18,
        dt,
      );
      [ph.tiltX, ph.tiltXV] = springStep1A(ph.tiltX, ph.tiltXV, 0, 42, 7, dt);
      [ph.tiltY, ph.tiltYV] = springStep1A(ph.tiltY, ph.tiltYV, 0, 42, 7, dt);

      const cadence = speechCadence1A(animTime);
      const voiceBase = cfg.isListening
        ? Math.max(cadence, cfg.audioLevel * 0.95)
        : cadence;
      const voice = isReduce ? 0.35 * ph.listenMix : ph.listenMix * voiceBase;
      const floatYVal = isReduce
        ? 0
        : Math.sin(animTime * 1.35) * (4.5 - ph.listenMix * 2);
      const scaleVal = ph.pressScale * (1 + voice * 0.065 + ph.thinkMix * 0.015);

      const rigEl = webRigRef.current as HTMLElement | null;
      if (rigEl && rigEl.style) {
        rigEl.style.transform = `translate3d(${(ph.tiltX * 5).toFixed(2)}px, ${(
          floatYVal +
          ph.tiltY * 5
        ).toFixed(2)}px, 0) scale(${scaleVal.toFixed(4)})`;
      }
      const floorEl = webFloorRef.current as HTMLElement | null;
      if (floorEl && floorEl.style) {
        floorEl.style.transform = `scaleX(${(
          1 -
          floatYVal * 0.02 +
          voice * 0.12
        ).toFixed(3)})`;
        floorEl.style.opacity = (0.7 + ph.energy * 0.25).toFixed(2);
      }
      const haloEl = webHaloRef.current as HTMLElement | null;
      if (haloEl && haloEl.style) {
        const haloScale =
          1 +
          voice * 0.2 +
          (isReduce ? 0 : Math.sin(animTime * 1.35) * 0.04);
        haloEl.style.transform = `scale(${haloScale.toFixed(3)})`;
        haloEl.style.opacity = (0.72 + ph.energy * 0.26).toFixed(2);
      }

      if (cfg.isListening || cfg.isSpeaking) {
        for (let i = 0; i < 5; i += 1) {
          const dotEl = webWaveDotRefs.current[i] as HTMLElement | null;
          if (!dotEl || !dotEl.style) continue;
          const sY = isReduce
            ? 1
            : cfg.isListening
              ? 0.65 +
                (Math.sin(animTime * 8.8 + i * 1.0) * 0.5 + 0.5) *
                  (0.95 + voice * 0.85)
              : 0.55 +
                (Math.sin(animTime * 5.0 - i * 0.85) * 0.5 + 0.5) * 0.72;
          dotEl.style.transform = `scaleY(${sY.toFixed(3)})`;
        }
      }

      frameId = raf(tick);
    };

    const doc = (globalThis as { document?: Document }).document;
    const handlePointerMove = (e: PointerEvent) => {
      if (webModeRef.current.reduceMotion) return;
      const stageEl = webStageRef.current as HTMLElement | null;
      if (!stageEl || typeof stageEl.getBoundingClientRect !== 'function') return;
      const rect = stageEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom;
      if (!inside) return;
      const ph = webPhysRef.current;
      ph.tiltX = Math.max(
        -1,
        Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2),
      );
      ph.tiltY = Math.max(
        -1,
        Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2),
      );
    };
    const handlePointerDown = (e: PointerEvent) => {
      const stageEl = webStageRef.current as HTMLElement | null;
      if (!stageEl || typeof stageEl.getBoundingClientRect !== 'function') return;
      const rect = stageEl.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        webPhysRef.current.pointerDown = true;
      }
    };
    const handlePointerUp = () => {
      webPhysRef.current.pointerDown = false;
    };

    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('pointermove', handlePointerMove, { passive: true });
      doc.addEventListener('pointerdown', handlePointerDown, { passive: true });
      doc.addEventListener('pointerup', handlePointerUp, { passive: true });
      doc.addEventListener('pointercancel', handlePointerUp, { passive: true });
    }

    frameId = raf(tick);
    return () => {
      caf(frameId);
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('pointermove', handlePointerMove);
        doc.removeEventListener('pointerdown', handlePointerDown);
        doc.removeEventListener('pointerup', handlePointerUp);
        doc.removeEventListener('pointercancel', handlePointerUp);
      }
    };
  }, [isWeb, runWebMotion]);

  // 1) 原生端循环呼吸 / 上下微悬浮 / 云雾漂移 / 思考轨道 / 声波 / 波纹动画（Web 走 GPU CSS + 60fps 物理引擎）
  useEffect(() => {
    breath.stopAnimation();
    floatAnim.stopAnimation();
    cloudPhaseA.stopAnimation();
    cloudPhaseB.stopAnimation();
    outerSpin.stopAnimation();
    wavePhase.stopAnimation();
    ripplePhase.stopAnimation();

    if (isWeb || !motion.animateBreath) {
      breath.setValue(0);
      floatAnim.setValue(0);
      tiltXAnim.setValue(0);
      tiltYAnim.setValue(0);
      cloudPhaseA.setValue(0);
      cloudPhaseB.setValue(0);
      outerSpin.setValue(0);
      wavePhase.setValue(0);
      ripplePhase.setValue(0);
      return;
    }

    const activeLoops: Animated.CompositeAnimation[] = [];

    breath.setValue(0);
    const breathLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, {
          toValue: 1,
          duration: motion.breathDurationMs,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(breath, {
          toValue: 0,
          duration: motion.breathDurationMs,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
      ]),
    );
    breathLoop.start();
    activeLoops.push(breathLoop);

    // 1A 60fps 柔和悬浮漂浮（±4.5px 正弦缓动，收音态振幅收敛至 ±2.5px）
    floatAnim.setValue(0);
    const floatLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration: 2300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(floatAnim, {
          toValue: -1,
          duration: 4600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: 2300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
      ]),
    );
    floatLoop.start();
    activeLoops.push(floatLoop);

    const driftDurationA = isListening ? 3200 : isThinking ? 3800 : 7600;
    const driftDurationB = isListening ? 2900 : isThinking ? 4200 : 9200;

    cloudPhaseA.setValue(0);
    const cloudLoopA = Animated.loop(
      Animated.sequence([
        Animated.timing(cloudPhaseA, {
          toValue: 1,
          duration: driftDurationA,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(cloudPhaseA, {
          toValue: 0,
          duration: driftDurationA,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
      ]),
    );
    cloudLoopA.start();
    activeLoops.push(cloudLoopA);

    cloudPhaseB.setValue(0);
    const cloudLoopB = Animated.loop(
      Animated.sequence([
        Animated.timing(cloudPhaseB, {
          toValue: 1,
          duration: driftDurationB,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(cloudPhaseB, {
          toValue: 0,
          duration: driftDurationB,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
      ]),
    );
    cloudLoopB.start();
    activeLoops.push(cloudLoopB);

    if (motion.animateOrbit && isThinking) {
      outerSpin.setValue(0);
      const orbitLoop = Animated.loop(
        Animated.timing(outerSpin, {
          toValue: 1,
          duration: 2600,
          easing: Easing.linear,
          useNativeDriver,
        }),
      );
      orbitLoop.start();
      activeLoops.push(orbitLoop);
    } else {
      outerSpin.setValue(0);
    }

    if (motion.animateWaves) {
      wavePhase.setValue(0);
      const waveLoop = Animated.loop(
        Animated.timing(wavePhase, {
          toValue: 1,
          duration: isListening ? 1250 : 1650,
          easing: Easing.linear,
          useNativeDriver,
        }),
      );
      waveLoop.start();
      activeLoops.push(waveLoop);
    } else {
      wavePhase.setValue(0);
    }

    if (motion.animateRipple) {
      ripplePhase.setValue(0);
      const rippleLoop = Animated.loop(
        Animated.timing(ripplePhase, {
          toValue: 1,
          duration: isListening ? 2200 : isSpeaking ? 2400 : 2100,
          easing: Easing.linear,
          useNativeDriver,
        }),
      );
      rippleLoop.start();
      activeLoops.push(rippleLoop);
    } else {
      ripplePhase.setValue(0);
    }

    return () => {
      for (const loop of activeLoops) {
        loop.stop();
      }
    };
  }, [
    breath,
    cloudPhaseA,
    cloudPhaseB,
    floatAnim,
    isListening,
    isSpeaking,
    isThinking,
    isWeb,
    motion.animateBreath,
    motion.animateOrbit,
    motion.animateRipple,
    motion.animateWaves,
    motion.breathDurationMs,
    outerSpin,
    ripplePhase,
    tiltXAnim,
    tiltYAnim,
    useNativeDriver,
    wavePhase,
  ]);

  // 2) 真实麦克风音量平滑联动（高频更新 audioLevel 时不重启任何循环动画）
  useEffect(() => {
    smoothLevel.stopAnimation();
    if (!motion.audioReactive) {
      smoothLevel.setValue(0);
      return;
    }
    const levelAnim = Animated.timing(smoothLevel, {
      toValue: clampedLevel,
      duration: 95,
      easing: Easing.out(Easing.quad),
      useNativeDriver,
    });
    levelAnim.start();
    return () => {
      levelAnim.stop();
    };
  }, [clampedLevel, motion.audioReactive, smoothLevel, useNativeDriver]);

  const orbScale = useMemo(
    () =>
      breath.interpolate({
        inputRange: [0, 1],
        outputRange: [
          1,
          isListening
            ? 1.045
            : isSpeaking
              ? 1.036
              : isThinking
                ? 1.03
                : 1.022,
        ],
      }),
    [breath, isListening, isSpeaking, isThinking],
  );

  const haloOpacity = useMemo(
    () =>
      breath.interpolate({
        inputRange: [0, 1],
        outputRange: isListening
          ? [0.78, 1]
          : isSpeaking || isThinking
            ? [0.72, 0.96]
            : [0.58, 0.88],
      }),
    [breath, isListening, isSpeaking, isThinking],
  );

  const floorOpacity = useMemo(
    () =>
      breath.interpolate({
        inputRange: [0, 1],
        outputRange: [0.68, 1],
      }),
    [breath],
  );

  const floatY = useMemo(
    () =>
      floatAnim.interpolate({
        inputRange: [-1, 1],
        outputRange: isListening ? [-2.5, 2.5] : [-4.5, 4.5],
      }),
    [floatAnim, isListening],
  );

  const floorScale = useMemo(
    () =>
      floatAnim.interpolate({
        inputRange: [-1, 1],
        outputRange: [0.91, 1.09],
      }),
    [floatAnim],
  );

  const levelBoostScale = useMemo(
    () =>
      smoothLevel.interpolate({
        inputRange: [0, 1],
        outputRange: [1, 1.06],
      }),
    [smoothLevel],
  );

  const coreScale = motion.audioReactive
    ? Animated.multiply(orbScale, levelBoostScale)
    : motion.animateBreath
      ? orbScale
      : 1;

  const orbitRotate = outerSpin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  // 1A 云雾朝霞球：球体直取基准直径（152px），还原预览图的通透饱满比例
  const orbDiameter = diameter;
  const blobShift = Math.round(orbDiameter * 0.17);
  const cloudTransforms = useMemo(
    () => [
      {
        tx: cloudPhaseA.interpolate({
          inputRange: [0, 1],
          outputRange: [0, blobShift],
        }),
        ty: cloudPhaseA.interpolate({
          inputRange: [0, 1],
          outputRange: [0, Math.round(blobShift * 0.72)],
        }),
        sc: cloudPhaseA.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.12],
        }),
      },
      {
        tx: cloudPhaseB.interpolate({
          inputRange: [0, 1],
          outputRange: [0, -blobShift],
        }),
        ty: cloudPhaseB.interpolate({
          inputRange: [0, 1],
          outputRange: [0, Math.round(blobShift * 0.85)],
        }),
        sc: cloudPhaseB.interpolate({
          inputRange: [0, 1],
          outputRange: [1.05, 0.94],
        }),
      },
      {
        tx: cloudPhaseA.interpolate({
          inputRange: [0, 1],
          outputRange: [0, Math.round(blobShift * 0.75)],
        }),
        ty: cloudPhaseB.interpolate({
          inputRange: [0, 1],
          outputRange: [0, -Math.round(blobShift * 0.88)],
        }),
        sc: cloudPhaseA.interpolate({
          inputRange: [0, 1],
          outputRange: [1, 1.1],
        }),
      },
      {
        tx: cloudPhaseB.interpolate({
          inputRange: [0, 1],
          outputRange: [-Math.round(blobShift * 0.42), Math.round(blobShift * 0.56)],
        }),
        ty: cloudPhaseA.interpolate({
          inputRange: [0, 1],
          outputRange: [-Math.round(blobShift * 0.36), Math.round(blobShift * 0.48)],
        }),
        sc: cloudPhaseB.interpolate({
          inputRange: [0, 1],
          outputRange: [0.95, 1.08],
        }),
      },
    ],
    [blobShift, cloudPhaseA, cloudPhaseB],
  );

  // 4) 同心柔扩散波纹（listening / speaking / thinking）
  const rippleMetrics = useMemo(() => {
    const levelRippleBoost = smoothLevel.interpolate({
      inputRange: [0, 1],
      outputRange: [0.58, 1],
    });

    const primaryScale = ripplePhase.interpolate({
      inputRange: [0, 1],
      outputRange: [0.98, 1.52],
    });
    const primaryOpacityBase = ripplePhase.interpolate({
      inputRange: [0, 0.14, 0.86, 1],
      outputRange: [0, 0.52, 0.12, 0],
    });

    const secondaryScale = ripplePhase.interpolate({
      inputRange: [0, 0.499, 0.5, 1],
      outputRange: [1.25, 1.52, 0.98, 1.25],
    });
    const secondaryOpacityBase = ripplePhase.interpolate({
      inputRange: [0, 0.38, 0.499, 0.5, 0.64, 1],
      outputRange: [0.24, 0.06, 0, 0, 0.48, 0.24],
    });

    return {
      primaryScale,
      primaryOpacity: isListening
        ? Animated.multiply(primaryOpacityBase, levelRippleBoost)
        : primaryOpacityBase,
      secondaryScale,
      secondaryOpacity: isListening
        ? Animated.multiply(secondaryOpacityBase, levelRippleBoost)
        : secondaryOpacityBase,
    };
  }, [isListening, ripplePhase, smoothLevel]);

  // 5) 思考态轻浮白玉三点
  const thinkingDotNodes = useMemo(
    () =>
      [0, 1, 2].map((idx) => {
        const shift = idx * 0.24;
        const p0 = shift;
        const p1 = (shift + 0.25) % 1;
        const p2 = (shift + 0.5) % 1;
        const p3 = (shift + 0.75) % 1;

        return {
          opacity: ripplePhase.interpolate({
            inputRange: [0, 0.25, 0.5, 0.75, 1],
            outputRange: [
              0.52 + Math.sin(p0 * Math.PI * 2) * 0.44,
              0.52 + Math.sin(p1 * Math.PI * 2) * 0.44,
              0.52 + Math.sin(p2 * Math.PI * 2) * 0.44,
              0.52 + Math.sin(p3 * Math.PI * 2) * 0.44,
              0.52 + Math.sin(p0 * Math.PI * 2) * 0.44,
            ],
          }),
          translateY: ripplePhase.interpolate({
            inputRange: [0, 0.25, 0.5, 0.75, 1],
            outputRange: [
              -Math.sin(p0 * Math.PI * 2) * 3.5,
              -Math.sin(p1 * Math.PI * 2) * 3.5,
              -Math.sin(p2 * Math.PI * 2) * 3.5,
              -Math.sin(p3 * Math.PI * 2) * 3.5,
              -Math.sin(p0 * Math.PI * 2) * 3.5,
            ],
          }),
          scale: ripplePhase.interpolate({
            inputRange: [0, 0.25, 0.5, 0.75, 1],
            outputRange: [
              0.92 + Math.sin(p0 * Math.PI * 2) * 0.16,
              0.92 + Math.sin(p1 * Math.PI * 2) * 0.16,
              0.92 + Math.sin(p2 * Math.PI * 2) * 0.16,
              0.92 + Math.sin(p3 * Math.PI * 2) * 0.16,
              0.92 + Math.sin(p0 * Math.PI * 2) * 0.16,
            ],
          }),
        };
      }),
    [ripplePhase],
  );

  // 6) 球心 5 根柔白丝缎声纹节点
  const centerWaveNodes = useMemo(() => {
    const buildListening = () =>
      CENTER_WAVE_PEAKS.map((_, index) => {
        const phaseOffset = (index * 0.17) % 1;
        const t1 = phaseOffset;
        const t2 = (phaseOffset + 0.34) % 1;
        const t3 = (phaseOffset + 0.67) % 1;

        const osc = wavePhase.interpolate({
          inputRange: [0, 0.25, 0.5, 0.75, 1],
          outputRange: [
            0.76 + Math.sin(t1 * Math.PI * 2) * 0.24,
            0.84 + Math.sin(t2 * Math.PI * 2) * 0.28,
            0.72 + Math.sin(t3 * Math.PI * 2) * 0.26,
            0.86 + Math.cos(t1 * Math.PI * 2) * 0.24,
            0.76 + Math.sin(t1 * Math.PI * 2) * 0.24,
          ],
        });

        const amp = smoothLevel.interpolate({
          inputRange: [0, 1],
          outputRange: [0.32, 1.08],
        });
        return Animated.multiply(osc, amp);
      });

    const buildSpeaking = () =>
      CENTER_WAVE_PEAKS.map((_, index) => {
        const phaseOffset = ((index + 1) * 0.19) % 1;
        const t1 = phaseOffset;
        const t2 = (phaseOffset + 0.32) % 1;
        const t3 = (phaseOffset + 0.64) % 1;

        return wavePhase.interpolate({
          inputRange: [0, 0.25, 0.5, 0.75, 1],
          outputRange: [
            0.66 + Math.sin(t1 * Math.PI * 2) * 0.28,
            0.66 + Math.sin(t2 * Math.PI * 2) * 0.28,
            0.66 + Math.sin(t3 * Math.PI * 2) * 0.28,
            0.66 + Math.cos(t1 * Math.PI * 2) * 0.28,
            0.66 + Math.sin(t1 * Math.PI * 2) * 0.28,
          ],
        });
      });

    return {
      listening: buildListening(),
      speaking: buildSpeaking(),
    };
  }, [smoothLevel, wavePhase]);

  const palette = VOICE_ORB_PALETTES[visualMode];
  const blobTones = resolveCloudBlobTones(visualMode);

  const stageWidth = Math.round(diameter * 1.41);
  const stageHeight = Math.round(diameter * 1.34);
  const haloSize = Math.round(orbDiameter * 1.342);
  const trackSize = Math.round(orbDiameter * 1.21);
  const rippleDiameter = orbDiameter;
  const staticOuterRingSize = Math.round(orbDiameter * 1.18);
  const staticInnerRingSize = Math.round(orbDiameter * 1.06);
  const floorWidth = Math.round(orbDiameter * 0.737);
  const floorHeight = Math.max(16, Math.round(orbDiameter * 0.118));
  const iconSize = Math.round(orbDiameter * 0.2);

  // Web 指针磁吸微倾 + 按压缩放（直接驱动 1A 60fps 弹簧引擎，零卡顿）
  const webPointerHandlers = runWebMotion
    ? ({
        onPointerMove: (e: {
          clientX: number;
          clientY: number;
          currentTarget: { getBoundingClientRect: () => DOMRect };
        }) => {
          if (effectiveReduceMotion) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return;
          const ph = webPhysRef.current;
          ph.tiltX = Math.max(
            -1,
            Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2),
          );
          ph.tiltY = Math.max(
            -1,
            Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2),
          );
        },
        onPointerDown: () => {
          webPhysRef.current.pointerDown = true;
        },
        onPointerUp: () => {
          webPhysRef.current.pointerDown = false;
        },
        onPointerLeave: () => {
          webPhysRef.current.pointerDown = false;
        },
        onPointerCancel: () => {
          webPhysRef.current.pointerDown = false;
        },
      } as Record<string, unknown>)
    : null;

  const webBlobAnimations: readonly string[] =
    runWebMotion
      ? [
          `dawnDriftA ${isListening ? '3.4s' : isThinking ? '4.2s' : '9s'} ease-in-out infinite alternate`,
          `dawnDriftB ${isListening ? '3.4s' : isThinking ? '4.2s' : '11s'} ease-in-out infinite alternate`,
          `dawnDriftC ${isListening ? '3.4s' : isThinking ? '4.2s' : '10s'} ease-in-out infinite alternate`,
          `dawnDriftD ${isListening ? '3.4s' : isThinking ? '4.2s' : '7.5s'} ease-in-out infinite alternate`,
        ]
      : ['', '', '', ''];

  const webSoftBlurStyle = isWeb
    ? ({ filter: 'blur(22px)' } as Record<string, unknown>)
    : null;
  const webHaloBlurStyle = isWeb
    ? ({ filter: 'blur(18px)' } as Record<string, unknown>)
    : null;
  const webFloorBlurStyle = isWeb
    ? ({ filter: 'blur(5px)' } as Record<string, unknown>)
    : null;
  const webFloorBgStyle = isWeb
    ? ({
        borderRadius: 999,
        backgroundImage: isReviewed
          ? 'radial-gradient(ellipse at center, rgba(59,139,111,0.20) 0%, rgba(59,139,111,0) 72%)'
          : isPaused || isMuted
            ? 'radial-gradient(ellipse at center, rgba(138,131,122,0.18) 0%, rgba(138,131,122,0) 72%)'
            : 'radial-gradient(ellipse at center, rgba(226,112,62,0.20) 0%, rgba(226,112,62,0) 72%)',
      } as Record<string, unknown>)
    : null;
  const webHaloBgStyle = isWeb
    ? ({
        borderRadius: 999,
        backgroundImage: isReviewed
          ? 'radial-gradient(circle, rgba(138,203,179,0.30) 0%, rgba(197,230,216,0.14) 46%, rgba(234,246,241,0) 72%)'
          : isPaused || isMuted
            ? 'radial-gradient(circle, rgba(208,195,180,0.24) 0%, rgba(230,221,210,0.10) 46%, rgba(242,236,228,0) 72%)'
            : 'radial-gradient(circle, rgba(255,164,110,0.30) 0%, rgba(255,190,158,0.14) 46%, rgba(255,215,168,0) 72%)',
      } as Record<string, unknown>)
    : null;
  const webSphereBgStyle = isWeb
    ? ({
        backgroundImage: isPaused
          ? 'radial-gradient(circle at 38% 32%, #FAF6F0 0%, #EFE7DC 38%, #D0C3B4 72%, #B8ADA0 100%)'
          : isMuted
            ? 'radial-gradient(circle at 38% 32%, #F4F1EC 0%, #E4DFD9 38%, #BEB8B0 72%, #A49D95 100%)'
            : isReviewed
              ? 'radial-gradient(circle at 38% 32%, #F2FBF7 0%, #C5E6D8 38%, #5AA98C 72%, #3B8B6F 100%)'
              : isThinking
                ? 'radial-gradient(circle at 38% 32%, #FFFDF7 0%, #FFEDC8 38%, #F8C984 72%, #E5A258 100%)'
                : 'radial-gradient(circle at 38% 32%, #FFF9F2 0%, #FFE4C2 38%, #FFB07C 72%, #FF8E6D 100%)',
      } as Record<string, unknown>)
    : null;
  const webBlobGradients: readonly string[] = isPaused
    ? [
        'radial-gradient(circle, #FAF6F0 0%, #EFE7DC 55%, rgba(250,246,240,0) 100%)',
        'radial-gradient(circle, #E2D7C9 0%, #CFC2B2 58%, rgba(207,194,178,0) 100%)',
        'radial-gradient(circle, #C4B7A8 0%, #B8ADA0 58%, rgba(184,173,160,0) 100%)',
        'radial-gradient(circle, rgba(250,246,240,0.88) 0%, rgba(227,217,205,0.4) 60%, rgba(250,246,240,0) 100%)',
      ]
    : isMuted
      ? [
          'radial-gradient(circle, #F2EFEA 0%, #E2DDD7 55%, rgba(242,239,234,0) 100%)',
          'radial-gradient(circle, #CFCAC3 0%, #B8B2AA 58%, rgba(184,178,170,0) 100%)',
          'radial-gradient(circle, #ABA49C 0%, #9C958D 58%, rgba(156,149,141,0) 100%)',
          'radial-gradient(circle, rgba(236,233,228,0.88) 0%, rgba(212,207,200,0.4) 60%, rgba(236,233,228,0) 100%)',
        ]
      : isReviewed
        ? [
            'radial-gradient(circle, #F2FBF7 0%, #CBEADB 55%, rgba(242,251,247,0) 100%)',
            'radial-gradient(circle, #9FD8C1 0%, #64B395 58%, rgba(100,179,149,0) 100%)',
            'radial-gradient(circle, #4A997C 0%, #3B8B6F 58%, rgba(59,139,111,0) 100%)',
            'radial-gradient(circle, rgba(232,247,240,0.88) 0%, rgba(184,224,206,0.4) 60%, rgba(232,247,240,0) 100%)',
          ]
        : [
            'radial-gradient(circle, #FFFFFF 0%, #FFF3DE 55%, rgba(255,248,238,0) 100%)',
            'radial-gradient(circle, #FFD7A8 0%, #FFA46E 58%, rgba(255,164,110,0) 100%)',
            'radial-gradient(circle, #FF8566 0%, #FFBE9E 58%, rgba(255,190,158,0) 100%)',
            'radial-gradient(circle, rgba(255,250,242,0.88) 0%, rgba(255,222,188,0.4) 60%, rgba(255,248,238,0) 100%)',
          ];
  const webVeilBgStyle = isWeb
    ? ({
        borderRadius: 999,
        backgroundImage:
          'radial-gradient(circle at 35% 24%, rgba(255,255,255,0.45) 0%, rgba(255,255,255,0.06) 50%, rgba(255,255,255,0) 76%)',
      } as Record<string, unknown>)
    : null;
  const webOuterGlowStyle = isWeb
    ? ({
        boxShadow: isPaused
          ? '0 18px 36px rgba(156, 144, 130, 0.20), 0 6px 14px rgba(156, 144, 130, 0.10)'
          : isMuted
            ? '0 18px 36px rgba(138, 131, 122, 0.18), 0 6px 14px rgba(138, 131, 122, 0.08)'
            : isReviewed
              ? '0 20px 42px rgba(59, 139, 111, 0.24), 0 6px 16px rgba(59, 139, 111, 0.12)'
              : '0 20px 44px rgba(242, 122, 63, 0.25), 0 6px 16px rgba(242, 122, 63, 0.13)',
      } as Record<string, unknown>)
    : null;
  const webInnerRimStyle = isWeb
    ? ({
        boxShadow: isPaused
          ? 'inset 0 0 24px rgba(255, 255, 255, 0.62), inset 0 -14px 26px rgba(164, 152, 138, 0.20)'
          : isMuted
            ? 'inset 0 0 24px rgba(255, 255, 255, 0.56), inset 0 -14px 26px rgba(140, 132, 124, 0.18)'
            : isReviewed
              ? 'inset 0 0 26px rgba(255, 255, 255, 0.68), inset 0 -14px 28px rgba(42, 112, 88, 0.22)'
              : 'inset 0 0 26px rgba(255, 255, 255, 0.68), inset 0 -14px 28px rgba(235, 108, 72, 0.20)',
      } as Record<string, unknown>)
    : null;
  const webGlyphShadowStyle = isWeb
    ? ({
        filter: isReviewed
          ? 'drop-shadow(0 2px 8px rgba(32, 102, 78, 0.26))'
          : isPaused || isMuted
            ? 'drop-shadow(0 2px 6px rgba(96, 88, 78, 0.20))'
            : 'drop-shadow(0 2px 8px rgba(214, 94, 50, 0.28))',
      } as Record<string, unknown>)
    : null;

  const haloGradId = `dawnHalo-${uid}`;
  const coreGradId = `dawnCore-${uid}`;
  const veilGradId = `dawnVeil-${uid}`;
  const floorGradId = `dawnFloor-${uid}`;

  const resolvedAccessibilityLabel =
    accessibilityLabel ?? palette.accessibilityLabel;
  const resolvedStatusLabel =
    statusLabel ??
    (motion.showStaticReducedBadge ? palette.defaultStatusLabel : undefined);

  const blobFrames = [
    {
      width: Math.round(orbDiameter * 0.84),
      height: Math.round(orbDiameter * 0.84),
      left: -Math.round(orbDiameter * 0.1),
      top: -Math.round(orbDiameter * 0.12),
    },
    {
      width: Math.round(orbDiameter * 0.88),
      height: Math.round(orbDiameter * 0.88),
      right: -Math.round(orbDiameter * 0.14),
      top: Math.round(orbDiameter * 0.04),
    },
    {
      width: Math.round(orbDiameter * 0.9),
      height: Math.round(orbDiameter * 0.9),
      left: Math.round(orbDiameter * 0.05),
      bottom: -Math.round(orbDiameter * 0.2),
    },
    {
      width: Math.round(orbDiameter * 0.68),
      height: Math.round(orbDiameter * 0.68),
      left: Math.round(orbDiameter * 0.2),
      top: Math.round(orbDiameter * 0.16),
    },
  ] as const;

  const renderCenterWaves = (): React.JSX.Element[] => {
    if (isWeb) {
      return [0, 1, 2, 3, 4].map((index) => (
        <View
          key={`cw-web-${index}`}
          ref={(node) => {
            webWaveDotRefs.current[index] = node;
          }}
          style={[
            styles.centerBar,
            {
              height: 12,
              backgroundColor: '#FFFFFF',
            },
          ]}
        />
      ));
    }
    const nodes = isSpeaking
      ? centerWaveNodes.speaking
      : centerWaveNodes.listening;
    return CENTER_WAVE_PEAKS.map((peak, index) => {
      const barHeight = Math.max(8, Math.round((orbDiameter * peak) / 100));
      return (
        <Animated.View
          key={`cw-${index}`}
          style={[
            styles.centerBar,
            {
              height: barHeight,
              backgroundColor: 'rgba(255, 255, 255, 0.96)',
              transform: [{ scaleY: nodes[index] ?? 1 }],
            },
          ]}
        />
      );
    });
  };

  const renderThinkingDots = (): React.JSX.Element => {
    const dotSize = Math.max(6, Math.round(orbDiameter * 0.068));
    return (
      <View style={styles.thinkingDotRow}>
        {thinkingDotNodes.map((node, idx) => (
          <Animated.View
            key={`t-dot-${idx}`}
            style={{
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              backgroundColor: '#FFFFFF',
              opacity: motion.animateThinkingDots
                ? node.opacity
                : idx === 1
                  ? 1
                  : 0.78,
              transform: motion.animateThinkingDots
                ? [{ translateY: node.translateY }, { scale: node.scale }]
                : [],
            }}
          />
        ))}
      </View>
    );
  };

  return (
    <View
      style={[styles.root, style]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={resolvedAccessibilityLabel}
    >
      <View
        ref={(node) => {
          webStageRef.current = node;
        }}
        {...(webPointerHandlers ?? {})}
        style={[
          styles.visualStage,
          { width: stageWidth, height: stageHeight },
        ]}
      >
        {/* 1) 底部柔暖悬浮投影 */}
        <Animated.View
          ref={(node) => {
            webFloorRef.current = node;
          }}
          pointerEvents="none"
          style={[
            styles.floorShadow,
            webFloorBlurStyle,
            webFloorBgStyle,
            {
              width: floorWidth,
              height: floorHeight,
              bottom: Math.max(4, Math.round((stageHeight - orbDiameter) * 0.3)),
              opacity: !isWeb && motion.animateBreath ? floorOpacity : 0.74,
              transform:
                !isWeb && motion.animateBreath ? [{ scaleX: floorScale }] : [],
            },
          ]}
        >
          {!isWeb ? (
            <Svg width={floorWidth} height={floorHeight} viewBox="0 0 120 20">
              <Defs>
                <RadialGradient id={floorGradId} cx="50%" cy="50%" r="50%">
                  <Stop
                    offset="0%"
                    stopColor={palette.shadowColor}
                    stopOpacity={0.24}
                  />
                  <Stop
                    offset="75%"
                    stopColor={palette.shadowColor}
                    stopOpacity={0.06}
                  />
                  <Stop
                    offset="100%"
                    stopColor={palette.shadowColor}
                    stopOpacity={0}
                  />
                </RadialGradient>
              </Defs>
              <Ellipse cx="60" cy="10" rx="58" ry="9" fill={`url(#${floorGradId})`} />
            </Svg>
          ) : null}
        </Animated.View>

        {/* 2) 外围朝霞柔光底晕 */}
        <Animated.View
          ref={(node) => {
            webHaloRef.current = node;
          }}
          pointerEvents="none"
          style={[
            styles.centeredAbsolute,
            webHaloBlurStyle,
            webHaloBgStyle,
            {
              width: haloSize,
              height: haloSize,
              opacity: !isWeb && motion.animateBreath ? haloOpacity : 0.76,
              transform:
                !isWeb && motion.animateBreath ? [{ scale: orbScale }] : [],
            },
          ]}
        >
          {!isWeb ? (
            <Svg width={haloSize} height={haloSize} viewBox="0 0 200 200">
              <Defs>
                <RadialGradient id={haloGradId} cx="50%" cy="50%" r="50%">
                  <Stop
                    offset="18%"
                    stopColor={palette.haloStart}
                    stopOpacity={palette.haloStartOpacity}
                  />
                  <Stop
                    offset="56%"
                    stopColor={palette.haloMid}
                    stopOpacity={palette.haloMidOpacity}
                  />
                  <Stop
                    offset="100%"
                    stopColor={palette.haloEnd}
                    stopOpacity={0}
                  />
                </RadialGradient>
              </Defs>
              <Circle cx="100" cy="100" r="100" fill={`url(#${haloGradId})`} />
            </Svg>
          ) : null}
        </Animated.View>

        {/* 3) 双层错峰扩散波纹（仅收音 / 思考 / 回答态） */}
        {motion.animateRipple ? (
          isWeb ? (
            <>
              <View
                pointerEvents="none"
                style={[
                  styles.rippleRing,
                  {
                    width: rippleDiameter,
                    height: rippleDiameter,
                    borderRadius: rippleDiameter / 2,
                    borderColor: 'rgba(255, 138, 91, 0.42)',
                    borderWidth: 1,
                    animation:
                      'dawnRippleExpand 2.2s cubic-bezier(0.22, 1, 0.36, 1) infinite',
                  } as Record<string, unknown>,
                ]}
              />
              <View
                pointerEvents="none"
                style={[
                  styles.rippleRing,
                  {
                    width: rippleDiameter,
                    height: rippleDiameter,
                    borderRadius: rippleDiameter / 2,
                    borderColor: 'rgba(255, 138, 91, 0.42)',
                    borderWidth: 1,
                    animation:
                      'dawnRippleExpand 2.2s cubic-bezier(0.22, 1, 0.36, 1) 1.1s infinite',
                  } as Record<string, unknown>,
                ]}
              />
            </>
          ) : (
            <>
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.rippleRing,
                  {
                    width: rippleDiameter,
                    height: rippleDiameter,
                    borderRadius: rippleDiameter / 2,
                    borderColor: palette.ripplePrimary,
                    borderWidth: isThinking ? 1.5 : 1.2,
                    opacity: rippleMetrics.primaryOpacity,
                    transform: [{ scale: rippleMetrics.primaryScale }],
                  },
                ]}
              />
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.rippleRing,
                  {
                    width: rippleDiameter,
                    height: rippleDiameter,
                    borderRadius: rippleDiameter / 2,
                    borderColor: palette.rippleSecondary,
                    borderWidth: 1.1,
                    opacity: rippleMetrics.secondaryOpacity,
                    transform: [{ scale: rippleMetrics.secondaryScale }],
                  },
                ]}
              />
            </>
          )
        ) : effectiveReduceMotion && (isListening || isThinking || isSpeaking) ? (
          <>
            <View
              pointerEvents="none"
              style={[
                styles.rippleRing,
                {
                  width: staticOuterRingSize,
                  height: staticOuterRingSize,
                  borderRadius: staticOuterRingSize / 2,
                  borderColor: palette.ripplePrimary,
                  borderWidth: 1.6,
                  opacity: 0.68,
                },
              ]}
            />
            <View
              pointerEvents="none"
              style={[
                styles.rippleRing,
                {
                  width: staticInnerRingSize,
                  height: staticInnerRingSize,
                  borderRadius: staticInnerRingSize / 2,
                  borderColor: palette.rippleSecondary,
                  borderWidth: 1.4,
                  opacity: 0.72,
                },
              ]}
            />
          </>
        ) : null}

        {/* 4) 思考态单一纤细暖光轨道 + 朝霞彗星圆点（1A 原版暖橘配色） */}
        {isThinking && motion.animateOrbit ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.thinkingTrack,
              {
                width: trackSize,
                height: trackSize,
                borderRadius: trackSize / 2,
                borderColor: 'rgba(242, 122, 63, 0.18)',
                ...(isWeb
                  ? ({ animation: 'dawnRingSpin 2.6s linear infinite' } as Record<
                      string,
                      unknown
                    >)
                  : { transform: [{ rotate: orbitRotate }] }),
              },
            ]}
          >
            <View
              style={[
                styles.thinkingOrbitDot,
                {
                  backgroundColor: '#EE7842',
                  shadowColor: '#F27A3F',
                },
                isWeb
                  ? ({
                      backgroundImage:
                        'linear-gradient(135deg, #FFA46E, #EE7842)',
                      boxShadow: '0 0 12px rgba(242, 122, 63, 0.65)',
                    } as Record<string, unknown>)
                  : null,
              ]}
            />
          </Animated.View>
        ) : isConnecting && motion.animateBreath ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.thinkingTrack,
              {
                width: trackSize,
                height: trackSize,
                borderRadius: trackSize / 2,
                borderColor: 'rgba(243, 150, 96, 0.34)',
                opacity: !isWeb ? haloOpacity : 0.72,
                transform: !isWeb ? [{ scale: orbScale }] : [],
              },
            ]}
          />
        ) : null}

        {/* 5) 核心球体：外层阴影壳携带 1A 60fps 弹簧悬浮漂浮 + 磁吸微倾 + 呼吸缩放 */}
        <Animated.View
          ref={(node) => {
            webRigRef.current = node;
          }}
          style={[
            styles.orbShadowShell,
            {
              width: orbDiameter,
              height: orbDiameter,
              borderRadius: orbDiameter / 2,
              ...(isWeb
                ? ({
                    willChange: 'transform',
                    ...(webOuterGlowStyle ?? {}),
                  } as Record<string, unknown>)
                : {
                    shadowColor: palette.shadowColor,
                    shadowOpacity: 0.26,
                    shadowRadius: 24,
                    shadowOffset: { width: 0, height: 14 },
                    elevation: 8,
                    transform: motion.animateBreath
                      ? [
                          { translateX: tiltXAnim },
                          { translateY: Animated.add(floatY, tiltYAnim) },
                          { scale: coreScale },
                        ]
                      : [{ scale: coreScale }],
                  }),
            },
          ]}
        >
          <View
            style={[
              styles.orbCore,
              webSphereBgStyle,
              {
                width: orbDiameter,
                height: orbDiameter,
                borderRadius: orbDiameter / 2,
                borderWidth: effectiveReduceMotion ? 1.5 : 0,
                borderColor: palette.coreRingBorder,
              },
            ]}
          >
            {/* 球体基础暖朝霞渐变（Web 使用 1A 原生 CSS radial-gradient，原生走 SVG 回退） */}
            {!isWeb ? (
              <Svg
                width={orbDiameter}
                height={orbDiameter}
                viewBox="0 0 160 160"
                style={StyleSheet.absoluteFill}
              >
                <Defs>
                  <RadialGradient id={coreGradId} cx="38%" cy="32%" r="74%">
                    <Stop offset="0%" stopColor={palette.coreTop} />
                    <Stop
                      offset="38%"
                      stopColor={
                        isPaused || isMuted || isReviewed
                          ? palette.coreTop
                          : isThinking
                            ? '#FFEFC9'
                            : '#FFE4C2'
                      }
                    />
                    <Stop offset="72%" stopColor={palette.coreMid} />
                    <Stop offset="100%" stopColor={palette.coreBottom} />
                  </RadialGradient>
                </Defs>
                <Circle cx="80" cy="80" r="80" fill={`url(#${coreGradId})`} />
              </Svg>
            ) : null}

            {/* 4 团独立周期柔焦漂移朝霞云雾（Web 使用 GPU CSS @keyframes dA..dD + blur(22px)） */}
            {blobFrames.map((frame, idx) => {
              const tone = blobTones[idx]!;
              const motionSet = cloudTransforms[idx]!;
              const gradId = `dawnBlob-${uid}-${idx}`;
              const webBlobStyle = isWeb
                ? ({
                    borderRadius: 999,
                    backgroundImage: webBlobGradients[idx],
                    willChange: 'transform',
                    ...(webBlobAnimations[idx]
                      ? { animation: webBlobAnimations[idx] }
                      : null),
                  } as Record<string, unknown>)
                : null;
              return (
                <Animated.View
                  key={`blob-${idx}`}
                  pointerEvents="none"
                  style={[
                    styles.cloudBlob,
                    webSoftBlurStyle,
                    webBlobStyle,
                    {
                      width: frame.width,
                      height: frame.height,
                      ...('left' in frame ? { left: frame.left } : {}),
                      ...('right' in frame ? { right: frame.right } : {}),
                      ...('top' in frame ? { top: frame.top } : {}),
                      ...('bottom' in frame ? { bottom: frame.bottom } : {}),
                      opacity: idx === 3 && isWeb ? 1 : tone.opacity,
                      transform:
                        !isWeb && motion.animateBreath
                          ? [
                              { translateX: motionSet.tx },
                              { translateY: motionSet.ty },
                              { scale: motionSet.sc },
                            ]
                          : [],
                    },
                  ]}
                >
                  {!isWeb ? (
                    <Svg width={frame.width} height={frame.height} viewBox="0 0 120 120">
                      <Defs>
                        <RadialGradient id={gradId} cx="50%" cy="50%" r="50%">
                          <Stop offset="0%" stopColor={tone.inner} stopOpacity={1} />
                          <Stop offset="56%" stopColor={tone.mid} stopOpacity={0.86} />
                          <Stop offset="100%" stopColor={tone.mid} stopOpacity={0} />
                        </RadialGradient>
                      </Defs>
                      <Circle cx="60" cy="60" r="60" fill={`url(#${gradId})`} />
                    </Svg>
                  ) : null}
                </Animated.View>
              );
            })}

            {/* 左上柔雾高光面纱（无生硬白线弧） */}
            {isWeb ? (
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, webVeilBgStyle]}
              />
            ) : (
              <Svg
                width={orbDiameter}
                height={orbDiameter}
                viewBox="0 0 160 160"
                pointerEvents="none"
                style={StyleSheet.absoluteFill}
              >
                <Defs>
                  <RadialGradient id={veilGradId} cx="35%" cy="24%" r="58%">
                    <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.48} />
                    <Stop offset="52%" stopColor="#FFFFFF" stopOpacity={0.08} />
                    <Stop offset="100%" stopColor="#FFFFFF" stopOpacity={0} />
                  </RadialGradient>
                </Defs>
                <Circle cx="80" cy="80" r="80" fill={`url(#${veilGradId})`} />
              </Svg>
            )}

            {/* 珠光内发光边沿层（压在漂移云雾上方，复刻 1A .cloud-sphere 内发光） */}
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { borderRadius: orbDiameter / 2 },
                webInnerRimStyle,
                !isWeb ? styles.nativeInnerRim : null,
              ]}
            />

            {/* 球心极简纯白图标 / 丝缎声纹 */}
            <View style={[styles.orbCenterContent, webGlyphShadowStyle]}>
              {isReviewed ? (
                <CheckIcon size={iconSize} color="#FFFFFF" strokeWidth={2.3} />
              ) : isPaused ? (
                <PauseGlyph size={iconSize} color="#FFFFFF" />
              ) : isMuted ? (
                <MicOffIcon
                  size={Math.round(orbDiameter * 0.16)}
                  color="#FFFFFF"
                  strokeWidth={1.8}
                />
              ) : isThinking ? (
                renderThinkingDots()
              ) : isConnecting ? (
                <ConnectingGlyph size={iconSize} color="#FFFFFF" />
              ) : isSpeaking && effectiveReduceMotion ? (
                <SpeakingGlyph size={iconSize} color="#FFFFFF" />
              ) : visualMode === 'idle' && idleGlyph ? idleGlyph : visualMode === 'idle' || effectiveReduceMotion ? (
                <MicIcon
                  size={Math.max(22, Math.round(orbDiameter * 0.17))}
                  color="rgba(255, 255, 255, 0.94)"
                  strokeWidth={1.75}
                />
              ) : (
                <View style={styles.centerWaveRow}>{renderCenterWaves()}</View>
              )}
            </View>
          </View>
        </Animated.View>
      </View>

      {/* 6) 状态胶囊严格位于球体下方（绝不压在球体上） */}
      {resolvedStatusLabel ? (
        <View
          style={[
            styles.statusPill,
            {
              backgroundColor: palette.badgeBg,
              borderColor: palette.badgeBorder,
              borderWidth: effectiveReduceMotion ? 1 : 0.75,
            },
          ]}
        >
          <View
            style={[
              styles.statusDot,
              { backgroundColor: palette.coreBottom },
            ]}
          />
          <Text style={[styles.statusText, { color: palette.badgeText }]}>
            {resolvedStatusLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
    alignItems: 'center',
  },
  visualStage: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  centeredAbsolute: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  floorShadow: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rippleRing: {
    position: 'absolute',
    backgroundColor: 'transparent',
  },
  thinkingTrack: {
    position: 'absolute',
    borderWidth: 1,
    backgroundColor: 'transparent',
    alignItems: 'center',
  },
  thinkingOrbitDot: {
    position: 'absolute',
    top: -3.5,
    width: 7,
    height: 7,
    borderRadius: 3.5,
    shadowOpacity: 0.6,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 3,
  },
  orbShadowShell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbCore: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  nativeInnerRim: {
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.52)',
  },
  cloudBlob: {
    position: 'absolute',
  },
  orbCenterContent: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 44,
  },
  centerBar: {
    width: 5,
    borderRadius: 999,
  },
  thinkingDotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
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
