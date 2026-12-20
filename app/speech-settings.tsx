import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, useWindowDimensions, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import { BackIcon, CheckIcon, ChevronIcon, LockIcon, SoundWaveIcon } from '../src/components/Icons';
import { LocalVoiceHelp } from '../src/components/LocalVoiceHelp';
import { ScreenShell } from '../src/components/ScreenShell';
import { GeminiSetupSheet } from '../src/components/GeminiSetupSheet';
import { getAppRuntime } from '../src/bootstrap';
import {
  DEFAULT_GEMINI_LIVE_VOICE, GEMINI_LIVE_VOICE_OPTIONS,
  TTS_RATE_OPTIONS, normalizeTtsRate,
} from '../src/domain/speechFormatting';
import { voicePalette, voiceOrder } from '../src/content/voicePalette';
import type { GeminiLiveVoiceName } from '../src/domain/types';
import { isGoogleVoiceEndpoint, requestNarration } from '../src/infrastructure/voice/googleNarration';
import { createGoogleReader } from '../src/platform/googleReader';
import {
  listAvailableChineseTtsVoices, localVoiceTitle, speakCleanChunkedText, stopCleanSpeech, type LocalTtsVoiceOption,
} from '../src/platform/ttsEngine';
import { useAppStore } from '../src/state/useAppStore';

const GREEN = '#10614C';
function VoiceMark({ voice }: { voice: GeminiLiveVoiceName }) {
  const [, , bg, ink, bars] = voicePalette[voice];
  return <View style={[s.mark, { backgroundColor: bg }]}>
    {bars.map((h,i) => <View key={i} style={{ height: h, width: 3, backgroundColor: ink, borderRadius: 4 }} />)}
  </View>;
}

function Setting({ title, detail, value, onChange }:
  { title: string; detail: string; value: boolean; onChange(v: boolean): void }) {
  return <View style={[s.row, s.setting]}>
    <View style={s.copy}><Text style={s.bold}>{title}</Text><Text style={s.desc}>{detail}</Text></View>
    <Switch accessibilityLabel={title} value={value} trackColor={{ false: '#C9D2CF', true: GREEN }}
      thumbColor="white" onValueChange={onChange} />
  </View>;
}

