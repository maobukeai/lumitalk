import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect, useRouter, type Href } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  LockIcon,
  SoundWaveIcon,
  SparkIcon,
} from '../src/components/Icons';
import { LocalVoiceHelp } from '../src/components/LocalVoiceHelp';
import { ScreenShell, useReduceMotion } from '../src/components/ScreenShell';
import { useAppTheme } from '../src/components/useAppTheme';
import { GeminiSetupSheet } from '../src/components/GeminiSetupSheet';
import { OpenAISetupSheet } from '../src/components/OpenAISetupSheet';
import { VoiceCatalogSheet } from '../src/components/VoiceCatalogSheet';
import {
  radius,
  resolveTouchHitSlop,
  typography,
  type AppSurfacePalette,
} from '../src/theme/tokens';
import { getAppRuntime } from '../src/bootstrap';
import { GOOGLE_LIVE_MODEL } from '../src/content/googleModels';
import {
  DEFAULT_GEMINI_LIVE_VOICE,
  GEMINI_LIVE_VOICE_OPTIONS,
  TTS_RATE_OPTIONS,
  normalizeTtsRate,
} from '../src/domain/speechFormatting';
import { openAIRealtimeEndpointIssue } from '../src/domain/serviceAddress';
import {
  DEFAULT_FEATURED_LIVE_VOICE,
  FEATURED_LIVE_VOICES,
  featuredVoiceGender,
  featuredVoiceOrder,
  getVoicePaletteEntry,
  getVoiceSampleText,
} from '../src/content/voicePalette';
import {
  GEMINI_LIVE_VOICE_NAMES,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
  OPENAI_REALTIME_VOICE_OPTIONS,
  getOpenAIRealtimeVoiceLabel,
  getOpenAIRealtimeVoiceOption,
  resolveOpenAIRealtimeVoiceId,
  type GeminiLiveVoiceName,
} from '../src/domain/types';
import { playLiveVoicePreview } from '../src/infrastructure/voice/geminiVoices';
import { streamOpenAISpeechNarration } from '../src/infrastructure/voice/openaiNarration';
import { playNarration, primeNarrationAudio } from '../src/platform/clipPlayer';
import {
  listAvailableChineseTtsVoices,
  localVoiceTitle,
  speakCleanChunkedText,
  stopCleanSpeech,
  type LocalTtsVoiceOption,
} from '../src/platform/ttsEngine';
import { useAppStore } from '../src/state/useAppStore';

const LIVE_PREVIEW_FALLBACK_SAMPLE = '你好呀，放轻松，咱们随便聊聊吧。';
const OPENAI_PREVIEW_SAMPLE = '你好，我是晴语。我们从读一小段开始，慢慢说，慢慢听。';
const openAIPreviewCache = new Map<string, string>();

const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;
const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};
const MONO_FONT =
  Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

const SPEECH_WEB_CSS_ID = 'lumitalk-speech-plan-a-css';

function ensureSpeechWebCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head) return;
  if (!doc.getElementById('lumitalk-dawn-serif-css')) {
    const serifEl = doc.createElement('style');
    serifEl.id = 'lumitalk-dawn-serif-css';
    serifEl.textContent = `
[data-dawn-serif="1"] {
  font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif !important;
}
`;
    doc.head.appendChild(serifEl);
  }
  if (doc.getElementById(SPEECH_WEB_CSS_ID)) return;
  const el = doc.createElement('style');
  el.id = SPEECH_WEB_CSS_ID;
  el.textContent = `
@keyframes ltSpeechCardIn {
  0% { opacity: 0; transform: translate3d(0, 12px, 0) scale(0.978); }
  68% { opacity: 1; transform: translate3d(0, -1px, 0) scale(1.003); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltSpeechViewSwap {
  0% { opacity: 0; transform: translate3d(0, 9px, 0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltSpeechEqBar {
  0%, 100% { transform: scaleY(0.32); }
  45% { transform: scaleY(1.08); }
  75% { transform: scaleY(0.55); }
}
@keyframes ltSpeechStatusDot {
  0%, 100% { transform: scale(1); opacity: 0.96; }
  50% { transform: scale(1.36); opacity: 0.5; }
}
@keyframes ltSpeechPop {
  0% { transform: scale(0.88); }
  58% { transform: scale(1.07); }
  100% { transform: scale(1); }
}
@keyframes ltSpeechSampleFade {
  0% { opacity: 0.25; transform: translate3d(0, 4px, 0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltSpeechSheen {
  0%, 70% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  82% { opacity: 0.36; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-speech-enter="1"] {
  animation: ltSpeechCardIn 0.34s cubic-bezier(0.22, 1.15, 0.36, 1) both;
}
[data-speech-view="1"] {
  animation: ltSpeechViewSwap 0.26s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-speech-hero="1"] {
  transition: border-color 0.26s ease, box-shadow 0.26s ease, transform 0.22s cubic-bezier(0.22, 1.2, 0.36, 1);
}
[data-speech-hero="1"]:hover {
  transform: translateY(-1.5px);
}
[data-speech-sheen="1"] {
  animation: ltSpeechSheen 6.5s ease-in-out infinite;
}
[data-speech-status-dot="1"] {
  animation: ltSpeechStatusDot 2.6s ease-in-out infinite;
}
[data-speech-eq="active"] {
  transform-origin: center;
  animation: ltSpeechEqBar 0.72s ease-in-out infinite;
}
[data-speech-sample="1"] {
  animation: ltSpeechSampleFade 0.28s cubic-bezier(0.22, 1.12, 0.36, 1) both;
}
[data-speech-row="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.24, 0.36, 1), background-color 0.2s ease, border-color 0.2s ease;
}
[data-speech-row="1"]:hover {
  transform: translateY(-1.5px);
}
[data-speech-badge="pop"] {
  animation: ltSpeechPop 0.26s cubic-bezier(0.22, 1.38, 0.36, 1);
}
[data-speech-play="1"] {
  transition: transform 0.17s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.16s ease, background-color 0.18s ease, border-color 0.18s ease;
}
[data-speech-play="1"]:hover {
  transform: translateY(-1px) scale(1.03);
  filter: brightness(1.04);
}
[data-speech-play="1"]:active {
  transform: scale(0.95);
}
[data-speech-rate="1"] {
  transition: transform 0.17s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease;
}
[data-speech-rate="1"]:hover {
  transform: translateY(-1px);
}
[data-speech-rate="active"] {
  animation: ltSpeechPop 0.24s cubic-bezier(0.22, 1.35, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-speech-enter="1"],
  [data-speech-view="1"],
  [data-speech-sheen="1"],
  [data-speech-status-dot="1"],
  [data-speech-eq="active"],
  [data-speech-sample="1"],
  [data-speech-badge="pop"],
  [data-speech-rate="active"] {
    animation: none !important;
  }
  [data-speech-hero="1"],
  [data-speech-row="1"],
  [data-speech-play="1"],
  [data-speech-rate="1"] {
    transition: none !important;
  }
}
`;
  doc.head.appendChild(el);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(25, 94, 71, ${alpha})`;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const VIVID_VOICE_ACCENTS_LIGHT: Record<string, string> = {
  Sulafat: '#D96D3B',
  Zephyr: '#1E8B63',
  Enceladus: '#4B72C8',
  Leda: '#C4881A',
  Orus: '#8457B8',
};

const VIVID_VOICE_ACCENTS_DARK: Record<string, string> = {
  Sulafat: '#F59B69',
  Zephyr: '#46D99E',
  Enceladus: '#7BA4FF',
  Leda: '#F0BC5A',
  Orus: '#BA94F0',
};

function resolveVoiceAccent(voiceId: string, isDark: boolean): string {
  const table = isDark ? VIVID_VOICE_ACCENTS_DARK : VIVID_VOICE_ACCENTS_LIGHT;
  if (voiceId in table) return table[voiceId]!;
  const [, , , ink] = getVoicePaletteEntry(voiceId);
  if (isDark) return '#46D99E';
  return ink;
}

function VoiceWaveBars({
  voiceId,
  color,
  playing,
  size = 'row',
  reduceMotion,
}: {
  voiceId: string;
  color: string;
  playing: boolean;
  size?: 'hero' | 'row';
  reduceMotion: boolean;
}) {
  const [, , , , rawBars] = getVoicePaletteEntry(voiceId);
  const bars = rawBars.slice(0, 4);
  const scale = size === 'hero' ? 0.78 : 0.62;
  const delays = ['0s', '0.15s', '0.28s', '0.1s'];
  const pulseAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (Platform.OS === 'web' || !playing || reduceMotion) {
      pulseAnim.stopAnimation();
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.45,
          duration: 320,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 320,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [playing, reduceMotion, pulseAnim]);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size === 'hero' ? 3 : 2.5 }}>
      {bars.map((h, i) => {
        const barH = Math.max(6, Math.round(h * scale));
        if (Platform.OS === 'web') {
          return (
            <View
              key={i}
              {...(playing && !reduceMotion
                ? ({ dataSet: { speechEq: 'active' } } as Record<string, unknown>)
                : {})}
              style={[
                {
                  width: size === 'hero' ? 3 : 2.5,
                  height: barH,
                  borderRadius: 3,
                  backgroundColor: color,
                },
                playing && !reduceMotion
                  ? ({ animationDelay: delays[i % delays.length] } as unknown as ViewStyle)
                  : null,
              ]}
            />
          );
        }
        return (
          <Animated.View
            key={i}
            style={{
              width: size === 'hero' ? 3 : 2.5,
              height: barH,
              borderRadius: 3,
              backgroundColor: color,
              transform: [
                {
                  scaleY:
                    playing && !reduceMotion && i % 2 === 1
                      ? pulseAnim
                      : playing && !reduceMotion
                        ? pulseAnim.interpolate({
                            inputRange: [0.45, 1],
                            outputRange: [1, 0.5],
                          })
                        : 1,
                },
              ],
            }}
          />
        );
      })}
    </View>
  );
}

function SettingRow({
  title,
  detail,
  value,
  onChange,
  palette,
  isDark,
}: {
  title: string;
  detail: string;
  value: boolean;
  onChange(v: boolean): void;
  palette: AppSurfacePalette;
  isDark: boolean;
}) {
  return (
    <View style={staticRowStyles.settingRow}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换${title}`}
        onPress={() => onChange(!value)}
        style={staticRowStyles.copy}
      >
        <Text style={[staticRowStyles.rowTitle, { color: palette.ink }]}>{title}</Text>
        <Text style={[staticRowStyles.rowDesc, { color: palette.muted }]} numberOfLines={1}>
          {detail}
        </Text>
      </Pressable>
      <Switch
        accessibilityLabel={title}
        value={value}
        trackColor={{
          false: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(25,40,34,0.16)',
          true: isDark ? '#26A876' : palette.pine,
        }}
        thumbColor="#FFFFFF"
        onValueChange={onChange}
      />
    </View>
  );
}

