import { useEffect, useRef, useState } from 'react';
import { MIC_ACCESS_DENIED, MIC_ACCESS_INTERRUPTED } from '../platform/microphoneConsent';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { getAppRuntime } from '../bootstrap';
import { DEFAULT_FEATURED_LIVE_VOICE, getVoicePaletteEntry } from '../content/voicePalette';
import { isGoogleVoiceEndpoint, requestNarration } from '../infrastructure/voice/googleNarration';
import { playClip, removePrivateClip } from '../platform/clipPlayer';
import { createGoogleReader } from '../platform/googleReader';
import { startRecitation, type Take } from '../platform/recitation';
import { LocalVoiceHelp } from './LocalVoiceHelp';
import { hasLocalReaderVoice, LOCAL_VOICE_MISSING, speakCleanChunkedText, stopCleanSpeech } from '../platform/ttsEngine';
import { useAppStore } from '../state/useAppStore';
import { ChevronIcon, LockIcon, MicIcon, SoundWaveIcon } from './Icons';
import { SheetModal } from './ScreenShell';

type Props = {
  paragraphs: readonly string[];
  startAt: number;
  fromSearch?: boolean;
  night?: boolean;
  localOnly: boolean;
  onRecite(text: string, index: number): void;
  onListen(kind: 'device' | 'google', index: number): void;
  onConnect(): void;
  onClose(): void;
};
type State = 'idle' | 'waiting' | 'record' | 'saving' | 'checking' | 'sample' | 'replay';
const labelTime = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

