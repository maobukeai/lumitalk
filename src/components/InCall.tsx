import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { callOutput } from '../infrastructure/voice/callOutput';
import { liveMeter } from '../infrastructure/voice/liveMeter';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ChevronIcon, KeyboardIcon, MicIcon, MicOffIcon, PhoneOffIcon } from './Icons';
import { useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { resolveTouchHitSlop } from '../theme/tokens';
import { VoiceOrb, type VoiceOrbState } from './VoiceOrb';
import type { VoiceOrbStyle } from '../domain/types';
import Svg, { Path } from 'react-native-svg';

interface InCallHeaderProps {
  orbStyle: VoiceOrbStyle;
  time: string;
  title: string;
  muted: boolean;
  hasError: boolean;
  level: number;
  liveMeterActive?: boolean;
  meterMuted?: boolean;
  onPlayingChange?: (playing: boolean) => void;
  reduced: boolean;
  compact: boolean;
  state: VoiceOrbState;
  onSource: () => void;
}

export function InCallHeader(p: InCallHeaderProps) {
  const { height, isWide } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();
  const [meteredLevel, setMeteredLevel] = useState(0);
  const onPlayingChangeRef = useRef(p.onPlayingChange);
  onPlayingChangeRef.current = p.onPlayingChange;
  const lastPlayingRef = useRef<boolean | null>(null);

  // 将 90ms 高频音频电平轮询下沉至叶节点组件，避免每秒 11 次重渲染整个 SpeakScreen
  useEffect(() => {
    if (!p.liveMeterActive) {
      setMeteredLevel(0);
      if (lastPlayingRef.current !== false) {
        lastPlayingRef.current = false;
        onPlayingChangeRef.current?.(false);
      }
      return;
    }
    const tick = () => {
      const sample = liveMeter.read();
      if (lastPlayingRef.current !== sample.playing) {
        lastPlayingRef.current = sample.playing;
        onPlayingChangeRef.current?.(sample.playing);
      }
      const next = p.reduced
        ? 0
        : Math.round(
            (sample.playing ? sample.speaker : p.meterMuted ? 0 : sample.mic) * 20
          ) / 20;
      setMeteredLevel(next);
    };
    tick();
    const timer = setInterval(tick, p.reduced ? 300 : 90);
    return () => clearInterval(timer);
  }, [p.liveMeterActive, p.meterMuted, p.reduced]);

  const effectiveLevel = p.hasError
    ? 0
    : p.liveMeterActive
      ? meteredLevel
      : p.level;
  const small = height < 740 || p.compact;
  const panorama = isWide && !p.compact && height >= 560;
  const diameter = panorama ? Math.min(204, Math.round(height * 0.244)) :
    small ? (isWide ? 76 : 44) : 85;
  const label = p.hasError ? '连接中断' : p.state === 'paused' ? '已暂停收音' :
    p.state === 'connecting' ? '正在连接' : p.state === 'speaking' ? '晴语正在说' :
    p.state === 'thinking' ? '正在思考' : p.muted ? '麦克风已关' : '正在听你说';
  const statusColor = p.hasError
    ? (isDark ? '#FF9480' : '#B83929')
    : palette.pine;

  return (
    <View style={[s.header, small && !panorama && s.small, panorama && s.large]}>
      <View style={s.voice}>
        <VoiceOrb orbStyle={p.orbStyle} state={p.state} diameter={diameter} audioLevel={effectiveLevel}
          reduceMotion={p.reduced} statusLabel="" />
      </View>
      <View style={[s.summary, small && !panorama && { flex: 1, alignItems: 'flex-start' }]}>
        <View style={s.line}>
          <Text accessibilityLiveRegion="polite" style={[s.status, { color: statusColor }, panorama && s.largeStatus]}>{label}</Text>
          <Text style={[s.time, { color: palette.muted }, panorama && s.largeTime]}>{p.time}</Text>
        </View>
        <Pressable onPress={p.onSource} hitSlop={resolveTouchHitSlop(32)} accessibilityLabel="查看本次通话依据"
          accessibilityRole="button"
          style={({ pressed }) => [
            s.source,
            {
              backgroundColor: palette.glassPillBg,
              borderColor: palette.hairline,
            },
            pressed && s.pressed,
          ]}>
          <Text style={[s.book, { color: palette.muted }]} numberOfLines={small ? 1 : 2}>{p.title}</Text>
          <ChevronIcon color={palette.muted} size={14} />
        </Pressable>
      </View>
    </View>
  );
}

/** Keep the original text still while the transcript scrolls below it. */
export function ReadingScript({ text }: { text: string }) {
  const { height, isWide } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();
  if (!text) return null;
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 28px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
      } as object)
    : null;
  return (
    <View style={[
      s.script,
      {
        backgroundColor: isDark ? palette.warmSoft : '#FFF4E4',
        borderColor: palette.warmBorder,
      },
      glassShadow,
    ]}>
      <Text style={[s.scriptLabel, { color: isDark ? palette.warm : '#9A5122' }]}>跟读原文</Text>
      <ScrollView nestedScrollEnabled style={{ maxHeight: Math.max(60,
        Math.min(isWide ? 212 : 164, Math.round(height * (height < 710 ? .13 : .20)))) }}>
        <Text selectable style={[s.scriptText, { color: palette.ink }]}>{text}</Text>
      </ScrollView>
    </View>
  );
}