const staticRowStyles = StyleSheet.create({
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 54,
    paddingVertical: 11,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  rowDesc: {
    fontSize: 11.5,
    lineHeight: 16,
  },
});

type SpeechTabKey = 'voices' | 'prefs';

export default function SpeechSettingsScreen() {
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const compact = useWindowDimensions().width < 360;

  const prefs = useAppStore((st) => st.voicePreferences);
  const save = useAppStore((st) => st.saveVoicePreferences);
  const autoSpeak = useAppStore((st) => st.toggleVoiceAutoSpeak);
  const voiceEndpoint = useAppStore((st) => st.voiceEndpoint);
  const hasVoiceApiKey = useAppStore((st) => st.hasVoiceApiKey);
  const init = useAppStore((st) => st.initialized);
  const usesOpenAI = voiceEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID;
  const channel = prefs.channel ?? 'auto';
  const ready = Boolean(
    voiceEndpoint &&
      hasVoiceApiKey &&
      (!usesOpenAI ||
        ((Platform.OS === 'web' || Platform.OS === 'android') &&
          (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT) &&
          !openAIRealtimeEndpointIssue(voiceEndpoint)))
  );

  const voice = prefs.geminiVoiceName ?? DEFAULT_GEMINI_LIVE_VOICE;
  const customVoiceId = prefs.geminiLiveVoiceId?.trim() || null;
  const openAIVoiceId = resolveOpenAIRealtimeVoiceId(prefs.openAIRealtimeVoiceId);
  const activeVoiceId = usesOpenAI
    ? openAIVoiceId
    : customVoiceId || (prefs.geminiVoiceName ? voice : DEFAULT_FEATURED_LIVE_VOICE);
  const activeVoiceLabel = usesOpenAI
    ? getOpenAIRealtimeVoiceLabel(openAIVoiceId)
    : activeVoiceId;
  const activeLiveModel = voiceEndpoint?.model?.trim() || GOOGLE_LIVE_MODEL;
  const rate = normalizeTtsRate(prefs.ttsRate);

  const [activeTab, setActiveTab] = useState<SpeechTabKey>('voices');
  const [segTrackWidth, setSegTrackWidth] = useState(0);
  const segAnim = useRef(new Animated.Value(0)).current;
  const viewFadeAnim = useRef(new Animated.Value(1)).current;

  const [offline, setOffline] = useState(false);
  const [voices, setVoices] = useState<LocalTtsVoiceOption[] | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [showCatalog, setShowCatalog] = useState(false);

  const [previewTargetId, setPreviewTargetId] = useState<string | null>(null);
  const [previewStage, setPreviewStage] = useState<
    'idle' | 'connecting' | 'generating' | 'playing' | 'offline'
  >('idle');
  const [error, setError] = useState('');
  const cancelRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    ensureSpeechWebCss();
  }, []);

  const segIndex = activeTab === 'voices' ? 0 : 1;
  const segItemWidth = segTrackWidth > 8 ? (segTrackWidth - 6) / 2 : 0;

  useEffect(() => {
    if (reduceMotion) {
      segAnim.setValue(segIndex);
      viewFadeAnim.setValue(1);
      return;
    }
    Animated.spring(segAnim, {
      toValue: segIndex,
      damping: 20,
      stiffness: 250,
      mass: 0.78,
      useNativeDriver: Platform.OS !== 'web',
    }).start();

    viewFadeAnim.setValue(0);
    Animated.timing(viewFadeAnim, {
      toValue: 1,
      duration: 230,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [segIndex, reduceMotion, segAnim, viewFadeAnim]);

  const segTranslateX = segAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, segItemWidth],
  });

  const openAIVoiceOption = getOpenAIRealtimeVoiceOption(openAIVoiceId);
  const [selectedKind] = usesOpenAI
    ? [`OpenAI · ${openAIVoiceOption.tone}`]
    : getVoicePaletteEntry(activeVoiceId);
  const activeVoiceAccent = resolveVoiceAccent(activeVoiceId, isDark);
  const isFeaturedVoice = (FEATURED_LIVE_VOICES as readonly string[]).includes(
    activeVoiceId
  );
  const isClassicVoice = (GEMINI_LIVE_VOICE_NAMES as readonly string[]).includes(
    activeVoiceId
  );
  const activeGender =
    !usesOpenAI && isFeaturedVoice
      ? featuredVoiceGender[activeVoiceId as keyof typeof featuredVoiceGender]
      : null;

  const sampleForVoice = useCallback((voiceId: string) => {
    return getVoiceSampleText(
      voiceId,
      GEMINI_LIVE_VOICE_OPTIONS.find((v) => v.id === voiceId)?.previewText ??
        LIVE_PREVIEW_FALLBACK_SAMPLE
    );
  }, []);

  const activeSampleText = usesOpenAI
    ? OPENAI_PREVIEW_SAMPLE
    : sampleForVoice(activeVoiceId);

  useEffect(() => {
    if (!init && !useAppStore.getState().loading) {
      void useAppStore.getState().bootstrap();
    }
  }, [init]);

  const stopPreview = useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = undefined;
    setPreviewTargetId(null);
    setPreviewStage('idle');
    setError('');
  }, []);

  useEffect(() => {
    stopPreview();
  }, [voiceEndpoint?.id, voiceEndpoint?.updatedAt, channel, ready, stopPreview]);

  useFocusEffect(
    useCallback(() => {
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'background') stopPreview();
      });
      const hide = () => {
        if (document.hidden) stopPreview();
      };
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', hide);
      }
      return () => {
        sub.remove();
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', hide);
        }
        stopPreview();
        cancelRef.current?.();
        cancelRef.current = undefined;
      };
    }, [stopPreview])
  );

  const loadOffline = () => {
    setVoices(null);
    void listAvailableChineseTtsVoices()
      .then((options) => {
        const installed = options.filter((o) => o.localService);
        const chosen = installed.find((v) => v.id === prefs.localTtsVoiceId);
        const visible = installed.slice(0, 4);
        if (chosen && !visible.includes(chosen)) visible[3] = chosen;
        setVoices(visible);
      })
      .catch(() => setVoices([]));
  };

  const browseLocal = () => {
    stopPreview();
    setOffline((v) => !v);
    if (!offline) loadOffline();
  };

  const openVoiceSetup = () => {
    if (ready) {
      router.push('/settings?section=voice' as Href);
    } else if (usesOpenAI) {
      setShowSetup(true);
    } else if ((Platform.OS === 'web' || Platform.OS === 'android') && !voiceEndpoint) {
      router.push('/settings?section=voice' as Href);
    } else {
      setShowSetup(true);
    }
  };

  const previewOnlineVoice = (voiceId: string) => {
    if (
      previewTargetId === voiceId &&
      previewStage !== 'idle' &&
      previewStage !== 'offline'
    ) {
      stopPreview();
      return;
    }
    stopPreview();
    if (!ready || !voiceEndpoint) {
      openVoiceSetup();
      return;
    }
    const abort = new AbortController();
    cancelRef.current = () => abort.abort();
    setPreviewTargetId(voiceId);
    setPreviewStage('connecting');
    setError('');

    const finish = (msg = '') => {
      if (cancelRef.current) {
        cancelRef.current = undefined;
      }
      setPreviewTargetId(null);
      setPreviewStage('idle');
      setError(msg);
    };

    if (usesOpenAI) {
      primeNarrationAudio();
      const targetVoice = resolveOpenAIRealtimeVoiceId(voiceId);
      const cacheKey = `${voiceEndpoint.id}:${voiceEndpoint.updatedAt}:${targetVoice}`;
      void (async () => {
        const cached = openAIPreviewCache.get(cacheKey);
        if (cached) {
          if (abort.signal.aborted) return;
          setPreviewStage('playing');
          await playNarration(cached, 1, abort.signal);
          if (!abort.signal.aborted) finish();
          return;
        }

        setPreviewStage('generating');
        const nativeFetch =
          Platform.OS !== 'web' ? (await import('expo/fetch')).fetch : undefined;
        const pcm = await streamOpenAISpeechNarration(
          getAppRuntime(),
          { text: OPENAI_PREVIEW_SAMPLE, localOnly: false, signal: abort.signal },
          () => {},
          {
            expectedEndpointId: voiceEndpoint.id,
            voice: targetVoice,
            collectPcm: true,
            ...(nativeFetch ? { fetchImpl: nativeFetch } : {}),
            beforeSend: () => {
              const current = useAppStore.getState();
              return (
                !abort.signal.aborted &&
                current.hasVoiceApiKey &&
                current.voiceEndpoint?.id === voiceEndpoint.id &&
                current.voiceEndpoint.updatedAt === voiceEndpoint.updatedAt &&
                (current.voicePreferences.channel ?? 'auto') === channel
              );
            },
          }
        );
        if (abort.signal.aborted) return;
        if (!pcm) {
          throw new Error('OpenAI 试听未返回音频，请稍后重试。');
        }
        if (openAIPreviewCache.size >= 16) {
          const oldest = openAIPreviewCache.keys().next().value;
          if (oldest) openAIPreviewCache.delete(oldest);
        }
        openAIPreviewCache.set(cacheKey, pcm);
        setPreviewStage('playing');
        await playNarration(pcm, 1, abort.signal);
        if (!abort.signal.aborted) finish();
      })().catch((err) => {
        if (abort.signal.aborted) return;
        finish(
          err instanceof Error && err.message.trim()
            ? err.message
            : 'OpenAI 试听未能播放，请稍后重试。'
        );
      });
      return;
    }

    void (async () => {
      await playLiveVoicePreview(getAppRuntime(), {
        voiceName: voiceId,
        text: sampleForVoice(voiceId),
        modelKey: activeLiveModel,
        signal: abort.signal,
        onStage: (stage) => {
          if (!abort.signal.aborted) {
            setPreviewStage(stage);
          }
        },
      });
      if (!abort.signal.aborted) finish();
    })().catch((err) => {
      if (abort.signal.aborted) return;
      finish(
        err instanceof Error && err.message.trim()
          ? err.message
          : '试听未能播放，请稍后重试。'
      );
    });
  };

  const previewOfflineVoice = () => {
    if (previewStage === 'offline') {
      stopPreview();
      return;
    }
    stopPreview();
    setPreviewTargetId('__offline__');
    setPreviewStage('offline');
    cancelRef.current = stopCleanSpeech;
    speakCleanChunkedText(activeSampleText, {
      voiceId: prefs.localTtsVoiceId,
      rate,
      requireLocalVoiceOnly: true,
      onEnded: () => {
        cancelRef.current = undefined;
        setPreviewTargetId(null);
        setPreviewStage('idle');
      },
      onError: (err) => {
        cancelRef.current = undefined;
        setPreviewTargetId(null);
        setPreviewStage('idle');
        setError(err.message);
      },
    });
  };

  const update = (patch: Parameters<typeof save>[0]) => {
    void save(patch).catch(() => setError('音色设置未保存，请重试。'));
  };

  const handleSelectCatalogVoice = async (voiceId: string) => {
    stopPreview();
    const isClassic = (GEMINI_LIVE_VOICE_NAMES as readonly string[]).includes(
      voiceId
    );
    await save(
      isClassic
        ? {
            geminiVoiceName: voiceId as GeminiLiveVoiceName,
            geminiLiveVoiceId: null,
            autoMatchRoleVoice: false,
          }
        : {
            geminiLiveVoiceId: voiceId,
            autoMatchRoleVoice: false,
          }
    );
  };

  const isHeroBusy =
    previewTargetId === activeVoiceId &&
    (previewStage === 'connecting' ||
      previewStage === 'generating' ||
      previewStage === 'playing');
  const isHeroLoading =
    previewTargetId === activeVoiceId &&
    (previewStage === 'connecting' || previewStage === 'generating');
  const isHeroPlaying =
    previewTargetId === activeVoiceId && previewStage === 'playing';

  const heroPreviewLabel = !ready
    ? '去连接'
    : previewTargetId === activeVoiceId
      ? previewStage === 'connecting'
        ? '连线中'
        : previewStage === 'generating'
          ? '生成中'
          : previewStage === 'playing'
            ? '停止'
            : '试听'
      : '试听';

  const accent = isDark ? '#35D394' : palette.pine;
  const accentInk = isDark ? '#081C14' : '#FFFFFF';
  const warmAccentInk = isDark ? '#F4C078' : '#B54A18';

  const nativeViewStyle =
    Platform.OS !== 'web' && !reduceMotion
      ? {
          opacity: viewFadeAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [0.35, 1],
          }),
          transform: [
            {
              translateY: viewFadeAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [10, 0],
              }),
            },
          ],
        }
      : undefined;

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      {/* 随当前所选音色柔和流变的氛围光层 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: isDark
                  ? `radial-gradient(ellipse 84% 42% at 22% 0%, ${hexToRgba(activeVoiceAccent, 0.16)} 0%, transparent 65%), radial-gradient(ellipse 74% 44% at 86% 36%, rgba(53,211,148,0.10) 0%, transparent 66%)`
                  : `radial-gradient(ellipse 86% 42% at 16% 0%, rgba(25,94,71,0.08) 0%, transparent 65%), radial-gradient(ellipse 82% 40% at 86% 24%, ${hexToRgba(activeVoiceAccent, 0.11)} 0%, transparent 64%)`,
              } as unknown as ViewStyle)
            : null,
        ]}
      />
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: 0.2,
              backgroundImage: isDark
                ? 'radial-gradient(rgba(255,255,255,0.08) 0.55px, transparent 0.55px)'
                : 'radial-gradient(rgba(25,40,34,0.07) 0.55px, transparent 0.55px)',
              backgroundSize: '16px 16px',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <ScreenShell
        maxWidthVariant="reading"
        style={styles.shellBg}
        contentContainerStyle={styles.shellContent}
      >
        <View style={styles.page}>
          {/* 顶栏 */}
          <View style={styles.topBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="返回上一页"
              hitSlop={resolveTouchHitSlop(40)}
              style={({ pressed }) => [
                styles.backBtn,
                pressed && styles.tactilePressed,
              ]}
              onPress={() =>
                router.canGoBack()
                  ? router.back()
                  : router.replace('/settings?section=voice' as Href)
              }
            >
              <BackIcon size={18} color={palette.ink} />
            </Pressable>

            <Text
              {...DAWN_SERIF_WEB_ATTR}
              accessibilityRole="header"
              style={styles.pageTitle}
            >
              声音与朗读
            </Text>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={ready ? '查看语音模型设置' : '连接实时语音'}
              hitSlop={resolveTouchHitSlop(36)}
              onPress={openVoiceSetup}
              style={({ pressed }) => [
                styles.statusPill,
                ready ? styles.statusPillReady : styles.statusPillIdle,
                pressed && styles.tactilePressed,
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: ready ? accent : isDark ? '#F4C078' : '#C27D22' },
                ]}
                {...(Platform.OS === 'web' && ready && !reduceMotion
                  ? ({ dataSet: { speechStatusDot: '1' } } as Record<string, unknown>)
                  : {})}
              />
              <Text
                style={[
                  styles.statusText,
                  { color: ready ? accent : isDark ? '#F4C078' : '#8A5212' },
                ]}
              >
                {ready ? '已就绪' : '待连接'}
              </Text>
            </Pressable>
          </View>

          {/* 方案 A · 清透冰玻声纹主卡（告别彩虹底，联动当前音色动态声波） */}
          <View
            testID="speech-hero-card"
            style={[
              styles.heroGlassCard,
              {
                borderColor: hexToRgba(activeVoiceAccent, isDark ? 0.34 : 0.24),
              },
            ]}
            {...(Platform.OS === 'web'
              ? ({
                  dataSet: {
                    speechHero: '1',
                    ...(!reduceMotion ? { speechEnter: '1' } : {}),
                  },
                } as Record<string, unknown>)
              : {})}
          >
            {Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                style={[
                  styles.heroAccentWash,
                  {
                    backgroundImage: `radial-gradient(circle at 90% 10%, ${hexToRgba(
                      activeVoiceAccent,
                      isDark ? 0.2 : 0.14
                    )} 0%, transparent 68%)`,
                  } as unknown as ViewStyle,
                ]}
              />
            ) : null}
            {Platform.OS === 'web' && !reduceMotion ? (
              <View
                pointerEvents="none"
                style={[
                  styles.heroSheen,
                  {
                    backgroundImage: isDark
                      ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.06), transparent)'
                      : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.44), transparent)',
                  } as unknown as ViewStyle,
                ]}
                {...({ dataSet: { speechSheen: '1' } } as Record<string, unknown>)}
              />
            ) : null}

            <View style={styles.heroTopRow}>
              <View style={styles.heroLead}>
                <View
                  style={[
                    styles.heroWaveMedallion,
                    {
                      backgroundColor: hexToRgba(
                        activeVoiceAccent,
                        isDark ? 0.2 : 0.13
                      ),
                      borderColor: hexToRgba(
                        activeVoiceAccent,
                        isDark ? 0.34 : 0.24
                      ),
                    },
                  ]}
                >
                  <VoiceWaveBars
                    voiceId={activeVoiceId}
                    color={activeVoiceAccent}
                    playing={isHeroBusy}
                    size="hero"
                    reduceMotion={reduceMotion}
                  />
                </View>

                <View style={styles.heroCopy}>
                  <View style={styles.heroBadgeRow}>
                    <Text style={[styles.heroMeta, { color: activeVoiceAccent }]}>
                      当前音色 · {selectedKind}
                    </Text>
                    {activeGender ? (
                      <View style={styles.miniTagPill}>
                        <Text style={styles.miniTagText}>{activeGender}</Text>
                      </View>
                    ) : !usesOpenAI && !isFeaturedVoice ? (
                      <View style={styles.warmTagPill}>
                        <Text style={[styles.miniTagText, { color: warmAccentInk }]}>
                          {isClassicVoice ? '经典音色' : '在线库'}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    {...DAWN_SERIF_WEB_ATTR}
                    adjustsFontSizeToFit
                    numberOfLines={1}
                    style={[styles.heroName, compact && { fontSize: 19 }]}
                  >
                    {activeVoiceLabel}
                  </Text>
                </View>
              </View>

              <Pressable
                testID="speech-hero-play-btn"
                accessibilityRole="button"
                accessibilityLabel={!ready ? '连接后试听' : heroPreviewLabel}
                hitSlop={resolveTouchHitSlop(38)}
                onPress={() => previewOnlineVoice(activeVoiceId)}
                {...(Platform.OS === 'web'
                  ? ({ dataSet: { speechPlay: '1' } } as Record<string, unknown>)
                  : {})}
                style={({ pressed }) => [
                  styles.heroPlayBtn,
                  {
                    backgroundColor: isHeroPlaying ? activeVoiceAccent : accent,
                    ...(Platform.OS === 'web'
                      ? ({
                          boxShadow: `0 5px 14px ${hexToRgba(
                            isHeroPlaying ? activeVoiceAccent : accent,
                            0.28
                          )}`,
                        } as unknown as ViewStyle)
                      : {}),
                  },
                  pressed && styles.tactilePressed,
                ]}
              >
                {isHeroLoading ? (
                  <ActivityIndicator size={13} color={accentInk} />
                ) : (
                  <Svg width={12} height={12} viewBox="0 0 20 20">
                    {isHeroBusy ? (
                      <Rect
                        x={4}
                        y={4}
                        width={12}
                        height={12}
                        rx={3}
                        fill={isHeroPlaying ? '#FFFFFF' : accentInk}
                      />
                    ) : (
                      <Path
                        d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z"
                        fill={accentInk}
                      />
                    )}
                  </Svg>
                )}
                <Text
                  style={[
                    styles.heroPlayLabel,
                    { color: isHeroPlaying ? '#FFFFFF' : accentInk },
                  ]}
                >
                  {heroPreviewLabel}
                </Text>
              </Pressable>
            </View>

            {/* 温柔样句引文条 + 底部模型微标（切换音色时柔和淡入更新） */}
            <View
              key={`sample-${activeVoiceId}`}
              style={[
                styles.heroSampleStrip,
                { borderLeftColor: hexToRgba(activeVoiceAccent, 0.56) },
              ]}
              {...(Platform.OS === 'web' && !reduceMotion
                ? ({ dataSet: { speechSample: '1' } } as Record<string, unknown>)
                : {})}
            >
              <Text style={styles.heroSample} numberOfLines={2}>
                “{activeSampleText}”
              </Text>
              <View style={styles.modelPillRow}>
                <View style={styles.modelPill}>
                  <Text style={styles.modelPillText} numberOfLines={1}>
                    {activeLiveModel}
                  </Text>
                </View>
              </View>
            </View>
          </View>

          {error ? (
            <View style={styles.errorBanner}>
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                {error}
              </Text>
            </View>
          ) : null}

          {/* 方案 A · 2 段冰玻弹簧滑块（挑选人声 / 通话与朗读） */}
          <View
            testID="speech-segment-bar"
            style={styles.segmentTrack}
            accessibilityRole="tablist"
            onLayout={(e) => setSegTrackWidth(e.nativeEvent.layout.width)}
          >
            {segItemWidth > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.segmentThumb,
                  {
                    width: segItemWidth,
                    transform: [{ translateX: segTranslateX }],
                  },
                ]}
              />
            ) : null}

            {(
              [
                ['voices', '挑选人声'],
                ['prefs', '通话与朗读'],
              ] as const
            ).map(([key, label]) => {
              const selected = activeTab === key;
              return (
                <Pressable
                  key={key}
                  testID={`speech-tab-${key}`}
                  onPress={() => setActiveTab(key)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  accessibilityLabel={label}
                  hitSlop={resolveTouchHitSlop(36)}
                  style={styles.segmentBtn}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.segmentLabel, selected && styles.segmentLabelActive]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Animated.View
            key={`speech-pane-${activeTab}`}
            style={[styles.paneStack, nativeViewStyle]}
            {...(Platform.OS === 'web' && !reduceMotion
              ? ({ dataSet: { speechView: '1' } } as Record<string, unknown>)
              : {})}
          >
            {activeTab === 'voices' ? (
              usesOpenAI ? (
                <View style={styles.glassSheet}>
                  <View style={styles.sheetHeadRow}>
                    <Text style={styles.sheetHeadTitle}>
                      OpenAI 官方音色（{OPENAI_REALTIME_VOICE_OPTIONS.length} 款）
                    </Text>
                    <Text style={styles.sheetHeadSub}>点行切换 · 右侧试听</Text>
                  </View>

                  <View style={styles.voiceListStack}>
                    {OPENAI_REALTIME_VOICE_OPTIONS.map(({ id, label, tone, desc }, idx) => {
                      const selected = openAIVoiceId === id;
                      const previewing =
                        previewTargetId === id && previewStage !== 'idle';
                      const rowAccent = resolveVoiceAccent(id, isDark);

                      return (
                        <View
                          key={id}
                          style={[
                            styles.voiceItemCard,
                            selected && {
                              backgroundColor: hexToRgba(
                                rowAccent,
                                isDark ? 0.16 : 0.085
                              ),
                              borderColor: hexToRgba(
                                rowAccent,
                                isDark ? 0.42 : 0.3
                              ),
                            },
                            Platform.OS === 'web' && !reduceMotion
                              ? ({
                                  animationDelay: `${Math.min(idx, 7) * 40}ms`,
                                } as unknown as ViewStyle)
                              : undefined,
                          ]}
                          {...(Platform.OS === 'web'
                            ? ({
                                dataSet: {
                                  speechRow: '1',
                                  ...(!reduceMotion ? { speechEnter: '1' } : {}),
                                },
                              } as Record<string, unknown>)
                            : {})}
                        >
                          <Pressable
                            accessibilityRole="radio"
                            accessibilityLabel={`选择 ${label}（${tone}）`}
                            accessibilityState={{ checked: selected }}
                            onPress={() => {
                              if (selected) return;
                              stopPreview();
                              update({ openAIRealtimeVoiceId: id });
                            }}
                            style={styles.voiceLeftTouch}
                          >
                            <View
                              style={[
                                styles.rowWaveMedallion,
                                {
                                  backgroundColor: hexToRgba(
                                    rowAccent,
                                    isDark ? 0.2 : 0.13
                                  ),
                                },
                              ]}
                            >
                              <VoiceWaveBars
                                voiceId={id}
                                color={rowAccent}
                                playing={previewing}
                                reduceMotion={reduceMotion}
                              />
                            </View>
                            <View style={styles.voiceCopy}>
                              <View style={[styles.voiceTitleRow, { flexWrap: 'wrap', rowGap: 4 }]}>
                                <Text style={styles.voiceTitle} numberOfLines={1}>
                                  {label} · {tone}
                                </Text>
                                {selected ? (
                                  <View
                                    style={[
                                      styles.inUsePill,
                                      { backgroundColor: hexToRgba(rowAccent, 0.16) },
                                    ]}
                                    {...(Platform.OS === 'web' && !reduceMotion
                                      ? ({ dataSet: { speechBadge: 'pop' } } as Record<string, unknown>)
                                      : {})}
                                  >
                                    <CheckIcon size={9.5} color={rowAccent} strokeWidth={2.8} />
                                    <Text style={[styles.inUseText, { color: rowAccent }]}>
                                      使用中
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={styles.voiceDesc} numberOfLines={2}>
                                {desc}
                              </Text>
                            </View>
                          </Pressable>

                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={
                              previewing ? `停止试听 ${label}` : `试听 ${label}`
                            }
                            hitSlop={resolveTouchHitSlop(34)}
                            onPress={() => previewOnlineVoice(id)}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { speechPlay: '1' } } as Record<string, unknown>)
                              : {})}
                            style={({ pressed }) => [
                              styles.inlinePlayBtn,
                              previewing && {
                                backgroundColor: rowAccent,
                                borderColor: rowAccent,
                              },
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            {previewing && previewStage !== 'playing' ? (
                              <ActivityIndicator size={11} color="#FFFFFF" />
                            ) : (
                              <Svg width={9} height={9} viewBox="0 0 20 20">
                                {previewing ? (
                                  <Rect x={4} y={4} width={12} height={12} rx={3} fill="#FFFFFF" />
                                ) : (
                                  <Path
                                    d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z"
                                    fill={accent}
                                  />
                                )}
                              </Svg>
                            )}
                            <Text
                              style={[
                                styles.inlinePlayText,
                                previewing && { color: '#FFFFFF' },
                              ]}
                            >
                              {previewing ? '停止' : '试听'}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ) : (
                <View style={styles.glassSheet}>
                  <View style={styles.sheetHeadRow}>
                    <Text style={styles.sheetHeadTitle}>精选 5 款自然人声</Text>
                    <Pressable
                      testID="speech-catalog-btn"
                      accessibilityRole="button"
                      accessibilityLabel="打开官方在线音色库"
                      hitSlop={resolveTouchHitSlop(34)}
                      onPress={() => {
                        stopPreview();
                        if (!ready) {
                          setShowSetup(true);
                          return;
                        }
                        setShowCatalog(true);
                      }}
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { speechPlay: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.catalogChip,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <SparkIcon size={12} color={warmAccentInk} />
                      <Text style={[styles.catalogChipText, { color: warmAccentInk }]}>
                        在线音色库
                      </Text>
                      <ChevronIcon size={12} color={warmAccentInk} />
                    </Pressable>
                  </View>

                  {customVoiceId && !isFeaturedVoice ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`当前使用在线音色 ${customVoiceId}，点此更换`}
                      onPress={() => {
                        stopPreview();
                        if (!ready) {
                          setShowSetup(true);
                          return;
                        }
                        setShowCatalog(true);
                      }}
                      style={({ pressed }) => [
                        styles.customCatalogBanner,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <SparkIcon size={13} color={warmAccentInk} />
                      <Text style={styles.customCatalogBannerText} numberOfLines={1}>
                        当前使用在线库音色：{customVoiceId} · 点此更换
                      </Text>
                      <ChevronIcon size={13} color={warmAccentInk} />
                    </Pressable>
                  ) : null}

                  <View style={styles.voiceListStack}>
                    {featuredVoiceOrder.map((id, idx) => {
                      const selected = activeVoiceId === id;
                      const [tone, caption] = getVoicePaletteEntry(id);
                      const gender = featuredVoiceGender[id];
                      const rowAccent = resolveVoiceAccent(id, isDark);
                      const isRowLoading =
                        previewTargetId === id &&
                        (previewStage === 'connecting' ||
                          previewStage === 'generating');
                      const isRowPlaying =
                        previewTargetId === id && previewStage === 'playing';
                      const isRowPreviewActive = isRowLoading || isRowPlaying;
                      const rowBtnText =
                        previewTargetId === id
                          ? previewStage === 'connecting'
                            ? '连线'
                            : previewStage === 'generating'
                              ? '生成'
                              : previewStage === 'playing'
                                ? '停止'
                                : '试听'
                          : '试听';

                      return (
                        <View
                          key={id}
                          style={[
                            styles.voiceItemCard,
                            selected && {
                              backgroundColor: hexToRgba(
                                rowAccent,
                                isDark ? 0.16 : 0.085
                              ),
                              borderColor: hexToRgba(
                                rowAccent,
                                isDark ? 0.42 : 0.3
                              ),
                            },
                            Platform.OS === 'web' && !reduceMotion
                              ? ({
                                  animationDelay: `${idx * 45}ms`,
                                } as unknown as ViewStyle)
                              : undefined,
                          ]}
                          {...(Platform.OS === 'web'
                            ? ({
                                dataSet: {
                                  speechRow: '1',
                                  ...(!reduceMotion ? { speechEnter: '1' } : {}),
                                },
                              } as Record<string, unknown>)
                            : {})}
                        >
                          <Pressable
                            accessibilityRole="radio"
                            accessibilityLabel={`${id}，${tone}，${gender}`}
                            accessibilityState={{ checked: selected }}
                            onPress={() =>
                              update({
                                geminiLiveVoiceId: id,
                                autoMatchRoleVoice: false,
                              })
                            }
                            style={({ pressed }) => [
                              styles.voiceLeftTouch,
                              pressed && { opacity: 0.8 },
                            ]}
                          >
                            <View
                              style={[
                                styles.rowWaveMedallion,
                                {
                                  backgroundColor: hexToRgba(
                                    rowAccent,
                                    isDark ? 0.22 : 0.13
                                  ),
                                },
                              ]}
                            >
                              <VoiceWaveBars
                                voiceId={id}
                                color={rowAccent}
                                playing={isRowPreviewActive}
                                reduceMotion={reduceMotion}
                              />
                            </View>

                            <View style={styles.voiceCopy}>
                              <View style={[styles.voiceTitleRow, { flexWrap: 'wrap', rowGap: 4 }]}>
                                <Text style={styles.voiceTitle} numberOfLines={1}>
                                  {id} · {tone}
                                </Text>
                                <View style={styles.miniTagPill}>
                                  <Text style={styles.miniTagText}>{gender}</Text>
                                </View>
                                {selected ? (
                                  <View
                                    style={[
                                      styles.inUsePill,
                                      { backgroundColor: hexToRgba(rowAccent, 0.16) },
                                    ]}
                                    {...(Platform.OS === 'web' && !reduceMotion
                                      ? ({ dataSet: { speechBadge: 'pop' } } as Record<string, unknown>)
                                      : {})}
                                  >
                                    <CheckIcon size={9.5} color={rowAccent} strokeWidth={2.8} />
                                    <Text style={[styles.inUseText, { color: rowAccent }]}>
                                      使用中
                                    </Text>
                                  </View>
                                ) : null}
                              </View>
                              <Text style={styles.voiceDesc} numberOfLines={2}>
                                {caption}
                              </Text>
                            </View>
                          </Pressable>

                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`试听 ${id}`}
                            hitSlop={resolveTouchHitSlop(34)}
                            onPress={() => previewOnlineVoice(id)}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { speechPlay: '1' } } as Record<string, unknown>)
                              : {})}
                            style={({ pressed }) => [
                              styles.inlinePlayBtn,
                              isRowPreviewActive && {
                                backgroundColor: rowAccent,
                                borderColor: rowAccent,
                              },
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            {isRowLoading ? (
                              <ActivityIndicator size={11} color="#FFFFFF" />
                            ) : (
                              <Svg width={9} height={9} viewBox="0 0 20 20">
                                {isRowPlaying ? (
                                  <Rect
                                    x={4}
                                    y={4}
                                    width={12}
                                    height={12}
                                    rx={3}
                                    fill="#FFFFFF"
                                  />
                                ) : (
                                  <Path
                                    d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z"
                                    fill={accent}
                                  />
                                )}
                              </Svg>
                            )}
                            <Text
                              style={[
                                styles.inlinePlayText,
                                isRowPreviewActive && { color: '#FFFFFF' },
                              ]}
                            >
                              {rowBtnText}
                            </Text>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )
            ) : (
              <View style={styles.prefsStack}>
                {/* 朗读语速冰玻卡 */}
                <View
                  style={styles.glassSheet}
                  {...(Platform.OS === 'web' && !reduceMotion
                    ? ({ dataSet: { speechEnter: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <View style={styles.sheetHeadRow}>
                    <Text style={styles.sheetHeadTitle}>朗读语速</Text>
                    <View style={styles.rateCurrentBadge}>
                      <Text style={styles.rateCurrentText}>
                        {rate.toFixed(2).replace(/\.?0+$/, '')}×
                      </Text>
                    </View>
                  </View>

                  <View style={styles.rateRow}>
                    {TTS_RATE_OPTIONS.map((opt) => {
                      const chosen = Math.abs(opt.value - rate) < 0.01;
                      return (
                        <Pressable
                          key={opt.value}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: chosen }}
                          accessibilityLabel={`朗读语速 ${opt.value} 倍，${opt.shortLabel}`}
                          hitSlop={resolveTouchHitSlop(36)}
                          onPress={() => update({ ttsRate: opt.value })}
                          {...(Platform.OS === 'web'
                            ? ({
                                dataSet: {
                                  speechRate: chosen && !reduceMotion ? 'active' : '1',
                                },
                              } as Record<string, unknown>)
                            : {})}
                          style={({ pressed }) => [
                            styles.ratePill,
                            chosen && { backgroundColor: accent, borderColor: accent },
                            pressed && styles.tactilePressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.rateText,
                              chosen && { color: accentInk },
                            ]}
                          >
                            {opt.value}×
                          </Text>
                          <Text
                            style={[
                              styles.rateSub,
                              chosen && { color: accentInk, opacity: 0.88 },
                            ]}
                          >
                            {opt.shortLabel}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {/* 通话偏好 & 离线朗读统一冰玻卡 */}
                <View
                  style={[
                    styles.glassSheet,
                    styles.prefsSwitchCard,
                    Platform.OS === 'web' && !reduceMotion
                      ? ({ animationDelay: '55ms' } as unknown as ViewStyle)
                      : undefined,
                  ]}
                  {...(Platform.OS === 'web' && !reduceMotion
                    ? ({ dataSet: { speechEnter: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <SettingRow
                    title="播放对方的声音"
                    detail="关闭后，通话中仅显示实时字幕"
                    value={prefs.autoSpeakReplies !== false}
                    onChange={() => void autoSpeak()}
                    palette={palette}
                    isDark={isDark}
                  />
                  <View style={styles.hairlineDivider} />
                  <SettingRow
                    title="保存通话原声"
                    detail={
                      prefs.saveCallAudio === false
                        ? '新通话只存文字，不保留录音'
                        : '本机按句保留，便于复盘回听'
                    }
                    value={prefs.saveCallAudio !== false}
                    onChange={(saveCallAudio) => update({ saveCallAudio })}
                    palette={palette}
                    isDark={isDark}
                  />
                  <View style={styles.hairlineDivider} />
                  <SettingRow
                    title="跟随角色自动换声"
                    detail="默认固定当前音色，开启后按场景匹配声线"
                    value={prefs.autoMatchRoleVoice === true}
                    onChange={(v) => update({ autoMatchRoleVoice: v })}
                    palette={palette}
                    isDark={isDark}
                  />
                  <View style={styles.hairlineDivider} />

                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: offline }}
                    onPress={browseLocal}
                    style={({ pressed }) => [
                      styles.offlineToggleRow,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <View style={styles.offlineIconMedallion}>
                      <LockIcon size={14} color={accent} />
                    </View>
                    <View style={styles.voiceCopy}>
                      <Text style={styles.voiceTitle}>本机离线朗读</Text>
                      <Text style={styles.voiceDesc} numberOfLines={1}>
                        仅使用设备端已安装的离线中文音色
                      </Text>
                    </View>
                    <View
                      style={{
                        transform: [{ rotate: offline ? '90deg' : '0deg' }],
                      }}
                    >
                      <ChevronIcon size={15} color={accent} />
                    </View>
                  </Pressable>

                  {offline ? (
                    <View style={styles.devicesWrap}>
                      {!voices ? (
                        <ActivityIndicator
                          color={accent}
                          style={{ paddingVertical: 8 }}
                        />
                      ) : !voices.length ? (
                        <LocalVoiceHelp onRetry={loadOffline} />
                      ) : (
                        <>
                          {[null, ...voices].map((v, index) => {
                            const name = v ? localVoiceTitle(v, index) : '自动选择';
                            const chosen = v
                              ? v.id === prefs.localTtsVoiceId
                              : !voices.some((o) => o.id === prefs.localTtsVoiceId);
                            return (
                              <Pressable
                                key={v?.id ?? 'auto'}
                                accessibilityRole="radio"
                                accessibilityState={{ checked: chosen }}
                                onPress={() => update({ localTtsVoiceId: v?.id ?? null })}
                                style={[
                                  styles.localVoiceRow,
                                  chosen && styles.localVoiceRowActive,
                                ]}
                              >
                                <Text style={styles.localVoiceText} numberOfLines={1}>
                                  {name}
                                </Text>
                                {chosen ? <CheckIcon size={14} color={accent} /> : null}
                              </Pressable>
                            );
                          })}
                          <Pressable
                            accessibilityRole="button"
                            hitSlop={resolveTouchHitSlop(36)}
                            style={({ pressed }) => [
                              styles.offlinePreviewBtn,
                              pressed && styles.tactilePressed,
                            ]}
                            onPress={previewOfflineVoice}
                          >
                            <SoundWaveIcon size={15} color={accent} />
                            <Text style={styles.offlinePreviewText}>
                              {previewStage === 'offline' ? '停止试听' : '试听本机音色'}
                            </Text>
                          </Pressable>
                        </>
                      )}
                    </View>
                  ) : null}
                </View>
              </View>
            )}
          </Animated.View>

          <Text style={styles.footerNote}>
            {usesOpenAI
              ? '在线试听使用当前 OpenAI 语音服务生成，已听音色本会话缓存秒播，仅消耗少量额度。'
              : '在线试听使用当前实时语音模型生成，已听音色本会话缓存秒播，仅消耗少量额度。'}
          </Text>

          <GeminiSetupSheet
            visible={showSetup && !usesOpenAI}
            onClose={() => setShowSetup(false)}
            onAdvanced={() => {
              setShowSetup(false);
              router.push('/settings?section=voice' as Href);
            }}
          />
          <OpenAISetupSheet
            visible={showSetup && usesOpenAI}
            onClose={() => setShowSetup(false)}
            onAdvanced={() => {
              setShowSetup(false);
              router.push('/settings?section=voice' as Href);
            }}
          />
          <VoiceCatalogSheet
            visible={showCatalog && !usesOpenAI}
            onClose={() => setShowCatalog(false)}
            currentVoiceId={activeVoiceId}
            activeModelName={activeLiveModel}
            onSelectVoice={handleSelectCatalogVoice}
          />
        </View>
      </ScreenShell>
    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const accent = isDark ? '#35D394' : palette.pine;
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.07)';
  const glassBase: ViewStyle = {
    backgroundColor: isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.95)',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(25, 94, 71, 0.11)',
    ...(Platform.OS === 'web'
      ? ({
          backgroundImage: isDark
            ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
            : 'linear-gradient(180deg, rgba(255, 253, 249, 0.96) 0%, rgba(249, 246, 238, 0.98) 100%)',
          backdropFilter: 'blur(22px) saturate(155%)',
          WebkitBackdropFilter: 'blur(22px) saturate(155%)',
          boxShadow: isDark
            ? '0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
            : '0 8px 24px rgba(24, 36, 28, 0.055), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        }),
  };

  return StyleSheet.create({
    root: {
      flex: 1,
      position: 'relative',
      overflow: 'hidden',
    },
    shellBg: {
      backgroundColor: 'transparent',
    },
    shellContent: {
      paddingTop: 4,
      paddingBottom: 42,
    },
    page: {
      gap: 13,
    },
    tactilePressed: {
      opacity: 0.86,
      transform: [{ scale: 0.96 }],
    },

    // 顶栏
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 2,
    },
    backBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(28, 34, 31, 0.90)' : 'rgba(255, 253, 249, 0.92)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(25, 94, 71, 0.11)',
    },
    pageTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 18.5,
      fontWeight: '700',
      color: palette.ink,
    },
    statusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 34,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: radius.pill,
      borderWidth: 1,
    },
    statusPillReady: {
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.13)' : 'rgba(25, 94, 71, 0.08)',
      borderColor: isDark ? 'rgba(53, 211, 148, 0.24)' : 'rgba(25, 94, 71, 0.14)',
    },
    statusPillIdle: {
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.16)' : 'rgba(232, 150, 59, 0.12)',
      borderColor: isDark ? 'rgba(232, 150, 59, 0.28)' : 'rgba(232, 150, 59, 0.22)',
    },
    statusDot: {
      width: 6.5,
      height: 6.5,
      borderRadius: 3.5,
    },
    statusText: {
      fontSize: 11.5,
      fontWeight: '700',
    },

    // 方案 A · 清透冰玻声纹主卡
    heroGlassCard: {
      ...glassBase,
      position: 'relative',
      overflow: 'hidden',
      borderRadius: 22,
      paddingHorizontal: 16,
      paddingVertical: 15,
      gap: 12,
    },
    heroAccentWash: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    },
    heroSheen: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: '42%',
    },
    heroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      zIndex: 1,
    },
    heroLead: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minWidth: 0,
    },
    heroWaveMedallion: {
      width: 46,
      height: 46,
      borderRadius: 15,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    heroCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    heroBadgeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
    },
    heroMeta: {
      fontSize: 11.5,
      fontWeight: '700',
    },
    heroName: {
      fontFamily: DAWN_SERIF,
      fontSize: 21,
      fontWeight: '700',
      color: palette.ink,
      letterSpacing: -0.3,
    },
    modelPillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 5,
    },
    modelPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(25, 94, 71, 0.06)',
      alignSelf: 'flex-start',
    },
    modelPillText: {
      fontFamily: MONO_FONT,
      fontSize: 10.5,
      fontWeight: '600',
      color: palette.muted,
    },
    miniTagPill: {
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.06)',
      flexShrink: 0,
    },
    warmTagPill: {
      paddingHorizontal: 6.5,
      paddingVertical: 1.5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.16)' : 'rgba(232, 150, 59, 0.12)',
      flexShrink: 0,
    },
    miniTagText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: palette.muted,
    },
    heroPlayBtn: {
      minHeight: 38,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 15,
      borderRadius: radius.pill,
      flexShrink: 0,
    },
    heroPlayLabel: {
      fontSize: 12.5,
      fontWeight: '700',
    },
    heroSampleStrip: {
      borderLeftWidth: 2.5,
      paddingLeft: 10,
      zIndex: 1,
    },
    heroSample: {
      fontSize: 12.5,
      lineHeight: 19,
      color: palette.muted,
    },

    errorBanner: {
      backgroundColor: isDark ? 'rgba(229, 107, 85, 0.14)' : '#FFF4F0',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(229, 107, 85, 0.34)' : 'rgba(149, 57, 22, 0.18)',
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    errorText: {
      fontSize: 12.5,
      color: isDark ? '#F5A598' : '#953916',
      lineHeight: 18,
    },

    // 2 段冰玻弹簧滑块
    segmentTrack: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 94, 71, 0.06)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(25, 94, 71, 0.10)',
      borderRadius: 16,
      padding: 3,
    },
    segmentThumb: {
      position: 'absolute',
      top: 3,
      bottom: 3,
      left: 3,
      borderRadius: 13,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'transparent',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 4px 12px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.16)'
              : '0 3px 10px rgba(24,36,30,0.07), 0 1px 2px rgba(24,36,30,0.04)',
          } as unknown as ViewStyle)
        : {
            shadowColor: '#18241E',
            shadowOpacity: isDark ? 0.28 : 0.08,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }),
    },
    segmentBtn: {
      flex: 1,
      minHeight: 35,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 13,
      zIndex: 1,
    },
    segmentLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    segmentLabelActive: {
      color: isDark ? '#6FF0BC' : palette.pine,
      fontWeight: '700',
    },

    paneStack: {
      gap: 12,
    },
    glassSheet: {
      ...glassBase,
      borderRadius: 22,
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 10,
    },
    sheetHeadRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 2,
    },
    sheetHeadTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    sheetHeadSub: {
      fontSize: 11.5,
      color: palette.muted,
    },
    catalogChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 30,
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.16)' : 'rgba(232, 150, 59, 0.12)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(232, 150, 59, 0.26)' : 'rgba(232, 150, 59, 0.20)',
      borderRadius: radius.pill,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    catalogChipText: {
      fontSize: 11.5,
      fontWeight: '700',
    },
    customCatalogBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.12)' : 'rgba(232, 150, 59, 0.09)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(232, 150, 59, 0.24)' : 'rgba(232, 150, 59, 0.18)',
    },
    customCatalogBannerText: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#F4C078' : '#A94B1C',
    },

    // 清爽去重人声列表
    voiceListStack: {
      gap: 7,
    },
    voiceItemCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 11,
      paddingVertical: 10,
      borderRadius: 16,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.038)' : 'rgba(25, 94, 71, 0.032)',
      borderWidth: 1,
      borderColor: 'transparent',
    },
    voiceLeftTouch: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    rowWaveMedallion: {
      width: 38,
      height: 38,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    voiceCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2.5,
    },
    voiceTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minWidth: 0,
      flexWrap: 'nowrap',
    },
    voiceTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    inUsePill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 6.5,
      paddingVertical: 1.5,
      borderRadius: radius.pill,
      flexShrink: 0,
    },
    inUseText: {
      fontSize: 10,
      fontWeight: '700',
    },
    voiceDesc: {
      fontSize: 11.5,
      color: palette.muted,
      lineHeight: 16,
    },
    inlinePlayBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      minHeight: 32,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#FFFFFF',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(25, 94, 71, 0.12)',
      flexShrink: 0,
    },
    inlinePlayText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: accent,
    },

    // 通话与朗读页
    prefsStack: {
      gap: 12,
    },
    prefsSwitchCard: {
      paddingVertical: 4,
      gap: 0,
    },
    hairlineDivider: {
      height: 1,
      backgroundColor: dividerColor,
    },
    rateCurrentBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2.5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.08)',
    },
    rateCurrentText: {
      fontFamily: MONO_FONT,
      fontSize: 11.5,
      fontWeight: '700',
      color: accent,
    },
    rateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    ratePill: {
      flex: 1,
      minHeight: 46,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(25, 94, 71, 0.08)',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(25, 94, 71, 0.045)',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 6,
      gap: 2,
    },
    rateText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
      fontVariant: ['tabular-nums'],
    },
    rateSub: {
      fontSize: 11,
      fontWeight: '600',
      color: palette.muted,
    },
    offlineToggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minHeight: 54,
      paddingVertical: 11,
    },
    offlineIconMedallion: {
      width: 32,
      height: 32,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.08)',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    devicesWrap: {
      paddingBottom: 12,
      gap: 6,
    },
    localVoiceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      minHeight: 42,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(25, 94, 71, 0.035)',
    },
    localVoiceRowActive: {
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.09)',
    },
    localVoiceText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    offlinePreviewBtn: {
      minHeight: 40,
      flexDirection: 'row',
      gap: 6,
      justifyContent: 'center',
      alignItems: 'center',
      marginTop: 4,
      borderRadius: 13,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.08)',
    },
    offlinePreviewText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: accent,
    },
    footerNote: {
      fontSize: 11.5,
      lineHeight: 17.5,
      color: palette.subtle,
      paddingHorizontal: 6,
      textAlign: 'center',
    },
  });
}