export function RecitationSheet({ paragraphs, startAt, fromSearch, night = false, localOnly, onRecite, onListen, onConnect, onClose }: Props) {
  const s = night ? nightStyles : dayStyles;
  const voice = useAppStore(
    s =>
      s.voicePreferences.geminiLiveVoiceId?.trim() ||
      s.voicePreferences.geminiVoiceName ||
      DEFAULT_FEATURED_LIVE_VOICE
  );
  const ready = useAppStore(s => s.hasVoiceApiKey && isGoogleVoiceEndpoint(s.voiceEndpoint));
  const tone = getVoicePaletteEntry(voice)[0] || voice;
  const [practice, setPractice] = useState(false);
  const [index, setIndex] = useState(Math.max(0, Math.min(startAt, paragraphs.length - 1)));
  const [state, setState] = useState<State>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState<number | null>(null);
  const heard = useRef(false);
  const measured = useRef(false);
  const [message, setMessage] = useState('');
  const [clip, setClip] = useState<string | null>(null);
  const clipRef = useRef<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  const permissionDialog = useRef(false);
  const visitingVoiceSettings = useRef(false);
  const recording = useRef<Take | null>(null);
  const startedAt = useRef(0);
  const busy = state !== 'idle';
  const canSwitch = !busy || state === 'sample' || state === 'replay';
  const canStream = !localOnly && ready;
  const text = paragraphs[index] ?? '';

  const discard = () => {
    removePrivateClip(clipRef.current);
    clipRef.current = null;
  };
  const stop = () => {
    pending.current?.abort();
    pending.current = null;
    recording.current = null;
  };
  const reset = () => {
    stop();
    discard();
    setClip(null);
    setMessage('');
    setState('idle');
    setElapsed(0);
  };
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const away = () => { stop(); discard(); closeRef.current(); };
    const sub = AppState.addEventListener('change', v => {
      if (v !== 'background' || permissionDialog.current) return;
      if (!visitingVoiceSettings.current) return away();
      // 安装系统音色时保留原段落，但不保留音频或自动开始播放。
      stop();
      discard();
      setClip(null);
      setElapsed(0);
      setState('idle');
    });
    const hide = () => { if (document.hidden) away(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', hide);
    return () => {
      sub.remove();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hide);
      stop();
      discard();
    };
  }, []);

  const begin = (next: State) => {
    stop();
    const operation = new AbortController();
    pending.current = operation;
    setMessage('');
    setState(next);
    return operation.signal;
  };
  const done = (signal: AbortSignal, error = '') => {
    if (signal.aborted) return;
    pending.current = null;
    setState('idle');
    setMessage(error);
  };
  const finish = async () => {
    const take = recording.current;
    const signal = pending.current?.signal;
    if (!take || !signal || signal.aborted) return;
    recording.current = null;
    setState('saving');
    const duration = Math.min(90_000, Date.now() - startedAt.current);
    const uri = await take.finish().catch(() => null);
    if (signal.aborted) { removePrivateClip(uri); return; }
    if (!uri || duration < 600) {
      removePrivateClip(uri);
      done(signal, '没录到足够的声音，再读一次吧。');
      return;
    }
    clipRef.current = uri;
    setElapsed(Math.round(duration / 1000));
    setClip(uri);
    done(signal, measured.current && !heard.current
      ? '录音音量很低。可以先回听，或靠近麦克风再读一次。' : '');
  };
  useEffect(() => {
    if (state !== 'record') return;
    const interval = setInterval(() => {
      const s = Math.floor((Date.now() - startedAt.current) / 1000);
      setElapsed(s);
      const sample = recording.current?.level();
      if (sample !== null && sample !== undefined) {
        measured.current = true;
        if (sample > .12) heard.current = true;
        setLevel(Math.round(sample * 18));
      }
      if (s >= 90) void finish();
    }, 100);
    return () => clearInterval(interval);
  }, [state]);

  const record = async () => {
    if (state === 'record') { await finish(); return; }
    if (pending.current) return;
    const signal = begin('waiting');
    try {
      const take = await startRecitation(signal, open => { permissionDialog.current = open; });
      if (signal.aborted || !take) return;
      recording.current = take;
      discard();
      setClip(null);
      setElapsed(0);
      startedAt.current = Date.now();
      heard.current = measured.current = false;
      setLevel(null);
      setState('record');
    } catch (err) {
      const hint = err instanceof Error ? err.message : '';
      done(signal, hint === MIC_ACCESS_DENIED || hint === MIC_ACCESS_INTERRUPTED
        ? hint : '无法打开麦克风，请检查系统权限或录音设备。');
    }
  };
  const replay = async () => {
    if (state === 'replay') { stop(); setState('idle'); return; }
    if (!clip || pending.current) return;
    const signal = begin('replay');
    try { await playClip(clip, 1, signal); done(signal); }
    catch { done(signal, '回放失败，请重新录一段。'); }
  };
  const checkOffline = async (play: boolean) => {
    if (pending.current) return;
    const signal = begin('checking');
    const available = await hasLocalReaderVoice().catch(() => false);
    if (signal.aborted) return;
    done(signal, !available ? LOCAL_VOICE_MISSING : play ? '' : '已找到离线中文音色，可以开始朗读。');
    if (available && play) onListen('device', index);
  };
  const sample = () => {
    if (state === 'sample') { stop(); setState('idle'); return; }
    if (pending.current) return;
    const signal = begin('sample');
    if (canStream) {
      const online = createGoogleReader({
        voice, request: part => requestNarration(getAppRuntime(), part),
      });
      signal.addEventListener('abort', () => online.stop(), { once: true });
      online.speak(text, {
        language: 'zh-CN', rate: 1, requireLocalVoiceOnly: localOnly,
        onDone: () => done(signal), onError: e => done(signal, e),
      });
    } else {
      signal.addEventListener('abort', stopCleanSpeech, { once: true });
      speakCleanChunkedText(text, {
        requireLocalVoiceOnly: true, onEnded: () => done(signal),
        onError: e => done(signal, e.message),
      });
    }
  };
  const step = (delta: number) => {
    reset();
    setIndex(i => Math.min(paragraphs.length - 1, Math.max(0, i + delta)));
  };
  const recordLabel = {
    checking: '正在检测音色', waiting: '正在打开麦克风', record: '停止录音', saving: '正在保存',
    idle: clip ? '重新录制' : '开始跟读', sample: '开始跟读', replay: '重新录制',
  }[state];
  return (
    <SheetModal visible nightMode={night} title="朗读与跟读" onClose={onClose} maxHeightRatio={0.92}>
      <View style={s.wrap}>
        <View style={s.segment}>
          {['听书', '跟读录音'].map((name, i) => {
            const selected = practice === !!i;
            return <Pressable key={name} accessibilityRole="tab" accessibilityState={{selected}}
              disabled={!canSwitch} onPress={() => { stop(); setState('idle'); setPractice(!!i); setMessage(''); }}
              style={[s.tab, selected && s.selected]}>
              <Text style={[s.bold, selected && {color:night ? '#A5F7D6' : '#105F49'}]}>{name}</Text>
            </Pressable>;
          })}
        </View>
        <View style={s.quote}>
          <View style={s.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="上一段" onPress={() => step(-1)}
              disabled={!canSwitch || !index} style={[s.step, (!canSwitch || !index) && s.muted]}>
              <View style={{ transform: [{ rotate: '180deg' }] }}><ChevronIcon size={18} color={night ? "#97E7C6" : "#145B49"} /></View>
            </Pressable>
            <Text style={s.meta}>{index === startAt && fromSearch ? '搜索定位 · ' : index > 0 && index === startAt ? '上次读到 · ' : ''}第 {index + 1} 段  /  共 {paragraphs.length} 段</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="下一段" onPress={() => step(1)}
              disabled={!canSwitch || index === paragraphs.length - 1} style={[s.step, (!canSwitch || index === paragraphs.length - 1) && s.muted]}>
              <ChevronIcon size={18} color={night ? "#97E7C6" : "#145B49"} />
            </Pressable>
          </View>
          <Text selectable numberOfLines={practice ? undefined : 3} style={s.read}>{text}</Text>
        </View>
        {!practice ? <>
          {localOnly ? <View style={s.line}><LockIcon size={15} color={night ? "#9EDBC7" : "#316954"} />
            <Text style={s.note}>本节仅限本机使用，可离线朗读或自己跟读。</Text></View> : <>
            <Pressable disabled={busy} accessibilityRole="button" onPress={ready ? () => onListen('google', index) : onConnect} style={s.main}>
              <SoundWaveIcon size={20} color="white" />
              <Text style={s.white}>{ready ? 'AI 朗读本节  ·  ' + tone : '连接 Google 语音'}</Text>
            </Pressable>
            <Text style={s.note}>在线朗读将从所选段落开始，逐段发送给 Google。本节结束即停，会使用你的 API 额度。</Text>
          </>}
          {message !== LOCAL_VOICE_MISSING && <Pressable disabled={busy} accessibilityRole="button"
            onPress={() => void checkOffline(true)} style={s.light}>
            <Text style={s.green}>{state === 'checking' ? '正在检测音色…' : '使用设备离线朗读'}</Text>
          </Pressable>}
        </> : <>
          <View style={s.row}>
            <Pressable accessibilityRole="button" disabled={busy && state !== 'sample'}
              onPress={sample} style={[s.light, s.half, busy && state !== 'sample' && s.muted]}>
              <Text style={s.green}>{state === 'sample' ? '停止示范' : canStream ? '听 AI 示范' : '听本机示范'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!clip || (busy && state !== 'replay')}
              onPress={() => void replay()} style={[s.light, s.half, (!clip || (busy && state !== 'replay')) && s.muted]}>
              <Text style={s.green}>{state === 'replay' ? '停止回听' : '回听自己'}{clip ? '  ' + labelTime(elapsed) : ''}</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={recordLabel} disabled={busy && state !== 'record'}
            onPress={() => void record()} style={[s.main, state === 'record' && { backgroundColor: '#B33B28' },
              busy && state !== 'record' && s.muted]}>
            <MicIcon size={20} color="white" />
            <Text style={s.white}>{recordLabel}{state === 'record' ? '   ' + labelTime(elapsed) : ''}</Text>
          </Pressable>
          {state === 'record' ? <View style={s.monitor}>
            <View style={s.row}>
              <Text style={s.green}>{level === null ? '正在录音' : '麦克风音量'}</Text>
              <Text style={s.note}>还可录 {labelTime(Math.max(0, 90 - elapsed))}</Text>
            </View>
            {level !== null && <View style={s.bars} accessible accessibilityLabel="麦克风输入音量">
              {Array.from({length: 18}, (_, i) => <View key={i} style={[s.bar,
                i < level && { backgroundColor: i >= 16 ? '#E68A49' : night ? '#7ADDB9' : '#12745B' }]}/>)}
            </View>}
            {measured.current && !heard.current && elapsed >= 3 &&
              <Text accessibilityLiveRegion="polite" style={s.note}>声音很轻，试试靠近麦克风。</Text>}
          </View> : <Pressable disabled={busy} accessibilityRole="button" accessibilityLabel="用这段练实时朗读"
            style={({pressed}) => [s.live, (pressed || busy) && s.muted]} onPress={() => {
              reset();
              onRecite(text, index);
            }}>
            <SoundWaveIcon size={21} color={night ? "#FFBD88" : "#9B491D"} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.teacher}>和晴语逐句练朗读</Text>
              <Text style={s.note}>去通话页准备这段原文，不上传跟读录音</Text>
            </View>
            <ChevronIcon size={16} color={night ? "#FFBD88" : "#9B491D"} />
          </Pressable>}
          <Text style={s.note}>每段最多 90 秒。录音只供本机回听，换段、重录或退出后清除。{canStream ? '点 AI 示范会将本段文字发送给 Google，使用你的 API 额度。' : ''}</Text>
        </>}
        {message === LOCAL_VOICE_MISSING
          ? <LocalVoiceHelp night={night}
              onVisit={away => { visitingVoiceSettings.current = away; }}
              onRetry={() => void checkOffline(false)}
            />
          : message ? <Text accessibilityLiveRegion="polite" style={message.startsWith('已找到') ? s.green : s.error}>{message}</Text> : null}
        {Platform.OS !== 'web' && message === MIC_ACCESS_DENIED &&
          <Pressable accessibilityRole="button" style={s.light}
            onPress={() => { void Linking.openSettings().catch(() => setMessage('请从系统设置中打开晴语的麦克风权限。')); }}>
            <Text style={s.green}>打开系统权限设置</Text>
          </Pressable>}
      </View>
    </SheetModal>
  );
}

