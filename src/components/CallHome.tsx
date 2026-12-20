import React from 'react';
import { spokenExercises, type SpokenExercise } from '../content/spokenExercises';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Svg, { Circle, Path } from 'react-native-svg';
import { BookIcon, KeyboardIcon, LockIcon, PhoneOffIcon, ShuffleIcon } from './Icons';
import { VoiceOrb } from './VoiceOrb';
import { useResponsiveLayout } from './ScreenShell';

export function KeepCallAwake() {
  const instance = React.useId();
  React.useEffect(() => {
    let ended = false;
    let active = false;
    const tag = 'qingyu-foreground-call-' + instance;
    const release = () => { void deactivateKeepAwake(tag).catch(() => {}); };
    void activateKeepAwakeAsync(tag).then(() => {
      if (ended) release();
      else active = true;
    }).catch(() => {});
    return () => { ended = true; if (active) release(); };
  }, [instance]);
  return null;
}

export function PhoneGlyph({ size = 22, color = '#FFFFFF' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path fill={color} d="M7.1 2.7c.8-.3 1.5.1 1.9.9l1.6 3.9c.3.6.1 1.4-.4 1.8l-1.6 1.4a14 14 0 0 0 4.7 4.7l1.4-1.6c.5-.5 1.2-.7 1.8-.4l3.9 1.6c.8.4 1.2 1.1.9 1.9l-.8 3.1c-.2.8-1 1.4-1.8 1.4A16.1 16.1 0 0 1 2.6 5.3c0-.8.6-1.6 1.4-1.8Z" />
    </Svg>
  );
}

function SoundMark({ size }: { size: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size * .067 }}>
      {[.26, .55, .88, .62, .32].map((ratio, i) => (
        <View key={i} style={{ width: size * .115, borderRadius: size,
          height: ratio * size, backgroundColor: '#fff',
          boxShadow: '0 2px 7px rgba(180,72,20,.18)' }} />
      ))}
    </View>
  );
}

/** Fine orbit and four glints around the existing motion-aware Dawn Mist orb. */
function Orbit({ width }: { width: number }) {
  return (
    <View aria-hidden pointerEvents="none" style={[s.orbit, { width, height: width * .83 }]}>
      <Svg width="100%" height="100%" viewBox="0 0 332 276" fill="none">
        <Circle cx="166" cy="138" r="127" stroke="#EC8C50" strokeOpacity=".16" strokeWidth="1.2" strokeDasharray="2 7" />
        <Circle cx="166" cy="138" r="113" stroke="#F6B77B" strokeOpacity=".28" />
        <Path d="M36 96Q38 106 47 107Q38 109 36 119Q34 109 25 107Q34 106 36 96" fill="#EAA15D"/>
        <Circle cx="64" cy="212" r="4" fill="#F5BF90" />
        <Path d="M276 45Q279 59 292 61Q279 63 276 77Q273 63 260 61Q273 59 276 45" fill="#F39A54" />
        <Circle cx="301" cy="165" r="3.5" fill="#F4B479" />
        <Circle cx="95" cy="30" r="3" fill="#A2CCC0" />
        <Path d="M251 222Q252 230 259 231Q252 233 251 240Q249 233 243 231Q249 230 251 222" fill="#67B59E" />
      </Svg>
    </View>
  );
}

interface Props {
  book: React.ReactNode;
  notices: React.ReactNode;
  scenarioRole: string;
  exercise: SpokenExercise;
  onExercise: (exercise: SpokenExercise) => void;
  quote: string;
  caption: string;
  scope: string;
  connected: boolean;
  privateSection: boolean;
  busy: boolean;
  retry: boolean;
  reduceMotion: boolean;
  compact: boolean;
  onBookScope: () => void;
  onShuffle: () => void;
  onKeyboard: () => void;
  onDial: () => void;
  onCancel: () => void;
  onPressIn: () => void;
  onPressOut: () => void;
  scale: Animated.Value;
  fade: Animated.Value;
  offset: Animated.Value;
  sceneScale: Animated.Value;
}

export type DockProps = Pick<Props, 'busy' | 'privateSection' | 'connected' | 'retry' |
  'onBookScope' | 'scope' | 'onKeyboard' | 'onDial' | 'onCancel'>;

