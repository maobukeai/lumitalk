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
  LinearGradient,
  Path,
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
@keyframes dawnLiquidMorph {
  0%, 100% { border-radius: 50% 50% 50% 50% / 50% 50% 50% 50%; }
  25% { border-radius: 53% 47% 51% 49% / 48% 52% 48% 52%; }
  50% { border-radius: 48% 52% 47% 53% / 52% 48% 53% 47%; }
  75% { border-radius: 52% 48% 53% 47% / 49% 51% 47% 53%; }
}
`;

interface SilkRipple {
  r: number;
  alpha: number;
  color: string;
}

interface Liquid2APalette {
  readonly energy: number;
  readonly speed: number;
  readonly top: string;
  readonly mid: string;
  readonly deep: string;
  readonly heart: string;
  readonly accent: string;
  readonly gold: string;
  readonly wave: number;
  readonly warmMid: string;
  readonly shadow: string;
  readonly showRings: boolean;
  readonly showBars: boolean;
}

const LIQUID_2A_PALETTES: Record<VoiceOrbVisualMode, Liquid2APalette> = {
  idle: {
    energy: 0.24,
    speed: 0.68,
    top: '#FFFDF9',
    warmMid: '#FFE6C9',
    mid: '#FFB078',
    deep: '#EC7646',
    heart: '#E56632',
    accent: '#3FA486',
    gold: '#F6CB7F',
    wave: 0.3,
    shadow: 'rgba(236, 118, 70, 0.36)',
    showRings: true,
    showBars: true,
  },
  listening: {
    energy: 0.96,
    speed: 1.52,
    top: '#FFFBF2',
    warmMid: '#FFD9B0',
    mid: '#FF985A',
    deep: '#E25524',
    heart: '#D94819',
    accent: '#F2965A',
    gold: '#FFD58C',
    wave: 1.0,
    shadow: 'rgba(226, 85, 36, 0.44)',
    showRings: true,
    showBars: true,
  },
  thinking: {
    energy: 0.62,
    speed: 1.18,
    top: '#FFFDF5',
    warmMid: '#FFF0CB',
    mid: '#F4C977',
    deep: '#D58D3A',
    heart: '#C97E28',
    accent: '#1F735B',
    gold: '#F6D58D',
    wave: 0.46,
    shadow: 'rgba(213, 141, 58, 0.34)',
    showRings: true,
    showBars: true,
  },
  speaking: {
    energy: 0.88,
    speed: 1.38,
    top: '#FFFBF4',
    warmMid: '#FFE0BD',
    mid: '#FFA068',
    deep: '#E6683C',
    heart: '#DC5B2E',
    accent: '#2E9677',
    gold: '#FFD196',
    wave: 0.88,
    shadow: 'rgba(230, 104, 60, 0.40)',
    showRings: true,
    showBars: true,
  },
  connecting: {
    energy: 0.42,
    speed: 0.95,
    top: '#FFFDF7',
    warmMid: '#FFE6CA',
    mid: '#FFCE99',
    deep: '#EC8A54',
    heart: '#E07740',
    accent: '#3FA486',
    gold: '#F6CB7F',
    wave: 0.32,
    shadow: 'rgba(236, 138, 84, 0.34)',
    showRings: true,
    showBars: false,
  },
  reviewed: {
    energy: 0.2,
    speed: 0.48,
    top: '#F2FBF7',
    warmMid: '#C5E6D8',
    mid: '#8ACBB3',
    deep: '#3B8B6F',
    heart: '#2E7D62',
    accent: '#2E9172',
    gold: '#C5E6D8',
    wave: 0,
    shadow: 'rgba(59, 139, 111, 0.30)',
    showRings: false,
    showBars: false,
  },
  paused: {
    energy: 0.08,
    speed: 0,
    top: '#FAF6F0',
    warmMid: '#E9E0D5',
    mid: '#D6C9BA',
    deep: '#B0A497',
    heart: '#A69A8E',
    accent: '#8E847A',
    gold: '#E7DDD2',
    wave: 0,
    shadow: 'rgba(176, 164, 151, 0.24)',
    showRings: false,
    showBars: false,
  },
  muted: {
    energy: 0.08,
    speed: 0,
    top: '#F4F1EC',
    warmMid: '#DDD7D0',
    mid: '#C8C1B8',
    deep: '#A09890',
    heart: '#968E86',
    accent: '#837B73',
    gold: '#DFD9D2',
    wave: 0,
    shadow: 'rgba(160, 152, 144, 0.24)',
    showRings: false,
    showBars: false,
  },
};

function getWaveOrbitPoint(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tiltAngle: number,
  theta: number,
  waveAmp: number,
  waveFreq: number,
  wavePhase: number,
): { x: number; y: number; isFront: boolean } {
  const wave = waveAmp ? Math.sin(theta * waveFreq + wavePhase) * waveAmp : 0;
  const lx = Math.cos(theta) * (rx + wave);
  const ly = Math.sin(theta) * (ry + wave * 0.55);
  const c = Math.cos(tiltAngle);
  const s = Math.sin(tiltAngle);
  return {
    x: cx + lx * c - ly * s,
    y: cy + lx * s + ly * c,
    isFront: Math.sin(theta) >= 0,
  };
}

function traceRefinedBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  time: number,
  amp: number,
): void {
  const steps = 80;
  ctx.beginPath();
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const w =
      Math.sin(a * 2 + time * 1.15) * (amp * 0.58) +
      Math.cos(a * 3 - time * 0.92 + 0.8) * (amp * 0.42) +
      Math.sin(a * 4 + time * 1.55 - 0.6) * (amp * 0.22);
    const rr = r + w;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawWaveRingHalfV2(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tilt: number,
  isFront: boolean,
  rgb: string,
  waveAmp: number,
  phase: number,
  lineW: number,
): void {
  const segs = 48;
  const start = isFront ? 0 : Math.PI;
  const depth = isFront ? 1.0 : 0.62;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  for (let i = 0; i <= segs; i += 1) {
    const theta = start + (i / segs) * Math.PI;
    const pt = getWaveOrbitPoint(cx, cy, rx, ry, tilt, theta, waveAmp, 5, phase);
    if (i === 0) ctx.moveTo(pt.x, pt.y);
    else ctx.lineTo(pt.x, pt.y);
  }
  ctx.strokeStyle = `rgba(${rgb}, ${0.24 * depth})`;
  ctx.lineWidth = lineW * 3.1;
  ctx.stroke();

  ctx.strokeStyle = `rgba(${rgb}, ${0.78 * depth})`;
  ctx.lineWidth = lineW;
  ctx.stroke();
  ctx.restore();
}

function drawGlossPearlV2(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tilt: number,
  theta: number,
  baseColor: string,
  rimColor: string,
  isFrontLayer: boolean,
  waveAmp: number,
  phase: number,
  scale: number,
): void {
  const head = getWaveOrbitPoint(cx, cy, rx, ry, tilt, theta, waveAmp, 5, phase);
  if (head.isFront !== isFrontLayer) return;

  for (let i = 1; i <= 8; i += 1) {
    const f = i / 8;
    const pt = getWaveOrbitPoint(
      cx,
      cy,
      rx,
      ry,
      tilt,
      theta - f * 0.24,
      waveAmp,
      5,
      phase,
    );
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 2.5 * scale * (1 - f * 0.72), 0, Math.PI * 2);
    ctx.fillStyle = baseColor;
    ctx.globalAlpha = (1 - f) * 0.36;
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const pr = (isFrontLayer ? 5.8 : 4.6) * scale;
  const halo = ctx.createRadialGradient(head.x, head.y, 1 * scale, head.x, head.y, pr * 2.1);
  halo.addColorStop(0, `${baseColor}88`);
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(head.x, head.y, pr * 2.1, 0, Math.PI * 2);
  ctx.fill();

  const pg = ctx.createRadialGradient(
    head.x - pr * 0.32,
    head.y - pr * 0.36,
    0.4 * scale,
    head.x,
    head.y,
    pr,
  );
  pg.addColorStop(0, '#FFFFFF');
  pg.addColorStop(0.45, baseColor);
  pg.addColorStop(1, rimColor);
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(head.x, head.y, pr, 0, Math.PI * 2);
  ctx.fill();
}

function drawGlassSpecularV2(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  intensity: number,
  scale: number,
): void {
  const pad = 24 * scale;
  ctx.save();

  // 右下内部暖色焦散反光（Caustic bounce）
  const caustic = ctx.createRadialGradient(
    cx + r * 0.34,
    cy + r * 0.44,
    r * 0.04,
    cx + r * 0.26,
    cy + r * 0.34,
    r * 0.66,
  );
  caustic.addColorStop(0, `rgba(255, 245, 224, ${0.42 * intensity})`);
  caustic.addColorStop(0.55, `rgba(255, 214, 168, ${0.14 * intensity})`);
  caustic.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = caustic;
  ctx.fillRect(cx - r - pad, cy - r - pad, (r + pad) * 2, (r + pad) * 2);

  // 左上柔雾高光面
  const softSpec = ctx.createRadialGradient(
    cx - r * 0.32,
    cy - r * 0.42,
    r * 0.04,
    cx - r * 0.24,
    cy - r * 0.34,
    r * 0.72,
  );
  softSpec.addColorStop(0, `rgba(255, 255, 255, ${0.86 * intensity})`);
  softSpec.addColorStop(0.36, `rgba(255, 255, 255, ${0.24 * intensity})`);
  softSpec.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = softSpec;
  ctx.fillRect(cx - r - pad, cy - r - pad, (r + pad) * 2, (r + pad) * 2);

  // 弯曲月牙形玻璃高光弧 + 次级高光点
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.68);
  ctx.beginPath();
  ctx.ellipse(-r * 0.04, -r * 0.04, r * 0.82, r * 0.76, 0, Math.PI * 1.18, Math.PI * 1.72);
  ctx.strokeStyle = `rgba(255, 255, 255, ${0.88 * intensity})`;
  ctx.lineWidth = 3.2 * scale;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(255, 255, 255, 0.75)';
  ctx.shadowBlur = 6 * scale;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(r * 0.44, -r * 0.63, 2.3 * scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.fill();
  ctx.restore();
  ctx.restore();
}

function fillRoundedPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
  ctx.fill();
}

function drawUnifiedLiquidOrb2A(
  canvas: unknown,
  params: {
    width: number;
    height: number;
    orbDiameter: number;
    time: number;
    energy: number;
    pressScale: number;
    squash: number;
    tiltX: number;
    tiltY: number;
    visualMode: VoiceOrbVisualMode;
    isListening: boolean;
    isThinking: boolean;
    audioLevel: number;
    isStatic: boolean;
    ripples: readonly SilkRipple[];
  },
): void {
  const el = canvas as HTMLCanvasElement | null;
  if (!el || typeof el.getContext !== 'function') return;
  const ctx = el.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(2, (globalThis as { devicePixelRatio?: number }).devicePixelRatio || 1);
  const w = Math.max(120, Math.round(params.width));
  const h = Math.max(100, Math.round(params.height));
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const scale = params.orbDiameter / 152;
  const meta = LIQUID_2A_PALETTES[params.visualMode];
  const { time: t, energy, tiltX, tiltY, pressScale, squash, isThinking, isListening } = params;
  const cx = w / 2 + tiltX;
  const cy = h / 2 - 2 * scale + tiltY;

  // 1) 暖杏 + 松绿双色柔雾环境光晕
  const ambientR = Math.min(w * 0.46, h * 0.48, (128 + energy * 20) * scale);
  const ambient = ctx.createRadialGradient(cx, cy, 18 * scale, cx, cy, ambientR);
  ambient.addColorStop(0, `${meta.mid}5E`);
  ambient.addColorStop(0.52, `${meta.accent}22`);
  ambient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = ambient;
  ctx.beginPath();
  ctx.arc(cx, cy, ambientR, 0, Math.PI * 2);
  ctx.fill();

  // 2) 扩散涟漪
  if (params.ripples.length > 0) {
    for (const rp of params.ripples) {
      if (rp.alpha <= 0.01) continue;
      ctx.save();
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = Math.max(0, Math.min(1, rp.alpha));
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(cx, cy, rp.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  const breath = params.isStatic ? 1 : 1 + Math.sin(t * 2.05) * (0.022 + energy * 0.028);
  const baseR = 62 * scale * breath * pressScale;
  const coreR = baseR * 0.98;
  const sx = 1 + squash;
  const sy = 1 - squash * 0.72;

  const waveAmp = (2.2 + energy * 5.8) * scale;
  const r1Tilt = -0.32 + Math.sin(t * 0.44) * 0.1 + tiltY * 0.012;
  const r2Tilt = 0.5 + Math.cos(t * 0.38) * 0.1 - tiltX * 0.012;
  const r1Rx = (104 + energy * 8) * scale;
  const r1Ry = (35 + energy * 4) * scale;
  const r2Rx = (95 + energy * 7) * scale;
  const r2Ry = (42 + energy * 4) * scale;
  const p1 = -t * 3.8;
  const p2 = t * 3.2 + 1.5;

  // 3) 后景声浪涟漪环 + 立体高光珍珠
  if (meta.showRings) {
    drawWaveRingHalfV2(ctx, cx, cy, r1Rx, r1Ry, r1Tilt, false, '242, 146, 86', waveAmp, p1, 1.8 * scale);
    drawWaveRingHalfV2(ctx, cx, cy, r2Rx, r2Ry, r2Tilt, false, '56, 158, 128', waveAmp * 0.85, p2, 1.5 * scale);
    drawGlossPearlV2(ctx, cx, cy, r1Rx, r1Ry, r1Tilt, t * 1.05, '#FFB980', '#DF6E3A', false, waveAmp, p1, scale);
    drawGlossPearlV2(ctx, cx, cy, r2Rx, r2Ry, r2Tilt, -t * 0.88 + 2.2, '#7CD1B4', '#267D62', false, waveAmp * 0.85, p2, scale);
  }

  // 4) 中央高通透琉璃凝珠（V2 · 折射琥珀光核 + 月牙高光 + 金绿 Fresnel 边）
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(sx, sy);
  ctx.translate(-cx, -cy);

  const amp = (1.1 + energy * 2.4) * scale;
  ctx.save();
  traceRefinedBlob(ctx, cx, cy, coreR, t, amp);

  ctx.save();
  ctx.shadowColor = meta.shadow;
  ctx.shadowBlur = (30 + energy * 14) * scale;
  ctx.shadowOffsetY = 13 * scale;
  ctx.fillStyle = '#FFF5EA';
  ctx.fill();
  ctx.restore();

  ctx.clip();

  const pad = 26 * scale;
  // 高通透琉璃折射底：中心深暖琥珀，外圈柔霜白光边
  const shell = ctx.createRadialGradient(
    cx + coreR * 0.08,
    cy + coreR * 0.12,
    coreR * 0.12,
    cx,
    cy,
    coreR * 1.08,
  );
  shell.addColorStop(0, meta.heart);
  shell.addColorStop(0.52, meta.mid);
  shell.addColorStop(0.84, meta.warmMid);
  shell.addColorStop(1, '#FFFDF8');
  ctx.fillStyle = shell;
  ctx.fillRect(cx - coreR - pad, cy - coreR - pad, (coreR + pad) * 2, (coreR + pad) * 2);

  // 内部悬浮光核（轻微呼吸）
  const coreShiftX = Math.cos(t * 0.85) * coreR * 0.16;
  const coreShiftY = Math.sin(t * 0.72) * coreR * 0.14;
  const innerHeart = ctx.createRadialGradient(
    cx + coreShiftX,
    cy + coreShiftY,
    coreR * 0.04,
    cx + coreShiftX,
    cy + coreShiftY,
    coreR * 0.78,
  );
  innerHeart.addColorStop(0, 'rgba(255, 232, 198, 0.72)');
  innerHeart.addColorStop(0.42, 'rgba(242, 134, 88, 0.28)');
  innerHeart.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = innerHeart;
  ctx.fillRect(cx - coreR - pad, cy - coreR - pad, (coreR + pad) * 2, (coreR + pad) * 2);

  // 顶部一抹清透松雾折射（与外围翡翠珍珠呼应）
  const mintRef = ctx.createRadialGradient(
    cx - coreR * 0.36,
    cy - coreR * 0.32,
    4 * scale,
    cx - coreR * 0.32,
    cy - coreR * 0.28,
    coreR * 0.65,
  );
  mintRef.addColorStop(
    0,
    isThinking ? 'rgba(63, 164, 134, 0.34)' : 'rgba(157, 224, 200, 0.26)',
  );
  mintRef.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mintRef;
  ctx.fillRect(cx - coreR - pad, cy - coreR - pad, (coreR + pad) * 2, (coreR + pad) * 2);

  drawGlassSpecularV2(ctx, cx, cy, coreR, 1.05, scale);

  // 金↔松绿 Fresnel 边缘折射
  traceRefinedBlob(ctx, cx, cy, coreR, t, amp);
  const rim = ctx.createLinearGradient(cx - coreR, cy - coreR, cx + coreR, cy + coreR);
  rim.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
  rim.addColorStop(0.48, 'rgba(246, 203, 127, 0.72)');
  rim.addColorStop(1, 'rgba(63, 164, 134, 0.62)');
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2.0 * scale;
  ctx.stroke();

  ctx.restore();
  ctx.restore();

  // 5) 前景声浪涟漪环 + 立体高光珍珠（真 3D 前后遮挡）
  if (meta.showRings) {
    drawWaveRingHalfV2(ctx, cx, cy, r1Rx, r1Ry, r1Tilt, true, '242, 146, 86', waveAmp, p1, 2.0 * scale);
    drawWaveRingHalfV2(ctx, cx, cy, r2Rx, r2Ry, r2Tilt, true, '56, 158, 128', waveAmp * 0.85, p2, 1.7 * scale);
    drawGlossPearlV2(ctx, cx, cy, r1Rx, r1Ry, r1Tilt, t * 1.05, '#FFB980', '#DF6E3A', true, waveAmp, p1, scale);
    drawGlossPearlV2(ctx, cx, cy, r2Rx, r2Ry, r2Tilt, -t * 0.88 + 2.2, '#7CD1B4', '#267D62', true, waveAmp * 0.85, p2, scale);
  }

  // 6) 球心 5 根暖影纯白声纹条
  if (meta.showBars) {
    const peaks = [0.34, 0.62, 1.0, 0.68, 0.38];
    const spacing = 10.6 * scale;
    const barW = 5.0 * scale;
    const maxH = 38 * scale;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
    ctx.shadowColor = 'rgba(176, 68, 18, 0.28)';
    ctx.shadowBlur = 10 * scale;
    ctx.shadowOffsetY = 2 * scale;
    for (let i = 0; i < 5; i += 1) {
      const bx = cx + (i - 2) * spacing;
      let barH: number;
      if (isThinking) {
        const dot = 0.5 + 0.5 * Math.sin(t * 4.8 - i * 0.85);
        barH = (8 + dot * (10 + peaks[i]! * 8)) * scale;
      } else {
        const cadence =
          0.44 + 0.56 * Math.sin(t * 3.9 + i * 0.92 + Math.cos(t * 2.1 + i));
        const idleWave = 0.58 + 0.22 * Math.sin(t * 2.4 + i * 0.8);
        const liveCadence = isListening
          ? Math.max(cadence, Math.min(1, params.audioLevel * 0.95))
          : cadence;
        const ratio =
          idleWave * (1 - meta.wave) + (0.28 + liveCadence * 0.72) * meta.wave;
        barH = Math.max(8 * scale, peaks[i]! * maxH * ratio);
      }
      fillRoundedPill(ctx, bx - barW / 2, cy - barH / 2, barW, barH, barW / 2);
    }
    ctx.restore();
  }
}

function getSilkOrbitPoint(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  tiltAngle: number,
  theta: number,
): { x: number; y: number; isFront: boolean } {
  const lx = Math.cos(theta) * rx;
  const ly = Math.sin(theta) * ry;
  const c = Math.cos(tiltAngle);
  const s = Math.sin(tiltAngle);
  return {
    x: cx + lx * c - ly * s,
    y: cy + lx * s + ly * c,
    isFront: Math.sin(theta) >= 0,
  };
}

function drawSilkRingLayer(
  canvas: unknown,
  layer: 'back' | 'front',
  params: {
    width: number;
    height: number;
    orbDiameter: number;
    time: number;
    energy: number;
    tiltX: number;
    tiltY: number;
    isThinking: boolean;
    ripples: readonly SilkRipple[];
  },
): void {
  const el = canvas as HTMLCanvasElement | null;
  if (!el || typeof el.getContext !== 'function') return;
  const ctx = el.getContext('2d');
  if (!ctx) return;

  const dpr = Math.min(2, (globalThis as { devicePixelRatio?: number }).devicePixelRatio || 1);
  const w = Math.max(100, Math.round(params.width));
  const h = Math.max(80, Math.round(params.height));
  if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
    el.width = Math.round(w * dpr);
    el.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  const r = params.orbDiameter / 2;
  const { time, energy, tiltX, tiltY, isThinking } = params;

  // 后层先绘制点击/说话触发的双色扩散涟漪
  if (layer === 'back' && params.ripples.length > 0) {
    for (const rp of params.ripples) {
      if (rp.alpha <= 0.01) continue;
      ctx.save();
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = Math.max(0, Math.min(1, rp.alpha));
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, rp.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  const rings = [
    {
      rx: r * (1.56 + energy * 0.1),
      ry: r * (0.52 + energy * 0.06),
      tilt: -0.34 + Math.sin(time * 0.42) * 0.13 + tiltY * 0.08,
      cEdge: isThinking ? 'rgba(229,162,88,0.16)' : 'rgba(242,150,90,0.16)',
      cMid: isThinking ? 'rgba(235,172,96,0.58)' : 'rgba(242,150,90,0.68)',
      beadColor: isThinking ? '#E5A258' : '#F28E4C',
      theta: time * 1.12,
      lineWidth: layer === 'front' ? 1.85 : 1.55,
      tail: 0.34,
    },
    {
      rx: r * (1.44 + energy * 0.08),
      ry: r * (0.64 + energy * 0.05),
      tilt: 0.52 + Math.cos(time * 0.36) * 0.11 - tiltX * 0.07,
      cEdge: 'rgba(56,158,128,0.12)',
      cMid: isThinking ? 'rgba(31,111,87,0.58)' : 'rgba(56,158,128,0.54)',
      beadColor: isThinking ? '#1F6F57' : '#3FA184',
      theta: -time * 0.9 + 2.4,
      lineWidth: layer === 'front' ? 1.55 : 1.3,
      tail: 0.28,
    },
  ];

  const isFrontLayer = layer === 'front';
  for (const rg of rings) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rg.tilt);
    const grad = ctx.createLinearGradient(-rg.rx, 0, rg.rx, 0);
    grad.addColorStop(0, rg.cEdge);
    grad.addColorStop(0.5, rg.cMid);
    grad.addColorStop(1, rg.cEdge);
    ctx.strokeStyle = grad;
    ctx.lineWidth = rg.lineWidth;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (isFrontLayer) {
      ctx.ellipse(0, 0, rg.rx, rg.ry, 0, 0, Math.PI);
    } else {
      ctx.ellipse(0, 0, rg.rx, rg.ry, 0, Math.PI, Math.PI * 2);
    }
    ctx.stroke();
    ctx.restore();

    const head = getSilkOrbitPoint(cx, cy, rg.rx, rg.ry, rg.tilt, rg.theta);
    if (head.isFront !== isFrontLayer) continue;

    // 柔和拖尾
    const tailSteps = 10;
    for (let i = 1; i <= tailSteps; i += 1) {
      const frac = i / tailSteps;
      const pt = getSilkOrbitPoint(
        cx,
        cy,
        rg.rx,
        rg.ry,
        rg.tilt,
        rg.theta - frac * rg.tail,
      );
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.7 * (1 - frac * 0.7), 0, Math.PI * 2);
      ctx.fillStyle = rg.beadColor;
      ctx.globalAlpha = (1 - frac) * 0.56;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    const glow = ctx.createRadialGradient(head.x, head.y, 0.8, head.x, head.y, 8.5);
    glow.addColorStop(0, '#FFFFFF');
    glow.addColorStop(0.36, rg.beadColor);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(head.x, head.y, 8.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

function NativeSilkRingHalf({
  layer,
  width,
  height,
  orbDiameter,
  isThinking,
  uid,
}: {
  layer: 'back' | 'front';
  width: number;
  height: number;
  orbDiameter: number;
  isThinking: boolean;
  uid: string;
}): React.JSX.Element {
  const cx = width / 2;
  const cy = height / 2;
  const rx1 = orbDiameter * 0.79;
  const ry1 = orbDiameter * 0.27;
  const rx2 = orbDiameter * 0.73;
  const ry2 = orbDiameter * 0.33;
  const sweep = layer === 'front' ? 1 : 0;
  const d1 = `M ${cx - rx1} ${cy} A ${rx1} ${ry1} 0 0 ${sweep} ${cx + rx1} ${cy}`;
  const d2 = `M ${cx - rx2} ${cy} A ${rx2} ${ry2} 0 0 ${sweep} ${cx + rx2} ${cy}`;
  const g1 = `silkG1-${uid}-${layer}`;
  const g2 = `silkG2-${uid}-${layer}`;
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <Defs>
        <LinearGradient id={g1} x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor="#F2965A" stopOpacity={0.14} />
          <Stop offset="50%" stopColor={isThinking ? '#E5A258' : '#F2965A'} stopOpacity={layer === 'front' ? 0.68 : 0.42} />
          <Stop offset="100%" stopColor="#F2965A" stopOpacity={0.14} />
        </LinearGradient>
        <LinearGradient id={g2} x1="0%" y1="0%" x2="100%" y2="0%">
          <Stop offset="0%" stopColor="#389E80" stopOpacity={0.12} />
          <Stop offset="50%" stopColor={isThinking ? '#1F6F57' : '#3FA184'} stopOpacity={layer === 'front' ? 0.54 : 0.34} />
          <Stop offset="100%" stopColor="#389E80" stopOpacity={0.12} />
        </LinearGradient>
      </Defs>
      <Path d={d1} stroke={`url(#${g1})`} strokeWidth={layer === 'front' ? 1.8 : 1.4} fill="none" strokeLinecap="round" transform={`rotate(-19 ${cx} ${cy})`} />
      <Path d={d2} stroke={`url(#${g2})`} strokeWidth={layer === 'front' ? 1.5 : 1.2} fill="none" strokeLinecap="round" transform={`rotate(29 ${cx} ${cy})`} />
      {layer === 'front' ? (
        <>
          <Circle cx={cx + rx1 * 0.68} cy={cy + ry1 * 0.72} r={3.2} fill={isThinking ? '#E5A258' : '#F28E4C'} transform={`rotate(-19 ${cx} ${cy})`} />
          <Circle cx={cx - rx2 * 0.56} cy={cy + ry2 * 0.82} r={2.8} fill={isThinking ? '#1F6F57' : '#3FA184'} transform={`rotate(29 ${cx} ${cy})`} />
        </>
      ) : null}
    </Svg>
  );
}

