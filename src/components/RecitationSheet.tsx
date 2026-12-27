import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { File } from 'expo-file-system';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Path, Polygon, Polyline } from 'react-native-svg';
import { getAppRuntime } from '../bootstrap';
import { DEFAULT_FEATURED_LIVE_VOICE, getVoicePaletteEntry } from '../content/voicePalette';
import {
  isOpenAIRealtimeDirectEndpoint,
  liveDestination,
  openAIRealtimeEndpointIssue,
} from '../domain/serviceAddress';
import {
  getOpenAIRealtimeVoiceLabel,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
} from '../domain/types';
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
import { MIC_ACCESS_DENIED, MIC_ACCESS_INTERRUPTED } from '../platform/microphoneConsent';
import {
  createOpenAILiveBookReader,
  createOpenAIStreamBookReader,
} from '../platform/openAIReader';
import { startRecitation, type Take } from '../platform/recitation';
import {
  hasLocalReaderVoice,
  listAvailableChineseTtsVoices,
  LOCAL_VOICE_MISSING,
  selectBestChineseVoice,
  speakCleanChunkedText,
  stopCleanSpeech,
} from '../platform/ttsEngine';
import { useAppStore } from '../state/useAppStore';
import { getAppPalette, resolveTouchHitSlop, type AppSurfacePalette } from '../theme/tokens';
import { FrostedGlassBackdrop, useNativeGlassContainerBg } from './FrostedGlassBackdrop';
import { CheckIcon, ChevronIcon, LockIcon, MicIcon, SparkIcon } from './Icons';
import { LocalVoiceHelp } from './LocalVoiceHelp';
import {
  FROSTED_GLASS_THEMES,
  getFrostedSurfaceStyle,
} from './reader/frostedGlass';
import {
  MOBILE_WEB_FRAME_BREAKPOINT,
  useReduceMotion,
  useResponsiveLayout,
} from './ScreenShell';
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

type State =
  | 'idle'
  | 'waiting'
  | 'record'
  | 'saving'
  | 'checking'
  | 'sample'
  | 'replay'
  | 'feedback';
type Feedback = Awaited<ReturnType<typeof requestOpenAIPronunciationFeedback>>;

const localRecordingLimitSeconds = 90;
// Leave the recorder time to stop and finalize before the 15-second upload limit.
const shortRecordingLimitSeconds = OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS - 1;
const labelTime = (s: number) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');

/** 16 柱声纹可视化高度轮廓（与方案 B 声纹坞对齐，波浪呼吸律动） */
const VOICE_WAVE_BARS: readonly number[] = [
  0.34, 0.62, 0.44, 0.88, 0.70, 0.42, 0.84, 1.0, 0.64, 0.78, 0.48, 0.92, 0.58, 0.74, 0.46, 0.36,
];

const EXIT_DURATION_MS = 180;
const RECITATION_WEB_STYLE_ID = 'lt-recitation-voice-island-css';

const RECITATION_WEB_CSS = `
@keyframes ltRecBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltRecBackdropOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltRecIslandIn {
  0% { opacity: 0; transform: translate3d(0, 28px, 0) scale(0.92); }
  64% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.012); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltRecIslandOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, 20px, 0) scale(0.94); }
}
@keyframes ltRecPillIn {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.86); }
  66% { opacity: 1; transform: translate3d(0, -2px, 0) scale(1.028); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltRecPillOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.90); }
}
@keyframes ltRecContentFade {
  from { opacity: 0; transform: translate3d(0, 6px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltRecQuoteFromRight {
  from { opacity: 0.32; transform: translate3d(12px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltRecQuoteFromLeft {
  from { opacity: 0.32; transform: translate3d(-12px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltRecWaveBreath {
  0%, 100% { transform: scaleY(0.52); opacity: 0.62; }
  50% { transform: scaleY(1); opacity: 1; }
}
@keyframes ltRecWavePulseFast {
  0%, 100% { transform: scaleY(0.42); opacity: 0.72; }
  50% { transform: scaleY(1.16); opacity: 1; }
}
@keyframes ltRecPlayHaloLight {
  0%, 100% { box-shadow: 0 6px 18px rgba(25, 94, 71, 0.30), 0 0 0 0 rgba(25, 94, 71, 0.28); }
  60% { box-shadow: 0 8px 24px rgba(25, 94, 71, 0.38), 0 0 0 8px rgba(25, 94, 71, 0); }
}
@keyframes ltRecPlayHaloDark {
  0%, 100% { box-shadow: 0 6px 20px rgba(45, 168, 123, 0.34), 0 0 0 0 rgba(76, 224, 168, 0.32); }
  60% { box-shadow: 0 8px 26px rgba(45, 168, 123, 0.44), 0 0 0 8px rgba(76, 224, 168, 0); }
}
@keyframes ltRecRecordHalo {
  0%, 100% { box-shadow: 0 6px 20px rgba(194, 66, 52, 0.38), 0 0 0 0 rgba(214, 76, 58, 0.42); }
  60% { box-shadow: 0 8px 26px rgba(194, 66, 52, 0.48), 0 0 0 11px rgba(214, 76, 58, 0); }
}
@keyframes ltRecCheckPop {
  0% { transform: scale(0.55); opacity: 0.5; }
  65% { transform: scale(1.16); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
[data-lt-rec="backdrop-in"] {
  animation: ltRecBackdropIn 0.22s ease-out forwards;
}
[data-lt-rec="backdrop-out"] {
  animation: ltRecBackdropOut 0.17s ease-in forwards;
}
[data-lt-rec="island-in"] {
  animation: ltRecIslandIn 0.38s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
[data-lt-rec="island-out"] {
  animation: ltRecIslandOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards;
}
[data-lt-rec="pill-in"] {
  animation: ltRecPillIn 0.34s cubic-bezier(0.22, 1, 0.36, 1) 0.06s backwards;
}
[data-lt-rec="pill-out"] {
  animation: ltRecPillOut 0.13s cubic-bezier(0.4, 0, 1, 1) forwards;
}
[data-lt-rec="tab-thumb"] {
  transition: transform 0.28s cubic-bezier(0.32, 1.18, 0.36, 1);
}
[data-lt-rec="tab-body"] {
  animation: ltRecContentFade 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
[data-lt-rec="quote-next"] {
  animation: ltRecQuoteFromRight 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
[data-lt-rec="quote-prev"] {
  animation: ltRecQuoteFromLeft 0.22s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
[data-lt-rec="wave-bar"] {
  transform-origin: center;
  animation: ltRecWaveBreath 1.85s ease-in-out infinite;
}
[data-lt-rec="wave-bar-busy"] {
  transform-origin: center;
  animation: ltRecWavePulseFast 0.72s ease-in-out infinite;
}
[data-lt-rec="play-halo-light"] {
  animation: ltRecPlayHaloLight 2.5s ease-in-out infinite;
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), filter 0.16s ease;
}
[data-lt-rec="play-halo-dark"] {
  animation: ltRecPlayHaloDark 2.5s ease-in-out infinite;
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), filter 0.16s ease;
}
[data-lt-rec="record-halo"] {
  animation: ltRecRecordHalo 1.35s ease-in-out infinite;
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1);
}
[data-lt-rec="play-halo-light"]:hover,
[data-lt-rec="play-halo-dark"]:hover,
[data-lt-rec="record-halo"]:hover {
  transform: scale(1.06);
  filter: brightness(1.05);
}
[data-lt-rec="play-halo-light"]:active,
[data-lt-rec="play-halo-dark"]:active,
[data-lt-rec="record-halo"]:active {
  transform: scale(0.90);
}
[data-lt-rec="spring-btn"] {
  transition: transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.18s ease, border-color 0.18s ease, opacity 0.16s ease;
}
[data-lt-rec="spring-btn"]:active {
  transform: scale(0.94);
}
[data-lt-rec="close-btn"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease;
}
[data-lt-rec="close-btn"] svg {
  transition: transform 0.24s cubic-bezier(0.22, 1.25, 0.36, 1);
}
[data-lt-rec="close-btn"]:hover svg {
  transform: rotate(90deg);
}
[data-lt-rec="close-btn"]:active {
  transform: scale(0.88);
}
[data-lt-rec="check-pop"] {
  animation: ltRecCheckPop 0.24s cubic-bezier(0.22, 1.32, 0.36, 1) backwards;
}
@media (prefers-reduced-motion: reduce) {
  [data-lt-rec="backdrop-in"],
  [data-lt-rec="backdrop-out"],
  [data-lt-rec="island-in"],
  [data-lt-rec="island-out"],
  [data-lt-rec="pill-in"],
  [data-lt-rec="pill-out"],
  [data-lt-rec="tab-body"],
  [data-lt-rec="quote-next"],
  [data-lt-rec="quote-prev"],
  [data-lt-rec="wave-bar"],
  [data-lt-rec="wave-bar-busy"],
  [data-lt-rec="play-halo-light"],
  [data-lt-rec="play-halo-dark"],
  [data-lt-rec="record-halo"],
  [data-lt-rec="check-pop"] {
    animation: none !important;
  }
  [data-lt-rec="tab-thumb"],
  [data-lt-rec="spring-btn"],
  [data-lt-rec="close-btn"],
  [data-lt-rec="close-btn"] svg {
    transition: none !important;
  }
}
`;

