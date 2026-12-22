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
import { GeminiSetupSheet } from '../src/components/GeminiSetupSheet';
import { OpenAISetupSheet } from '../src/components/OpenAISetupSheet';
import { VoiceCatalogSheet } from '../src/components/VoiceCatalogSheet';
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
  const [, , bg, ink, bars] = getVoicePaletteEntry(voice);
  return (
    <View style={[s.mark, { backgroundColor: active ? GREEN : bg }]}>
      {bars.map((h, i) => (
        <View
          key={i}
          style={{
            height: Math.max(6, Math.round(h * 0.72)),
            width: 2.5,
            backgroundColor: active ? '#FFFFFF' : ink,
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
  return (
    <View style={[s.row, s.settingRow]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换${title}`}
        onPress={() => onChange(!value)}
        style={s.copy}
      >
        <Text style={s.rowTitle}>{title}</Text>
        <Text style={s.rowDesc} numberOfLines={1}>
          {detail}
        </Text>
      </Pressable>
      <Switch
        accessibilityLabel={title}
        value={value}
        trackColor={{ false: '#CFD8D4', true: GREEN }}
        thumbColor="#FFFFFF"
        onValueChange={onChange}
      />
    </View>
  );
}

export default function SpeechSettingsScreen() {
  const router = useRouter();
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

  return (
    <ScreenShell maxWidthVariant="reading" style={{ backgroundColor: '#FAF9F5' }}>
      <View style={s.page}>
        {/* 紧凑顶栏 */}
        <View style={s.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="返回上一页"
            style={s.backBtn}
            onPress={() =>
              router.canGoBack()
                ? router.back()
                : router.replace('/settings?section=voice' as Href)
            }
          >
            <BackIcon size={17} color={GREEN} />
          </Pressable>
          <Text accessibilityRole="header" style={s.pageTitle}>
            声音与朗读
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={ready ? '查看语音模型设置' : '连接实时语音'}
            onPress={openVoiceSetup}
            style={({ pressed }) => [
              s.statusPill,
              ready ? s.statusPillReady : s.statusPillIdle,
              pressed && s.pressed,
            ]}
          >
            <View style={[s.statusDot, { backgroundColor: ready ? GREEN : '#B5833A' }]} />
            <Text style={[s.statusText, !ready && { color: '#8A5B1A' }]}>
              {ready ? '已就绪' : '待连接'}
            </Text>
          </Pressable>
        </View>

        {/* 紧凑当前音色头卡 */}
        <LinearGradient
          colors={['#E4F3E9', '#FFF2DA', selectedTint]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={s.hero}
        >
          <View style={s.heroTopRow}>
            <View style={s.heroCopy}>
              <View style={s.heroBadgeRow}>
                <Text style={s.heroMeta}>
                  当前音色 · {selectedKind}
                </Text>
                {!usesOpenAI && !isFeaturedVoice ? (
                  <View style={s.sourceChip}>
                    <Text style={s.sourceChipText}>
                      {isClassicVoice ? '经典音色' : '在线库'}
                    </Text>
                  </View>
                ) : null}
                <View style={s.modelChip}>
                  <Text style={s.modelChipText} numberOfLines={1}>
                    {activeLiveModel}
                  </Text>
                </View>
              </View>
              <Text
                adjustsFontSizeToFit
                numberOfLines={1}
                style={[s.heroName, compact && { fontSize: 20 }]}
              >
                {activeVoiceLabel}
              </Text>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={heroPreviewLabel}
              onPress={() => previewOnlineVoice(activeVoiceId)}
              style={({ pressed }) => [s.heroPlayBtn, pressed && s.pressed]}
            >
              {isHeroLoading ? (
                <ActivityIndicator size={14} color="#FFFFFF" />
              ) : (
                <Svg width={13} height={13} viewBox="0 0 20 20">
                  {isHeroBusy ? (
                    <Rect x={4} y={4} width={12} height={12} rx={3} fill="#FFFFFF" />
                  ) : (
                    <Path
                      d="M5 3Q5 1 7 2L17 9Q18 10 17 11L7 18Q5 19 5 17Z"
                      fill="#FFFFFF"
                    />
                  )}
                </Svg>
              )}
              <Text style={s.heroPlayLabel}>{heroPreviewLabel}</Text>
            </Pressable>
          </View>

          <Text style={s.heroSample} numberOfLines={2}>
            “{activeSampleText}”
          </Text>
        </LinearGradient>

        {error ? (
          <View style={s.errorBanner}>
            <Text accessibilityLiveRegion="polite" style={s.errorText}>
              {error}
            </Text>
          </View>
        ) : null}

        {usesOpenAI ? (
          <View style={s.card}>
            <View style={s.cardHeader}>
              <View style={s.cardHeaderLeft}>
                <Text style={s.sectionTitle}>OpenAI 官方音色（共 {OPENAI_REALTIME_VOICE_OPTIONS.length} 款）</Text>
                <Text style={s.sectionHint}>点击切换 · 新通话自动生效 · 右侧可直接试听</Text>
              </View>
            </View>
            {OPENAI_REALTIME_VOICE_OPTIONS.map(({ id, label, tone, desc }, index) => {
              const selected = openAIVoiceId === id;
              const previewing = previewTargetId === id && previewStage !== 'idle';
              return (
                <View key={id} style={[s.voiceRow, index > 0 && s.divider, selected && s.voiceRowSelected]}>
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
                    <View style={[s.check, selected && { backgroundColor: GREEN, borderColor: GREEN }]}>
                      {selected && <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.5} />}
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={[s.rowTitle, selected && s.chosen]}>{label}</Text>
                        <Text style={s.sectionHint}>{tone}</Text>
                      </View>
                      <Text style={s.sectionHint} numberOfLines={1}>{desc}</Text>
                    </View>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={previewing ? `停止试听 ${label}` : `试听 ${label}`}
                    onPress={() => previewOnlineVoice(id)}
                    style={({ pressed }) => [s.inlinePlayBtn, previewing && s.inlinePlayBtnActive, pressed && s.pressed]}
                  >
                    {previewing && previewStage !== 'playing' && <ActivityIndicator size={11} color="#FFFFFF" />}
                    <Text style={[s.inlinePlayText, previewing && s.inlinePlayTextActive]}>
                      {previewing ? '停止' : '试听'}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        {/* 一体化选声卡：精选 5 个常用人声（每行直接可试听）+ 官方在线音色库入口 */}
        {!usesOpenAI ? <View style={s.card}>
          <View style={s.cardHeader}>
            <View style={s.cardHeaderLeft}>
              <Text style={s.sectionTitle}>精选人声</Text>
              <Text style={s.sectionHint}>点击切换 · 右侧可直接试听</Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开官方在线音色库"
              onPress={() => {
                stopPreview();
                if (!ready) {
                  setShowSetup(true);
                  return;
                }
                setShowCatalog(true);
              }}
              style={({ pressed }) => [s.catalogChip, pressed && s.pressed]}
            >
              <SparkIcon size={12} color={DAWN} />
              <Text style={s.catalogChipText}>在线音色库</Text>
              <ChevronIcon size={12} color={DAWN} />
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
                  idx > 0 && s.divider,
                  selected && s.voiceRowSelected,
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
                        style={[s.rowTitle, selected && s.chosen]}
                        numberOfLines={1}
                      >
                        {id} · {tone}
                      </Text>
                      <View style={s.genderPill}>
                        <Text style={s.genderPillText}>{gender}</Text>
                      </View>
                    </View>
                    <Text style={s.rowDesc} numberOfLines={1}>
                      {caption}
                    </Text>
                  </View>
                </Pressable>

                <View style={s.voiceRightActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`试听 ${id}`}
                    onPress={() => previewOnlineVoice(id)}
                    style={({ pressed }) => [
                      s.inlinePlayBtn,
                      isRowPreviewActive && s.inlinePlayBtnActive,
                      pressed && s.pressed,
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
                            fill={GREEN}
                          />
                        )}
                      </Svg>
                    )}
                    <Text
                      style={[
                        s.inlinePlayText,
                        isRowPreviewActive && s.inlinePlayTextActive,
                      ]}
                    >
                      {rowBtnText}
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel={`选择 ${id}`}
                    accessibilityState={{ checked: selected }}
                    hitSlop={6}
                    onPress={() =>
                      update({
                        geminiLiveVoiceId: id,
                        autoMatchRoleVoice: false,
                      })
                    }
                    style={[
                      s.check,
                      selected && {
                        backgroundColor: GREEN,
                        borderColor: GREEN,
                      },
                    ]}
                  >
                    {selected ? (
                      <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.5} />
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
            style={({ pressed }) => [s.catalogFooter, s.divider, pressed && s.pressed]}
          >
            <View style={s.catalogFooterLeft}>
              <SparkIcon size={14} color={DAWN} />
              <Text style={s.catalogFooterText} numberOfLines={1}>
                {customVoiceId && !isFeaturedVoice
                  ? `已选用在线库：${customVoiceId} · 点此继续挑选`
                  : '更多官方在线自然人声（按当前模型实时同步）'}
              </Text>
            </View>
            <ChevronIcon size={14} color={GREEN} />
          </Pressable>
        </View> : null}

        {/* 通话偏好（紧凑开关卡） */}
        <View style={s.card}>
          <View style={s.miniSectionHeader}>
            <Text style={s.sectionTitle}>通话偏好</Text>
          </View>
          <SettingRow
            title="播放对方的声音"
            detail="关闭后，通话中仅显示实时字幕"
            value={prefs.autoSpeakReplies !== false}
            onChange={() => void autoSpeak()}
          />
          <View style={s.divider} />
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
          <View style={s.divider} />
          <SettingRow
            title="跟随角色自动换声"
            detail="默认固定当前音色，开启后按场景匹配声线"
            value={prefs.autoMatchRoleVoice === true}
            onChange={(v) => update({ autoMatchRoleVoice: v })}
          />
        </View>

        {/* 朗读与离线（紧凑卡） */}
        <View style={s.card}>
          <View style={s.rateBlock}>
            <View style={s.rateHeader}>
              <Text style={s.sectionTitle}>朗读语速</Text>
              <Text style={s.rateCurrent}>{rate.toFixed(2).replace(/\.?0+$/, '')}×</Text>
            </View>
            <View style={s.rateRow}>
              {TTS_RATE_OPTIONS.map((opt) => {
                const chosen = Math.abs(opt.value - rate) < 0.01;
                return (
                  <Pressable
                    key={opt.value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: chosen }}
                    onPress={() => update({ ttsRate: opt.value })}
                    style={[s.ratePill, chosen && s.ratePillActive]}
                  >
                    <Text style={[s.rateText, chosen && s.rateTextActive]}>
                      {opt.value}×
                    </Text>
                    <Text style={[s.rateSub, chosen && s.rateSubActive]}>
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
            style={[s.row, s.offlineToggle, s.divider]}
          >
            <LockIcon size={16} color={GREEN} />
            <View style={s.copy}>
              <Text style={s.rowTitle}>本机离线朗读</Text>
              <Text style={s.rowDesc} numberOfLines={1}>
                仅使用设备端已安装的离线中文音色
              </Text>
            </View>
            <View
              style={{ transform: [{ rotate: offline ? '90deg' : '0deg' }] }}
            >
              <ChevronIcon size={15} color={GREEN} />
            </View>
          </Pressable>

          {offline ? (
            <View style={s.devices}>
              {!voices ? (
                <ActivityIndicator color={GREEN} style={{ paddingVertical: 8 }} />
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
                          chosen && { backgroundColor: '#E7F1EB' },
                        ]}
                      >
                        <Text style={[s.localText, { flexShrink: 1 }]}>
                          {name}
                        </Text>
                        {chosen ? <CheckIcon size={15} color={GREEN} /> : null}
                      </Pressable>
                    );
                  })}
                  <Pressable
                    accessibilityRole="button"
                    style={s.offlinePreviewBtn}
                    onPress={previewOfflineVoice}
                  >
                    <SoundWaveIcon size={16} color={GREEN} />
                    <Text style={s.offlinePreviewText}>
                      {previewStage === 'offline' ? '停止试听' : '试听本机音色'}
                    </Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : null}
        </View>

        <Text style={s.footerNote}>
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
    gap: 10,
    paddingBottom: 22,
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
    gap: 10,
    marginBottom: 2,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(25, 53, 45, 0.08)',
  },
  pageTitle: {
    fontSize: 17.5,
    fontWeight: '800',
    color: INK,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusPillReady: {
    backgroundColor: '#EDF7F2',
    borderColor: 'rgba(16, 97, 76, 0.16)',
  },
  statusPillIdle: {
    backgroundColor: '#FDF5E7',
    borderColor: 'rgba(181, 131, 58, 0.22)',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: GREEN,
  },
  hero: {
    borderRadius: 20,
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(16, 97, 76, 0.09)',
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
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
    paddingHorizontal: 6.5,
    paddingVertical: 1.5,
    borderRadius: 999,
  },
  sourceChipText: {
    fontSize: 10,
    fontWeight: '700',
    color: DAWN,
  },
  modelChip: {
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
    paddingHorizontal: 7,
    paddingVertical: 1.5,
    borderRadius: 999,
    maxWidth: 150,
  },
  modelChipText: {
    fontFamily: MONO_FONT,
    fontSize: 10,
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
    minHeight: 38,
    paddingHorizontal: 14,
  },
  heroPlayLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  heroSample: {
    fontSize: 13,
    lineHeight: 19,
    color: '#3A4C44',
  },
  errorBanner: {
    backgroundColor: '#FFF4F0',
    borderWidth: 1,
    borderColor: 'rgba(149, 57, 22, 0.18)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  errorText: {
    fontSize: 12.5,
    color: '#953916',
    lineHeight: 18,
  },
  card: {
    borderRadius: 19,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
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
    fontSize: 13.5,
    fontWeight: '800',
    color: INK,
  },
  sectionHint: {
    fontSize: 11,
    color: '#7E8D86',
  },
  catalogChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: DAWN_SOFT,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  catalogChipText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: DAWN,
  },
  voiceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 9,
    marginHorizontal: -6,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  voiceRowSelected: {
    backgroundColor: '#F3FAF6',
  },
  voiceLeftTouch: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  voiceTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  genderPill: {
    backgroundColor: '#F1EEE8',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 999,
  },
  genderPillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#5C6A63',
  },
  voiceRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inlinePlayBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: GREEN_SOFT,
    borderWidth: 1,
    borderColor: 'rgba(16, 97, 76, 0.14)',
  },
  inlinePlayBtnActive: {
    backgroundColor: GREEN,
    borderColor: GREEN,
  },
  inlinePlayText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: GREEN,
  },
  inlinePlayTextActive: {
    color: '#FFFFFF',
  },
  catalogFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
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
    fontSize: 14.5,
    color: '#223630',
    fontWeight: '700',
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
    minHeight: 38,
    borderRadius: 12,
    backgroundColor: '#F3F5F0',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    gap: 1,
  },
  ratePillActive: {
    backgroundColor: GREEN,
  },
  rateText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: GREEN,
  },
  rateTextActive: {
    color: '#FFFFFF',
  },
  rateSub: {
    fontSize: 10,
    color: MUTED,
    fontWeight: '600',
  },
  rateSubActive: {
    color: 'rgba(255, 255, 255, 0.85)',
  },
  offlineToggle: {
    paddingVertical: 11,
  },
  devices: {
    paddingBottom: 10,
    gap: 4,
  },
  localRow: {
    paddingHorizontal: 11,
    minHeight: 38,
    borderRadius: 11,
  },
  localText: {
    fontSize: 13,
    fontWeight: '700',
    color: GREEN,
  },
  offlinePreviewBtn: {
    minHeight: 38,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 2,
    borderRadius: 11,
    backgroundColor: GREEN_SOFT,
  },
  offlinePreviewText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: GREEN,
  },
  footerNote: {
    fontSize: 11.5,
    lineHeight: 17,
    color: '#7B8A83',
    paddingHorizontal: 6,
  },
  pressed: {
    opacity: 0.72,
  },
});