type Actions = {
  muted: boolean;
  keyboard: boolean;
  speaking: boolean;
  finishing: boolean;
  onMute: () => void;
  onRouteError: () => void;
  onKeyboard: () => void;
  onInterrupt: () => void;
  onFinish: () => void;
};

export function InCallControls(p: Actions) {
  const { route, busy } = useSyncExternalStore(callOutput.subscribe, callOutput.read, callOutput.read);
  const { palette, isDark } = useAppTheme();
  const speaker = route === 'speaker';
  const { width } = useResponsiveLayout();
  const compact = route !== 'system' && width < 372;
  const Mic = p.muted ? MicOffIcon : MicIcon;
  const idleIconColor = palette.pine;
  const activeBg = isDark ? '#18755A' : palette.pine;
  const dangerBg = isDark ? '#C94436' : '#D94B3C';
  const dangerText = isDark ? '#FF9A8B' : '#A63529';
  const circleShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 8px 20px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
          : '0 4px 12px rgba(25, 74, 59, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
      } as object)
    : null;

  const actions = [
    { label: p.muted ? '取消静音' : '静音', active: p.muted, click: p.onMute, icon: <Mic size={22} color={p.muted ? '#FFFFFF' : idleIconColor} /> },
    ...(route === 'system' ? [] : [{
      label: '免提', active: speaker, disabled: busy,
      click: () => { void callOutput.toggle().then(ok => { if (!ok) p.onRouteError(); }); },
      icon: <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path d="M3 9h4l5-5v16l-5-5H3z M15.5 8.5q3.2 3.5 0 7 M18.5 5q6.2 7 0 14"
          stroke={speaker ? '#FFFFFF' : idleIconColor} fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9}/>
      </Svg>,
    }]),
    { label: p.keyboard ? '收起' : '打字', active: p.keyboard, click: p.onKeyboard, icon: <KeyboardIcon color={p.keyboard ? '#FFFFFF' : idleIconColor} size={22} /> },
    { label: '打断', click: p.onInterrupt, disabled: !p.speaking, icon:
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path d="M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4" stroke={idleIconColor} strokeWidth={2.2} strokeLinecap="round"/>
      </Svg> },
    { label: p.finishing ? '结束中' : '挂断', click: p.onFinish, danger: true,
      icon: <PhoneOffIcon color="#FFFFFF" size={23} /> },
  ];
  return (
    <View style={s.controls}>
      {actions.map(action => (
        <Pressable key={action.label} accessibilityLabel={action.label}
          accessibilityRole="button"
          accessibilityState={{ disabled: p.finishing || !!action.disabled, selected: !!action.active }}
          disabled={action.disabled || p.finishing} onPress={action.click}
          style={({ pressed }) => [s.action, action.disabled && { opacity: 0.42 }, pressed && s.pressed]}>
          <View style={[
            s.circle,
            {
              backgroundColor: palette.pineSoft,
              borderColor: isDark ? palette.pineBorder : palette.specularRim,
            },
            circleShadow,
            compact && { width: 44, height: 44, borderRadius: 22 },
            action.active && { backgroundColor: activeBg, borderColor: isDark ? palette.pineBorder : activeBg },
            action.danger && { backgroundColor: dangerBg, borderColor: isDark ? 'rgba(255, 160, 148, 0.34)' : dangerBg },
          ]}>{action.icon}</View>
          <Text style={[s.name, { color: action.danger ? dangerText : palette.ink }]}>{action.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  script: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, gap: 6, marginBottom: 8 },
  scriptLabel: { fontWeight: '700', fontSize: 12, letterSpacing: 0.3 },
  scriptText: { fontWeight: '500', fontSize: 17, lineHeight: 28, paddingRight: 4 },
  header: { alignItems: 'center', justifyContent: 'center', gap: 4, paddingBottom: 12 },
  small: { flexDirection: 'row', paddingHorizontal: 12, alignItems: 'center', gap: 12, paddingBottom: 4 },
  large: { flexDirection: 'column', paddingTop: 12, gap: 16, paddingBottom: 24 },
  voice: { alignItems: 'center', justifyContent: 'center' },
  summary: { width: '100%', minWidth: 0, alignItems: 'center', gap: 4 },
  time: { fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 },
  largeStatus: { fontSize: 23, lineHeight: 32 },
  largeTime: { fontSize: 18 },
  status: { fontSize: 17, lineHeight: 24, fontWeight: '700' },
  source: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '96%',
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  book: { fontSize: 13, lineHeight: 19, flexShrink: 1, fontWeight: '500' },
  controls: { flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'center', width: '100%', maxWidth: 440, paddingVertical: 4, gap: 4 },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 68 },
  circle: { width: 52, height: 52, borderRadius: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 12, fontWeight: '600' },
  pressed: { opacity: 0.78, transform: [{ scale: 0.95 }] },
});