function ensureRecitationWebStyles() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(RECITATION_WEB_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = RECITATION_WEB_STYLE_ID;
  style.textContent = RECITATION_WEB_CSS;
  document.head.appendChild(style);
}

function PlayGlyph({ size = 16, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ marginLeft: 2 }}>
      <Polygon points="6,4 20,12 6,20" fill={color} />
    </Svg>
  );
}

function CloseGlyph({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.5 6.5l11 11M17.5 6.5l-11 11"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function SpeakerGlyph({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polygon
        points="11,5 6,9 2.5,9 2.5,15 6,15 11,19"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <Path
        d="M15.5 8.5a5 5 0 0 1 0 7"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function SwapGlyph({ size = 11, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Polyline
        points="17 2 21 6 17 10"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M3 11V9a3 3 0 0 1 3-3h15"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <Polyline
        points="7 22 3 18 7 14"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M21 13v2a3 3 0 0 1-3 3H3"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
    </Svg>
  );
}

function pronunciationExcerpt(text: string): string {
  const limit = Math.min(48, OPENAI_PRONUNCIATION_MAX_REFERENCE_CHARACTERS);
  const excerpt = Array.from(text.trim()).slice(0, limit).join('');
  return (excerpt.match(/^[^。！？!?]+[。！？!?]/u)?.[0] ?? excerpt).trim();
}

async function encodeWebClipToWavBase64(clipUrl: string): Promise<{ base64: string; bytes: number }> {
  const res = await fetch(clipUrl);
  if (!res.ok) throw new OpenAIPronunciationError('找不到这段录音，请重新录制。');
  const rawBuffer = await res.arrayBuffer();
  const Ctor =
    (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ??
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
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const reduceMotion = useReduceMotion();
  const insets = useContext(SafeAreaInsetsContext);
  const safeBottom = insets?.bottom ?? 0;
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { isWide, width, height: windowHeight } = useResponsiveLayout();
  const narrow = Math.min(width, 424) < 390 * fontScale;
  const isWeb = Platform.OS === 'web';
  const useFramedWebMobile = isWeb && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT;

  const palette = getAppPalette(effectiveDark ? 'obsidian' : 'dawn', globalPalette.preset);
  const frostedTokens = effectiveDark
    ? FROSTED_GLASS_THEMES.dark
    : FROSTED_GLASS_THEMES.paper;
  const nativeCardBg = useNativeGlassContainerBg(frostedTokens.glassDrawerFallback);
  const nativePillBg = useNativeGlassContainerBg(frostedTokens.glassPillFallback);
  const s = useMemo(() => createStyles(palette, effectiveDark), [palette, effectiveDark]);

  // Web 动效样式一次性注入
  useEffect(() => {
    ensureRecitationWebStyles();
  }, []);

  const voice = useAppStore(
    (st) =>
      st.voicePreferences.geminiLiveVoiceId?.trim() ||
      st.voicePreferences.geminiVoiceName ||
      DEFAULT_FEATURED_LIVE_VOICE
  );
  const narrationEngine = useAppStore(
    (st) => st.voicePreferences.bookNarrationEngine ?? 'tts_stream'
  );
  const narrationScope = useAppStore(
    (st) => st.voicePreferences.bookNarrationScope ?? 'chapter'
  );
  const saveVoicePreferences = useAppStore((st) => st.saveVoicePreferences);
  const openAIEndpoint = useAppStore((st) => {
    const endpoint = st.voiceEndpoint;
    const channel = st.voicePreferences.channel;
    return endpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID &&
      (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT)
      ? endpoint
      : null;
  });
  const usesOpenAI = !!openAIEndpoint;
  const openAIVoiceLabel = useAppStore((st) =>
    getOpenAIRealtimeVoiceLabel(st.voicePreferences.openAIRealtimeVoiceId)
  );
  const ready = useAppStore((st) => {
    if (!st.hasVoiceApiKey || !st.voiceEndpoint) return false;
    if (st.voiceEndpoint.providerId === OPENAI_REALTIME_PROVIDER_ID) {
      const channel = st.voicePreferences.channel;
      return (
        (Platform.OS === 'web' || Platform.OS === 'android') &&
        (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT) &&
        !openAIRealtimeEndpointIssue(st.voiceEndpoint)
      );
    }
    if ((st.voicePreferences.bookNarrationEngine ?? 'tts_stream') === 'live_realtime') {
      return !liveDestination(st.voiceEndpoint.baseUrl, st.voiceEndpoint.wsBaseUrl).issue;
    }
    return isGoogleVoiceEndpoint(st.voiceEndpoint);
  });

  const tone = usesOpenAI ? openAIVoiceLabel : getVoicePaletteEntry(voice)[0] || voice;
  const providerName = usesOpenAI ? 'OpenAI' : 'Google';
  const onlineEngineLabel = narrationEngine === 'live_realtime' ? '实时' : '流式';

  const selectNarrationEngine = (next: BookNarrationEngine) => {
    if (next === narrationEngine) return;
    setMessage('');
    setWaveNudge((n) => n + 1);
    void saveVoicePreferences({ bookNarrationEngine: next }).catch(() => undefined);
  };
  const selectNarrationScope = (next: BookNarrationScope) => {
    if (next === narrationScope) return;
    setMessage('');
    setWaveNudge((n) => n + 1);
    void saveVoicePreferences({ bookNarrationScope: next }).catch(() => undefined);
  };

  const [practice, setPractice] = useState(false);
  const [index, setIndex] = useState(Math.max(0, Math.min(startAt, paragraphs.length - 1)));
  const [quoteDir, setQuoteDir] = useState<'next' | 'prev' | null>(null);
  const [quoteSeq, setQuoteSeq] = useState(0);
  const [unlockWholeBook, setUnlockWholeBook] = useState(false);
  const [waveNudge, setWaveNudge] = useState(0);
  const [closing, setClosing] = useState(false);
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
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  // 原生端动画驱动（Web 端由 CSS Keyframes 零重排驱动，原生端由 Animated.spring 驱动）
  const nativeBackdrop = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0)).current;
  const nativeIslandY = useRef(new Animated.Value(isWeb || reduceMotion ? 0 : 32)).current;
  const nativeIslandScale = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0.94)).current;
  const nativePillY = useRef(new Animated.Value(isWeb || reduceMotion ? 0 : 18)).current;
  const nativePillOpacity = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0)).current;
  const nativeTabThumb = useRef(new Animated.Value(0)).current;
  const nativeWavePulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (isWeb || reduceMotion) return;
    Animated.parallel([
      Animated.timing(nativeBackdrop, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(nativeIslandY, {
        toValue: 0,
        damping: 22,
        stiffness: 320,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.spring(nativeIslandScale, {
        toValue: 1,
        damping: 22,
        stiffness: 320,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.sequence([
        Animated.delay(55),
        Animated.parallel([
          Animated.timing(nativePillOpacity, {
            toValue: 1,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.spring(nativePillY, {
            toValue: 0,
            damping: 20,
            stiffness: 340,
            mass: 0.85,
            useNativeDriver: true,
          }),
        ]),
      ]),
    ]).start();
  }, [isWeb, nativeBackdrop, nativeIslandScale, nativeIslandY, nativePillOpacity, nativePillY, reduceMotion]);

  useEffect(() => {
    if (isWeb) return;
    if (reduceMotion) {
      nativeTabThumb.setValue(practice ? 1 : 0);
      return;
    }
    Animated.spring(nativeTabThumb, {
      toValue: practice ? 1 : 0,
      damping: 22,
      stiffness: 360,
      mass: 0.85,
      useNativeDriver: true,
    }).start();
  }, [isWeb, nativeTabThumb, practice, reduceMotion]);

  useEffect(() => {
    if (isWeb || reduceMotion) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(nativeWavePulse, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(nativeWavePulse, {
          toValue: 0,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [isWeb, nativeWavePulse, reduceMotion]);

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

  const handleAnimatedClose = useCallback(() => {
    if (closing) return;
    if (reduceMotion) {
      closeRef.current();
      return;
    }
    setClosing(true);
    if (!isWeb) {
      Animated.parallel([
        Animated.timing(nativeBackdrop, {
          toValue: 0,
          duration: EXIT_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(nativeIslandY, {
          toValue: 24,
          duration: EXIT_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(nativePillOpacity, {
          toValue: 0,
          duration: 130,
          useNativeDriver: true,
        }),
      ]).start(() => {
        closeRef.current();
      });
      return;
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      closeRef.current();
    }, EXIT_DURATION_MS);
  }, [closing, isWeb, nativeBackdrop, nativeIslandY, nativePillOpacity, reduceMotion]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  // Web Escape 快捷键平滑关闭
  useEffect(() => {
    if (!isWeb || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleAnimatedClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleAnimatedClose, isWeb]);

  useEffect(() => {
    const away = () => {
      stop();
      discard();
      closeRef.current();
    };
    const sub = AppState.addEventListener('change', (v) => {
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
    const hide = () => {
      if (document.hidden) away();
    };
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
    if (signal.aborted) {
      removePrivateClip(uri);
      return;
    }
    if (!uri || duration < 600) {
      removePrivateClip(uri);
      done(signal, '没录到足够的声音，再读一次吧。');
      return;
    }
    clipRef.current = uri;
    clipDuration.current = duration;
    setElapsed(Math.round(duration / 1000));
    setClip(uri);
    done(
      signal,
      measured.current && !heard.current
        ? '录音音量很低。可以先回听，或靠近麦克风再读一次。'
        : ''
    );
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
        if (sample > 0.12) heard.current = true;
        setLevel(Math.round(sample * 18));
      }
    }, 100);
    return () => {
      clearTimeout(deadline);
      clearInterval(interval);
    };
  }, [state]);

  const record = async () => {
    if (state === 'record') {
      await finish();
      return;
    }
    if (pending.current) return;
    const signal = begin('waiting');
    try {
      const take = await startRecitation(signal, (open) => {
        permissionDialog.current = open;
      });
      if (signal.aborted || !take) return;
      recording.current = take;
      discard();
      setClip(null);
      setFeedback(null);
      recordedExcerpt.current =
        onlineContext.current.text === text ? onlineContext.current.excerpt : '';
      recordingLimit.current = recordedExcerpt.current
        ? shortRecordingLimitSeconds
        : localRecordingLimitSeconds;
      setElapsed(0);
      startedAt.current = performance.now();
      heard.current = measured.current = false;
      setLevel(null);
      setState('record');
    } catch (err) {
      const hint = err instanceof Error ? err.message : '';
      done(
        signal,
        hint === MIC_ACCESS_DENIED || hint === MIC_ACCESS_INTERRUPTED
          ? hint
          : '无法打开麦克风，请检查系统权限或录音设备。'
      );
    }
  };

  const replay = async () => {
    if (state === 'replay') {
      stop();
      setState('idle');
      return;
    }
    if (!clip || pending.current) return;
    const signal = begin('replay');
    try {
      await playClip(clip, 1, signal);
      done(signal);
    } catch {
      done(signal, '回放失败，请重新录一段。');
    }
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
    if (Platform.OS === 'web') {
      const synth = (
        globalThis as {
          speechSynthesis?: {
            getVoices?: () => readonly {
              name: string;
              lang: string;
              voiceURI?: string;
              localService?: boolean;
            }[];
          };
        }
      ).speechSynthesis;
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
    if (
      signal.aborted ||
      current.text !== source ||
      current.localOnly ||
      !current.beforeSendOnline
    ) {
      return false;
    }
    const allowed = await current.beforeSendOnline();
    const latest = onlineContext.current;
    return allowed && !signal.aborted && latest.text === source && !latest.localOnly;
  };

  const analyze = async () => {
    if (
      pending.current ||
      !clip ||
      !openAIEndpoint ||
      !matchesRecordedExcerpt ||
      !shortRecording
    ) {
      return;
    }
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
      if (
        clipRef.current !== clip ||
        onlineContext.current.excerpt !== excerpt ||
        !current.hasVoiceApiKey ||
        active?.id !== openAIEndpoint.id ||
        active.baseUrl !== openAIEndpoint.baseUrl ||
        active.updatedAt !== openAIEndpoint.updatedAt ||
        active.providerId !== OPENAI_REALTIME_PROVIDER_ID ||
        !['auto', OPENAI_REALTIME_TRANSPORT].includes(current.voicePreferences.channel)
      ) {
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
      done(
        signal,
        error instanceof OpenAIPronunciationError
          ? error.message
          : '暂时无法分析这段跟读。录音仍可在本机回听。'
      );
    }
  };

  const sample = async () => {
    if (state === 'sample') {
      stop();
      setState('idle');
      return;
    }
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
          ? createOpenAILiveBookReader({
              access,
              expectedEndpointId: openAIEndpoint.id,
              beforeSend,
            })
          : createOpenAIStreamBookReader({
              access,
              expectedEndpointId: openAIEndpoint.id,
              beforeSend,
            })
        : narrationEngine === 'live_realtime'
          ? createLiveBookReader({ access, voice, beforeSend })
          : createGoogleReader({
              voice,
              request: async (part) => {
                if (!(await beforeSend())) throw new Error('这段内容的在线权限已改变。');
                return requestNarration(access, part);
              },
              stream: async (part, onChunk) => {
                if (!(await beforeSend())) throw new Error('这段内容的在线权限已改变。');
                return streamNarration(access, part, onChunk);
              },
            });
      signal.addEventListener(
        'abort',
        () => {
          online.stop();
          online.dispose?.();
        },
        { once: true }
      );
      online.speak(excerpt || text, {
        language: 'zh-CN',
        rate: 1,
        requireLocalVoiceOnly: localOnly,
        onDone: () => {
          online.dispose?.();
          done(signal);
        },
        onError: (e) => {
          online.dispose?.();
          done(signal, e);
        },
      });
    } else {
      signal.addEventListener('abort', stopCleanSpeech, { once: true });
      speakCleanChunkedText(text, {
        requireLocalVoiceOnly: localOnly,
        onEnded: () => done(signal),
        onError: (e) => done(signal, e.message),
      });
    }
  };

  const step = (delta: number) => {
    const next = Math.min(paragraphs.length - 1, Math.max(0, index + delta));
    if (next === index) return;
    reset();
    setQuoteDir(delta > 0 ? 'next' : 'prev');
    setQuoteSeq((n) => n + 1);
    setIndex(next);
  };

  const recordLabel = {
    checking: '正在检测音色',
    waiting: '正在打开麦克风',
    record: '停止录音',
    saving: '正在保存',
    idle: clip ? '重新录制' : '开始跟读录音',
    sample: '开始跟读录音',
    replay: '重新录制',
    feedback: '正在分析跟读',
  }[state];

  const handlePrimaryListen = () => {
    if (busy) return;
    if (localOnly) {
      const targetScope: 'section' | 'book' =
        unlockWholeBook && canUnlockBook && onUnlockBook
          ? 'book'
          : onUnlockSection
            ? 'section'
            : 'book';
      void unlockAndListen(targetScope);
      return;
    }
    if (ready) {
      primeNarrationAudio();
      onListen('online', index, {
        engine: narrationEngine,
        scope: narrationScope,
      });
      return;
    }
    onConnect();
  };

  const canPrimaryListen = localOnly
    ? Boolean(onUnlockSection || (canUnlockBook && onUnlockBook))
    : true;
  const stackedPractice = narrow || Boolean(clip);

  const primaryListenTitle = localOnly
    ? unlocking === 'book'
      ? '正在授权整本书…'
      : unlocking === 'section'
        ? '正在开启本节 AI 朗读…'
        : ready
          ? unlockWholeBook && canUnlockBook && onUnlockBook
            ? `允许整本书并${onlineEngineLabel}${narrationScope === 'chapter' ? '整章' : ''}朗读`
            : `允许本节并${onlineEngineLabel}${narrationScope === 'chapter' ? '整章' : ''}朗读`
          : unlockWholeBook && canUnlockBook && onUnlockBook
            ? `允许整本书并连接 ${providerName}`
            : `允许本节并连接 ${providerName}`
    : ready
      ? `开始${onlineEngineLabel}${narrationScope === 'chapter' ? '整章' : ''}朗读`
      : `连接 ${providerName} 语音`;

  const prefixLabel =
    index === startAt && fromSearch
      ? '搜索定位 · '
      : index === startAt && fromCurrentPage
        ? '当前页 · '
        : index > 0 && index === startAt
          ? '上次读到 · '
          : '';

  const accentInk = effectiveDark ? '#5CE0AE' : palette.pine;
  const playCircleBg = effectiveDark ? '#32B383' : palette.pine;
  const playCircleFg = effectiveDark ? '#071D14' : '#FFFFFF';
  const recordActiveBg = effectiveDark ? '#D24C3C' : '#BE3D2C';
  const islandRim = effectiveDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(46, 38, 30, 0.09)';
  const subtleFill = effectiveDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(46, 38, 30, 0.065)';
  const islandSurfaceWeb = effectiveDark
    ? {
        backgroundColor: 'rgba(25, 28, 34, 0.985)',
        backdropFilter: 'blur(30px) saturate(165%)',
        WebkitBackdropFilter: 'blur(30px) saturate(165%)',
      }
    : {
        backgroundColor: 'rgba(252, 249, 243, 0.985)',
        backdropFilter: 'blur(30px) saturate(165%)',
        WebkitBackdropFilter: 'blur(30px) saturate(165%)',
      };
  const pillSurfaceWeb = effectiveDark
    ? {
        backgroundColor: 'rgba(28, 32, 38, 0.98)',
        backdropFilter: 'blur(26px) saturate(165%)',
        WebkitBackdropFilter: 'blur(26px) saturate(165%)',
      }
    : {
        backgroundColor: 'rgba(252, 249, 243, 0.98)',
        backdropFilter: 'blur(26px) saturate(165%)',
        WebkitBackdropFilter: 'blur(26px) saturate(165%)',
      };
  const bottomGap = isWide && windowHeight >= 600 ? 100 : Math.max(12, safeBottom + 8);
  // Keep both the mode selector and the bottom of the scrolling card reachable.
  const cardRoom = windowHeight - (insets?.top ?? 0) - 8 - 36 - 8 - bottomGap;
  const maxCardHeight = Math.max(0, Math.min(cardRoom, Math.round(windowHeight * 0.78)));
  const waveBusy = unlocking !== null || state === 'checking';

  const islandContent = (
    <Animated.View
      {...(isWeb
        ? ({ dataSet: { ltRec: closing ? 'backdrop-out' : 'backdrop-in' } } as object)
        : null)}
      style={[
        s.backdrop,
        !isWeb && { opacity: nativeBackdrop },
        isWeb
          ? ({
              backgroundImage: effectiveDark
                ? 'radial-gradient(120% 70% at 50% 100%, rgba(0, 0, 0, 0.62) 0%, rgba(0, 0, 0, 0.28) 100%)'
                : 'radial-gradient(120% 70% at 50% 100%, rgba(28, 22, 14, 0.28) 0%, rgba(28, 22, 14, 0.12) 100%)',
            } as object)
          : {
              backgroundColor: effectiveDark
                ? 'rgba(0, 0, 0, 0.56)'
                : 'rgba(28, 22, 14, 0.22)',
            },
      ]}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={handleAnimatedClose}
        accessibilityRole="button"
        accessibilityLabel="关闭朗读与跟读"
      />

      <View
        pointerEvents="box-none"
        style={[
          s.dockHost,
          {
            paddingBottom: bottomGap,
            transform: isWide && !useFramedWebMobile ? [{ translateX: -28 }] : undefined,
          },
        ]}
      >
        {/* 1. 顶部错峰悬浮迷你双模药丸（与自动阅读融合岛同家族设计） */}
        <Animated.View
          {...(isWeb
            ? ({ dataSet: { ltRec: closing ? 'pill-out' : 'pill-in' } } as object)
            : null)}
          accessibilityRole="tablist"
          accessibilityLabel="朗读与跟读模式"
          style={[
            s.modePill,
            !isWeb && (getFrostedSurfaceStyle(frostedTokens, 'pill', false) as object),
            !isWeb && { backgroundColor: nativePillBg },
            isWeb && (pillSurfaceWeb as object),
            {
              borderColor: islandRim,
              ...(isWeb
                ? ({
                    boxShadow: effectiveDark
                      ? '0 10px 28px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
                      : '0 8px 24px rgba(30, 22, 14, 0.11), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
                  } as object)
                : {
                    opacity: nativePillOpacity,
                    transform: [{ translateY: nativePillY }],
                  }),
            },
          ]}
        >
          <FrostedGlassBackdrop
            variant={effectiveDark ? 'dark' : 'paper'}
            kind="pill"
            borderRadius={999}
            webStyleHandled
          />
          {/* 弹性滑块底托 */}
          <Animated.View
            pointerEvents="none"
            {...(isWeb ? ({ dataSet: { ltRec: 'tab-thumb' } } as object) : null)}
            style={[
              s.modePillThumb,
              {
                backgroundColor: effectiveDark
                  ? 'rgba(92, 224, 174, 0.20)'
                  : 'rgba(25, 94, 71, 0.12)',
                borderColor: effectiveDark
                  ? 'rgba(92, 224, 174, 0.28)'
                  : 'rgba(25, 94, 71, 0.18)',
                transform: [
                  {
                    translateX: isWeb
                      ? practice
                        ? 94
                        : 0
                      : nativeTabThumb.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0, 94],
                        }),
                  },
                ],
              },
            ]}
          />
          {(['听书', '跟读录音'] as const).map((label, i) => {
            const selected = practice === !!i;
            return (
              <Pressable
                key={label}
                accessibilityRole="tab"
                aria-selected={selected}
                disabled={!canSwitch}
                onPress={() => {
                  if (selected) return;
                  stop();
                  setState('idle');
                  setPractice(!!i);
                  setMessage('');
                }}
                style={s.modePillBtn}
              >
                <Text
                  selectable={false}
                  style={[
                    s.modePillText,
                    { color: selected ? accentInk : palette.muted },
                    selected && s.modePillTextActive,
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </Animated.View>

        {/* 2. 四周留白主悬浮轻雾声纹卡片 */}
        <Animated.View
          {...(isWeb
            ? ({ dataSet: { ltRec: closing ? 'island-out' : 'island-in' } } as object)
            : null)}
          accessibilityRole="none"
          accessibilityLabel="朗读与跟读"
          style={[
            s.islandCard,
            { maxHeight: maxCardHeight, borderColor: islandRim },
            !isWeb && (getFrostedSurfaceStyle(frostedTokens, 'drawer', false) as object),
            !isWeb && {
              backgroundColor: nativeCardBg,
              transform: [{ translateY: nativeIslandY }, { scale: nativeIslandScale }],
            },
            isWeb && (islandSurfaceWeb as object),
            isWeb
              ? ({
                  boxShadow: effectiveDark
                    ? '0 20px 48px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
                    : '0 18px 44px rgba(34, 24, 14, 0.16), 0 2px 10px rgba(34, 24, 14, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
                } as object)
              : null,
          ]}
        >
          <FrostedGlassBackdrop
            variant={effectiveDark ? 'dark' : 'paper'}
            kind="drawer"
            borderRadius={26}
            webStyleHandled
          />

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={s.cardScroll}
            contentContainerStyle={[s.cardBody, (narrow || windowHeight < 420) && { gap: 8, padding: 12 }]}
          >
            {/* 顶行：段落步进胶囊 + 音色小徽标 + 关闭钮 */}
            <View style={s.topRow}>
              <View style={s.stepGroup}>
                <Pressable
                  {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                  accessibilityRole="button"
                  accessibilityLabel="上一段"
                  hitSlop={resolveTouchHitSlop(32)}
                  onPress={() => step(-1)}
                  disabled={!canSwitch || !index}
                  style={[
                    s.stepBtn,
                    { backgroundColor: subtleFill },
                    (!canSwitch || !index) && s.muted,
                  ]}
                >
                  <View style={{ transform: [{ rotate: '180deg' }] }}>
                    <ChevronIcon size={15} color={palette.ink} />
                  </View>
                </Pressable>

                <Text
                  selectable={false}
                  accessibilityLabel={`${prefixLabel}第 ${index + 1} / ${paragraphs.length} 段`}
                  style={[s.metaText, { color: palette.muted }]}
                >
                  {narrow ? `${index + 1} / ${paragraphs.length} 段` : `${prefixLabel}第 ${index + 1} / ${paragraphs.length} 段`}
                </Text>

                <Pressable
                  {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                  accessibilityRole="button"
                  accessibilityLabel="下一段"
                  hitSlop={resolveTouchHitSlop(32)}
                  onPress={() => step(1)}
                  disabled={!canSwitch || index === paragraphs.length - 1}
                  style={[
                    s.stepBtn,
                    { backgroundColor: subtleFill },
                    (!canSwitch || index === paragraphs.length - 1) && s.muted,
                  ]}
                >
                  <ChevronIcon size={15} color={palette.ink} />
                </Pressable>
              </View>

              <View style={s.topRight}>
                <View
                  style={[
                    s.voiceBadge,
                    {
                      backgroundColor: effectiveDark
                        ? 'rgba(92, 224, 174, 0.14)'
                        : 'rgba(25, 94, 71, 0.09)',
                    },
                  ]}
                >
                  <Text
                    selectable={false}
                    numberOfLines={1}
                    style={[s.voiceBadgeText, { color: accentInk }]}
                  >
                    {practice ? (excerpt ? '短句评测' : '本机录音') : narrow ? tone : `音色 · ${tone}`}
                  </Text>
                </View>

                <Pressable
                  {...(isWeb ? ({ dataSet: { ltRec: 'close-btn' } } as object) : null)}
                  accessibilityRole="button"
                  accessibilityLabel="关闭朗读与跟读"
                  hitSlop={resolveTouchHitSlop(32)}
                  onPress={handleAnimatedClose}
                  style={[s.closeBtn, { backgroundColor: subtleFill }]}
                >
                  <CloseGlyph size={14} color={palette.muted} />
                </Pressable>
              </View>
            </View>

            {/* 紧凑书页摘录（切换段落带方向性轻滑入） */}
            <View
              key={`${index}-${quoteSeq}`}
              {...(isWeb && quoteDir
                ? ({
                    dataSet: { ltRec: quoteDir === 'next' ? 'quote-next' : 'quote-prev' },
                  } as object)
                : null)}
              style={s.quoteBlock}
            >
              {practice && excerpt ? (
                <Text style={[s.excerptHint, { color: accentInk }]}>
                  跟读短句 · 建议 {OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS} 秒内
                </Text>
              ) : null}
              <Text
                selectable
                numberOfLines={practice ? undefined : 3}
                style={[s.quoteText, { color: palette.ink }]}
              >
                {practice && excerpt ? excerpt : text}
              </Text>
            </View>

            {/* Tab 内容区（切换听书/跟读带轻柔上浮淡入） */}
            <View
              key={practice ? 'practice-tab' : 'listen-tab'}
              {...(isWeb ? ({ dataSet: { ltRec: 'tab-body' } } as object) : null)}
              style={s.tabBody}
            >
              {!practice ? (
                <>
                  {/* 轻巧双芯片参数条（整章/逐段 + 流式/实时，点击丝滑切换） */}
                  <View style={s.chipRow}>
                    <Pressable
                      {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                      accessibilityRole="button"
                      accessibilityLabel={`朗读范围：${
                        narrationScope === 'chapter' ? '整章连读' : '逐段精听'
                      }，点击切换`}
                      disabled={busy}
                      onPress={() =>
                        selectNarrationScope(
                          narrationScope === 'chapter' ? 'paragraph' : 'chapter'
                        )
                      }
                      style={[
                        s.paramChip,
                        { backgroundColor: subtleFill, borderColor: islandRim },
                        busy && s.muted,
                      ]}
                    >
                      <Text selectable={false} numberOfLines={1} style={s.paramChipTitle}>
                        {narrationScope === 'chapter' ? '整章连读' : '逐段精听'}
                      </Text>
                      <Text selectable={false} style={[s.paramChipDot, { color: palette.subtle }]}>
                        ·
                      </Text>
                      <Text
                        selectable={false}
                        numberOfLines={1}
                        style={[s.paramChipAccent, { color: accentInk }]}
                      >
                        {narrationScope === 'chapter'
                          ? estimatedChapterRequests === 1
                            ? '1次省额'
                            : `${estimatedChapterRequests}批省额`
                          : `${remainingParagraphCount}段跟随`}
                      </Text>
                      <SwapGlyph size={11} color={palette.muted} />
                    </Pressable>

                    <Pressable
                      {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                      accessibilityRole="button"
                      accessibilityLabel={`朗读引擎：${
                        narrationEngine === 'tts_stream' ? '流式原声' : '实时极速'
                      }，点击切换`}
                      disabled={busy}
                      onPress={() =>
                        selectNarrationEngine(
                          narrationEngine === 'tts_stream' ? 'live_realtime' : 'tts_stream'
                        )
                      }
                      style={[
                        s.paramChip,
                        { backgroundColor: subtleFill, borderColor: islandRim },
                        busy && s.muted,
                      ]}
                    >
                      <Text selectable={false} numberOfLines={1} style={s.paramChipTitle}>
                        {narrationEngine === 'tts_stream' ? '流式原声' : '实时 Live'}
                      </Text>
                      <Text
                        selectable={false}
                        numberOfLines={1}
                        style={[s.paramChipMeta, { color: palette.muted }]}
                      >
                        {narrationEngine === 'tts_stream' ? '1.3s' : '0.4s'}
                      </Text>
                      <SwapGlyph size={11} color={palette.muted} />
                    </Pressable>
                  </View>

                  {/* 仅本机保护态：融合勾选放行整本书芯片（省掉原第二根大长条！） */}
                  {localOnly ? (
                    canUnlockBook && onUnlockBook ? (
                      <Pressable
                        {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                        accessibilityRole="checkbox"
                        aria-checked={unlockWholeBook}
                        accessibilityLabel="同时允许整本书使用 AI 朗读"
                        disabled={busy}
                        onPress={() => setUnlockWholeBook((v) => !v)}
                        style={[
                          s.unlockChip,
                          {
                            backgroundColor: unlockWholeBook
                              ? effectiveDark
                                ? 'rgba(92, 224, 174, 0.14)'
                                : 'rgba(25, 94, 71, 0.09)'
                              : effectiveDark
                                ? 'rgba(255, 255, 255, 0.04)'
                                : 'rgba(46, 38, 30, 0.035)',
                            borderColor: unlockWholeBook
                              ? effectiveDark
                                ? 'rgba(92, 224, 174, 0.30)'
                                : 'rgba(25, 94, 71, 0.24)'
                              : islandRim,
                          },
                          busy && s.muted,
                        ]}
                      >
                        <View style={s.unlockChipLeft}>
                          <LockIcon size={13} color={unlockWholeBook ? accentInk : palette.muted} />
                          <Text
                            style={[
                              s.unlockChipText,
                              { color: unlockWholeBook ? accentInk : palette.muted },
                            ]}
                          >
                            {unlockWholeBook
                              ? '将允许整本书使用 AI 朗读'
                              : '仅限本机 · 勾选可授权整本书'}
                          </Text>
                        </View>
                        <View
                          key={unlockWholeBook ? 'checked' : 'unchecked'}
                          {...(isWeb && unlockWholeBook
                            ? ({ dataSet: { ltRec: 'check-pop' } } as object)
                            : null)}
                          style={[
                            s.checkBox,
                            {
                              backgroundColor: unlockWholeBook ? playCircleBg : 'transparent',
                              borderColor: unlockWholeBook ? playCircleBg : palette.muted,
                            },
                          ]}
                        >
                          {unlockWholeBook ? (
                            <CheckIcon size={11} color={playCircleFg} />
                          ) : null}
                        </View>
                      </Pressable>
                    ) : (
                      <View style={s.lockHintRow}>
                        <LockIcon size={13} color={accentInk} />
                        <Text style={s.subtleHint}>
                          本节为仅本机保护，点下方允许 AI 朗读，或点右侧离线播放
                        </Text>
                      </View>
                    )
                  ) : (
                    <Text style={s.subtleHint}>
                      {narrationScope === 'chapter'
                        ? `从第 ${index + 1} 段起整章连读（约 ${estimatedChapterRequests} 次请求），播放中点正文可随时跳转。`
                        : narrationEngine === 'live_realtime'
                          ? '逐段实时模式约 0.4 秒开口，念到哪段正文实时标绿跟随。'
                          : '逐段流式模式约 1.3 秒开口，严格照原文朗读并标绿跟随。'}
                    </Text>
                  )}

                  {/* 底部核心：声纹主控坞（圆绿呼吸主钮 + 16 柱呼吸声波 + 离线副胶囊） */}
                  <View style={[s.voiceDock, { backgroundColor: subtleFill, borderColor: islandRim }]}>
                    {canPrimaryListen ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={primaryListenTitle}
                        disabled={busy}
                        onPress={handlePrimaryListen}
                        style={[s.dockPrimaryArea, { flex: 1 }, busy && s.muted]}
                      >
                        <View
                          {...(isWeb
                            ? ({
                                dataSet: {
                                  ltRec: effectiveDark ? 'play-halo-dark' : 'play-halo-light',
                                },
                              } as object)
                            : null)}
                          style={[s.playCircle, { backgroundColor: playCircleBg }]}
                        >
                          {unlocking !== null ? (
                            <ActivityIndicator size="small" color={playCircleFg} />
                          ) : (
                            <PlayGlyph size={16} color={playCircleFg} />
                          )}
                        </View>

                        <View style={s.dockCenter}>
                          <Text
                            selectable={false}
                            style={[s.dockTitle, { color: palette.ink }]}
                          >
                            {primaryListenTitle}
                          </Text>
                          <View
                            key={`wave-${waveNudge}`}
                            style={s.waveRow}
                            pointerEvents="none"
                          >
                            {VOICE_WAVE_BARS.map((ratio, i) => {
                              const barH = Math.round(4 + ratio * 9);
                              if (isWeb) {
                                return (
                                  <View
                                    key={i}
                                    {...({
                                      dataSet: {
                                        ltRec: waveBusy ? 'wave-bar-busy' : 'wave-bar',
                                      },
                                    } as object)}
                                    style={[
                                      s.waveBar,
                                      {
                                        height: barH,
                                        backgroundColor: accentInk,
                                        animationDelay: `${i * 75}ms`,
                                      } as object,
                                    ]}
                                  />
                                );
                              }
                              const phase = (i % 4) / 3;
                              return (
                                <Animated.View
                                  key={i}
                                  style={[
                                    s.waveBar,
                                    {
                                      height: barH,
                                      backgroundColor: accentInk,
                                      transform: [
                                        {
                                          scaleY: nativeWavePulse.interpolate({
                                            inputRange: [0, 0.5, 1],
                                            outputRange: [
                                              0.55 + phase * 0.25,
                                              1 - phase * 0.2,
                                              0.55 + phase * 0.25,
                                            ],
                                          }),
                                        },
                                      ],
                                    },
                                  ]}
                                />
                              );
                            })}
                          </View>
                        </View>
                      </Pressable>
                    ) : null}

                    {message !== LOCAL_VOICE_MISSING ? (
                      <Pressable
                        {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                        accessibilityRole="button"
                        accessibilityLabel={
                          localOnly ? '使用设备离线朗读' : '使用设备语音朗读'
                        }
                        disabled={busy}
                        onPress={triggerDeviceReading}
                        style={[
                          s.offlineBtn,
                          narrow && { paddingHorizontal: 10 },
                          {
                            backgroundColor: effectiveDark
                              ? 'rgba(255, 255, 255, 0.11)'
                              : '#FFFFFF',
                            borderColor: islandRim,
                          },
                          busy && s.muted,
                        ]}
                      >
                        {state === 'checking' ? (
                          <ActivityIndicator size="small" color={palette.ink} />
                        ) : (
                          <>
                            <SpeakerGlyph size={14} color={palette.ink} />
                            <Text
                              selectable={false}
                              numberOfLines={1}
                              style={[s.offlineBtnText, { color: palette.ink }]}
                            >
                              {localOnly ? '离线' : '设备'}
                            </Text>
                          </>
                        )}
                      </Pressable>
                    ) : null}
                  </View>
                </>
              ) : (
                <>
                  {/* 跟读录音 Tab：同家族声纹主控坞 */}
                  <View style={[s.voiceDock, { backgroundColor: subtleFill, borderColor: islandRim }, stackedPractice && s.stackedDock]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={recordLabel}
                      disabled={busy && state !== 'record'}
                      onPress={() => void record()}
                      style={[s.dockPrimaryArea, !stackedPractice && { flex: 1 }, busy && state !== 'record' && s.muted]}
                    >
                      <View
                        {...(isWeb
                          ? ({
                              dataSet: {
                                ltRec:
                                  state === 'record'
                                    ? 'record-halo'
                                    : effectiveDark
                                      ? 'play-halo-dark'
                                      : 'play-halo-light',
                              },
                            } as object)
                          : null)}
                        style={[
                          s.playCircle,
                          {
                            backgroundColor:
                              state === 'record' ? recordActiveBg : playCircleBg,
                          },
                        ]}
                      >
                        <MicIcon
                          size={18}
                          color={state === 'record' ? '#FFFFFF' : playCircleFg}
                        />
                      </View>
                      <View style={s.dockCenter}>
                        <Text
                          selectable={false}
                          style={[s.dockTitle, { color: palette.ink }]}
                        >
                          {recordLabel}
                          {state === 'record' ? `  ${labelTime(elapsed)}` : ''}
                        </Text>
                        <Text
                          selectable={false}
                          style={[s.dockSub, { color: palette.muted }]}
                        >
                          {state === 'record'
                            ? `还可录 ${labelTime(Math.max(0, recordingLimit.current - elapsed))}`
                            : clip
                              ? `已录 ${labelTime(elapsed)} · 本机回听`
                              : '录音留在本机 · 不自动上传'}
                        </Text>
                      </View>
                    </Pressable>

                    <View style={s.practiceSideBtns}>
                      <Pressable
                        {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                        accessibilityRole="button"
                        disabled={busy && state !== 'sample'}
                        onPress={() => void sample()}
                        style={[
                          s.practicePillBtn,
                          stackedPractice && { flex: 1 },
                          {
                            backgroundColor:
                              state === 'sample'
                                ? effectiveDark
                                  ? 'rgba(92, 224, 174, 0.22)'
                                  : 'rgba(25, 94, 71, 0.14)'
                                : effectiveDark
                                  ? 'rgba(255, 255, 255, 0.11)'
                                  : '#FFFFFF',
                            borderColor: islandRim,
                          },
                          busy && state !== 'sample' && s.muted,
                        ]}
                      >
                        <Text
                          selectable={false}
                          style={[
                            s.practicePillText,
                            { color: state === 'sample' ? accentInk : palette.ink },
                          ]}
                        >
                          {state === 'sample' ? '停示范' : '听示范'}
                        </Text>
                      </Pressable>

                      {clip ? (
                        <Pressable
                          {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                          accessibilityRole="button"
                          disabled={busy && state !== 'replay'}
                          onPress={() => void replay()}
                          style={[
                            s.practicePillBtn,
                            stackedPractice && { flex: 1 },
                            {
                              backgroundColor:
                                state === 'replay'
                                  ? effectiveDark
                                    ? 'rgba(92, 224, 174, 0.22)'
                                    : 'rgba(25, 94, 71, 0.14)'
                                  : effectiveDark
                                    ? 'rgba(255, 255, 255, 0.11)'
                                    : '#FFFFFF',
                              borderColor: islandRim,
                            },
                            busy && state !== 'replay' && s.muted,
                          ]}
                        >
                          <Text
                            selectable={false}
                            style={[
                              s.practicePillText,
                              { color: state === 'replay' ? accentInk : palette.ink },
                            ]}
                          >
                            {state === 'replay' ? '停止' : '回听'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>

                  {/* 录音中：18 柱实时麦克风音量监视条 */}
                  {state === 'record' ? (
                    <View
                      style={[
                        s.monitorBox,
                        { backgroundColor: subtleFill, borderColor: islandRim },
                      ]}
                    >
                      <View style={s.monitorHeader}>
                        <Text style={[s.monitorLabel, { color: accentInk }]}>
                          {level === null ? '正在录音' : '麦克风音量'}
                        </Text>
                        <Text style={[s.monitorTime, { color: palette.muted }]}>
                          剩余 {labelTime(Math.max(0, recordingLimit.current - elapsed))}
                        </Text>
                      </View>
                      {level !== null ? (
                        <View
                          style={s.levelBars}
                          accessible
                          accessibilityLabel="麦克风输入音量"
                        >
                          {Array.from({ length: 18 }, (_, i) => (
                            <View
                              key={i}
                              style={[
                                s.levelBar,
                                i < level && {
                                  backgroundColor:
                                    i >= 16 ? palette.warm : accentInk,
                                },
                              ]}
                            />
                          ))}
                        </View>
                      ) : null}
                      {measured.current && !heard.current && elapsed >= 3 ? (
                        <Text accessibilityLiveRegion="polite" style={s.subtleHint}>
                          声音很轻，试试靠近麦克风。
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  {/* OpenAI 短句跟读分析区（保留完整原能力） */}
                  {excerpt && clip && state !== 'record' ? (
                    <View
                      style={[
                        s.monitorBox,
                        { backgroundColor: subtleFill, borderColor: islandRim },
                      ]}
                    >
                      <Pressable
                        {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                        accessibilityRole="button"
                        disabled={busy || !matchesRecordedExcerpt || !shortRecording}
                        onPress={() => void analyze()}
                        style={[
                          s.analyzeBtn,
                          {
                            backgroundColor: effectiveDark
                              ? 'rgba(92, 224, 174, 0.16)'
                              : 'rgba(25, 94, 71, 0.11)',
                            borderColor: effectiveDark
                              ? 'rgba(92, 224, 174, 0.30)'
                              : 'rgba(25, 94, 71, 0.24)',
                          },
                          (busy || !matchesRecordedExcerpt || !shortRecording) && s.muted,
                        ]}
                      >
                        <Text style={[s.analyzeBtnText, { color: accentInk }]}>
                          {state === 'feedback' ? '正在分析跟读…' : '分析这次跟读'}
                        </Text>
                      </Pressable>
                      <Text style={s.subtleHint}>
                        {matchesRecordedExcerpt && shortRecording
                          ? '点击分析会将本次录音与短句发送给 OpenAI（消耗你的 API 额度）。'
                          : `请按页面短句重新录制，控制在 ${OPENAI_PRONUNCIATION_MAX_DURATION_SECONDS} 秒内。`}
                      </Text>
                      {feedback ? (
                        <View style={s.feedbackBox}>
                          <View accessibilityLiveRegion="polite">
                            {feedback.kind === 'suggestion' ? (
                              <Text style={[s.analyzeBtnText, { color: accentInk }]}>
                                {feedback.word}
                              </Text>
                            ) : null}
                            <Text style={s.subtleHint}>{feedback.feedback}</Text>
                          </View>
                          {feedback.kind === 'suggestion' ? (
                            <View style={s.feedbackActions}>
                              <Pressable
                                accessibilityRole="button"
                                disabled={busy && state !== 'sample'}
                                onPress={() => void sample()}
                                style={[
                                  s.practicePillBtn,
                                  s.half,
                                  {
                                    backgroundColor: effectiveDark
                                      ? 'rgba(255, 255, 255, 0.10)'
                                      : '#FFFFFF',
                                    borderColor: islandRim,
                                  },
                                  busy && state !== 'sample' && s.muted,
                                ]}
                              >
                                <Text style={[s.practicePillText, { color: accentInk }]}>
                                  {state === 'sample' ? '停止这句示范' : '听这句示范'}
                                </Text>
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => void record()}
                                style={[
                                  s.practicePillBtn,
                                  s.half,
                                  {
                                    backgroundColor: effectiveDark
                                      ? 'rgba(255, 255, 255, 0.10)'
                                      : '#FFFFFF',
                                    borderColor: islandRim,
                                  },
                                  busy && s.muted,
                                ]}
                              >
                                <Text style={[s.practicePillText, { color: accentInk }]}>
                                  再读一次
                                </Text>
                              </Pressable>
                            </View>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {/* 暖琥珀快捷入口：和晴语逐句练朗读 */}
                  {state !== 'record' ? (
                    <Pressable
                      {...(isWeb ? ({ dataSet: { ltRec: 'spring-btn' } } as object) : null)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel="用这段练实时朗读"
                      onPress={() => {
                        reset();
                        onRecite(text, index);
                      }}
                      style={[
                        s.coachBanner,
                        {
                          backgroundColor: palette.warmSoft,
                          borderColor: palette.warmBorder,
                        },
                        busy && s.muted,
                      ]}
                    >
                      <SparkIcon
                        size={16}
                        color={effectiveDark ? '#FFAE78' : palette.warmDeep}
                      />
                      <View style={s.coachTextCol}>
                        <Text
                          style={[
                            s.coachTitle,
                            { color: effectiveDark ? '#FFAE78' : palette.warmDeep },
                          ]}
                        >
                          和晴语逐句练朗读
                        </Text>
                        <Text style={s.subtleHint}>去通话页准备这段原文，不上传跟读录音</Text>
                      </View>
                      <ChevronIcon
                        size={15}
                        color={effectiveDark ? '#FFAE78' : palette.warmDeep}
                      />
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>

            {/* 错误提示 / 离线音色引导 / 麦克风权限设置 */}
            {message === LOCAL_VOICE_MISSING ? (
              <LocalVoiceHelp
                night={effectiveDark}
                onVisit={(away) => {
                  visitingVoiceSettings.current = away;
                }}
                onRetry={() => void checkOffline(false)}
              />
            ) : message ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  s.messageText,
                  { color: message.startsWith('已找到') ? accentInk : s.errorColor.color },
                ]}
              >
                {message}
              </Text>
            ) : null}

            {Platform.OS !== 'web' && message === MIC_ACCESS_DENIED ? (
              <Pressable
                accessibilityRole="button"
                style={[
                  s.analyzeBtn,
                  {
                    backgroundColor: subtleFill,
                    borderColor: islandRim,
                  },
                ]}
                onPress={() => {
                  void Linking.openSettings().catch(() =>
                    setMessage('请从系统设置中打开晴语的麦克风权限。')
                  );
                }}
              >
                <Text style={[s.analyzeBtnText, { color: accentInk }]}>打开系统权限设置</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </Animated.View>
      </View>
    </Animated.View>
  );

  return (
    <Modal
      visible
      transparent
      animationType="none"
      onRequestClose={handleAnimatedClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
        style={s.modalFlex}
      >
        {useFramedWebMobile ? (
          <View style={s.webPhoneOuter}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={handleAnimatedClose}
              accessible={false}
            />
            <View style={s.webPhoneClip}>{islandContent}</View>
          </View>
        ) : (
          islandContent
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  return StyleSheet.create({
    modalFlex: {
      flex: 1,
    },
    webPhoneOuter: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 16,
    },
    webPhoneClip: {
      width: '100%',
      maxWidth: 430,
      height: '100%',
      maxHeight: 900,
      borderRadius: 34,
      overflow: 'hidden',
    },
    backdrop: {
      flex: 1,
      justifyContent: 'flex-end',
    },
    dockHost: {
      width: '100%',
      maxWidth: 424,
      alignSelf: 'center',
      paddingHorizontal: 12,
      gap: 8,
      alignItems: 'center',
    },
    modePill: {
      position: 'relative',
      width: 196,
      height: 36,
      borderRadius: 999,
      borderWidth: 1,
      padding: 3,
      flexDirection: 'row',
      alignItems: 'center',
      overflow: 'hidden',
    },
    modePillThumb: {
      position: 'absolute',
      top: 3,
      bottom: 3,
      left: 3,
      width: 94,
      borderRadius: 999,
      borderWidth: 1,
    },
    modePillBtn: {
      flex: 1,
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1,
    },
    modePillText: {
      fontSize: 12.5,
      fontWeight: '600',
    },
    modePillTextActive: {
      fontWeight: '700',
    },
    islandCard: {
      width: '100%',
      borderRadius: 26,
      borderWidth: 1,
      overflow: 'hidden',
      shadowColor: '#1E1A16',
      shadowOpacity: isDark ? 0.48 : 0.14,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 10 },
      elevation: 14,
    },
    cardScroll: {
      zIndex: 1,
    },
    cardBody: {
      padding: 16,
      gap: 12,
    },
    topRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    stepGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
      minWidth: 0,
    },
    stepBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    metaText: {
      fontSize: 12,
      fontWeight: '600',
      textAlign: 'center',
      paddingHorizontal: 2,
      flexShrink: 1,
    },
    topRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexShrink: 0,
    },
    voiceBadge: {
      paddingHorizontal: 10,
      height: 26,
      borderRadius: 999,
      alignItems: 'center',
      justifyContent: 'center',
      maxWidth: 112,
    },
    voiceBadgeText: {
      fontSize: 12,
      fontWeight: '700',
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    quoteBlock: {
      gap: 4,
      paddingHorizontal: 2,
    },
    excerptHint: {
      fontSize: 12,
      fontWeight: '700',
    },
    quoteText: {
      fontSize: 15,
      lineHeight: 25,
      fontWeight: '500',
    },
    tabBody: {
      gap: 12,
    },
    chipRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    paramChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 34,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
    },
    paramChipTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.ink,
    },
    paramChipDot: {
      fontSize: 12,
      fontWeight: '700',
    },
    paramChipAccent: {
      fontSize: 12,
      fontWeight: '700',
    },
    paramChipMeta: {
      fontSize: 12,
      fontWeight: '600',
    },
    unlockChip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      minHeight: 40,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 14,
      borderWidth: 1,
    },
    unlockChipLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    unlockChipText: {
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '600',
      flexShrink: 1,
    },
    checkBox: {
      width: 20,
      height: 20,
      borderRadius: 6,
      borderWidth: 1.6,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    lockHintRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 2,
    },
    subtleHint: {
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
      flexShrink: 1,
    },
    voiceDock: {
      borderRadius: 26,
      borderWidth: 1,
      padding: 6,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    stackedDock: {
      flexDirection: 'column',
      alignItems: 'stretch',
    },
    dockPrimaryArea: {
      minHeight: 48,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    playCircle: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    dockCenter: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
      gap: 5,
    },
    dockTitle: {
      fontSize: 13.5,
      lineHeight: 18,
      fontWeight: '800',
    },
    dockSub: {
      fontSize: 12,
      fontWeight: '500',
    },
    waveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      overflow: 'hidden',
      gap: 3,
      height: 14,
    },
    waveBar: {
      width: 2.5,
      borderRadius: 999,
    },
    offlineBtn: {
      minHeight: 48,
      paddingHorizontal: 14,
      borderRadius: 24,
      borderWidth: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      flexShrink: 0,
    },
    offlineBtnText: {
      fontSize: 12.5,
      fontWeight: '700',
    },
    practiceSideBtns: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    practicePillBtn: {
      minHeight: 40,
      paddingHorizontal: 12,
      borderRadius: 20,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    practicePillText: {
      fontSize: 12,
      fontWeight: '700',
    },
    monitorBox: {
      borderRadius: 16,
      borderWidth: 1,
      padding: 12,
      gap: 8,
    },
    monitorHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    monitorLabel: {
      fontSize: 12.5,
      fontWeight: '700',
    },
    monitorTime: {
      fontSize: 12,
      fontWeight: '600',
    },
    levelBars: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    levelBar: {
      flex: 1,
      height: 12,
      borderRadius: 3,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(25, 94, 71, 0.14)',
    },
    analyzeBtn: {
      minHeight: 44,
      paddingHorizontal: 16,
      borderRadius: 22,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    analyzeBtnText: {
      fontSize: 13,
      fontWeight: '700',
    },
    feedbackBox: {
      gap: 8,
    },
    feedbackActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    half: {
      flex: 1,
    },
    coachBanner: {
      minHeight: 52,
      borderRadius: 16,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    coachTextCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    coachTitle: {
      fontSize: 13.5,
      fontWeight: '700',
    },
    messageText: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: '600',
      paddingHorizontal: 2,
    },
    errorColor: {
      color: isDark ? '#FF9A85' : '#AC371E',
    },
    muted: {
      opacity: 0.42,
    },
  });
}
