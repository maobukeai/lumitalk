import { useSyncExternalStore } from 'react';
import { callOutput } from '../infrastructure/voice/callOutput';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ChevronIcon, KeyboardIcon, MicIcon, MicOffIcon, PhoneOffIcon } from './Icons';
import { useResponsiveLayout } from './ScreenShell';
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
  reduced: boolean;
  compact: boolean;
  state: VoiceOrbState;
  onSource: () => void;
}

export function InCallHeader(p: InCallHeaderProps) {
  const { height, isWide } = useResponsiveLayout();
  const small = height < 740 || p.compact;
  const panorama = isWide && !p.compact && height >= 560;
  const diameter = panorama ? Math.min(204, Math.round(height * 0.244)) :
    small ? (isWide ? 76 : 44) : 85;
  const label = p.hasError ? '连接中断' : p.state === 'paused' ? '已暂停收音' :
    p.state === 'connecting' ? '正在连接' : p.state === 'speaking' ? '晴语正在说' :
    p.state === 'thinking' ? '正在思考' : p.muted ? '麦克风已关' : '正在听你说';
  return (
    <View style={[s.header, small && !panorama && s.small, panorama && s.large]}>
      <View style={s.voice}>
        <VoiceOrb orbStyle={p.orbStyle} state={p.state} diameter={diameter} audioLevel={p.level}
          reduceMotion={p.reduced} statusLabel="" />
      </View>
      <View style={[s.summary, small && !panorama && {flex:1, alignItems:'flex-start'}]}>
        <View style={s.line}>
          <Text accessibilityLiveRegion="polite" style={[s.status, panorama && s.largeStatus]}>{label}</Text>
          <Text style={[s.time, panorama && s.largeTime]}>{p.time}</Text>
        </View>
        <Pressable onPress={p.onSource} hitSlop={6} accessibilityLabel="查看本次通话依据"
          accessibilityRole="button" style={s.source}>
          <Text style={s.book} numberOfLines={small ? 1 : 2}>{p.title}</Text>
          <ChevronIcon color="#536B63" size={14} />
        </Pressable>
      </View>
    </View>
  );
}

/** Keep the original text still while the transcript scrolls below it. */
export function ReadingScript({ text }: { text: string }) {
  const { height, isWide } = useResponsiveLayout();
  if (!text) return null;
  return (
    <View style={s.script}>
      <Text style={s.scriptLabel}>跟读原文</Text>
      <ScrollView nestedScrollEnabled style={{ maxHeight: Math.max(60,
        Math.min(isWide ? 212 : 164, Math.round(height * (height < 710 ? .13 : .20)))) }}>
        <Text selectable style={s.scriptText}>{text}</Text>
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
  const speaker = route === 'speaker';
  const { width } = useResponsiveLayout();
  const compact = route !== 'system' && width < 372;
  const Mic = p.muted ? MicOffIcon : MicIcon;
  const actions = [
    { label: p.muted ? '取消静音' : '静音', active: p.muted, click: p.onMute, icon: <Mic size={22} color={p.muted ? 'white' : '#195845'} /> },
    ...(route === 'system' ? [] : [{
      label: '免提', active: speaker, disabled: busy,
      click: () => { void callOutput.toggle().then(ok => { if (!ok) p.onRouteError(); }); },
      icon: <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path d="M3 9h4l5-5v16l-5-5H3z M15.5 8.5q3.2 3.5 0 7 M18.5 5q6.2 7 0 14"
          stroke={speaker ? 'white' : '#195845'} fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.9}/>
      </Svg>,
    }]),
    { label: p.keyboard ? '收起' : '打字', active: p.keyboard, click: p.onKeyboard, icon: <KeyboardIcon color={p.keyboard ? 'white' : '#195845'} size={22} /> },
    { label: '打断', click: p.onInterrupt, disabled: !p.speaking, icon:
      <Svg width={22} height={22} viewBox="0 0 24 24">
        <Path d="M3 10v4m4-7v10m5-14v18m5-14v10m4-7v4" stroke="#195845" strokeWidth={2.2} strokeLinecap="round"/>
      </Svg> },
    { label: p.finishing ? '结束中' : '挂断', click: p.onFinish, danger:true,
      icon: <PhoneOffIcon color="white" size={23} /> },
  ];
  return (
    <View style={s.controls}>
      {actions.map(action => (
        <Pressable key={action.label} accessibilityLabel={action.label}
          accessibilityRole="button"
          accessibilityState={{disabled: p.finishing || !!action.disabled, selected: !!action.active}}
          disabled={action.disabled || p.finishing} onPress={action.click}
          style={({pressed}) => [s.action, action.disabled && {opacity:0.45}, pressed && s.pressed]}>
          <View style={[s.circle, compact && {width: 44, height: 44}, action.active && s.active, action.danger && s.danger]}>{action.icon}</View>
          <Text style={[s.name, action.danger && {color:'#A63529'}]}>{action.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  script: { backgroundColor: '#FFF2DF', borderRadius: 19, paddingHorizontal: 16, paddingVertical: 11, gap: 5, marginBottom: 9 },
  scriptLabel: { fontWeight: '700', fontSize: 12, color: '#985126' },
  scriptText: { fontWeight: '500', fontSize: 18, lineHeight: 29, color: '#302D24', paddingRight: 5 },
  header: { alignItems: 'center', justifyContent: 'center', gap: 3, paddingBottom: 10 },
  small: { flexDirection: 'row', paddingHorizontal: 12, alignItems: 'center', gap: 13, paddingBottom: 4 },
  large: { flexDirection:'column', paddingTop: 10, gap: 16, paddingBottom: 28 },
  voice: {alignItems:'center', justifyContent:'center'},
  summary: { width:'100%', minWidth:0, alignItems: 'center', gap: 2 },
  time: { color: '#4A675F', fontSize: 14, fontWeight: '500', fontVariant:['tabular-nums'] },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 },
  largeStatus: { fontSize: 23, lineHeight: 32 },
  largeTime: { fontSize: 18 },
  status: { color: '#155C4A', fontSize: 17, lineHeight: 24, fontWeight: '700' },
  source: { flexDirection:'row', alignItems:'center', gap:3, maxWidth:'98%', minHeight:30 },
  book: { fontSize:13, lineHeight:19, color:'#536B63', flexShrink:1 },
  controls: { flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'center', width: '100%', maxWidth: 435, paddingVertical: 4 },
  action: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 5 },
  circle: { width: 51, height: 51, borderRadius: 26, alignItems:'center', justifyContent:'center', backgroundColor: '#E2EEE8' },
  active: { backgroundColor: '#185E4E' },
  danger: { backgroundColor: '#D94B3C' },
  name: { fontSize: 12, color: '#314D44', fontWeight: '600' },
  pressed: { opacity: .78, transform: [{scale: .95}] },
});
