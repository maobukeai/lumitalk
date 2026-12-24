import { useEffect, useMemo, useRef, useState } from 'react';
import { File } from 'expo-file-system';
import { MIC_ACCESS_DENIED, MIC_ACCESS_INTERRUPTED } from '../platform/microphoneConsent';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { getAppRuntime } from '../bootstrap';
import { DEFAULT_FEATURED_LIVE_VOICE, getVoicePaletteEntry } from '../content/voicePalette';
import { isOpenAIRealtimeDirectEndpoint, liveDestination, openAIRealtimeEndpointIssue } from '../domain/serviceAddress';
import { getOpenAIRealtimeVoiceLabel, OPENAI_REALTIME_PROVIDER_ID, OPENAI_REALTIME_TRANSPORT } from '../domain/types';
import type { BookNarrationEngine, BookNarrationScope } from '../domain/types';
import {
  buildChapterNarrationBatches,
  CHAPTER_NARRATION_MAX_CHARS,
  isGoogleVoiceEndpoint,
  requestNarration,
  streamNarration,
} from '../infrastructure/voice/googleNarration';
import {
  OPENAI_PRONUNCIATION_MAX_AUDIO_BYTES,
  OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS,
  OPENAI_PRONUNCIATION_MAX_REFERENCE_CHARACTERS,
  OpenAIPronunciationError,
  requestOpenAIPronunciationFeedback,
} from '../infrastructure/voice/openaiPronunciation';
import {
  createWavFromPcm16Base64,
  downsampleTo16kHz,
  float32ToPcm16,
  pcm16ToBase64,
  PCM_INPUT_SAMPLE_RATE,
} from '../infrastructure/voice/webAudioBridge';
import { playClip, primeNarrationAudio, removePrivateClip } from '../platform/clipPlayer';
import { createGoogleReader } from '../platform/googleReader';
import { createLiveBookReader } from '../platform/liveBookReader';
import {
  createOpenAILiveBookReader,
  createOpenAIStreamBookReader,
} from '../platform/openAIReader';
import { startRecitation, type Take } from '../platform/recitation';
import { LocalVoiceHelp } from './LocalVoiceHelp';
import {
  hasLocalReaderVoice,
  listAvailableChineseTtsVoices,
  LOCAL_VOICE_MISSING,
  selectBestChineseVoice,
  speakCleanChunkedText,
  stopCleanSpeech,
} from '../platform/ttsEngine';
import { useAppStore } from '../state/useAppStore';
import { getAppPalette, type AppSurfacePalette } from '../theme/tokens';
import { ChevronIcon, LockIcon, MicIcon, SoundWaveIcon } from './Icons';
import { SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

type Props = {
  paragraphs: readonly string[];
  startAt: number;
  fromSearch?: boolean;
  fromCurrentPage?: boolean;
  /** 外部朗读异常恢复打开面板时带入的提示文案（例如 429 额度不足引导切换引擎） */
  initialMessage?: string;
  night?: boolean;
  localOnly: boolean;
  canUnlockBook?: boolean;
  onUnlockSection?: () => Promise<boolean> | boolean;
  onUnlockBook?: () => Promise<boolean> | boolean;
  beforeSendOnline?: () => Promise<boolean> | boolean;
  onRecite(text: string, index: number): void;
  onListen(
    kind: 'device' | 'online',
    index: number,
    options?: {
      unlockedOnline?: boolean;
      engine?: BookNarrationEngine;
      scope?: BookNarrationScope;
    }
  ): void;
  onConnect(): void;
  onClose(): void;
};
type State = 'idle' | 'waiting' | 'record' | 'saving' | 'checking' | 'sample' | 'replay' | 'feedback';
type Feedback = Awaited<ReturnType<typeof requestOpenAIPronunciationFeedback>>;
const localRecordingLimitSeconds = 90;
// Leave the recorder time to stop and finalize before the 15-second upload limit.
const shortRecordingLimitSeconds = OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS - 1;
const labelTime = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

function pronunciationExcerpt(text: string): string {
  const limit = Math.min(48, OPENAI_PRONUNCIATION_MAX_REFERENCE_CHARACTERS);
  const excerpt = Array.from(text.trim()).slice(0, limit).join('');
  return (excerpt.match(/^[^。！？!?]+[。！？!?]/u)?.[0] ?? excerpt).trim();
}

async function encodeWebClipToWavBase64(clipUrl: string): Promise<{ base64: string; bytes: number }> {
  const res = await fetch(clipUrl);
  if (!res.ok) throw new OpenAIPronunciationError('找不到这段录音，请重新录制。');
  const rawBuffer = await res.arrayBuffer();
  const Ctor = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
    (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (typeof Ctor !== 'function') {
    throw new OpenAIPronunciationError('当前浏览器不支持音频解码，录音仍可在本机回听。');
  }
  const ctx = new Ctor();
  try {
    const decoded = await ctx.decodeAudioData(rawBuffer.slice(0));
    const channelData = decoded.getChannelData(0);
    const mono16k = downsampleTo16kHz(channelData, decoded.sampleRate, PCM_INPUT_SAMPLE_RATE);
    const pcm16 = float32ToPcm16(mono16k);
    const wavBase64 = createWavFromPcm16Base64(pcm16ToBase64(pcm16), PCM_INPUT_SAMPLE_RATE);
    const estimatedBytes = Math.floor((wavBase64.length * 3) / 4);
    return { base64: wavBase64, bytes: estimatedBytes };
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function RecitationSheet({
  paragraphs,
  startAt,
  fromSearch,
  fromCurrentPage,
  initialMessage,
  night,
  localOnly,
  canUnlockBook = false,
  onUnlockSection,
  onUnlockBook,
  beforeSendOnline,
  onRecite,
  onListen,
  onConnect,
  onClose,
}: Props) {
  const { isDark: globalDark } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const palette = useMemo(
    () => getAppPalette(effectiveDark ? 'obsidian' : 'dawn'),
    [effectiveDark]
  );
  const s = useMemo(
    () => createStyles(palette, effectiveDark),
    [palette, effectiveDark]
  );
  const voice = useAppStore(
    s =>
      s.voicePreferences.geminiLiveVoiceId?.trim() ||
      s.voicePreferences.geminiVoiceName ||
      DEFAULT_FEATURED_LIVE_VOICE
  );
  const narrationEngine = useAppStore(
    s => s.voicePreferences.bookNarrationEngine ?? 'tts_stream'
  );
  const narrationScope = useAppStore(
    s => s.voicePreferences.bookNarrationScope ?? 'chapter'
  );
  const saveVoicePreferences = useAppStore(s => s.saveVoicePreferences);
  const openAIEndpoint = useAppStore(s => {
    const endpoint = s.voiceEndpoint;
    const channel = s.voicePreferences.channel;
    return endpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID &&
      (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT) ? endpoint : null;
  });
  const usesOpenAI = !!openAIEndpoint;
  const openAIVoiceLabel = useAppStore(s => getOpenAIRealtimeVoiceLabel(s.voicePreferences.openAIRealtimeVoiceId));
  const ready = useAppStore(s => {
    if (!s.hasVoiceApiKey || !s.voiceEndpoint) return false;
    if (s.voiceEndpoint.providerId === OPENAI_REALTIME_PROVIDER_ID) {
      const channel = s.voicePreferences.channel;
      return (Platform.OS === 'web' || Platform.OS === 'android') &&
        (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT) &&
        !openAIRealtimeEndpointIssue(s.voiceEndpoint);
    }
    if ((s.voicePreferences.bookNarrationEngine ?? 'tts_stream') === 'live_realtime') {
      return !liveDestination(s.voiceEndpoint.baseUrl, s.voiceEndpoint.wsBaseUrl).issue;
    }
    return isGoogleVoiceEndpoint(s.voiceEndpoint);
  });
  const tone = usesOpenAI ? openAIVoiceLabel : getVoicePaletteEntry(voice)[0] || voice;
  const providerName = usesOpenAI ? 'OpenAI' : 'Google';
  const onlineEngineLabel = narrationEngine === 'live_realtime' ? '实时' : '流式';
  const selectNarrationEngine = (next: BookNarrationEngine) => {
    if (next === narrationEngine) return;
    setMessage('');
    void saveVoicePreferences({ bookNarrationEngine: next }).catch(() => undefined);
  };
  const selectNarrationScope = (next: BookNarrationScope) => {
    if (next === narrationScope) return;
    setMessage('');
    void saveVoicePreferences({ bookNarrationScope: next }).catch(() => undefined);
  };
  const [practice, setPractice] = useState(false);
  const [index, setIndex] = useState(Math.max(0, Math.min(startAt, paragraphs.length - 1)));
  const [state, setState] = useState<State>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState<number | null>(null);
  const heard = useRef(false);
  const measured = useRef(false);
  const [message, setMessage] = useState(initialMessage?.trim() ?? '');
  const [unlocking, setUnlocking] = useState<'section' | 'book' | null>(null);
  const [clip, setClip] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const clipRef = useRef<string | null>(null);
  const clipDuration = useRef(0);
  const recordedExcerpt = useRef('');
  const pending = useRef<AbortController | null>(null);
  const onlineAction = useRef(false);
  const permissionDialog = useRef(false);
  const visitingVoiceSettings = useRef(false);
  const recording = useRef<Take | null>(null);
  const startedAt = useRef(0);
  const recordingLimit = useRef(localRecordingLimitSeconds);
  const busy = state !== 'idle' || unlocking !== null;
  const canSwitch = !busy || state === 'sample' || state === 'replay';
  const canStream = !localOnly && ready;
  const text = paragraphs[index] ?? '';
  const excerpt = usesOpenAI && canStream ? pronunciationExcerpt(text) : '';
  const onlineContext = useRef({ localOnly, beforeSendOnline, excerpt, text });
  onlineContext.current = { localOnly, beforeSendOnline, excerpt, text };
  const matchesRecordedExcerpt = !!excerpt && recordedExcerpt.current === excerpt;
  const shortRecording = clipDuration.current <= OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS * 1000;
  const remainingParagraphCount = Math.max(1, paragraphs.length - index);
  const estimatedChapterRequests = Math.max(
    1,
    buildChapterNarrationBatches(
      paragraphs,
      index,
      narrationEngine === 'live_realtime' ? 1200 : CHAPTER_NARRATION_MAX_CHARS
    ).length
  );

  const discard = () => {
    removePrivateClip(clipRef.current);
    clipRef.current = null;
    clipDuration.current = 0;
    recordedExcerpt.current = '';
  };
  const stop = () => {
    pending.current?.abort();
    pending.current = null;
    onlineAction.current = false;
    recording.current = null;
  };
  const reset = () => {
    stop();
    discard();
    setClip(null);
    setFeedback(null);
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
      setFeedback(null);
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
  useEffect(() => {
    setFeedback(null);
    if (!onlineAction.current) return;
    stop();
    setState('idle');
    setMessage('');
  }, [localOnly, ready, openAIEndpoint, text, index]);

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
    onlineAction.current = false;
    setState('idle');
    setMessage(error);
  };
  const finish = async () => {
    const take = recording.current;
    const signal = pending.current?.signal;
    if (!take || !signal || signal.aborted) return;
    recording.current = null;
    setState('saving');
    const duration = performance.now() - startedAt.current;
    const uri = await take.finish().catch(() => null);
    if (signal.aborted) { removePrivateClip(uri); return; }
    if (!uri || duration < 600) {
      removePrivateClip(uri);
      done(signal, '没录到足够的声音，再读一次吧。');
      return;
    }
    clipRef.current = uri;
    clipDuration.current = duration;
    setElapsed(Math.round(duration / 1000));
    setClip(uri);
    done(signal, measured.current && !heard.current
      ? '录音音量很低。可以先回听，或靠近麦克风再读一次。' : '');
  };
  useEffect(() => {
    if (state !== 'record') return;
    const remainingMs = startedAt.current + recordingLimit.current * 1000 - performance.now();
    const deadline = setTimeout(() => void finish(), Math.max(0, remainingMs));
    const interval = setInterval(() => {
      setElapsed(Math.floor((performance.now() - startedAt.current) / 1000));
      const sample = recording.current?.level();
      if (sample !== null && sample !== undefined) {
        measured.current = true;
        if (sample > .12) heard.current = true;
        setLevel(Math.round(sample * 18));
      }
    }, 100);
    return () => {
      clearTimeout(deadline);
      clearInterval(interval);
    };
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
      setFeedback(null);
      recordedExcerpt.current = onlineContext.current.text === text ? onlineContext.current.excerpt : '';
      recordingLimit.current = recordedExcerpt.current ? shortRecordingLimitSeconds : localRecordingLimitSeconds;
      setElapsed(0);
      startedAt.current = performance.now();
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
  const unlockAndListen = async (scope: 'section' | 'book') => {
    if (busy) return;
    const action = scope === 'book' ? onUnlockBook : onUnlockSection;
    if (!action) return;
    primeNarrationAudio();
    setMessage('');
    setUnlocking(scope);
    try {
      const ok = await action();
      if (!ok) {
        setMessage('本节权限未能更新，请稍后再试。');
        return;
      }
      if (ready) {
        onListen('online', index, {
          unlockedOnline: true,
          engine: narrationEngine,
          scope: narrationScope,
        });
      } else {
        onConnect();
      }
    } catch {
      setMessage('本节权限未能更新，请稍后再试。');
    } finally {
      setUnlocking(null);
    }
  };

  const triggerDeviceReading = () => {
    if (busy) return;
    // Web 端若浏览器已同步加载可用中文音色，直接同步启动朗读以保留用户点击手势
    if (Platform.OS === 'web') {
      const synth = (globalThis as { speechSynthesis?: { getVoices?: () => readonly { name: string; lang: string; voiceURI?: string; localService?: boolean }[] } }).speechSynthesis;
      if (synth && typeof synth.getVoices === 'function') {
        try {
          const voices = synth.getVoices() ?? [];
          if (voices.length > 0) {
            const matched = selectBestChineseVoice(voices, null, {
              requireLocalVoiceOnly: localOnly,
            });
            if (matched) {
              setMessage('');
              onListen('device', index);
              return;
            }
          }
        } catch {
          // 回落异步检测
        }
      }
    }
    void checkOffline(true);
  };

  const checkOffline = async (play: boolean) => {
    if (pending.current) return;
    const signal = begin('checking');
    const available = localOnly
      ? await hasLocalReaderVoice().catch(() => false)
      : await listAvailableChineseTtsVoices()
          .then((list) => list.length > 0)
          .catch(() => false);
    if (signal.aborted) return;
    done(
      signal,
      !available
        ? LOCAL_VOICE_MISSING
        : play
          ? ''
          : localOnly
            ? '已找到离线中文音色，可以开始朗读。'
            : '已找到可用中文音色，可以开始朗读。'
    );
    if (available && play) onListen('device', index);
  };
  const maySendExcerpt = async (signal: AbortSignal, source: string) => {
    const current = onlineContext.current;
    if (signal.aborted || current.text !== source || current.localOnly || !current.beforeSendOnline) {
      return false;
    }
    const allowed = await current.beforeSendOnline();
    const latest = onlineContext.current;
    return allowed && !signal.aborted && latest.text === source && !latest.localOnly;
  };
  const analyze = async () => {
    if (pending.current || !clip || !openAIEndpoint || !matchesRecordedExcerpt || !shortRecording) return;
    const signal = begin('feedback');
    onlineAction.current = true;
    setFeedback(null);
    try {
      const runtime = getAppRuntime();
      const nativeFetch = Platform.OS !== 'web' ? (await import('expo/fetch')).fetch : undefined;
      const secret = await runtime.secretStore.getApiKey(openAIEndpoint.id);
      if (!secret) return done(signal, '请先在设置中重新连接 OpenAI 语音。');
      let audioBase64: string;
      let mimeType: string;
      if (Platform.OS === 'web') {
        const encoded = await encodeWebClipToWavBase64(clip);
        if (encoded.bytes > OPENAI_PRONUNCIATION_MAX_AUDIO_BYTES) {
          return done(signal, '这段录音太长，请重新录一小句。');
        }
        audioBase64 = encoded.base64;
        mimeType = 'audio/wav';
      } else {
        const file = new File(clip);
        if (!file.exists) return done(signal, '找不到这段录音，请重新录制。');
        if (file.size > OPENAI_PRONUNCIATION_MAX_AUDIO_BYTES) {
          return done(signal, '这段录音太长，请重新录一小句。');
        }
        audioBase64 = await file.base64();
        mimeType = clip.toLowerCase().endsWith('.wav') ? 'audio/wav' : 'audio/mp4';
      }
      if (!(await maySendExcerpt(signal, text))) {
        return done(signal, '这段内容的在线权限已改变。');
      }
      const current = useAppStore.getState();
      const active = current.voiceEndpoint;
      if (clipRef.current !== clip || onlineContext.current.excerpt !== excerpt ||
          !current.hasVoiceApiKey || active?.id !== openAIEndpoint.id ||
          active.baseUrl !== openAIEndpoint.baseUrl || active.updatedAt !== openAIEndpoint.updatedAt ||
          active.providerId !== OPENAI_REALTIME_PROVIDER_ID ||
          !['auto', OPENAI_REALTIME_TRANSPORT].includes(current.voicePreferences.channel)) {
        return done(signal, '当前录音或语音连接已变更，请重试。');
      }
      const isDirect = isOpenAIRealtimeDirectEndpoint(active);
      const result = await requestOpenAIPronunciationFeedback({
        ...(isDirect
          ? {
              direct: true,
              baseUrl: active.baseUrl,
              apiKey: secret,
              mimeType,
            }
          : {
              brokerUrl: active.baseUrl,
              accessCode: secret,
              mimeType,
            }),
        referenceText: excerpt,
        audioBase64,
        signal,
        ...(nativeFetch ? { fetchImpl: nativeFetch } : {}),
      });
      if (!signal.aborted) setFeedback(result);
      done(signal);
    } catch (error) {
      done(signal, error instanceof OpenAIPronunciationError
        ? error.message : '暂时无法分析这段跟读。录音仍可在本机回听。');
    }
  };
  const sample = async () => {
    if (state === 'sample') { stop(); setState('idle'); return; }
    if (pending.current) return;
    const signal = begin('sample');
    if (canStream) {
      onlineAction.current = true;
      primeNarrationAudio();
      const beforeSend = () => maySendExcerpt(signal, text);
      try {
        if (!(await beforeSend())) return done(signal, '这段内容的在线权限已改变。');
      } catch {
        return done(signal, '无法确认这段内容的在线权限，请重试。');
      }
      if (signal.aborted) return;
      const access = getAppRuntime();
      const online = openAIEndpoint
        ? narrationEngine === 'live_realtime'
          ? createOpenAILiveBookReader({ access, expectedEndpointId: openAIEndpoint.id, beforeSend })
          : createOpenAIStreamBookReader({ access, expectedEndpointId: openAIEndpoint.id, beforeSend })
        : narrationEngine === 'live_realtime'
          ? createLiveBookReader({ access, voice, beforeSend })
          : createGoogleReader({
            voice,
            request: async part => {
              if (!(await beforeSend())) throw new Error('这段内容的在线权限已改变。');
              return requestNarration(access, part);
            },
            stream: async (part, onChunk) => {
              if (!(await beforeSend())) throw new Error('这段内容的在线权限已改变。');
              return streamNarration(access, part, onChunk);
            },
          });
      signal.addEventListener('abort', () => {
        online.stop();
        online.dispose?.();
      }, { once: true });
      online.speak(excerpt || text, {
        language: 'zh-CN', rate: 1, requireLocalVoiceOnly: localOnly,
        onDone: () => {
          online.dispose?.();
          done(signal);
        },
        onError: e => {
          online.dispose?.();
          done(signal, e);
        },
      });
    } else {
      signal.addEventListener('abort', stopCleanSpeech, { once: true });
      speakCleanChunkedText(text, {
        requireLocalVoiceOnly: localOnly, onEnded: () => done(signal),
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
    idle: clip ? '重新录制' : '开始跟读', sample: '开始跟读', replay: '重新录制', feedback: '正在分析',
  }[state];
  return (
    <SheetModal visible nightMode={effectiveDark} title="朗读与跟读" onClose={onClose} maxHeightRatio={0.92}>
      <View style={s.wrap}>
        <View style={s.segment}>
          {['听书', '跟读录音'].map((name, i) => {
            const selected = practice === !!i;
            return <Pressable key={name} accessibilityRole="tab" accessibilityState={{selected}}
              disabled={!canSwitch} onPress={() => { stop(); setState('idle'); setPractice(!!i); setMessage(''); }}
              style={[s.tab, selected && s.selected]}>
              <Text style={[s.bold, selected && s.boldActive]}>{name}</Text>
            </Pressable>;
          })}
        </View>
        <View style={s.quote}>
          <View style={s.row}>
            <Pressable accessibilityRole="button" accessibilityLabel="上一段" onPress={() => step(-1)}
              disabled={!canSwitch || !index} style={[s.step, (!canSwitch || !index) && s.muted]}>
              <View style={{ transform: [{ rotate: '180deg' }] }}><ChevronIcon size={18} color={palette.pine} /></View>
            </Pressable>
            <Text style={s.meta}>{index === startAt && fromSearch ? '搜索定位 · ' : index === startAt && fromCurrentPage ? '当前页 · ' : index > 0 && index === startAt ? '上次读到 · ' : ''}第 {index + 1} 段  /  共 {paragraphs.length} 段</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="下一段" onPress={() => step(1)}
              disabled={!canSwitch || index === paragraphs.length - 1} style={[s.step, (!canSwitch || index === paragraphs.length - 1) && s.muted]}>
              <ChevronIcon size={18} color={palette.pine} />
            </Pressable>
          </View>
          {practice && excerpt ? <Text style={s.note}>跟读短句 · {OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS} 秒内</Text> : null}
          <Text selectable numberOfLines={practice ? undefined : 3} style={s.read}>
            {practice && excerpt ? excerpt : text}
          </Text>
        </View>
        {!practice ? <>
          <View style={s.engineBar}>
            <View style={s.engineGroup}>
              {([
                {
                  id: 'chapter',
                  title: '整章连读',
                  sub:
                    estimatedChapterRequests === 1
                      ? '1次·省额'
                      : `${estimatedChapterRequests}批·省额`,
                },
                {
                  id: 'paragraph',
                  title: '逐段精听',
                  sub: `${remainingParagraphCount}段·跟随`,
                },
              ] as const).map((opt) => {
                const active = narrationScope === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    disabled={busy}
                    onPress={() => selectNarrationScope(opt.id)}
                    style={[s.engineCard, active && s.engineCardActive, busy && s.muted]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[s.engineTitle, active && s.engineTitleActive]}
                    >
                      {opt.title}
                    </Text>
                    <Text numberOfLines={1} style={s.engineSub}>
                      {opt.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={s.engineDivider} />
            <View style={s.engineGroup}>
              {([
                { id: 'tts_stream', title: '流式逐字', sub: '1.3s·原文' },
                { id: 'live_realtime', title: '实时极速', sub: '0.4s·Live' },
              ] as const).map((opt) => {
                const active = narrationEngine === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    disabled={busy}
                    onPress={() => selectNarrationEngine(opt.id)}
                    style={[s.engineCard, active && s.engineCardActive, busy && s.muted]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[s.engineTitle, active && s.engineTitleActive]}
                    >
                      {opt.title}
                    </Text>
                    <Text numberOfLines={1} style={s.engineSub}>
                      {opt.sub}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {localOnly ? <>
            <View style={s.line}>
              <LockIcon size={15} color={palette.pine} />
              <Text style={s.note}>本节当前为仅本机保护。允许在线后即可用 AI 语音模型朗读，或直接使用设备离线朗读。</Text>
            </View>
            {onUnlockSection ? (
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                onPress={() => void unlockAndListen('section')}
                style={[s.main, busy && s.muted]}
              >
                <SoundWaveIcon size={20} color="white" />
                <Text style={s.white}>
                  {unlocking === 'section'
                    ? '正在开启本节 AI 朗读…'
                    : ready
                      ? `允许本节并${onlineEngineLabel}${narrationScope === 'chapter' ? '整章' : ''}朗读  ·  ${tone}`
                      : `允许本节并连接 ${providerName} 语音`}
                </Text>
              </Pressable>
            ) : null}
            {canUnlockBook && onUnlockBook ? (
              <Pressable
                disabled={busy}
                accessibilityRole="button"
                onPress={() => void unlockAndListen('book')}
                style={[s.light, busy && s.muted]}
              >
                <Text style={s.green}>
                  {unlocking === 'book'
                    ? '正在开启本书 AI 朗读…'
                    : ready
                      ? '允许整本书使用 AI 朗读'
                      : '允许整本书在线并连接语音'}
                </Text>
              </Pressable>
            ) : null}
          </> : <>
            <Pressable
              disabled={busy}
              accessibilityRole="button"
              onPress={
                ready
                  ? () => {
                      primeNarrationAudio();
                      onListen('online', index, {
                        engine: narrationEngine,
                        scope: narrationScope,
                      });
                    }
                  : onConnect
              }
              style={[s.main, busy && s.muted]}
            >
              <SoundWaveIcon size={20} color="white" />
              <Text style={s.white}>
                {ready
                  ? `${onlineEngineLabel}${narrationScope === 'chapter' ? '整章' : ''}朗读  ·  ${tone}`
                  : `连接 ${providerName} 语音`}
              </Text>
            </Pressable>
            <Text style={s.note}>
              {narrationScope === 'chapter'
                ? `从第 ${index + 1} 段起整章一口气连续朗读（预计仅 ${estimatedChapterRequests} 次请求，大幅省额度、段间不断开），播放中仍可直接点正文任意段跳转。`
                : narrationEngine === 'live_realtime'
                  ? '逐段实时模式通过 Live 长连接约 0.4 秒开口，念到哪段正文实时标绿跟随，本节结束即停。'
                  : '逐段流式模式收到首包约 1.3 秒开口，念到哪段正文实时标绿跟随，严格照原文朗读。'}
            </Text>
          </>}
          {message !== LOCAL_VOICE_MISSING && <Pressable disabled={busy} accessibilityRole="button"
            onPress={triggerDeviceReading} style={[s.light, busy && s.muted]}>
            <Text style={s.green}>
              {state === 'checking'
                ? '正在检测音色…'
                : localOnly
                  ? '使用设备离线朗读'
                  : '使用设备语音朗读'}
            </Text>
          </Pressable>}
        </> : <>
          <View style={s.row}>
            <Pressable accessibilityRole="button" disabled={busy && state !== 'sample'}
              onPress={() => void sample()} style={[s.light, s.half, busy && state !== 'sample' && s.muted]}>
              <Text style={s.green}>{state === 'sample' ? '停止示范' : excerpt ? '听短句示范' : canStream ? '听 AI 示范' : '听本机示范'}</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={!clip || (busy && state !== 'replay')}
              onPress={() => void replay()} style={[s.light, s.half, (!clip || (busy && state !== 'replay')) && s.muted]}>
              <Text style={s.green}>{state === 'replay' ? '停止回听' : '回听自己'}{clip ? '  ' + labelTime(elapsed) : ''}</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={recordLabel} disabled={busy && state !== 'record'}
            onPress={() => void record()} style={[s.main, state === 'record' && s.mainRecording,
              busy && state !== 'record' && s.muted]}>
            <MicIcon size={20} color="#FFFFFF" />
            <Text style={s.white}>{recordLabel}{state === 'record' ? '   ' + labelTime(elapsed) : ''}</Text>
          </Pressable>
          {excerpt && clip && state !== 'record' ? <View style={s.monitor}>
            <Pressable accessibilityRole="button" disabled={busy || !matchesRecordedExcerpt || !shortRecording}
              onPress={() => void analyze()}
              style={[s.light, (busy || !matchesRecordedExcerpt || !shortRecording) && s.muted]}>
              <Text style={s.green}>{state === 'feedback' ? '正在分析跟读…' : '分析这次跟读'}</Text>
            </Pressable>
            <Text style={s.note}>
              {matchesRecordedExcerpt && shortRecording
                ? '点击分析会将这次录音和短句经你配置的语音服务发送给 OpenAI，使用你的 API 额度。'
                : `请按页面短句重新录制，控制在 ${OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS} 秒内。`}
            </Text>
            {feedback ? <View style={s.feedback}>
              <View accessibilityLiveRegion="polite">
                {feedback.kind === 'suggestion' ? <Text style={s.green}>{feedback.word}</Text> : null}
                <Text style={s.note}>{feedback.feedback}</Text>
              </View>
              {feedback.kind === 'suggestion' ? <View style={s.row}>
                <Pressable accessibilityRole="button" disabled={busy && state !== 'sample'}
                  onPress={() => void sample()} style={[s.light, s.half, busy && state !== 'sample' && s.muted]}>
                  <Text style={s.green}>{state === 'sample' ? '停止这句示范' : '听这句示范'}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" disabled={busy}
                  onPress={() => void record()} style={[s.light, s.half, busy && s.muted]}>
                  <Text style={s.green}>再读一次</Text>
                </Pressable>
              </View> : null}
            </View> : null}
          </View> : null}
          {state === 'record' ? <View style={s.monitor}>
            <View style={s.row}>
              <Text style={s.green}>{level === null ? '正在录音' : '麦克风音量'}</Text>
              <Text style={s.note}>还可录 {labelTime(Math.max(0, recordingLimit.current - elapsed))}</Text>
            </View>
            {level !== null && <View style={s.bars} accessible accessibilityLabel="麦克风输入音量">
              {Array.from({length: 18}, (_, i) => <View key={i} style={[s.bar,
                i < level && { backgroundColor: i >= 16 ? palette.warm : palette.pine }]}/>)}
            </View>}
            {measured.current && !heard.current && elapsed >= 3 &&
              <Text accessibilityLiveRegion="polite" style={s.note}>声音很轻，试试靠近麦克风。</Text>}
          </View> : <Pressable
            {...(Platform.OS === 'web'
              ? ({ dataSet: { cardLift: '1' } } as object)
              : null)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="用这段练实时朗读"
            style={({pressed}) => [s.live, (pressed || busy) && s.muted]} onPress={() => {
              reset();
              onRecite(text, index);
            }}>
            <SoundWaveIcon size={21} color={effectiveDark ? '#FFAE78' : palette.warmDeep} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.teacher}>和晴语逐句练朗读</Text>
              <Text style={s.note}>去通话页准备这段原文，不上传跟读录音</Text>
            </View>
            <ChevronIcon size={16} color={effectiveDark ? '#FFAE78' : palette.warmDeep} />
          </Pressable>}
          <Text style={s.note}>
            {excerpt
              ? '录音留在本机，换段、重录或退出后清除。点短句示范会将原文发送给 OpenAI。'
              : `每段最多 90 秒。录音用于本机回听，换段、重录或退出后清除。${canStream ? '点 AI 示范会将本段文字发送给 Google，使用你的 API 额度。' : ''}`}
          </Text>
        </>}
        {message === LOCAL_VOICE_MISSING
          ? <LocalVoiceHelp night={effectiveDark}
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

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const primarySolidBg = isDark ? '#18755A' : palette.pine;
  const webCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
            : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
        } as object)
      : null;

  return StyleSheet.create({
    wrap: { gap: 12, paddingBottom: 8 },
    line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'space-between' },
    segment: {
      flexDirection: 'row',
      gap: 4,
      padding: 4,
      borderRadius: 18,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    tab: { flex: 1, borderRadius: 14, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
    selected: {
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      ...webCardShadow,
    },
    engineBar: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
    engineGroup: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      gap: 4,
      padding: 4,
      borderRadius: 16,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    engineDivider: {
      width: 1,
      marginVertical: 8,
      backgroundColor: palette.hairlineStrong,
    },
    engineCard: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: 'transparent',
      backgroundColor: 'transparent',
      paddingHorizontal: 4,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
    },
    engineCardActive: {
      borderColor: palette.pineBorder,
      backgroundColor: isDark ? palette.pineSoft : palette.surface,
      ...webCardShadow,
    },
    engineTitle: { fontSize: 12, fontWeight: '700', color: palette.muted },
    engineTitleActive: { color: palette.pine },
    engineSub: { fontSize: 12, color: palette.subtle },
    bold: { fontSize: 15, fontWeight: '700', color: palette.muted },
    boldActive: { color: palette.pine },
    quote: {
      gap: 8,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 20,
      padding: 16,
      paddingTop: 12,
      paddingBottom: 16,
      ...webCardShadow,
    },
    step: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    read: { fontSize: 18, lineHeight: 31, color: palette.ink, paddingHorizontal: 4, fontWeight: '500' },
    main: {
      minHeight: 52,
      paddingHorizontal: 16,
      flexDirection: 'row',
      gap: 8,
      backgroundColor: primarySolidBg,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center',
    },
    mainRecording: {
      backgroundColor: isDark ? '#C24234' : '#B33B28',
      borderColor: isDark ? 'rgba(255, 154, 133, 0.36)' : 'rgba(179, 59, 40, 0.35)',
    },
    monitor: {
      minHeight: 72,
      gap: 8,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 18,
      ...webCardShadow,
    },
    feedback: { gap: 8 },
    bars: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    bar: {
      flex: 1,
      height: 12,
      borderRadius: 3,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#CFDED5',
    },
    live: {
      minHeight: 60,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      borderRadius: 18,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      paddingHorizontal: 16,
      paddingVertical: 12,
      ...webCardShadow,
    },
    teacher: { color: isDark ? '#FFAE78' : palette.warmDeep, fontSize: 15, fontWeight: '700' },
    light: {
      minHeight: 48,
      paddingHorizontal: 16,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
    },
    half: { flex: 1 },
    green: { fontSize: 14, color: palette.pine, fontWeight: '700' },
    white: { fontSize: 16, fontWeight: '800', color: '#FFFFFF' },
    muted: { opacity: 0.42 },
    note: { color: palette.muted, lineHeight: 20, fontSize: 13, flexShrink: 1 },
    meta: {
      color: isDark ? '#F0C493' : '#795336',
      fontSize: 13,
      fontWeight: '700',
      flexShrink: 1,
      textAlign: 'center',
    },
    error: { color: isDark ? '#FF9A85' : '#AC371E', fontSize: 14, lineHeight: 21 },
  });
}