export default function SpeechSettingsScreen() {
  const router = useRouter();
  const compact = useWindowDimensions().width < 360;
  const prefs = useAppStore(s => s.voicePreferences);
  const save = useAppStore(s => s.saveVoicePreferences);
  const autoSpeak = useAppStore(s => s.toggleVoiceAutoSpeak);
  const ready = useAppStore(s => s.hasVoiceApiKey && isGoogleVoiceEndpoint(s.voiceEndpoint));
  const init = useAppStore(s => s.initialized);
  const voice = prefs.geminiVoiceName ?? DEFAULT_GEMINI_LIVE_VOICE;
  const rate = normalizeTtsRate(prefs.ttsRate);
  const [more, setMore] = useState(false);
  const [offline, setOffline] = useState(false);
  const [voices, setVoices] = useState<LocalTtsVoiceOption[] | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [status, setStatus] = useState<'idle' | 'loading' | 'online' | 'offline'>('idle');
  const [error, setError] = useState('');
  const cancel = useRef<(() => void) | undefined>(undefined);
  const [selectedKind, , selectedTint] = voicePalette[voice];

  useEffect(() => {
    if (!init && !useAppStore.getState().loading) void useAppStore.getState().bootstrap();
  }, [init]);
  const stop = useCallback(() => {
    cancel.current?.();
    cancel.current = undefined;
    setStatus('idle');
    setError('');
  }, []);
  useFocusEffect(useCallback(() => {
    const sub = AppState.addEventListener('change', state => { if (state === 'background') stop(); });
    const hide = () => { if (document.hidden) stop(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', hide);
    return () => {
      sub.remove();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hide);
      cancel.current?.();
      cancel.current = undefined;
    };
  }, [stop]));

  const loadOffline = () => {
      setVoices(null);
      void listAvailableChineseTtsVoices().then(options => {
        const installed = options.filter(o => o.localService);
        const chosen = installed.find(v => v.id === prefs.localTtsVoiceId);
        const visible = installed.slice(0, 4);
        if (chosen && !visible.includes(chosen)) visible[3] = chosen;
        setVoices(visible);
      }).catch(() => setVoices([]));
  };
  const browseLocal = () => {
    stop();
    setOffline(v => !v);
    if (!offline) loadOffline();
  };

  const preview = (device: boolean) => {
    stop();
    if (device ? status === 'offline' : status === 'online' || status === 'loading') return;
    const demo = GEMINI_LIVE_VOICE_OPTIONS.find(v => v.id === voice)!.previewText;
    const finish = (msg = '') => {
      cancel.current = undefined;
      setStatus('idle');
      setError(msg);
    };
    if (device) {
      setStatus('offline');
      cancel.current = stopCleanSpeech;
      speakCleanChunkedText(demo, {
        voiceId: prefs.localTtsVoiceId, rate, requireLocalVoiceOnly: true,
        onEnded: () => finish(), onError: err => finish(err.message),
      });
      return;
    }
    if (!ready) { setShowSetup(true); return; }
    const player = createGoogleReader({
      voice, request: part => requestNarration(getAppRuntime(), part),
      onBuffering: busy => setStatus(busy ? 'loading' : 'online'),
    });
    cancel.current = player.stop;
    player.speak(demo, { language: 'zh-CN', rate: 1, onDone: () => finish(), onError: finish });
  };
  const update = (patch: Parameters<typeof save>[0]) => {
    stop();
    void save(patch).catch(() => setError('音色设置未保存，请重试。'));
  };
  const playing = status === 'loading' || status === 'online';
  const previewLabel = playing ? '停止试听' : ready ? '试听声音' : '连接后试听';
  return (
    <ScreenShell maxWidthVariant="reading" style={{ backgroundColor: '#FAF9F5' }}>
      <View style={s.page}>
        <View style={s.row}>
          <Pressable accessibilityRole="button" accessibilityLabel="返回上一页" style={s.circle}
            onPress={() => router.canGoBack() ? router.back() : router.replace('/settings?section=voice' as Href)}>
            <BackIcon size={18} color={GREEN} />
          </Pressable>
          <Text accessibilityRole="header" style={s.title}>声音与朗读</Text>
          <View style={{ width: 42 }} />
        </View>
        <LinearGradient colors={['#E2F2E7', '#FFF0D3', selectedTint]}
          start={{x:0,y:0}} end={{x:1,y:1}} style={s.hero}>
          <View style={s.row}>
            <View style={s.copy}>
              <Text style={s.key}>通话音色  ·  {selectedKind}</Text>
              <Text adjustsFontSizeToFit numberOfLines={1} style={[s.large, compact && {fontSize:24}]}>{voice}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel={previewLabel}
              onPress={() => preview(false)} style={({pressed}) => [s.play, pressed && s.pressed]}>
              {status === 'loading' ? <ActivityIndicator color="white" /> :
                <Svg width={17} height={17} viewBox="0 0 20 20">
                  {playing ? <Rect x={4} y={4} width={12} height={12} rx={3} fill="white" />
                    : <Path d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z" fill="#fff" />}
                </Svg>}
              <Text style={s.playLabel}>{previewLabel}</Text>
            </Pressable>
          </View>
          <Text style={s.sample}>“{GEMINI_LIVE_VOICE_OPTIONS.find(v => v.id === voice)?.previewText}”</Text>
        </LinearGradient>
        <Text style={s.note}>试听通过 Google 朗读示范句，会使用你的 API 额度。通话中的语气会随对话变化。</Text>
        {error ? <Text accessibilityLiveRegion="polite" style={s.error}>{error}</Text> : null}
        <View style={s.card}>
          {voiceOrder.filter((id,i) => more || i < 3 || voice === id).map((id, i) => {
            const selected = voice === id;
            const [tone, caption] = voicePalette[id];
            return <Pressable key={id} accessibilityRole="radio" accessibilityLabel={id + '，' + tone}
              accessibilityState={{ checked: selected }}
              onPress={() => update({ geminiVoiceName: id, autoMatchRoleVoice: false })}
              style={({pressed}) => [s.row, s.choice, !!i && s.divider, pressed && s.pressed]}>
              <VoiceMark voice={id} />
              <View style={s.copy}>
                <Text style={[s.bold, selected && s.chosen]}>{id}  ·  {tone}</Text>
                <Text style={s.desc}>{caption}</Text>
              </View>
              <View style={[s.check, selected && { backgroundColor: GREEN, borderColor: GREEN }]}>
                {selected ? <CheckIcon size={15} color="white" strokeWidth={2.5} /> : null}
              </View>
            </Pressable>;
          })}
          <Pressable accessibilityRole="button" accessibilityState={{expanded: more}}
            style={[s.center, s.divider]} onPress={() => setMore(v => !v)}>
            <Text style={s.key}>{more ? '收起' : '更多音色'}</Text>
            <View style={{transform:[{ rotate: more ? '-90deg' : '90deg' }]}}><ChevronIcon size={15} color={GREEN}/></View>
          </Pressable>
        </View>
        <View style={s.card}>
          <Setting title="播放对方的声音" detail="关闭后，通话中只显示字幕" value={prefs.autoSpeakReplies !== false}
            onChange={() => void autoSpeak()} />
          <View style={s.divider} />
          <Setting title="保存通话原声" detail={prefs.saveCallAudio === false
            ? '新通话只存文字，仍可正常说话和听回复' : '本机按句保存。连续说话较长时可能只留后半段'}
            value={prefs.saveCallAudio !== false} onChange={saveCallAudio => update({ saveCallAudio })} />
          <View style={s.divider} />
          <Setting title="跟随角色换声" detail="默认固定音色。打开后会按场景选声" value={prefs.autoMatchRoleVoice === true}
            onChange={v => update({ autoMatchRoleVoice: v })} />
        </View>
        <View style={s.card}>
          <View style={s.setting}>
            <Text style={s.bold}>朗读速度</Text>
            <View style={[s.row, { gap: 5, marginTop: 12 }]}>
              {TTS_RATE_OPTIONS.map(opt => {
                const chosen = Math.abs(opt.value - rate) < 0.01;
                return <Pressable key={opt.value} accessibilityRole="radio" accessibilityState={{checked: chosen}}
                  onPress={() => update({ttsRate: opt.value})} style={[s.rate, chosen && {backgroundColor: GREEN}]}>
                  <Text style={[s.key, chosen && {color: '#fff'}]}>{opt.value}×</Text>
                </Pressable>;
              })}
            </View>
          </View>
          <Pressable accessibilityRole="button" accessibilityState={{expanded: offline}} onPress={browseLocal}
            style={[s.row, s.setting, s.divider]}>
            <LockIcon size={18} color={GREEN} />
            <View style={s.copy}><Text style={s.bold}>本机离线朗读</Text>
              <Text style={s.desc}>只使用可确认离线的中文音色</Text></View>
            <View style={{transform:[{rotate:offline?'90deg':'0deg'}]}}><ChevronIcon size={17} color={GREEN}/></View>
          </Pressable>
          {offline ? <View style={s.devices}>
            {!voices ? <ActivityIndicator color={GREEN} /> : !voices.length ?
              <LocalVoiceHelp onRetry={loadOffline} /> : <>
              {[null, ...voices].map((v, index) => {
                const name = v ? localVoiceTitle(v, index) : '自动选择';
                const chosen = v ? v.id === prefs.localTtsVoiceId : !voices.some(o => o.id === prefs.localTtsVoiceId);
                return <Pressable key={v?.id ?? 'auto'} accessibilityRole="radio" accessibilityState={{checked: chosen}}
                  onPress={() => update({localTtsVoiceId:v?.id ?? null})}
                  style={[s.row, s.local, chosen && {backgroundColor:'#E7F1EB'}]}>
                  <Text style={[s.key, {flexShrink:1}]}>{name}</Text>
                  {chosen ? <CheckIcon size={16} color={GREEN}/> : null}
                </Pressable>;
              })}
              <Pressable accessibilityRole="button" style={s.center} onPress={() => preview(true)}>
                <SoundWaveIcon size={18} color={GREEN}/><Text style={s.key}>{status === 'offline' ? '停止试听' : '试听本机音色'}</Text>
              </Pressable>
            </>}
          </View> : null}
        </View>
        <GeminiSetupSheet visible={showSetup} onClose={() => setShowSetup(false)}
          onAdvanced={() => { setShowSetup(false); router.push('/settings?section=voice' as Href); }} />
      </View>
    </ScreenShell>
  );
}

const s = StyleSheet.create({
  page: { gap: 14, paddingBottom: 28 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between' },
  circle: { width:42, height:42, borderRadius:24, alignItems:'center', justifyContent:'center', backgroundColor:'white' },
  title: { fontSize:19, fontWeight:'800', color:'#1B322C' },
  hero: { borderRadius:26, padding:21, gap:14 },
  key: { fontSize:13, fontWeight:'700', color:GREEN },
  large: { fontSize:32, fontWeight:'800', color:'#19352D', letterSpacing:-.6 },
  sample: { fontSize:16, lineHeight:25, color:'#37473E' },
  play: { flexDirection:'row', alignItems:'center', gap:6, borderRadius:26, backgroundColor:GREEN, minHeight:46, paddingHorizontal:14 },
  playLabel: { fontSize:14, fontWeight:'700', color:'white' },
  note: { marginTop:-5, marginHorizontal:6, fontSize:12, lineHeight:19, color:'#596E64' },
  error: { fontSize:14, color:'#953916', lineHeight:22 },
  card: { borderRadius:24, backgroundColor:'#FFF', paddingHorizontal:17, borderWidth:1, borderColor:'#ECEDE7' },
  choice: { paddingVertical:14, minHeight:68 },
  setting: { paddingVertical:17 },
  divider: { borderTopColor:'#ECF0EC', borderTopWidth:1 },
  center: { minHeight:46, flexDirection:'row', gap:6, justifyContent:'center', alignItems:'center' },
  pressed: { opacity:.68 },
  mark: { width:44, height:44, borderRadius:16, justifyContent:'center', flexDirection:'row', gap:2, alignItems:'center' },
  copy: { flex:1, minWidth:0, gap:3 },
  bold: { fontSize:16, color:'#233731', fontWeight:'700' },
  desc: { fontSize:13, color:'#62736B', lineHeight:20 },
  chosen: {color:GREEN},
  check: { width:22, height:22, borderRadius:16, borderWidth:1.5, borderColor:'#C7D5CD', alignItems:'center', justifyContent:'center' },
  rate: { flex:1, minHeight:42, borderRadius:19, backgroundColor:'#F2F5F0', justifyContent:'center', alignItems:'center' },
  devices: { paddingBottom:14, gap:4 },
  local: { paddingHorizontal:12, minHeight:44, borderRadius:14 },
});
