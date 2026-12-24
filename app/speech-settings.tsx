import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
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
import { ScreenShell } from '../src/components/ScreenShell';
import { useAppTheme } from '../src/components/useAppTheme';
import { GeminiSetupSheet } from '../src/components/GeminiSetupSheet';
import { OpenAISetupSheet } from '../src/components/OpenAISetupSheet';
import { VoiceCatalogSheet } from '../src/components/VoiceCatalogSheet';
import { resolveTouchHitSlop } from '../src/theme/tokens';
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
const GREEN = '#10614C';
const GREEN_SOFT = '#E5F2EC';
const DAWN = '#C25624';
const DAWN_SOFT = '#FDEEE4';
const INK = '#19352D';
const MUTED = '#64746D';
const MONO_FONT =
  Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

function VoiceMark({ voice, active = false }: { voice: string; active?: boolean }) {
  const { palette, isDark } = useAppTheme();
  const [, , bg, ink, bars] = getVoicePaletteEntry(voice);
  return (
    <View
      style={[
        s.mark,
        {
          backgroundColor: active
            ? palette.pine
            : isDark
              ? 'rgba(62, 207, 158, 0.14)'
              : bg,
          borderWidth: isDark && !active ? 1 : 0,
          borderColor: 'rgba(62, 207, 158, 0.22)',
        },
      ]}
    >
      {bars.map((h, i) => (
        <View
          key={i}
          style={{
            height: Math.max(6, Math.round(h * 0.72)),
            width: 2.5,
            backgroundColor: active
              ? isDark
                ? '#081611'
                : '#FFFFFF'
              : isDark
                ? palette.pine
                : ink,
            borderRadius: 3,
          }}
        />
      ))}
    </View>
  );
}

