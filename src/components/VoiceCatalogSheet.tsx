import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { getAppRuntime } from '../bootstrap';
import {
  fetchGeminiPrebuiltVoices,
  getVoiceEndpointCacheEpoch,
  playLiveVoicePreview,
  type GeminiPrebuiltVoiceItem,
} from '../infrastructure/voice/geminiVoices';
import {
  localizeVoiceItem,
  type LocalizedVoiceDisplay,
} from '../infrastructure/voice/voiceLocalization';
import { CheckIcon, RefreshIcon, SearchIcon } from './Icons';
import { VoiceWaveMedallion } from './LivingVoiceWaveIcon';
import { hexToRgbaSafe } from './livingVoiceWaveLogic';
import { SheetModal, useReduceMotion } from './ScreenShell';
import { resolveTouchHitSlop, type AppSurfacePalette } from '../theme/tokens';
import { useAppTheme } from './useAppTheme';

const MONO_FONT =
  Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

const PAGE_STEP = 40;
const DEFAULT_PREVIEW_SAMPLE = '你好呀，放轻松，咱们随便聊聊吧。';

const WAVE_PATTERNS: readonly (readonly number[])[] = [
  [8, 16, 11, 18, 9],
  [12, 8, 19, 13, 10],
  [9, 15, 19, 10, 7],
  [7, 14, 10, 17, 11],
];

// 会话内按当前模型轻量缓存，切换模型或点刷新时自动重新拉取
let cachedVoiceCatalogKey: string | null = null;
let cachedVoices: GeminiPrebuiltVoiceItem[] | null = null;

export function clearVoiceCatalogSessionCache() {
  cachedVoiceCatalogKey = null;
  cachedVoices = null;
}

export interface VoiceCatalogSheetProps {
  visible: boolean;
  onClose: () => void;
  currentVoiceId: string;
  activeModelName: string;
  onSelectVoice: (voiceId: string) => Promise<void> | void;
}

type EnrichedVoiceItem = {
  raw: GeminiPrebuiltVoiceItem;
  ui: LocalizedVoiceDisplay;
  waveBars: readonly number[];
};

function hashIndex(text: string, mod: number): number {
  let acc = 0;
  for (let i = 0; i < text.length; i += 1) {
    acc = (acc * 31 + text.charCodeAt(i)) >>> 0;
  }
  return acc % mod;
}

function resolveVoiceAvatarColors(
  item: GeminiPrebuiltVoiceItem,
  ui: LocalizedVoiceDisplay,
  isDark: boolean,
  isActive: boolean,
  palette: AppSurfacePalette,
): { bg: string; ink: string } {
  if (isActive) {
    return { bg: palette.primarySolid, ink: '#FFFFFF' };
  }
  if (!isDark) {
    return { bg: ui.avatarBg, ink: ui.avatarInk };
  }
  if (item.isExplicitChinese) {
    return item.gender === 'male'
      ? { bg: palette.pineSoft, ink: palette.pine }
      : { bg: palette.warmSoft, ink: palette.warm };
  }
  if (item.gender === 'female') {
    return { bg: palette.warmSoft, ink: '#FFA372' };
  }
  if (item.gender === 'male') {
    return { bg: 'rgba(90, 152, 255, 0.16)', ink: '#8CC0FF' };
  }
  return { bg: palette.pineSoft, ink: palette.pine };
}