export function CallDock(p: DockProps) {
  const { width, height } = useResponsiveLayout();
  const label = p.busy ? '取消呼叫' : p.privateSection ? '设置本节权限' :
    !p.connected ? '连接语音 AI' : p.retry ? '重新拨打' : '开始语音对话';
  const hint = p.busy ? '正在连接，接通后会开启麦克风' :
    p.privateSection ? '本节仅限本机，尚未授权在线使用' :
    p.retry ? '准备好后，点下方重新拨打' :
    p.connected ? '直接开口就好，想插话时随时说' : '首次连接需要你的 Google API 密钥';
  return (
    <View style={s.dock}>
      {height >= 655 && <Text style={s.guide} numberOfLines={2}>{hint}</Text>}
      <View style={s.controls}>
        <Pressable onPress={p.onBookScope} disabled={p.busy} accessibilityRole="button"
          accessibilityLabel={`当前依据范围：${p.scope}，点击调整范围或查看依据`}
          style={({pressed}) => [s.tool, pressed && s.pressed]}>
          <BookIcon size={19} color="#185647" strokeWidth={1.95} />
          <Text style={s.toolText} numberOfLines={1}>{p.scope.replace(/^仅用/, '')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={label}
          accessibilityHint={p.connected ? '通话接通后直接说话，可以随时打断或静音' : undefined}
          onPress={p.busy ? p.onCancel : p.onDial}
          style={({pressed}) => [s.dial, p.busy && s.hangup, pressed && s.pressed]}>
          {p.busy ? <PhoneOffIcon size={19} color="white" /> : p.privateSection ?
            <LockIcon size={18} color="white" /> : <PhoneGlyph size={21} />}
          <Text style={[s.dialText, width < 350 && {fontSize: 15}]}>{label}</Text>
        </Pressable>
        <Pressable disabled={p.busy} onPress={p.onKeyboard} accessibilityLabel="切换到打字练习" accessibilityRole="button"
          style={({pressed}) => [s.tool, pressed && s.pressed]}>
          <KeyboardIcon size={20} color="#185647" />
          <Text style={s.toolText}>打字</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function CallHome(p: Props) {
  const { width, height, isWide } = useResponsiveLayout();
  const tiny = height < 715 || width < 350;
  const condensed = height < 790 || p.compact;
  // Reserve the prompt and dial controls first. Long quotes and larger font
  // scales can then use more space without clipping the connection hint.
  const [space, setSpace] = React.useState(0);
  const desired = Math.floor(Math.min(width * .5, tiny ? 117 : condensed ? 152 : height > 890 ? 193 : 178));
  const size = isWide ? 212 : Math.min(desired, space > 0 ? Math.max(46, Math.floor((space - 8) / 1.54)) : desired);
  const state = p.busy ? 'connecting' : 'idle';
  const controls = <CallDock {...p} />;
  const practice = (
    <View accessibilityRole="tablist" style={[s.practice, isWide && {alignSelf: 'flex-start'}]}>
      {spokenExercises.map(item => {
        const selected = item.id === p.exercise;
        return (
          <Pressable key={item.id} onPress={() => p.onExercise(item.id)}
            disabled={p.busy}
            accessibilityRole="tab" accessibilityState={{ selected, disabled: p.busy }}
            accessibilityLabel={item.label}
            style={({pressed}) => [s.tab, pressed && s.pressed]}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[s.tabLabel, tiny && {fontSize: 13}, selected && s.current]}>{item.label}</Text>
            <View style={[s.marker, selected && s.selected]} />
          </Pressable>
        );
      })}
    </View>
  );
  const prompt = (
    <Animated.View style={[s.prompt, tiny && { paddingTop: 0, gap: 2 }, isWide && s.widePrompt,
      { opacity: p.fade, transform: [{ translateY: p.offset }, { scale: p.sceneScale }] }]}>
      <View style={[s.roleRow, isWide && {justifyContent: 'flex-start'}]}>
        <Text style={s.role} numberOfLines={1}>{p.scenarioRole || '今日话题'}</Text>
        <View style={s.separator} />
        <Pressable disabled={p.busy} onPress={p.onShuffle} accessibilityRole="button" hitSlop={6}
          accessibilityLabel={p.exercise === 'scene' ? '换个场景，保持当前书籍不变' : '换个练习角度，保持当前书籍不变'}
          style={({pressed}) => [s.change, pressed && s.pressed]}>
          <ShuffleIcon size={14} color="#4A675F" strokeWidth={2}/>
          <Text style={s.changeLabel}>{p.exercise === 'scene' ? '换场景' : p.exercise === 'recite' ? '换重点' : '换角度'}</Text>
        </Pressable>
      </View>
      <Text textBreakStrategy="balanced" style={[s.quote, condensed && {fontSize: 19, lineHeight: 28}, tiny && {fontSize: 17, lineHeight: 23}, isWide && s.wideQuote]} numberOfLines={isWide ? 5 : 4}>
        {p.exercise === 'scene' ? `“${p.quote}”` : p.quote}
      </Text>
    </Animated.View>
  );
  const sphere = (
    <View style={[s.center, {minHeight: isWide ? 350 : tiny ? 82 : 111}]}
      onLayout={isWide ? undefined : e => setSpace(Math.floor(e.nativeEvent.layout.height))}>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, s.orb]}>
        <Pressable onPress={p.onDial} disabled={p.busy} onPressIn={p.onPressIn} onPressOut={p.onPressOut}
          accessibilityRole="button" accessibilityLabel={p.busy ? '正在连接语音服务' : '开始对话'}
          accessibilityHint={p.privateSection ? '设置本节权限' : p.connected ? '开始语音对话' : '连接语音 AI'} style={[s.orb, {height: size * 1.54, width: size * 1.84}]}>
          <Orbit width={size * 1.84} />
          <Animated.View pointerEvents="none" style={{ transform: [{ scale: p.scale }] }}>
            <VoiceOrb state={state} diameter={size} reduceMotion={p.reduceMotion}
              idleGlyph={<SoundMark size={size * .34} />} />
          </Animated.View>
        </Pressable>
      </View>
    </View>
  );
  const caption = p.caption && !p.busy ? (
    <View style={[s.goal, isWide && {alignSelf:'flex-start'}]}>
      <Text textBreakStrategy="balanced" style={[s.caption, tiny && {fontSize: 13, lineHeight: 19}, isWide && {textAlign:'left'}]} numberOfLines={3}>{p.caption}</Text>
    </View>
  ) : null;
  if (isWide) return (
    <View style={s.desktop}>
      <View style={s.left}>{p.book}{practice}{p.notices}{prompt}{caption}</View>
      <View style={s.right}>{sphere}{controls}</View>
    </View>
  );
  return (
    <View style={[s.wrap, tiny && {gap: 4}]}>
      {p.book}
      {practice}
      {p.notices}
      {prompt}
      {caption}
      {sphere}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: 'stretch', gap: 8, paddingBottom: 0 },
  desktop: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', gap: 46, paddingBottom: 60 },
  left: { flex: 1, maxWidth: 510, gap: 18 },
  right: { flex: 1, maxWidth: 455, gap: 34 },
  practice: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', width: '100%', maxWidth: 364 },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', gap: 5, paddingTop: 6 },
  tabLabel: { color: '#60726A', fontSize: 14, fontWeight: '500' },
  current: { fontWeight: '700', color: '#153B30' },
  marker: { height: 3, width: 24, borderRadius: 2, backgroundColor: 'transparent' },
  selected: { backgroundColor: '#DF7036' },
  prompt: { paddingTop: 3, paddingHorizontal: 5, alignItems: 'center', gap: 5 },
  widePrompt: { paddingTop: 10, alignItems: 'flex-start', paddingHorizontal: 0, gap: 11 },
  roleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, width: '100%' },
  role: { color: '#116954', fontSize: 14, fontWeight: '700', flexShrink: 1, lineHeight: 21 },
  separator: { height: 13, width: 1, backgroundColor: '#BACCC1' },
  change: { flexDirection: 'row', gap: 4, alignItems: 'center', minHeight: 32 },
  changeLabel: { color: '#4A675F', fontWeight: '500', fontSize: 13 },
  quote: { color: '#202F29', textAlign: 'center', fontSize: 21, fontWeight: '700', lineHeight: 32, letterSpacing: .3, maxWidth: 460, ...({textWrap: 'balance'} as object) },
  wideQuote: { fontSize: 32, lineHeight: 48, textAlign: 'left' },
  goal: { alignSelf: 'center', maxWidth: '96%', paddingHorizontal: 4 },
  caption: { color: '#586963', ...({textWrap: 'balance'} as object), fontSize: 14, lineHeight: 22, textAlign: 'center' },
  center: { flexGrow: 1, width: '100%' },
  dock: { width: '100%', gap: 3 },
  orb: { alignItems: 'center', justifyContent: 'center' },
  orbit: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  guide: { paddingTop: 3, fontSize: 13, lineHeight: 21, color: '#586963', textAlign: 'center' },
  controls: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, width: '100%', maxWidth: 444, paddingHorizontal: 2, paddingVertical: 5 },
  dial: { borderRadius: 32, backgroundColor: '#12634F', minHeight: 58, paddingHorizontal: 10, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, boxShadow: '0 6px 17px rgba(18,99,79,.2)' },
  dialText: { color: 'white', fontSize: 17, lineHeight: 24, fontWeight: '700', letterSpacing: .4, textAlign: 'center' },
  tool: { width: 58, minHeight: 58, borderRadius: 22, gap: 2, paddingVertical: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFFD9', borderWidth: 1, borderColor: '#E1E9E2' },
  toolText: { color: '#315D51', fontSize: 11.5, lineHeight: 16, fontWeight: '600' },
  hangup: { backgroundColor: '#BD4233' },
  pressed: { opacity: .76, transform: [{ scale: .96 }] },
});