function SettingRow({
  title,
  detail,
  value,
  onChange,
}: {
  title: string;
  detail: string;
  value: boolean;
  onChange(v: boolean): void;
}) {
  const { palette, isDark } = useAppTheme();
  return (
    <View style={[s.row, s.settingRow]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换${title}`}
        onPress={() => onChange(!value)}
        style={s.copy}
      >
        <Text style={[s.rowTitle, { color: palette.ink }]}>{title}</Text>
        <Text style={[s.rowDesc, { color: palette.muted }]} numberOfLines={1}>
          {detail}
        </Text>
      </Pressable>
      <Switch
        accessibilityLabel={title}
        value={value}
        trackColor={{ false: isDark ? '#33413C' : '#CFD8D4', true: palette.pine }}
        thumbColor="#FFFFFF"
        onValueChange={onChange}
      />
    </View>
  );
}

export default function SpeechSettingsScreen() {
  const router = useRouter();
  const { palette, isDark } = useAppTheme();
  const compact = useWindowDimensions().width < 360;
  const prefs = useAppStore((st) => st.voicePreferences);
  const save = useAppStore((st) => st.saveVoicePreferences);
  const autoSpeak = useAppStore((st) => st.toggleVoiceAutoSpeak);
  const voiceEndpoint = useAppStore((st) => st.voiceEndpoint);
  const hasVoiceApiKey = useAppStore((st) => st.hasVoiceApiKey);
  const init = useAppStore((st) => st.initialized);
  const usesOpenAI = voiceEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID;
  const channel = prefs.channel ?? 'auto';
  const ready = Boolean(voiceEndpoint && hasVoiceApiKey && (!usesOpenAI || (
    (Platform.OS === 'web' || Platform.OS === 'android') &&
    (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT) &&
    !openAIRealtimeEndpointIssue(voiceEndpoint)
  )));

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

  const openAIVoiceOption = getOpenAIRealtimeVoiceOption(openAIVoiceId);
  const [selectedKind, , selectedTint] = usesOpenAI
    ? [`OpenAI · ${openAIVoiceOption.tone}`, '', '#F4E7D5']
    : getVoicePaletteEntry(activeVoiceId);
  const isFeaturedVoice = (FEATURED_LIVE_VOICES as readonly string[]).includes(
    activeVoiceId
  );
  const isClassicVoice = (GEMINI_LIVE_VOICE_NAMES as readonly string[]).includes(
    activeVoiceId
  );

  const sampleForVoice = useCallback((voiceId: string) => {
    return getVoiceSampleText(
      voiceId,
      GEMINI_LIVE_VOICE_OPTIONS.find((v) => v.id === voiceId)?.previewText ??
        LIVE_PREVIEW_FALLBACK_SAMPLE
    );
  }, []);

  const activeSampleText = usesOpenAI ? OPENAI_PREVIEW_SAMPLE : sampleForVoice(activeVoiceId);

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
    if (previewTargetId === voiceId && previewStage !== 'idle' && previewStage !== 'offline') {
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
  const heroPreviewLabel = !ready
    ? '连接后试听'
    : previewTargetId === activeVoiceId
      ? previewStage === 'connecting'
        ? '连线中'
        : previewStage === 'generating'
          ? '生成中'
          : previewStage === 'playing'
            ? '停止'
            : '试听'
      : '试听';

  const heroColors: [string, string, string] = isDark
    ? ['#112520', '#14232A', '#1A222D']
    : ['#E4F3E9', '#FFF2DA', selectedTint];
  const cardGlassStyle: object = {
    backgroundColor: palette.surfaceTranslucent,
    borderColor: palette.specularRim,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(20px) saturate(145%)',
          WebkitBackdropFilter: 'blur(20px) saturate(145%)',
          boxShadow: isDark
            ? '0 10px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
            : '0 6px 20px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
        }
      : {}),
  };
  const onPineInk = isDark ? '#081611' : '#FFFFFF';
  const warmAccentInk = isDark ? palette.warm : '#B54A18';
  const rowSelectedBg = isDark ? 'rgba(76, 224, 168, 0.12)' : '#F3FAF6';

  return (
    <ScreenShell maxWidthVariant="reading" style={{ backgroundColor: palette.canvas }}>
      <View style={s.page}>
        {/* 紧凑顶栏 */}
        <View style={s.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回上一页"
            hitSlop={resolveTouchHitSlop(40)}
            style={({ pressed }) => [
              s.backBtn,
              {
                backgroundColor: palette.surfaceTranslucent,
                borderColor: palette.specularRim,
              },
              pressed && s.pressed,
            ]}
            onPress={() =>
              router.canGoBack()
                ? router.back()
                : router.replace('/settings?section=voice' as Href)
            }
          >
            <BackIcon size={17} color={palette.pine} />
          </Pressable>
          <Text accessibilityRole="header" style={[s.pageTitle, { color: palette.ink }]}>
            声音与朗读
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ready ? '查看语音模型设置' : '连接实时语音'}
            hitSlop={resolveTouchHitSlop(36)}
            onPress={openVoiceSetup}
            style={({ pressed }) => [
              s.statusPill,
              ready
                ? {
                    backgroundColor: palette.pineSoft,
                    borderColor: isDark ? palette.pineBorder : 'rgba(16, 97, 76, 0.16)',
                  }
                : {
                    backgroundColor: isDark ? 'rgba(255, 138, 76, 0.15)' : '#FDF5E7',
                    borderColor: isDark ? palette.warmBorder : 'rgba(181, 131, 58, 0.24)',
                  },
              pressed && s.pressed,
            ]}
          >
            <View style={[s.statusDot, { backgroundColor: ready ? palette.pine : isDark ? palette.warm : '#C27D22' }]} />
            <Text style={[s.statusText, { color: ready ? palette.pine : isDark ? '#FFB878' : '#7C4B0C' }]}>
              {ready ? '已就绪' : '待连接'}
            </Text>
          </Pressable>
        </View>

        {/* 紧凑当前音色头卡 */}
        <LinearGradient
          colors={heroColors}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            s.hero,
            {
              borderColor: palette.specularRim,
              ...(Platform.OS === 'web'
                ? ({
                    boxShadow: isDark
                      ? '0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
                      : '0 10px 28px rgba(16, 97, 76, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
                  } as object)
                : {}),
            },
          ]}
        >
          <View style={s.heroTopRow}>
            <View style={s.heroCopy}>
              <View style={s.heroBadgeRow}>
                <Text style={[s.heroMeta, { color: palette.pine }]}>
                  当前音色 · {selectedKind}
                </Text>
                {!usesOpenAI && !isFeaturedVoice ? (
                  <View
                    style={[
                      s.sourceChip,
                      {
                        backgroundColor: palette.warmSoft,
                        borderColor: isDark ? palette.warmBorder : 'rgba(181, 74, 24, 0.18)',
                      },
                    ]}
                  >
                    <Text style={[s.sourceChipText, { color: warmAccentInk }]}>
                      {isClassicVoice ? '经典音色' : '在线库'}
                    </Text>
                  </View>
                ) : null}
                <View
                  style={[
                    s.modelChip,
                    { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.72)' },
                  ]}
                >
                  <Text style={[s.modelChipText, { color: palette.muted }]} numberOfLines={1}>
                    {activeLiveModel}
                  </Text>
                </View>
              </View>
              <Text
                adjustsFontSizeToFit
                numberOfLines={1}
                style={[s.heroName, { color: palette.ink }, compact && { fontSize: 20 }]}
              >
                {activeVoiceLabel}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={heroPreviewLabel}
              hitSlop={resolveTouchHitSlop(40)}
              onPress={() => previewOnlineVoice(activeVoiceId)}
              style={({ pressed }) => [
                s.heroPlayBtn,
                { backgroundColor: palette.pine },
                pressed && s.pressed,
              ]}
            >
              {isHeroLoading ? (
                <ActivityIndicator size={14} color={onPineInk} />
              ) : (
                <Svg width={13} height={13} viewBox="0 0 20 20">
                  {isHeroBusy ? (
                    <Rect x={4} y={4} width={12} height={12} rx={3} fill={onPineInk} />
                  ) : (
                    <Path
                      d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z"
                      fill={onPineInk}
                    />
                  )}
                </Svg>
              )}
              <Text style={[s.heroPlayLabel, { color: onPineInk }]}>{heroPreviewLabel}</Text>
            </Pressable>
          </View>

          <Text style={[s.heroSample, { color: palette.muted }]} numberOfLines={2}>
            “{activeSampleText}”
          </Text>
        </LinearGradient>

        {error ? (
          <View
            style={[
              s.errorBanner,
              isDark && {
                backgroundColor: 'rgba(229, 107, 85, 0.14)',
                borderColor: 'rgba(229, 107, 85, 0.34)',
              },
            ]}
          >
            <Text accessibilityLiveRegion="polite" style={[s.errorText, isDark && { color: '#F5A598' }]}>
              {error}
            </Text>
          </View>
        ) : null}

        {usesOpenAI ? (
          <View style={[s.card, cardGlassStyle]}>
            <View style={[s.cardHeader, { borderBottomColor: palette.hairline }]}>
              <View style={s.cardHeaderLeft}>
                <Text style={[s.sectionTitle, { color: palette.ink }]}>OpenAI 官方音色（共 {OPENAI_REALTIME_VOICE_OPTIONS.length} 款）</Text>
                <Text style={[s.sectionHint, { color: palette.subtle }]}>点击切换 · 新通话自动生效 · 右侧可直接试听</Text>
              </View>
            </View>
            {OPENAI_REALTIME_VOICE_OPTIONS.map(({ id, label, tone, desc }, index) => {
              const selected = openAIVoiceId === id;
              const previewing = previewTargetId === id && previewStage !== 'idle';
              return (
                <View
                  key={id}
                  style={[
                    s.voiceRow,
                    index > 0 && [s.divider, { borderTopColor: palette.hairline }],
                    selected && { backgroundColor: rowSelectedBg },
                  ]}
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
                    style={s.voiceLeftTouch}
                  >
                    <View
                      style={[
                        s.check,
                        {
                          backgroundColor: isDark ? 'transparent' : '#FFFFFF',
                          borderColor: palette.hairline,
                        },
                        selected && { backgroundColor: palette.pine, borderColor: palette.pine },
                      ]}
                    >
                      {selected && <CheckIcon size={12} color={onPineInk} strokeWidth={2.5} />}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <Text
                          style={[s.rowTitle, { color: palette.ink, flexShrink: 1 }, selected && { color: palette.pine }]}
                          numberOfLines={1}
                        >
                          {label}
                        </Text>
                        <Text style={[s.sectionHint, { color: palette.subtle, flexShrink: 0 }]} numberOfLines={1}>
                          {tone}
                        </Text>
                      </View>
                      <Text style={[s.sectionHint, { color: palette.muted }]} numberOfLines={1}>{desc}</Text>
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={previewing ? `停止试听 ${label}` : `试听 ${label}`}
                    hitSlop={resolveTouchHitSlop(36)}
                    onPress={() => previewOnlineVoice(id)}
                    style={({ pressed }) => [
                      s.inlinePlayBtn,
                      {
                        backgroundColor: palette.pineSoft,
                        borderColor: isDark ? palette.pineBorder : 'rgba(16, 97, 76, 0.16)',
                      },
                      previewing && { backgroundColor: palette.pine, borderColor: palette.pine },
                      pressed && s.pressed,
                    ]}
                  >
                    {previewing && previewStage !== 'playing' && <ActivityIndicator size={11} color={onPineInk} />}
                    <Text
                      style={[
                        s.inlinePlayText,
                        { color: palette.pine },
                        previewing && { color: onPineInk },
                      ]}
                    >
                      {previewing ? '停止' : '试听'}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* 一体化选声卡：精选 5 个常用人声（每行直接可试听）+ 官方在线音色库入口 */}
        {!usesOpenAI ? <View style={[s.card, cardGlassStyle]}>
          <View style={[s.cardHeader, { borderBottomColor: palette.hairline }]}>
            <View style={s.cardHeaderLeft}>
              <Text style={[s.sectionTitle, { color: palette.ink }]}>精选人声</Text>
              <Text style={[s.sectionHint, { color: palette.subtle }]}>点击切换 · 右侧可直接试听</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开官方在线音色库"
              hitSlop={resolveTouchHitSlop(36)}
              onPress={() => {
                stopPreview();
                if (!ready) {
                  setShowSetup(true);
                  return;
                }
                setShowCatalog(true);
              }}
              style={({ pressed }) => [
                s.catalogChip,
                {
                  backgroundColor: palette.warmSoft,
                  borderColor: isDark ? palette.warmBorder : 'rgba(181, 74, 24, 0.20)',
                },
                pressed && s.pressed,
              ]}
            >
              <SparkIcon size={12} color={warmAccentInk} />
              <Text style={[s.catalogChipText, { color: warmAccentInk }]}>在线音色库</Text>
              <ChevronIcon size={12} color={warmAccentInk} />
            </Pressable>
          </View>

          {featuredVoiceOrder.map((id, idx) => {
            const selected = activeVoiceId === id;
            const [tone, caption] = getVoicePaletteEntry(id);
            const gender = featuredVoiceGender[id];
            const isRowLoading =
              previewTargetId === id &&
              (previewStage === 'connecting' || previewStage === 'generating');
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
                  s.voiceRow,
                  idx > 0 && [s.divider, { borderTopColor: palette.hairline }],
                  selected && { backgroundColor: rowSelectedBg },
                ]}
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
                    s.voiceLeftTouch,
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <VoiceMark voice={id} active={isRowPreviewActive} />
                  <View style={s.copy}>
                    <View style={s.voiceTitleRow}>
                      <Text
                        style={[s.rowTitle, { color: palette.ink }, selected && { color: palette.pine }]}
                        numberOfLines={1}
                      >
                        {id} · {tone}
                      </Text>
                      <View
                        style={[
                          s.genderPill,
                          { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#F1EEE8' },
                        ]}
                      >
                        <Text style={[s.genderPillText, { color: palette.muted }]}>{gender}</Text>
                      </View>
                    </View>
                    <Text style={[s.rowDesc, { color: palette.muted }]} numberOfLines={1}>
                      {caption}
                    </Text>
                  </View>
                </Pressable>

                <View style={s.voiceRightActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`试听 ${id}`}
                    hitSlop={resolveTouchHitSlop(36)}
                    onPress={() => previewOnlineVoice(id)}
                    style={({ pressed }) => [
                      s.inlinePlayBtn,
                      {
                        backgroundColor: palette.pineSoft,
                        borderColor: isDark ? palette.pineBorder : 'rgba(16, 97, 76, 0.16)',
                      },
                      isRowPreviewActive && { backgroundColor: palette.pine, borderColor: palette.pine },
                      pressed && s.pressed,
                    ]}
                  >
                    {isRowLoading ? (
                      <ActivityIndicator size={11} color={onPineInk} />
                    ) : (
                      <Svg width={9} height={9} viewBox="0 0 20 20">
                        {isRowPlaying ? (
                          <Rect
                            x={4}
                            y={4}
                            width={12}
                            height={12}
                            rx={3}
                            fill={onPineInk}
                          />
                        ) : (
                          <Path
                            d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z"
                            fill={palette.pine}
                          />
                        )}
                      </Svg>
                    )}
                    <Text
                      style={[
                        s.inlinePlayText,
                        { color: palette.pine },
                        isRowPreviewActive && { color: onPineInk },
                      ]}
                    >
                      {rowBtnText}
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel={`选择 ${id}`}
                    accessibilityState={{ checked: selected }}
                    hitSlop={resolveTouchHitSlop(20)}
                    onPress={() =>
                      update({
                        geminiLiveVoiceId: id,
                        autoMatchRoleVoice: false,
                      })
                    }
                    style={[
                      s.check,
                      {
                        backgroundColor: isDark ? 'transparent' : '#FFFFFF',
                        borderColor: palette.hairlineStrong,
                      },
                      selected && {
                        backgroundColor: palette.pine,
                        borderColor: palette.pine,
                      },
                    ]}
                  >
                    {selected ? (
                      <CheckIcon size={12} color={onPineInk} strokeWidth={2.5} />
                    ) : null}
                  </Pressable>
                </View>
              </View>
            );
          })}

          {/* 底部轻量探索条 */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="探索更多官方在线音色"
            onPress={() => {
              stopPreview();
              if (!ready) {
                setShowSetup(true);
                return;
              }
              setShowCatalog(true);
            }}
            style={({ pressed }) => [
              s.catalogFooter,
              s.divider,
              { borderTopColor: palette.hairline },
              pressed && s.pressed,
            ]}
          >
            <View style={s.catalogFooterLeft}>
              <SparkIcon size={14} color={warmAccentInk} />
              <Text style={[s.catalogFooterText, { color: palette.pine }]} numberOfLines={1}>
                {customVoiceId && !isFeaturedVoice
                  ? `已选用在线库：${customVoiceId} · 点此继续挑选`
                  : '更多官方在线自然人声（按当前模型实时同步）'}
              </Text>
            </View>
            <ChevronIcon size={14} color={palette.pine} />
          </Pressable>
        </View> : null}

        {/* 通话偏好（紧凑开关卡） */}
        <View style={[s.card, cardGlassStyle]}>
          <View style={s.miniSectionHeader}>
            <Text style={[s.sectionTitle, { color: palette.ink }]}>通话偏好</Text>
          </View>
          <SettingRow
            title="播放对方的声音"
            detail="关闭后，通话中仅显示实时字幕"
            value={prefs.autoSpeakReplies !== false}
            onChange={() => void autoSpeak()}
          />
          <View style={[s.divider, { borderTopColor: palette.hairline }]} />
          <SettingRow
            title="保存通话原声"
            detail={
              prefs.saveCallAudio === false
                ? '新通话只存文字，不保留录音'
                : '本机按句保留，便于复盘回听'
            }
            value={prefs.saveCallAudio !== false}
            onChange={(saveCallAudio) => update({ saveCallAudio })}
          />
          <View style={[s.divider, { borderTopColor: palette.hairline }]} />
          <SettingRow
            title="跟随角色自动换声"
            detail="默认固定当前音色，开启后按场景匹配声线"
            value={prefs.autoMatchRoleVoice === true}
            onChange={(v) => update({ autoMatchRoleVoice: v })}
          />
        </View>

        {/* 朗读与离线（紧凑卡） */}
        <View style={[s.card, cardGlassStyle]}>
          <View style={s.rateBlock}>
            <View style={s.rateHeader}>
              <Text style={[s.sectionTitle, { color: palette.ink }]}>朗读语速</Text>
              <Text style={[s.rateCurrent, { color: palette.pine }]}>{rate.toFixed(2).replace(/\.?0+$/, '')}×</Text>
            </View>
            <View style={s.rateRow}>
              {TTS_RATE_OPTIONS.map((opt) => {
                const chosen = Math.abs(opt.value - rate) < 0.01;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen }}
                    hitSlop={resolveTouchHitSlop(40)}
                    onPress={() => update({ ttsRate: opt.value })}
                    style={[
                      s.ratePill,
                      { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : '#F3F5F0' },
                      chosen && { backgroundColor: palette.pine },
                    ]}
                  >
                    <Text style={[s.rateText, { color: palette.pine }, chosen && { color: onPineInk }]}>
                      {opt.value}×
                    </Text>
                    <Text
                      style={[
                        s.rateSub,
                        { color: palette.muted },
                        chosen && { color: isDark ? '#081611' : 'rgba(255, 255, 255, 0.90)' },
                      ]}
                    >
                      {opt.shortLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: offline }}
            onPress={browseLocal}
            style={[s.row, s.offlineToggle, s.divider, { borderTopColor: palette.hairline }]}
          >
            <LockIcon size={16} color={palette.pine} />
            <View style={s.copy}>
              <Text style={[s.rowTitle, { color: palette.ink }]}>本机离线朗读</Text>
              <Text style={[s.rowDesc, { color: palette.muted }]} numberOfLines={1}>
                仅使用设备端已安装的离线中文音色
              </Text>
            </View>
            <View
              style={{ transform: [{ rotate: offline ? '90deg' : '0deg' }] }}
            >
              <ChevronIcon size={15} color={palette.pine} />
            </View>
          </Pressable>

          {offline ? (
            <View style={s.devices}>
              {!voices ? (
                <ActivityIndicator color={palette.pine} style={{ paddingVertical: 8 }} />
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
                          s.row,
                          s.localRow,
                          chosen && { backgroundColor: palette.pineSoft },
                        ]}
                      >
                        <Text style={[s.localText, { color: palette.pine, flexShrink: 1 }]}>
                          {name}
                        </Text>
                        {chosen ? <CheckIcon size={15} color={palette.pine} /> : null}
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={resolveTouchHitSlop(40)}
                    style={[s.offlinePreviewBtn, { backgroundColor: palette.pineSoft }]}
                    onPress={previewOfflineVoice}
                  >
                    <SoundWaveIcon size={16} color={palette.pine} />
                    <Text style={[s.offlinePreviewText, { color: palette.pine }]}>
                      {previewStage === 'offline' ? '停止试听' : '试听本机音色'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : null}
        </View>

        <Text style={[s.footerNote, { color: palette.subtle }]}>
          {usesOpenAI
            ? '在线试听使用当前 OpenAI 语音服务生成，已听音色本会话缓存秒播，仅消耗少量 API 额度。'
            : '在线试听直接使用当前实时语音模型生成，已听音色本会话缓存秒播，仅消耗少量 API 额度。'}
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
  );
}

const s = StyleSheet.create({
  page: {
    gap: 12,
    paddingBottom: 32,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    justifyContent: 'space-between',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 4,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(25, 53, 45, 0.08)',
  },
  pageTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: INK,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
    color: GREEN,
  },
  hero: {
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: 'rgba(16, 97, 76, 0.09)',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  heroMeta: {
    fontSize: 12,
    fontWeight: '700',
    color: GREEN,
  },
  sourceChip: {
    backgroundColor: 'rgba(194, 86, 36, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(181, 74, 24, 0.18)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  sourceChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: DAWN,
  },
  modelChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    maxWidth: 168,
  },
  modelChipText: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '600',
    color: '#435850',
  },
  heroName: {
    fontSize: 24,
    fontWeight: '800',
    color: INK,
    letterSpacing: -0.4,
  },
  heroPlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: GREEN,
    minHeight: 40,
    paddingHorizontal: 16,
  },
  heroPlayLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  heroSample: {
    fontSize: 13,
    lineHeight: 20,
    color: '#3A4C44',
  },
  errorBanner: {
    backgroundColor: '#FFF4F0',
    borderWidth: 1,
    borderColor: 'rgba(149, 57, 22, 0.18)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    fontSize: 12.5,
    color: '#953916',
    lineHeight: 18,
  },
  card: {
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#EAECE5',
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 12,
    paddingBottom: 9,
    borderBottomWidth: 1,
    borderBottomColor: '#F0F3EF',
  },
  cardHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 7,
    flexWrap: 'wrap',
  },
  miniSectionHeader: {
    paddingTop: 11,
    paddingBottom: 4,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: INK,
  },
  sectionHint: {
    fontSize: 12,
    color: '#7E8D86',
  },
  catalogChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    backgroundColor: DAWN_SOFT,
    borderWidth: 1,
    borderColor: 'rgba(181, 74, 24, 0.20)',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  catalogChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: DAWN,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingVertical: 10,
    marginHorizontal: -8,
    paddingHorizontal: 8,
    borderRadius: 14,
  },
  voiceLeftTouch: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  voiceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  genderPill: {
    backgroundColor: '#F1EEE8',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    flexShrink: 0,
  },
  genderPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#5C6A63',
  },
  voiceRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  inlinePlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: GREEN_SOFT,
    borderWidth: 1,
    borderColor: 'rgba(16, 97, 76, 0.14)',
  },
  inlinePlayText: {
    fontSize: 12,
    fontWeight: '700',
    color: GREEN,
  },
  catalogFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 44,
    paddingVertical: 11,
  },
  catalogFooterLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  catalogFooterText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: GREEN,
  },
  mark: {
    width: 34,
    height: 34,
    borderRadius: 11,
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 2,
    alignItems: 'center',
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    fontSize: 13.5,
    color: '#223630',
    fontWeight: '700',
    flexShrink: 1,
  },
  rowDesc: {
    fontSize: 12,
    color: MUTED,
    lineHeight: 17,
  },
  chosen: {
    color: GREEN,
  },
  check: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#C5D3CB',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  settingRow: {
    minHeight: 48,
    paddingVertical: 11,
  },
  divider: {
    borderTopColor: '#EFF2EE',
    borderTopWidth: 1,
  },
  rateBlock: {
    paddingVertical: 11,
    gap: 9,
  },
  rateHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rateCurrent: {
    fontFamily: MONO_FONT,
    fontSize: 12,
    fontWeight: '700',
    color: GREEN,
  },
  rateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ratePill: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#F3F5F0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    gap: 2,
  },
  rateText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: GREEN,
  },
  rateSub: {
    fontSize: 12,
    color: MUTED,
    fontWeight: '600',
  },
  offlineToggle: {
    minHeight: 48,
    paddingVertical: 12,
  },
  devices: {
    paddingBottom: 12,
    gap: 6,
  },
  localRow: {
    paddingHorizontal: 12,
    minHeight: 44,
    borderRadius: 12,
  },
  localText: {
    fontSize: 13,
    fontWeight: '700',
    color: GREEN,
  },
  offlinePreviewBtn: {
    minHeight: 44,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 4,
    borderRadius: 12,
    backgroundColor: GREEN_SOFT,
  },
  offlinePreviewText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: GREEN,
  },
  footerNote: {
    fontSize: 12,
    lineHeight: 18,
    color: '#7B8A83',
    paddingHorizontal: 8,
  },
  pressed: {
    opacity: 0.72,
  },
});