export function VoiceCatalogSheet({
  visible,
  onClose,
  currentVoiceId,
  activeModelName,
  onSelectVoice,
}: VoiceCatalogSheetProps): React.JSX.Element | null {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [voices, setVoices] = useState<GeminiPrebuiltVoiceItem[]>(
    () => cachedVoices ?? []
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [langFilter, setLangFilter] = useState<'zh' | 'all'>('all');
  const [genderFilter, setGenderFilter] = useState<'all' | 'female' | 'male'>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);

  const [selectedId, setSelectedId] = useState(currentVoiceId.trim());
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<
    'idle' | 'connecting' | 'generating' | 'playing'
  >('idle');

  const fetchAbortRef = useRef<AbortController | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

  const stopPreview = useCallback(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    setPreviewingId(null);
    setPreviewState('idle');
  }, []);

  const loadCatalog = useCallback(
    async (force = false) => {
      const cacheKey = `${getVoiceEndpointCacheEpoch()}::${activeModelName.trim() || 'default'}`;
      if (
        !force &&
        cachedVoiceCatalogKey === cacheKey &&
        cachedVoices &&
        cachedVoices.length > 0
      ) {
        setVoices(cachedVoices);
        setErrorMessage(null);
        return;
      }
      fetchAbortRef.current?.abort();
      const abort = new AbortController();
      fetchAbortRef.current = abort;
      setLoading(true);
      setErrorMessage(null);
      try {
        const res = await fetchGeminiPrebuiltVoices(getAppRuntime(), {
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        if (!res.ok) {
          setVoices([]);
          setErrorMessage(res.message);
          return;
        }
        cachedVoiceCatalogKey = cacheKey;
        cachedVoices = res.voices;
        setVoices(res.voices);
        setVisibleCount(PAGE_STEP);
        setLangFilter('all');
      } catch (err) {
        if (abort.signal.aborted) return;
        setErrorMessage(
          err instanceof Error && err.message.trim()
            ? err.message
            : '无法获取官方音色库，请检查网络和密钥。'
        );
      } finally {
        if (fetchAbortRef.current === abort) {
          fetchAbortRef.current = null;
          setLoading(false);
        }
      }
    },
    [activeModelName]
  );

  useEffect(() => {
    if (!visible) {
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      stopPreview();
      return;
    }
    setSearchQuery('');
    setPreviewError(null);
    setVisibleCount(PAGE_STEP);
    setSelectedId(currentVoiceId.trim());
    void loadCatalog(false);
    return () => {
      fetchAbortRef.current?.abort();
      fetchAbortRef.current = null;
      stopPreview();
    };
  }, [visible, currentVoiceId, loadCatalog, stopPreview]);

  const enrichedVoices = useMemo<EnrichedVoiceItem[]>(
    () =>
      voices.map((raw) => ({
        raw,
        ui: localizeVoiceItem(raw),
        waveBars: WAVE_PATTERNS[hashIndex(raw.id, WAVE_PATTERNS.length)]!,
      })),
    [voices]
  );

  const counts = useMemo(() => {
    let explicitZhCount = 0;
    let femaleCount = 0;
    let maleCount = 0;
    for (const v of voices) {
      if (v.isExplicitChinese) explicitZhCount += 1;
      if (v.gender === 'female') femaleCount += 1;
      if (v.gender === 'male') maleCount += 1;
    }
    return { explicitZhCount, femaleCount, maleCount };
  }, [voices]);

  const filteredVoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedVoices.filter(({ raw, ui }) => {
      if (langFilter === 'zh' && counts.explicitZhCount > 0 && !raw.isExplicitChinese) {
        return false;
      }
      if (genderFilter !== 'all' && raw.gender !== genderFilter) {
        return false;
      }
      if (!q) return true;
      return ui.searchIndex.includes(q);
    });
  }, [enrichedVoices, langFilter, genderFilter, searchQuery, counts]);

  const visibleVoices = useMemo(
    () => filteredVoices.slice(0, visibleCount),
    [filteredVoices, visibleCount]
  );

  const selectedVoiceDisplay = useMemo(() => {
    const clean = selectedId.trim();
    return clean || null;
  }, [selectedId]);

  const handlePreviewVoice = async (voiceId: string) => {
    if (previewingId === voiceId && previewState !== 'idle') {
      stopPreview();
      return;
    }
    stopPreview();
    setPreviewError(null);
    const abort = new AbortController();
    previewAbortRef.current = abort;
    setPreviewingId(voiceId);
    setPreviewState('connecting');
    try {
      await playLiveVoicePreview(getAppRuntime(), {
        voiceName: voiceId,
        text: DEFAULT_PREVIEW_SAMPLE,
        modelKey: activeModelName,
        signal: abort.signal,
        onStage: (stage) => {
          if (!abort.signal.aborted && previewAbortRef.current === abort) {
            setPreviewState(stage);
          }
        },
      });
    } catch (err) {
      if (abort.signal.aborted) return;
      setPreviewError(
        err instanceof Error && err.message.trim()
          ? err.message
          : `音色 ${voiceId} 试听失败，请重试或换一个音色。`
      );
    } finally {
      if (previewAbortRef.current === abort) {
        previewAbortRef.current = null;
        setPreviewingId(null);
        setPreviewState('idle');
      }
    }
  };

  const handleConfirm = async () => {
    const target = selectedId.trim();
    if (!target || applying) return;
    stopPreview();
    setApplying(true);
    try {
      await onSelectVoice(target);
      onClose();
    } catch (err) {
      setPreviewError(
        err instanceof Error && err.message.trim()
          ? err.message
          : '保存音色失败，请重试。'
      );
    } finally {
      setApplying(false);
    }
  };

  if (!visible) return null;

  const isSameAsCurrent =
    Boolean(selectedId.trim()) && selectedId.trim() === currentVoiceId.trim();
  const canConfirm = Boolean(selectedId.trim()) && !applying && !isSameAsCurrent;
  const remaining = Math.max(0, filteredVoices.length - visibleVoices.length);
  const isAllFilter = langFilter === 'all' && genderFilter === 'all';

  const footer = (
    <View style={styles.footerWrap}>
      <View style={styles.footerMetaRow}>
        <Text style={styles.footerMetaLabel}>已选音色</Text>
        <Text style={styles.footerMetaValue} numberOfLines={1} ellipsizeMode="middle">
          {selectedVoiceDisplay || '请选择上方列表中的音色'}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={!canConfirm}
        onPress={() => void handleConfirm()}
        style={({ pressed }) => [
          styles.primaryBtn,
          !canConfirm && styles.btnDisabled,
          pressed && canConfirm && { opacity: 0.88 },
        ]}
      >
        <Text style={styles.primaryBtnText}>
          {applying
            ? '正在保存…'
            : isSameAsCurrent
              ? '当前已使用此音色'
              : '使用此音色通话'}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <SheetModal
      visible={visible}
      onClose={() => {
        if (applying) return;
        stopPreview();
        onClose();
      }}
      title="官方在线音色库"
      subtitle={`通过 ${activeModelName} 实时试听${
        voices.length > 0 ? ` · 共 ${voices.length} 个官方预置音色` : ''
      }`}
      footer={footer}
      maxHeightRatio={0.88}
      testID="voice-catalog-sheet"
    >
      <View style={styles.body}>
        {/* 搜索 + 刷新 */}
        <View style={styles.toolbarRow}>
          <View style={styles.searchBox}>
            <SearchIcon size={14} color={palette.subtle} />
            <TextInput
              value={searchQuery}
              onChangeText={(val) => {
                setSearchQuery(val);
                setVisibleCount(PAGE_STEP);
              }}
              placeholder="搜中文风格（如 温暖、粤语、顾问）或英文名…"
              placeholderTextColor={palette.subtle}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="搜索官方音色"
              style={styles.searchInput}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清空搜索"
                onPress={() => {
                  setSearchQuery('');
                  setVisibleCount(PAGE_STEP);
                }}
                hitSlop={resolveTouchHitSlop(28)}
                style={styles.clearBtn}
              >
                <Text style={styles.clearText}>✕</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="刷新音色库"
            disabled={loading}
            onPress={() => void loadCatalog(true)}
            style={({ pressed }) => [
              styles.refreshBtn,
              loading && styles.btnDisabled,
              pressed && { opacity: 0.78 },
            ]}
          >
            <RefreshIcon size={13} color={palette.pine} />
            <Text style={styles.refreshBtnText}>{loading ? '同步中' : '刷新'}</Text>
          </Pressable>
        </View>

        {/* 精简筛选胶囊 */}
        {voices.length > 0 ? (
          <View style={styles.filterGroup}>
            <Pressable
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(36)}
              onPress={() => {
                setLangFilter('all');
                setGenderFilter('all');
                setVisibleCount(PAGE_STEP);
              }}
              style={[styles.filterChip, isAllFilter && styles.filterChipActive]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  isAllFilter && styles.filterChipTextActive,
                ]}
              >
                全部 ({voices.length})
              </Text>
            </Pressable>

            {counts.explicitZhCount > 0 && counts.explicitZhCount < voices.length ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => {
                  setLangFilter((v) => (v === 'zh' ? 'all' : 'zh'));
                  setVisibleCount(PAGE_STEP);
                }}
                style={[
                  styles.filterChip,
                  langFilter === 'zh' && styles.filterChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    langFilter === 'zh' && styles.filterChipTextActive,
                  ]}
                >
                  母语中文 ({counts.explicitZhCount})
                </Text>
              </Pressable>
            ) : null}

            {counts.femaleCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => {
                  setGenderFilter((v) => (v === 'female' ? 'all' : 'female'));
                  setVisibleCount(PAGE_STEP);
                }}
                style={[
                  styles.filterChip,
                  genderFilter === 'female' && styles.filterChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    genderFilter === 'female' && styles.filterChipTextActive,
                  ]}
                >
                  女声 ({counts.femaleCount})
                </Text>
              </Pressable>
            ) : null}

            {counts.maleCount > 0 ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => {
                  setGenderFilter((v) => (v === 'male' ? 'all' : 'male'));
                  setVisibleCount(PAGE_STEP);
                }}
                style={[
                  styles.filterChip,
                  genderFilter === 'male' && styles.filterChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    genderFilter === 'male' && styles.filterChipTextActive,
                  ]}
                >
                  男声 ({counts.maleCount})
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <View style={styles.tipBar}>
          <Text style={styles.sampleHint}>
            全部音色均支持流畅说中文，听过的音色会自动缓存秒播 · 示范句：“{DEFAULT_PREVIEW_SAMPLE}”
          </Text>
        </View>

        {previewError ? (
          <View style={styles.previewErrorBanner}>
            <Text style={styles.previewErrorText}>{previewError}</Text>
          </View>
        ) : null}

        {/* 状态 / 列表 */}
        {loading ? (
          <View style={styles.stateBox}>
            <ActivityIndicator size="small" color={palette.pine} />
            <Text style={styles.stateTitle}>正在同步 Google 官方音色库…</Text>
            <Text style={styles.stateSub}>
              正在获取最新预置人声并自动转译中文简介，请稍候。
            </Text>
          </View>
        ) : errorMessage ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorTitle}>无法获取官方音色库</Text>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void loadCatalog(true)}
              style={styles.retryBtn}
            >
              <Text style={styles.retryBtnText}>重新拉取</Text>
            </Pressable>
          </View>
        ) : visibleVoices.length === 0 ? (
          <View style={styles.stateBox}>
            <Text style={styles.stateTitle}>没有符合筛选条件的音色</Text>
            <Text style={styles.stateSub}>试试清空搜索词或放宽筛选条件。</Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setSearchQuery('');
                setLangFilter('all');
                setGenderFilter('all');
                setVisibleCount(PAGE_STEP);
              }}
              style={styles.retryBtn}
            >
              <Text style={styles.retryBtnText}>显示全部 {voices.length} 个音色</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.list}>
            {visibleVoices.map(({ raw: item, ui, waveBars }) => {
              const isSelected = selectedId.trim() === item.id;
              const isCurrent = currentVoiceId.trim() === item.id;
              const isThisLoading =
                previewingId === item.id &&
                (previewState === 'connecting' || previewState === 'generating');
              const isThisPlaying =
                previewingId === item.id && previewState === 'playing';
              const isThisActivePreview = isThisLoading || isThisPlaying;
              const previewBtnLabel =
                previewingId === item.id
                  ? previewState === 'connecting'
                    ? '连线中'
                    : previewState === 'generating'
                      ? '生成中'
                      : previewState === 'playing'
                        ? '停止'
                        : '试听'
                  : '试听';

              const avatarColors = resolveVoiceAvatarColors(
                item,
                ui,
                isDark,
                isThisActivePreview,
                palette,
              );

              return (
                <View
                  key={item.id}
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { cardLift: '1' } } as object)
                    : null)}
                  style={[
                    styles.voiceCard,
                    isSelected && styles.voiceCardSelected,
                    isThisPlaying && styles.voiceCardPlaying,
                  ]}
                >
                  <View style={styles.cardMainRow}>
                    {/* 左侧声波微头像 + 中文标题与简介（整块点击即选中） */}
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityLabel={`选择音色 ${ui.title}`}
                      aria-checked={isSelected}
                      onPress={() => setSelectedId(item.id)}
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { livingWaveTrigger: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.leftTouchable,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <VoiceWaveMedallion
                        voiceId={item.id}
                        customBars={waveBars}
                        color={avatarColors.ink}
                        backgroundColor={avatarColors.bg}
                        borderColor={
                          isSelected || isThisActivePreview
                            ? hexToRgbaSafe(avatarColors.ink, 0.28)
                            : 'transparent'
                        }
                        mode={
                          isThisActivePreview
                            ? 'playing'
                            : isSelected
                              ? 'ambient'
                              : 'idle'
                        }
                        variant="row"
                        isDark={isDark}
                        reduceMotion={reduceMotion}
                      />

                      <View style={styles.voiceInfo}>
                        <View style={styles.voiceNameRow}>
                          <Text style={styles.voiceDisplayName} numberOfLines={1}>
                            {ui.title}
                          </Text>
                          {isCurrent ? (
                            <View style={[styles.tagPill, styles.tagCurrent]}>
                              <Text style={[styles.tagText, styles.tagCurrentText]}>
                                当前使用
                              </Text>
                            </View>
                          ) : item.isExplicitChinese ? (
                            <View style={[styles.tagPill, styles.tagZhHighlight]}>
                              <Text
                                style={[styles.tagText, styles.tagZhHighlightText]}
                              >
                                母语中文
                              </Text>
                            </View>
                          ) : null}
                        </View>

                        {ui.description ? (
                          <Text style={styles.voiceDesc} numberOfLines={2}>
                            {ui.description}
                          </Text>
                        ) : null}

                        <View style={styles.tagRow}>
                          {ui.badges.map((badge) => (
                            <View
                              key={badge}
                              style={[styles.tagPill, styles.tagNeutral]}
                            >
                              <Text
                                style={[styles.tagText, styles.tagNeutralText]}
                              >
                                {badge}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    </Pressable>

                    {/* 右侧平级操作区：试听 + 选中单选圆圈（无嵌套 button） */}
                    <View style={styles.cardActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`试听音色 ${ui.title}`}
                        hitSlop={resolveTouchHitSlop(36)}
                        onPress={() => void handlePreviewVoice(item.id)}
                        style={({ pressed }) => [
                          styles.previewBtn,
                          isThisActivePreview && styles.previewBtnActive,
                          pressed && { opacity: 0.78 },
                        ]}
                      >
                        {isThisLoading ? (
                          <ActivityIndicator size={12} color="#FFFFFF" />
                        ) : (
                          <Svg width={10} height={10} viewBox="0 0 20 20">
                            {isThisPlaying ? (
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
                                fill={palette.pine}
                              />
                            )}
                          </Svg>
                        )}
                        <Text
                          style={[
                            styles.previewBtnText,
                            isThisActivePreview && styles.previewBtnTextActive,
                          ]}
                        >
                          {previewBtnLabel}
                        </Text>
                      </Pressable>

                      <Pressable
                        accessibilityRole="radio"
                        accessibilityLabel={`选中音色 ${ui.title}`}
                        aria-checked={isSelected}
                        hitSlop={resolveTouchHitSlop(24)}
                        onPress={() => setSelectedId(item.id)}
                        style={[
                          styles.radioCircle,
                          isSelected && styles.radioCircleSelected,
                        ]}
                      >
                        {isSelected ? (
                          <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.4} />
                        ) : null}
                      </Pressable>
                    </View>
                  </View>
                </View>
              );
            })}

            {remaining > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setVisibleCount((n) => n + PAGE_STEP)}
                style={({ pressed }) => [
                  styles.loadMoreBtn,
                  pressed && { opacity: 0.78 },
                ]}
              >
                <Text style={styles.loadMoreText}>
                  展开更多音色（剩余 {remaining} 个）
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
      </View>
    </SheetModal>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const primarySolidBg = palette.primarySolid;
  const primarySolidBorder = isDark ? palette.pineBorder : palette.pine;
  const dangerBg = isDark ? 'rgba(255, 118, 92, 0.14)' : '#FFF5F2';
  const dangerBorder = isDark ? 'rgba(255, 118, 92, 0.30)' : 'rgba(171, 56, 39, 0.2)';
  const dangerText = isDark ? '#FF9A85' : '#9F2F1F';
  const dangerSubText = isDark ? '#FFB7A7' : '#7E2E22';
  const inputBg = isDark ? 'rgba(14, 18, 26, 0.86)' : palette.surface;
  const webCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
            : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
        } as object)
      : null;

  return StyleSheet.create({
    body: {
      gap: 12,
      paddingBottom: 12,
    },
    toolbarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    searchBox: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: inputBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      borderRadius: 14,
      paddingHorizontal: 12,
      minHeight: 44,
    },
    searchInput: {
      flex: 1,
      fontSize: 13,
      color: palette.ink,
      paddingVertical: 8,
      ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
    },
    clearBtn: {
      minWidth: 28,
      minHeight: 28,
      alignItems: 'center',
      justifyContent: 'center',
    },
    clearText: {
      fontSize: 12,
      color: palette.muted,
    },
    refreshBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 14,
      paddingHorizontal: 14,
      minHeight: 44,
      justifyContent: 'center',
    },
    refreshBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.pine,
    },
    filterGroup: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    filterChip: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    filterChipActive: {
      backgroundColor: primarySolidBg,
      borderColor: primarySolidBorder,
    },
    filterChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    filterChipTextActive: {
      color: '#FFFFFF',
    },
    tipBar: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    sampleHint: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    previewErrorBanner: {
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    previewErrorText: {
      fontSize: 12,
      color: dangerText,
      lineHeight: 18,
    },
    stateBox: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 28,
      paddingHorizontal: 16,
      gap: 8,
      backgroundColor: palette.surfaceTranslucent,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.hairline,
      ...webCardShadow,
    },
    stateTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: palette.ink,
    },
    stateSub: {
      fontSize: 12.5,
      color: palette.muted,
      textAlign: 'center',
      lineHeight: 18,
    },
    errorBox: {
      padding: 16,
      borderRadius: 16,
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
      gap: 8,
    },
    errorTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: dangerText,
    },
    errorText: {
      fontSize: 13,
      color: dangerSubText,
      lineHeight: 19,
    },
    retryBtn: {
      alignSelf: 'flex-start',
      minHeight: 44,
      justifyContent: 'center',
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 999,
      paddingHorizontal: 16,
      paddingVertical: 8,
      marginTop: 4,
    },
    retryBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.pine,
    },
    list: {
      gap: 10,
    },
    voiceCard: {
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
      shadowColor: isDark ? '#000000' : '#19352D',
      shadowOpacity: isDark ? 0.24 : 0.035,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
      ...webCardShadow,
    },
    voiceCardSelected: {
      borderColor: palette.pineBorder,
      borderWidth: 1.5,
      backgroundColor: palette.pineSoft,
    },
    voiceCardPlaying: {
      borderColor: palette.pine,
    },
    cardMainRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    leftTouchable: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
    },
    waveAvatar: {
      width: 40,
      height: 40,
      borderRadius: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2.5,
      marginTop: 2,
    },
    voiceInfo: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    voiceNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    voiceDisplayName: {
      fontSize: 15,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    voiceDesc: {
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 18,
    },
    metaBottomRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      marginTop: 2,
      flexWrap: 'wrap',
    },
    tagRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 2,
    },
    voiceIdMuted: {
      fontFamily: MONO_FONT,
      fontSize: 12,
      color: palette.subtle,
    },
    cardActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    previewBtn: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    previewBtnActive: {
      backgroundColor: primarySolidBg,
      borderColor: primarySolidBorder,
    },
    previewBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    previewBtnTextActive: {
      color: '#FFFFFF',
    },
    radioCircle: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: palette.hairlineStrong,
      backgroundColor: isDark ? 'rgba(14, 18, 26, 0.72)' : palette.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioCircleSelected: {
      backgroundColor: primarySolidBg,
      borderColor: primarySolidBorder,
    },
    tagPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
    },
    tagText: {
      fontSize: 12,
      fontWeight: '700',
    },
    tagCurrent: {
      backgroundColor: primarySolidBg,
      borderWidth: 1,
      borderColor: primarySolidBorder,
    },
    tagCurrentText: {
      color: '#FFFFFF',
    },
    tagZhHighlight: {
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
    },
    tagZhHighlightText: {
      color: isDark ? '#FFAE78' : palette.warmDeep,
    },
    tagNeutral: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    tagNeutralText: {
      color: palette.muted,
    },
    loadMoreBtn: {
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      ...webCardShadow,
    },
    loadMoreText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.pine,
    },
    footerWrap: {
      gap: 10,
    },
    footerMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    footerMetaLabel: {
      fontSize: 12.5,
      color: palette.muted,
      fontWeight: '600',
    },
    footerMetaValue: {
      flex: 1,
      textAlign: 'right',
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    primaryBtn: {
      minHeight: 48,
      borderRadius: 16,
      backgroundColor: primarySolidBg,
      borderWidth: 1,
      borderColor: primarySolidBorder,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    primaryBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    btnDisabled: {
      opacity: 0.46,
    },
  });
}