function ensureWebDawnOrbStyles(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head) return;
  const existing = doc.getElementById(DAWN_ORB_WEB_STYLE_ID);
  if (existing) {
    if (existing.textContent !== DAWN_ORB_WEB_KEYFRAMES) {
      existing.textContent = DAWN_ORB_WEB_KEYFRAMES;
    }
    return;
  }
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

  // 1A Web 60fps 真实弹簧物理引擎 refs（叠加 2A 双层 3D 琉璃丝绸环 Canvas）
  const webStageRef = useRef<unknown>(null);
  const webRigRef = useRef<unknown>(null);
  const webFloorRef = useRef<unknown>(null);
  const webHaloRef = useRef<unknown>(null);
  const webBackRingCanvasRef = useRef<unknown>(null);
  const webFrontRingCanvasRef = useRef<unknown>(null);
  const webLiquidCanvasRef = useRef<unknown>(null);
  const webWaveDotRefs = useRef<(unknown | null)[]>([null, null, null, null, null]);
  const orbDiameter = diameter;
  const useUnifiedWeb2ACanvas = isWeb && orbDiameter >= 96 && !idleGlyph;
  const liquidCanvasW = Math.round(orbDiameter * 2.08);
  const liquidCanvasH = Math.round(orbDiameter * 1.66);
  const showSilkRings =
    !useUnifiedWeb2ACanvas &&
    orbDiameter >= 96 &&
    !isPaused &&
    !isMuted &&
    !isReviewed;
  const ringCanvasW = Math.round(orbDiameter * 1.88);
  const ringCanvasH = Math.round(orbDiameter * 1.52);
  const webModeRef = useRef<{
    visualMode: VoiceOrbVisualMode;
    isListening: boolean;
    isThinking: boolean;
    isSpeaking: boolean;
    animateBreath: boolean;
    reduceMotion: boolean;
    audioLevel: number;
    orbDiameter: number;
    useUnifiedWeb2ACanvas: boolean;
    liquidCanvasW: number;
    liquidCanvasH: number;
    showSilkRings: boolean;
    ringCanvasW: number;
    ringCanvasH: number;
  }>({
    visualMode,
    isListening,
    isThinking,
    isSpeaking,
    animateBreath: motion.animateBreath,
    reduceMotion: effectiveReduceMotion,
    audioLevel: clampedLevel,
    orbDiameter,
    useUnifiedWeb2ACanvas,
    liquidCanvasW,
    liquidCanvasH,
    showSilkRings,
    ringCanvasW,
    ringCanvasH,
  });
  webModeRef.current = {
    visualMode,
    isListening,
    isThinking,
    isSpeaking,
    animateBreath: motion.animateBreath,
    reduceMotion: effectiveReduceMotion,
    audioLevel: clampedLevel,
    orbDiameter,
    useUnifiedWeb2ACanvas,
    liquidCanvasW,
    liquidCanvasH,
    showSilkRings,
    ringCanvasW,
    ringCanvasH,
  };
  const webPhysRef = useRef({
    energy: 0.24,
    energyV: 0,
    speed: 0.68,
    listenMix: 0,
    listenV: 0,
    thinkMix: 0,
    thinkV: 0,
    pressScale: 1,
    pressV: 0,
    squash: 0,
    squashV: 0,
    tiltX: 0,
    tiltXV: 0,
    tiltY: 0,
    tiltYV: 0,
    tiltTargetX: 0,
    tiltTargetY: 0,
    pointerDown: false,
    ripples: [] as SilkRipple[],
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
        pointerDown: false,
        tiltX: 0,
        tiltY: 0,
        tiltXV: 0,
        tiltYV: 0,
        tiltTargetX: 0,
        tiltTargetY: 0,
        pressScale: 1,
        pressV: 0,
        squash: 0,
        squashV: 0,
        ripples: [],
      });
      if (useUnifiedWeb2ACanvas) {
        const meta = LIQUID_2A_PALETTES[visualMode];
        drawUnifiedLiquidOrb2A(webLiquidCanvasRef.current, {
          width: liquidCanvasW,
          height: liquidCanvasH,
          orbDiameter,
          time: 1.35,
          energy: meta.energy,
          pressScale: 1,
          squash: 0,
          tiltX: 0,
          tiltY: 0,
          visualMode,
          isListening,
          isThinking,
          audioLevel: clampedLevel,
          isStatic: true,
          ripples: [],
        });
      } else if (showSilkRings) {
        const staticParams = {
          width: ringCanvasW,
          height: ringCanvasH,
          orbDiameter,
          time: 0.65,
          energy: 0.2,
          tiltX: 0,
          tiltY: 0,
          isThinking,
          ripples: [] as SilkRipple[],
        };
        drawSilkRingLayer(webBackRingCanvasRef.current, 'back', staticParams);
        drawSilkRingLayer(webFrontRingCanvasRef.current, 'front', staticParams);
      }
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

      if (cfg.useUnifiedWeb2ACanvas) {
        const meta = LIQUID_2A_PALETTES[cfg.visualMode];
        const scale = cfg.orbDiameter / 152;
        ph.energy += (meta.energy - ph.energy) * Math.min(1, dt * 4.5);
        ph.speed += (meta.speed - ph.speed) * Math.min(1, dt * 4.5);
        if (!isReduce) {
          animTime += dt * ph.speed;
        }

        ph.tiltX += (ph.tiltTargetX - ph.tiltX) * Math.min(1, dt * 6);
        ph.tiltY += (ph.tiltTargetY - ph.tiltY) * Math.min(1, dt * 6);

        ph.pressV =
          (ph.pressV + ((ph.pointerDown ? 0.9 : 1) - ph.pressScale) * 200 * dt) *
          Math.exp(-9.5 * dt);
        ph.pressScale += ph.pressV * dt;
        ph.squashV =
          (ph.squashV + (0 - ph.squash) * 180 * dt) * Math.exp(-8.5 * dt);
        ph.squash += ph.squashV * dt;

        if (
          meta.showRings &&
          (cfg.isListening || cfg.isSpeaking) &&
          ph.ripples.length < 5 &&
          Math.random() < dt * 1.1
        ) {
          ph.ripples.push({
            r: 62 * scale,
            alpha: 0.34,
            color: Math.random() > 0.45 ? meta.mid : meta.accent,
          });
        }
        if (ph.ripples.length > 0) {
          ph.ripples = ph.ripples
            .map((rp) => ({
              ...rp,
              r: rp.r + dt * (48 + ph.energy * 34) * scale,
              alpha: rp.alpha - dt * 0.56,
            }))
            .filter((rp) => rp.alpha > 0.01);
        }

        drawUnifiedLiquidOrb2A(webLiquidCanvasRef.current, {
          width: cfg.liquidCanvasW,
          height: cfg.liquidCanvasH,
          orbDiameter: cfg.orbDiameter,
          time: animTime,
          energy: ph.energy,
          pressScale: ph.pressScale,
          squash: ph.squash,
          tiltX: ph.tiltX,
          tiltY: ph.tiltY,
          visualMode: cfg.visualMode,
          isListening: cfg.isListening,
          isThinking: cfg.isThinking,
          audioLevel: cfg.audioLevel,
          isStatic: isReduce,
          ripples: ph.ripples,
        });

        frameId = raf(tick);
        return;
      }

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
        ph.pointerDown ? 0.9 : 1,
        280,
        14,
        dt,
      );
      [ph.squash, ph.squashV] = springStep1A(
        ph.squash,
        ph.squashV,
        0,
        190,
        9.5,
        dt,
      );
      [ph.tiltX, ph.tiltXV] = springStep1A(ph.tiltX, ph.tiltXV, 0, 42, 7, dt);
      [ph.tiltY, ph.tiltYV] = springStep1A(ph.tiltY, ph.tiltYV, 0, 42, 7, dt);

      // 收音/回应时自然偶发双色柔波涟漪
      if (
        cfg.showSilkRings &&
        (cfg.isListening || cfg.isSpeaking) &&
        ph.ripples.length < 4 &&
        Math.random() < dt * 0.95
      ) {
        ph.ripples.push({
          r: cfg.orbDiameter * 0.5,
          alpha: 0.34,
          color: Math.random() > 0.45 ? '#F2965A' : '#3FA184',
        });
      }
      if (ph.ripples.length > 0) {
        ph.ripples = ph.ripples
          .map((rp) => ({
            ...rp,
            r: rp.r + dt * (44 + ph.energy * 32),
            alpha: rp.alpha - dt * 0.58,
          }))
          .filter((rp) => rp.alpha > 0.01);
      }

      const cadence = speechCadence1A(animTime);
      const voiceBase = cfg.isListening
        ? Math.max(cadence, cfg.audioLevel * 0.95)
        : cadence;
      const voice = isReduce ? 0.35 * ph.listenMix : ph.listenMix * voiceBase;
      const floatYVal = isReduce
        ? 0
        : Math.sin(animTime * 1.35) * (4.5 - ph.listenMix * 2);
      const scaleVal = ph.pressScale * (1 + voice * 0.065 + ph.thinkMix * 0.015);
      const sX = scaleVal * (1 + ph.squash);
      const sY = scaleVal * (1 - ph.squash * 0.72);

      const rigEl = webRigRef.current as HTMLElement | null;
      if (rigEl && rigEl.style) {
        rigEl.style.transform = `translate3d(${(ph.tiltX * 5).toFixed(2)}px, ${(
          floatYVal +
          ph.tiltY * 5
        ).toFixed(2)}px, 0) scaleX(${sX.toFixed(4)}) scaleY(${sY.toFixed(4)})`;
      }
      if (cfg.showSilkRings) {
        const ringParams = {
          width: cfg.ringCanvasW,
          height: cfg.ringCanvasH,
          orbDiameter: cfg.orbDiameter,
          time: animTime * (cfg.isListening ? 1.48 : cfg.isSpeaking ? 1.32 : cfg.isThinking ? 1.18 : 0.78),
          energy: ph.energy,
          tiltX: ph.tiltX,
          tiltY: ph.tiltY,
          isThinking: cfg.isThinking,
          ripples: ph.ripples,
        };
        drawSilkRingLayer(webBackRingCanvasRef.current, 'back', ringParams);
        drawSilkRingLayer(webFrontRingCanvasRef.current, 'front', ringParams);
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

      if (!cfg.isThinking) {
        const idleRatios = [0.34, 0.62, 1.0, 0.68, 0.38];
        for (let i = 0; i < 5; i += 1) {
          const dotEl = webWaveDotRefs.current[i] as HTMLElement | null;
          if (!dotEl || !dotEl.style) continue;
          const activeRatio = isReduce
            ? idleRatios[i]!
            : cfg.isListening
              ? 0.42 +
                (Math.sin(animTime * 8.8 + i * 1.0) * 0.5 + 0.5) *
                  (0.85 + voice * 0.72)
              : cfg.isSpeaking
                ? 0.45 +
                  (Math.sin(animTime * 5.4 - i * 0.85) * 0.5 + 0.5) * 0.68
                : 0.64 + Math.sin(animTime * 2.25 + i * 0.78) * 0.24;
          const hScale = cfg.isListening || cfg.isSpeaking
            ? Math.max(0.35, activeRatio)
            : activeRatio;
          dotEl.style.transform = `scaleY(${hScale.toFixed(3)})`;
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
      const ph = webPhysRef.current;
      if (!inside) {
        if (webModeRef.current.useUnifiedWeb2ACanvas) {
          ph.tiltTargetX = 0;
          ph.tiltTargetY = 0;
        }
        return;
      }
      const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
      const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
      if (webModeRef.current.useUnifiedWeb2ACanvas) {
        ph.tiltTargetX = nx * 8;
        ph.tiltTargetY = ny * 6;
      } else {
        ph.tiltX = nx;
        ph.tiltY = ny;
      }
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
        const ph = webPhysRef.current;
        const cfg = webModeRef.current;
        if (!ph.pointerDown) {
          if (cfg.useUnifiedWeb2ACanvas) {
            const meta = LIQUID_2A_PALETTES[cfg.visualMode];
            const scale = cfg.orbDiameter / 152;
            ph.pressScale = 0.88;
            ph.pressV = 0;
            ph.squash = 0.14;
            ph.squashV = 0;
            ph.ripples.push(
              { r: 58 * scale, alpha: 0.72, color: meta.deep },
              { r: 44 * scale, alpha: 0.5, color: meta.accent },
            );
          } else {
            ph.squash = 0.11;
            ph.squashV = 0;
            if (cfg.showSilkRings) {
              const baseR = cfg.orbDiameter * 0.49;
              ph.ripples.push(
                { r: baseR, alpha: 0.68, color: '#EE7842' },
                { r: baseR * 0.82, alpha: 0.48, color: '#3FA184' },
              );
            }
          }
        }
        ph.pointerDown = true;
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
  }, [isWeb, runWebMotion, useUnifiedWeb2ACanvas, liquidCanvasW, liquidCanvasH, showSilkRings, ringCanvasW, ringCanvasH, orbDiameter, visualMode, isListening, isThinking, clampedLevel]);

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
          const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.5) * 2));
          const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
          if (useUnifiedWeb2ACanvas) {
            ph.tiltTargetX = nx * 8;
            ph.tiltTargetY = ny * 6;
          } else {
            ph.tiltX = nx;
            ph.tiltY = ny;
          }
        },
        onPointerDown: () => {
          const ph = webPhysRef.current;
          if (!ph.pointerDown) {
            if (useUnifiedWeb2ACanvas) {
              const meta = LIQUID_2A_PALETTES[visualMode];
              const scale = orbDiameter / 152;
              ph.pressScale = 0.88;
              ph.pressV = 0;
              ph.squash = 0.14;
              ph.squashV = 0;
              ph.ripples.push(
                { r: 58 * scale, alpha: 0.72, color: meta.deep },
                { r: 44 * scale, alpha: 0.5, color: meta.accent },
              );
            } else {
              ph.squash = 0.11;
              ph.squashV = 0;
              if (showSilkRings) {
                const baseR = orbDiameter * 0.49;
                ph.ripples.push(
                  { r: baseR, alpha: 0.68, color: '#EE7842' },
                  { r: baseR * 0.82, alpha: 0.48, color: '#3FA184' },
                );
              }
            }
          }
          ph.pointerDown = true;
        },
        onPointerUp: () => {
          webPhysRef.current.pointerDown = false;
        },
        onPointerLeave: () => {
          webPhysRef.current.pointerDown = false;
          if (useUnifiedWeb2ACanvas) {
            webPhysRef.current.tiltTargetX = 0;
            webPhysRef.current.tiltTargetY = 0;
          }
        },
        onPointerCancel: () => {
          webPhysRef.current.pointerDown = false;
        },
      } as Record<string, unknown>)
    : null;

  const webLiquidMorphAnim =
    runWebMotion && !isPaused && !isMuted && !isReviewed
      ? `dawnLiquidMorph ${isListening ? '3.4s' : isThinking ? '4.8s' : '7.4s'} ease-in-out infinite`
      : '';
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
    const waveRatios = [0.36, 0.62, 1.0, 0.68, 0.38];
    const maxWaveH = Math.max(24, Math.round(orbDiameter * 0.28));
    if (isWeb) {
      return waveRatios.map((ratio, index) => (
        <View
          key={`cw-web-${index}`}
          ref={(node) => {
            webWaveDotRefs.current[index] = node;
          }}
          style={[
            styles.centerBar,
            {
              width: Math.max(4, Math.round(orbDiameter * 0.036)),
              height: Math.max(8, Math.round(maxWaveH * ratio)),
              backgroundColor: 'rgba(255, 255, 255, 0.96)',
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
        {useUnifiedWeb2ACanvas ? (
          <>
            <View
              pointerEvents="none"
              style={[
                styles.centeredAbsolute,
                { width: liquidCanvasW, height: liquidCanvasH },
              ]}
            >
              {React.createElement('canvas', {
                ref: (node: unknown) => {
                  webLiquidCanvasRef.current = node;
                },
                style: {
                  width: liquidCanvasW,
                  height: liquidCanvasH,
                  pointerEvents: 'none',
                  display: 'block',
                },
              })}
            </View>
            {!LIQUID_2A_PALETTES[visualMode].showBars ? (
              <View
                pointerEvents="none"
                style={[styles.centeredAbsolute, webGlyphShadowStyle]}
              >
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
                ) : (
                  <ConnectingGlyph size={iconSize} color="#FFFFFF" />
                )}
              </View>
            ) : null}
          </>
        ) : (
          <>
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

        {/* 4.5) 2A 真 3D 琉璃丝绸环 · 后景层（位于球体后方） */}
        {showSilkRings ? (
          isWeb ? (
            <View
              pointerEvents="none"
              style={[
                styles.centeredAbsolute,
                { width: ringCanvasW, height: ringCanvasH },
              ]}
            >
              {React.createElement('canvas', {
                ref: (node: unknown) => {
                  webBackRingCanvasRef.current = node;
                },
                style: {
                  width: ringCanvasW,
                  height: ringCanvasH,
                  pointerEvents: 'none',
                  display: 'block',
                },
              })}
            </View>
          ) : (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.centeredAbsolute,
                {
                  width: ringCanvasW,
                  height: ringCanvasH,
                  transform: motion.animateBreath
                    ? [{
                        rotate: floatAnim.interpolate({
                          inputRange: [-1, 1],
                          outputRange: ['-3deg', '3deg'],
                        }),
                      }]
                    : [],
                },
              ]}
            >
              <NativeSilkRingHalf
                layer="back"
                width={ringCanvasW}
                height={ringCanvasH}
                orbDiameter={orbDiameter}
                isThinking={isThinking}
                uid={uid}
              />
            </Animated.View>
          )
        ) : null}

        {/* 5) 核心球体：外层阴影壳携带 1A 60fps 弹簧悬浮漂浮 + 磁吸微倾 + 果冻弹性 + 呼吸缩放 */}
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
              isWeb && webLiquidMorphAnim
                ? ({ animation: webLiquidMorphAnim } as Record<string, unknown>)
                : null,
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

            {/* 珠光内发光边沿层（压在漂移云雾上方，同步 2A 液态边界形变） */}
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { borderRadius: orbDiameter / 2 },
                webInnerRimStyle,
                isWeb && webLiquidMorphAnim
                  ? ({ animation: webLiquidMorphAnim } as Record<string, unknown>)
                  : null,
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
              ) : visualMode === 'idle' && idleGlyph ? (
                idleGlyph
              ) : visualMode === 'idle' && effectiveReduceMotion ? (
                <SpeakingGlyph size={Math.max(24, Math.round(orbDiameter * 0.25))} color="#FFFFFF" />
              ) : visualMode === 'idle' ? (
                <View style={styles.centerWaveRow}>{renderCenterWaves()}</View>
              ) : effectiveReduceMotion ? (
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

        {/* 5.5) 2A 真 3D 琉璃丝绸环 · 前景层（跨球前营造立体遮挡） */}
        {showSilkRings ? (
          isWeb ? (
            <View
              pointerEvents="none"
              style={[
                styles.centeredAbsolute,
                { width: ringCanvasW, height: ringCanvasH },
              ]}
            >
              {React.createElement('canvas', {
                ref: (node: unknown) => {
                  webFrontRingCanvasRef.current = node;
                },
                style: {
                  width: ringCanvasW,
                  height: ringCanvasH,
                  pointerEvents: 'none',
                  display: 'block',
                },
              })}
            </View>
          ) : (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.centeredAbsolute,
                {
                  width: ringCanvasW,
                  height: ringCanvasH,
                  transform: motion.animateBreath
                    ? [{
                        rotate: floatAnim.interpolate({
                          inputRange: [-1, 1],
                          outputRange: ['-3deg', '3deg'],
                        }),
                      }]
                    : [],
                },
              ]}
            >
              <NativeSilkRingHalf
                layer="front"
                width={ringCanvasW}
                height={ringCanvasH}
                orbDiameter={orbDiameter}
                isThinking={isThinking}
                uid={uid}
              />
            </Animated.View>
          )
        ) : null}
          </>
        )}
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