const makeStyles = (night: boolean) => StyleSheet.create({
  wrap: { gap: 12, paddingBottom: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
  segment: { flexDirection: 'row', gap: 4, padding: 4, borderRadius: 18, backgroundColor: night ? '#26342F' : '#EBF0EB' },
  tab: { flex: 1, borderRadius: 15, alignItems: 'center', justifyContent: 'center', minHeight: 42 },
  selected: { backgroundColor: night ? '#3A5048' : '#FFF' },
  bold: { fontSize: 15, fontWeight: '700', color: night ? '#C5D1C9' : '#54665F' },
  quote: { gap: 6, backgroundColor: night ? '#302E27' : '#FBF3E7', borderRadius: 20, padding: 14, paddingTop: 9, paddingBottom: 18 },
  step: { width: 42, height: 42, borderRadius: 24, backgroundColor: night ? '#41433B' : '#FFFDF9', alignItems: 'center', justifyContent: 'center' },
  read: { fontSize: 18, lineHeight: 31, color: night ? '#F2EEE6' : '#2D352E', paddingHorizontal: 4, fontWeight: '500' },
  main: { minHeight: 54, paddingHorizontal: 10, flexDirection: 'row', gap: 8, backgroundColor: night ? '#176B56' : '#10624E', borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  monitor: { minHeight: 72, gap: 8, backgroundColor: night ? '#26362F' : '#F0F6F3', paddingHorizontal: 15, paddingVertical: 13, borderRadius: 18 },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bar: { flex: 1, height: 12, borderRadius: 3, backgroundColor: night ? '#40544C' : '#CFDED5' },
  live: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 18, backgroundColor: night ? '#3B2E24' : '#FFF0DC', paddingHorizontal: 15, paddingVertical: 12 },
  teacher: { color: night ? '#FFBD88' : '#843E1B', fontSize: 15, fontWeight: '700' },
  light: { minHeight: 48, backgroundColor: night ? '#29443A' : '#E5F0EA', borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  half: { flex: 1 },
  green: { fontSize: 14, color: night ? '#9CE6CA' : '#115C49', fontWeight: '700' },
  white: { fontSize: 16, fontWeight: '800', color: 'white' },
  muted: { opacity: 0.42 },
  note: { color: night ? '#BACCC3' : '#566D65', lineHeight: 20, fontSize: 13, flexShrink: 1 },
  meta: { color: night ? '#EFC296' : '#795336', fontSize: 13, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  error: { color: night ? '#FFAA96' : '#AC371E', fontSize: 14, lineHeight: 21 },
});

const dayStyles = makeStyles(false);
const nightStyles = makeStyles(true);
