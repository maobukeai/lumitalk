import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import type { BookSourceBookItem, BookSourceProtocol } from '../../domain/types';
import { resolveTouchHitSlop, typography } from '../../theme/tokens';
import { BookIcon, CheckIcon, ChevronIcon, MicIcon, PlusIcon, RefreshIcon, SparkIcon } from '../Icons';
import { useReduceMotion } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import type { SourcePreviewContent } from './SourcePreviewCard';
import {
  buildBookDetailHeroSummary,
  buildMergedBookPracticeItems,
  formatBookDetailFileSize,
  type BookDetailFirstPracticeInput,
  type BookDetailScenarioInput,
} from './bookDetailLogic';

const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;
const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};
const WEB_NOWRAP_STYLE =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as Record<string, unknown>)
    : null;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return `rgba(24, 121, 86, ${alpha})`;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

type ExcerptPreviewState =
  | { status: 'idle' }
  | { status: 'loading'; progress: number | null }
  | { status: 'ready'; text: string; chapterTitle?: string; fromPublisherSample: boolean }
  | { status: 'error'; message: string };

export interface BookDetailHeroSheetContentProps {
  readonly book: BookSourceBookItem;
  /** 3D 精装立书封面插槽（复用 store 内 Dawn3DBookCover，保持视觉完全一致） */
  readonly coverSlot: React.ReactNode;
  readonly coverColor: string;
  readonly categoryLabel: string;
  readonly sourceName?: string;
  readonly sourceProtocol?: BookSourceProtocol;
  readonly imported: boolean;
  readonly addingToShelf: boolean;
  readonly startingDialogue: boolean;
  readonly busy: boolean;
  readonly readyCheckVisible?: boolean;
  readonly canRetryPrivateCover?: boolean;
  readonly retryingPrivateCover?: boolean;
  readonly onRetryPrivateCover?: () => void;
  readonly limitedImportHint?: string;
  readonly previewHint?: string;
  readonly canLoadPreview: boolean;
  readonly loadPreview?: (
    signal: AbortSignal,
    onProgress: (ratio: number | null) => void,
    forceRefresh: boolean
  ) => Promise<SourcePreviewContent>;
  readonly stageBar?: React.ReactNode;
  readonly conflictSlot?: React.ReactNode;
  readonly structureUpgradeSlot?: React.ReactNode;
  readonly detailError?: string | null;
  readonly scenarios: readonly BookDetailScenarioInput[];
  readonly firstPractice?: BookDetailFirstPracticeInput | null;
  readonly onStartDialogue: (scenario: BookDetailScenarioInput | null) => void;
  readonly onReadBook: () => void;
  readonly onAddToShelf: () => void;
}

/**
 * 方案 A · 氛围光晕冰透精装卡（图书详情重设计 + 强化动效）
 *
 * 与漫画详情方案 A 共用同一套冰透精装设计语言：
 * - 封面柔和取色氛围光晕 + 3D 精装立书 + 去噪元信息 + 右上角轻胶囊「＋ 书架 / ✓ 已入架」；
 * - 主双胶囊「用这本对话」（松柏绿流光渐变）+「开始阅读 / 去阅读」直接前置；
 * - 紧凑可折叠「正文试读」条（展开带柔顺入场与排版节选，不再空占白框）；
 * - 去重融合后的「可以这样练」统一情景卡（零重复句子）+ 极低调校验折叠。
 */
export function BookDetailHeroSheetContent({
  book,
  coverSlot,
  coverColor,
  categoryLabel,
  sourceName,
  sourceProtocol,
  imported,
  addingToShelf,
  startingDialogue,
  busy,
  readyCheckVisible = false,
  canRetryPrivateCover = false,
  retryingPrivateCover = false,
  onRetryPrivateCover,
  limitedImportHint,
  previewHint,
  canLoadPreview,
  loadPreview,
  stageBar,
  conflictSlot,
  structureUpgradeSlot,
  detailError,
  scenarios,
  firstPractice,
  onStartDialogue,
  onReadBook,
  onAddToShelf,
}: BookDetailHeroSheetContentProps): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const useNative = !isWeb;
  const reduceMotion = useReduceMotion();
  const { isDark, palette } = useAppTheme();

  const [descExpanded, setDescExpanded] = useState(false);
  const [techExpanded, setTechExpanded] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [previewState, setPreviewState] = useState<ExcerptPreviewState>({ status: 'idle' });
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewAttemptedRef = useRef(false);

  // ---- 强化动效系统（3 段式错落弹簧进场 + 3D 立书浮落 + 冰晶扫光 + 入架回弹）----
  const heroAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const coverScale = useRef(new Animated.Value(reduceMotion ? 1 : 0.91)).current;
  const actionsAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const bodyAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const sheenAnim = useRef(new Animated.Value(0)).current;
  const shelfPopAnim = useRef(new Animated.Value(1)).current;
  const previewAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    previewAttemptedRef.current = false;
    setDescExpanded(false);
    setTechExpanded(false);
    setPreviewExpanded(false);
    setPreviewState({ status: 'idle' });
    previewAnim.setValue(0);

    if (reduceMotion) {
      heroAnim.setValue(1);
      coverScale.setValue(1);
      actionsAnim.setValue(1);
      bodyAnim.setValue(1);
      return;
    }

    heroAnim.setValue(0);
    coverScale.setValue(0.91);
    actionsAnim.setValue(0);
    bodyAnim.setValue(0);
    sheenAnim.setValue(0);

    const enter = Animated.parallel([
      Animated.spring(heroAnim, {
        toValue: 1,
        tension: 210,
        friction: 22,
        useNativeDriver: useNative,
      }),
      Animated.spring(coverScale, {
        toValue: 1,
        tension: 230,
        friction: 17,
        useNativeDriver: useNative,
      }),
      Animated.sequence([
        Animated.delay(55),
        Animated.spring(actionsAnim, {
          toValue: 1,
          tension: 220,
          friction: 22,
          useNativeDriver: useNative,
        }),
      ]),
      Animated.sequence([
        Animated.delay(105),
        Animated.spring(bodyAnim, {
          toValue: 1,
          tension: 205,
          friction: 23,
          useNativeDriver: useNative,
        }),
      ]),
      Animated.sequence([
        Animated.delay(145),
        Animated.timing(sheenAnim, {
          toValue: 1,
          duration: 740,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
      ]),
    ]);
    enter.start();

    return () => {
      enter.stop();
      previewAbortRef.current?.abort();
    };
  }, [
    book.id,
    reduceMotion,
    useNative,
    heroAnim,
    coverScale,
    actionsAnim,
    bodyAnim,
    sheenAnim,
    previewAnim,
  ]);

  // 入架成功时触发书架轻胶囊弹跳庆祝
  const prevImportedRef = useRef(imported);
  useEffect(() => {
    if (!prevImportedRef.current && imported && !reduceMotion) {
      shelfPopAnim.setValue(0.84);
      Animated.spring(shelfPopAnim, {
        toValue: 1,
        tension: 310,
        friction: 12,
        useNativeDriver: useNative,
      }).start();
    }
    prevImportedRef.current = imported;
  }, [imported, reduceMotion, useNative, shelfPopAnim]);

  const startExcerptPreview = useCallback(async () => {
    if (!loadPreview || previewAbortRef.current) return;
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const forceRefresh = previewAttemptedRef.current;
    previewAttemptedRef.current = true;
    setPreviewState({ status: 'loading', progress: null });
    try {
      const content = await loadPreview(
        controller.signal,
        (ratio) => {
          if (previewAbortRef.current === controller && !controller.signal.aborted) {
            setPreviewState({ status: 'loading', progress: ratio });
          }
        },
        forceRefresh
      );
      if (controller.signal.aborted) return;
      if (content.kind !== 'text' || !content.text.trim()) {
        throw new Error('暂未获取到可试读的正文节选。');
      }
      setPreviewState({
        status: 'ready',
        text: content.text.trim(),
        chapterTitle: content.chapterTitle,
        fromPublisherSample: content.fromPublisherSample,
      });
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setPreviewState({
          status: 'error',
          message:
            err instanceof Error && err.message.trim()
              ? err.message
              : '暂时无法加载正文试读，请重试。',
        });
      }
    } finally {
      if (previewAbortRef.current === controller) previewAbortRef.current = null;
    }
  }, [loadPreview]);

  const handleTogglePreview = useCallback(() => {
    if (previewExpanded) {
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      setPreviewExpanded(false);
      if (!reduceMotion) {
        Animated.timing(previewAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: useNative,
        }).start();
      } else {
        previewAnim.setValue(0);
      }
      return;
    }

    setPreviewExpanded(true);
    if (!reduceMotion) {
      previewAnim.setValue(0);
      Animated.spring(previewAnim, {
        toValue: 1,
        tension: 240,
        friction: 22,
        useNativeDriver: useNative,
      }).start();
    } else {
      previewAnim.setValue(1);
    }
    if (previewState.status === 'idle' || previewState.status === 'error') {
      void startExcerptPreview();
    }
  }, [
    previewExpanded,
    previewState.status,
    reduceMotion,
    useNative,
    previewAnim,
    startExcerptPreview,
  ]);

  const handlePressShelf = useCallback(() => {
    if (!reduceMotion) {
      shelfPopAnim.setValue(0.88);
      Animated.spring(shelfPopAnim, {
        toValue: 1,
        tension: 300,
        friction: 14,
        useNativeDriver: useNative,
      }).start();
    }
    if (imported) {
      onReadBook();
    } else {
      onAddToShelf();
    }
  }, [imported, reduceMotion, useNative, shelfPopAnim, onAddToShelf, onReadBook]);

  const protocolShortLabel =
    sourceProtocol === 'opds_1_2'
      ? 'OPDS'
      : sourceProtocol === 'opds_2_0'
        ? 'OPDS 2.0'
        : undefined;

  const summary = useMemo(
    () =>
      buildBookDetailHeroSummary({
        format: book.format,
        chapterCount: book.chapterCount,
        sizeBytes: book.sizeBytes,
        author: book.author,
        categoryLabel,
        year: book.year ?? undefined,
        sourceName,
        protocolLabel: protocolShortLabel,
      }),
    [
      book.format,
      book.chapterCount,
      book.sizeBytes,
      book.author,
      categoryLabel,
      book.year,
      sourceName,
      protocolShortLabel,
    ]
  );

  const practiceItems = useMemo(
    () => buildMergedBookPracticeItems(scenarios, firstPractice),
    [scenarios, firstPractice]
  );

  const solidBtnText = isDark ? '#081611' : '#FFFFFF';
  const glassCardStyle: ViewStyle = {
    backgroundColor: palette.surfaceTranslucent,
    borderColor: palette.hairline,
    ...(isWeb
      ? ({
          backdropFilter: 'blur(16px) saturate(185%)',
          WebkitBackdropFilter: 'blur(16px) saturate(185%)',
          boxShadow: isDark
            ? `0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`
            : `0 8px 24px rgba(24, 38, 32, 0.06), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : {}),
  };

  const heroY = heroAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  const actionsY = actionsAnim.interpolate({ inputRange: [0, 1], outputRange: [14, 0] });
  const bodyY = bodyAnim.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  const sheenX = sheenAnim.interpolate({ inputRange: [0, 1], outputRange: [-180, 420] });
  const sheenOpacity = sheenAnim.interpolate({
    inputRange: [0, 0.25, 0.78, 1],
    outputRange: [0, 0.75, 0.35, 0],
  });

  const descriptionText = book.description?.trim() ?? '';

  return (
    <View style={styles.root} testID="book-detail-scheme-a">
      {/* 第一层：氛围光晕冰透精装主卡 */}
      <Animated.View
        style={[
          styles.heroCard,
          glassCardStyle,
          { opacity: heroAnim, transform: [{ translateY: heroY }] },
        ]}
      >
        {isWeb ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage: isDark
                  ? `radial-gradient(ellipse 88% 85% at 16% 10%, ${hexToRgba(coverColor, 0.25)}, transparent 70%), radial-gradient(ellipse 68% 65% at 88% 12%, rgba(86, 206, 162, 0.12), transparent 72%)`
                  : `radial-gradient(ellipse 90% 85% at 16% 10%, ${hexToRgba(coverColor, 0.24)}, transparent 72%), radial-gradient(ellipse 70% 65% at 88% 12%, rgba(242, 184, 150, 0.16), transparent 72%)`,
              } as unknown as ViewStyle,
            ]}
          />
        ) : null}

        {isWeb && !reduceMotion ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.heroSheenStrip,
              {
                opacity: sheenOpacity,
                transform: [{ translateX: sheenX }, { skewX: '-22deg' }],
                backgroundImage: isDark
                  ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.14), transparent)'
                  : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
              } as unknown as ViewStyle,
            ]}
          />
        ) : null}

        <View style={styles.heroRow}>
          <Animated.View style={[styles.coverCol, { transform: [{ scale: coverScale }] }]}>
            {coverSlot}

            {canRetryPrivateCover && onRetryPrivateCover ? (
              <Pressable
                onPress={onRetryPrivateCover}
                hitSlop={resolveTouchHitSlop(32)}
                disabled={retryingPrivateCover}
                accessibilityRole="button"
                accessibilityLabel="重试加载私有源封面"
                style={({ pressed }) => [
                  styles.retryCoverBtn,
                  { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder },
                  pressed && styles.pressed,
                ]}
              >
                {retryingPrivateCover ? (
                  <ActivityIndicator size="small" color={palette.pine} />
                ) : (
                  <RefreshIcon size={11} color={palette.pine} />
                )}
                <Text style={[styles.retryCoverText, { color: palette.pine }]} numberOfLines={1}>
                  {retryingPrivateCover ? '加载中' : '重试封面'}
                </Text>
              </Pressable>
            ) : null}
          </Animated.View>

          <View style={styles.heroInfoCol}>
            {/* 顶行：唯一格式徽标 + 右上角「＋ 书架 / ✓ 已入架」轻胶囊 */}
            <View style={styles.heroTopRow}>
              <View style={[styles.formatPill, { backgroundColor: palette.pineSoft }]}>
                <Text style={[styles.formatPillText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>
                  {summary.formatBadge}
                </Text>
              </View>

              <Animated.View style={{ transform: [{ scale: shelfPopAnim }], flexShrink: 0 }}>
                <Pressable
                  testID="book-detail-shelf-pill"
                  disabled={busy}
                  onPress={handlePressShelf}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityLabel={imported ? '已在书架，点击去阅读' : '加入书架'}
                  accessibilityHint={imported ? undefined : limitedImportHint}
                  style={({ pressed }) => [
                    styles.shelfMiniPill,
                    imported
                      ? {
                          backgroundColor: palette.pineSoft,
                          borderColor: palette.pineBorder,
                        }
                      : {
                          backgroundColor: palette.surfaceElevated,
                          borderColor: palette.hairlineStrong,
                        },
                    busy && { opacity: 0.55 },
                    pressed && styles.pressed,
                  ]}
                >
                  {addingToShelf ? (
                    <ActivityIndicator size="small" color={palette.pine} />
                  ) : imported ? (
                    <CheckIcon size={11.5} color={palette.pine} strokeWidth={2.6} />
                  ) : (
                    <PlusIcon size={11.5} color={palette.ink} strokeWidth={2.3} />
                  )}
                  <Text
                    style={[
                      styles.shelfMiniPillText,
                      { color: imported ? palette.pine : palette.ink },
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {addingToShelf ? '入架中' : imported ? '已入架' : '书架'}
                  </Text>
                </Pressable>
              </Animated.View>
            </View>

            {/* 纯净书名（去掉冗余书名号，两行呼吸感更强） */}
            <Text
              {...DAWN_SERIF_WEB_ATTR}
              style={[styles.heroTitle, { color: palette.ink }]}
              numberOfLines={2}
            >
              {book.title}
            </Text>

            {summary.byline ? (
              <Text style={[styles.heroByline, { color: palette.muted }]} numberOfLines={1}>
                {summary.byline}
              </Text>
            ) : null}

            {summary.sourceLine ? (
              <Text style={[styles.heroSourceLine, { color: palette.subtle }]} numberOfLines={1}>
                {summary.sourceLine}
              </Text>
            ) : null}

            {limitedImportHint ? (
              <Text style={[styles.limitedHintText, { color: palette.muted }]}>
                {limitedImportHint}。
              </Text>
            ) : null}
          </View>
        </View>

        {descriptionText ? (
          <View style={[styles.descWrap, { borderTopColor: palette.hairline }]}>
            <Text
              style={[styles.descText, { color: palette.muted }]}
              numberOfLines={descExpanded ? undefined : 2}
            >
              {descriptionText}
            </Text>
            {descriptionText.length > 72 ? (
              <Pressable
                onPress={() => setDescExpanded((v) => !v)}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityState={{ expanded: descExpanded }}
                style={styles.descToggleBtn}
              >
                <Text style={[styles.descToggleText, { color: palette.pine }]}>
                  {descExpanded ? '收起简介' : '展开全文'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </Animated.View>

      {conflictSlot}
      {stageBar}

      {/* 第二层：主操作双胶囊前置（用这本对话 + 开始阅读 / 去阅读） */}
      <Animated.View
        style={[
          styles.actionsRow,
          { opacity: actionsAnim, transform: [{ translateY: actionsY }] },
        ]}
      >
        <Pressable
          testID="book-detail-dialogue-cta"
          disabled={busy}
          onPress={() => onStartDialogue(scenarios[0] ?? null)}
          accessibilityRole="button"
          accessibilityLabel={`用《${book.title}》对话`}
          accessibilityHint={imported ? undefined : limitedImportHint}
          style={({ pressed }) => [
            styles.primaryBtn,
            { backgroundColor: palette.pine },
            isWeb && !busy
              ? ({
                  backgroundImage: isDark
                    ? 'linear-gradient(135deg, #2DC48B 0%, #1B9367 100%)'
                    : 'linear-gradient(135deg, #1E7D5B 0%, #135A41 100%)',
                  boxShadow: isDark
                    ? '0 8px 20px rgba(34, 184, 130, 0.28), inset 0 1px 0 rgba(255,255,255,0.28)'
                    : '0 8px 18px rgba(24, 121, 86, 0.26), inset 0 1px 0 rgba(255,255,255,0.28)',
                } as unknown as ViewStyle)
              : null,
            busy && { opacity: 0.55 },
            !busy && pressed && styles.pressed,
          ]}
        >
          {startingDialogue ? (
            <ActivityIndicator size="small" color={solidBtnText} />
          ) : (
            <MicIcon size={14} color={solidBtnText} />
          )}
          <Text style={[styles.primaryBtnText, { color: solidBtnText }, WEB_NOWRAP_STYLE]}>
            {startingDialogue ? '准备中…' : '用这本对话'}
          </Text>
        </Pressable>

        <Pressable
          testID="book-detail-read-cta"
          disabled={busy}
          onPress={onReadBook}
          accessibilityRole="button"
          accessibilityLabel={imported ? '已在书架，去阅读' : '下载并开始阅读'}
          accessibilityHint={imported ? undefined : limitedImportHint}
          style={({ pressed }) => [
            styles.secondaryBtn,
            {
              backgroundColor: imported ? palette.pineSoft : palette.surfaceTranslucent,
              borderColor: imported ? palette.pineBorder : palette.hairlineStrong,
            },
            busy && { opacity: 0.55 },
            !busy && pressed && styles.pressed,
          ]}
        >
          {addingToShelf ? (
            <ActivityIndicator size="small" color={palette.pine} />
          ) : readyCheckVisible ? (
            <CheckIcon size={13.5} color={palette.pine} strokeWidth={2.5} />
          ) : (
            <BookIcon size={15} color={imported ? palette.pine : palette.ink} />
          )}
          <Text
            style={[
              styles.secondaryBtnText,
              { color: imported ? palette.pine : palette.ink },
              WEB_NOWRAP_STYLE,
            ]}
          >
            {addingToShelf ? '下载中…' : imported ? '去阅读' : '开始阅读'}
          </Text>
        </Pressable>
      </Animated.View>

      {detailError ? (
        <View
          style={[
            styles.errorBanner,
            {
              backgroundColor: isDark ? 'rgba(220, 76, 62, 0.16)' : '#FCECE8',
              borderColor: isDark ? 'rgba(255, 118, 102, 0.34)' : 'rgba(200, 75, 49, 0.22)',
            },
          ]}
          accessibilityRole="alert"
        >
          <Text style={[styles.errorBannerText, { color: isDark ? '#FF9A8B' : '#9F3721' }]}>
            {detailError}
          </Text>
        </View>
      ) : null}

      {/* 第三层：紧凑可折叠「正文试读」+ 去重融合后的「可以这样练」+ 低调校验折叠 */}
      <Animated.View
        style={[
          styles.bodyStack,
          { opacity: bodyAnim, transform: [{ translateY: bodyY }] },
        ]}
      >
        {canLoadPreview && loadPreview ? (
          <View
            testID="book-detail-excerpt-preview"
            style={[styles.previewCard, glassCardStyle]}
          >
            <View style={styles.previewHeadRow}>
              <View style={styles.previewHeadLeft}>
                <View style={[styles.previewDot, { backgroundColor: palette.pine }]} />
                <Text style={[styles.previewTitle, { color: palette.ink }]}>正文试读</Text>
                <Text style={[styles.previewHint, { color: palette.muted }]} numberOfLines={1}>
                  {previewState.status === 'ready'
                    ? previewState.chapterTitle || (previewState.fromPublisherSample ? '出版方试读' : '首章节选')
                    : previewHint || '试看首章排版与文风'}
                </Text>
              </View>
              <Pressable
                testID="book-detail-preview-toggle"
                onPress={handleTogglePreview}
                hitSlop={resolveTouchHitSlop(32)}
                accessibilityRole="button"
                accessibilityState={{ expanded: previewExpanded }}
                accessibilityLabel={previewExpanded ? '收起正文试读' : '展开正文试读'}
                style={({ pressed }) => [
                  styles.previewTogglePill,
                  { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.previewToggleText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>
                  {previewExpanded ? '收起' : '展开试读'}
                </Text>
              </Pressable>
            </View>

            {previewExpanded ? (
              <Animated.View style={[styles.previewExpandedBody, { opacity: previewAnim }]}>
                {previewState.status === 'loading' ? (
                  <View style={styles.previewLoadingRow}>
                    <ActivityIndicator size="small" color={palette.pine} />
                    <Text style={[styles.previewHint, { color: palette.muted }]}>
                      {previewState.progress === null
                        ? '正在拉取首章试读正文…'
                        : previewState.progress >= 1
                          ? '正在解析排版…'
                          : `正在下载 ${Math.floor(previewState.progress * 100)}%`}
                    </Text>
                  </View>
                ) : previewState.status === 'error' ? (
                  <View style={styles.previewErrorRow} accessibilityRole="alert">
                    <Text style={[styles.previewErrorText, { color: palette.muted }]}>
                      {previewState.message}
                    </Text>
                    <Pressable
                      onPress={() => void startExcerptPreview()}
                      hitSlop={resolveTouchHitSlop(32)}
                      style={[
                        styles.previewRetryBtn,
                        { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder },
                      ]}
                    >
                      <Text style={[styles.previewRetryText, { color: palette.pine }]}>重试</Text>
                    </Pressable>
                  </View>
                ) : previewState.status === 'ready' ? (
                  <View
                    style={[
                      styles.excerptBox,
                      {
                        backgroundColor: palette.surfaceElevated,
                        borderColor: palette.hairline,
                      },
                    ]}
                  >
                    {previewState.chapterTitle ? (
                      <Text
                        {...DAWN_SERIF_WEB_ATTR}
                        style={[styles.excerptChapterTitle, { color: palette.pine }]}
                      >
                        {previewState.chapterTitle}
                      </Text>
                    ) : null}
                    <Text
                      selectable
                      style={[styles.excerptText, { color: palette.ink }]}
                    >
                      {previewState.text}
                    </Text>
                  </View>
                ) : null}
              </Animated.View>
            ) : null}
          </View>
        ) : null}

        {structureUpgradeSlot}

        {/* 去重合并后的「可以这样练」统一情景区 */}
        {practiceItems.length > 0 ? (
          <View
            testID="book-detail-practice-card"
            style={[styles.practiceCard, glassCardStyle]}
          >
            <View style={styles.practiceHeadRow}>
              <View style={styles.practiceHeadLeft}>
                <SparkIcon size={13} color={palette.pine} />
                <Text style={[styles.practiceTitle, { color: palette.ink }]}>可以这样练</Text>
                <View style={[styles.practiceSubPill, { backgroundColor: palette.surfaceSubtle }]}>
                  <Text style={[styles.practiceSubText, { color: palette.muted }]}>
                    点情景直接开聊
                  </Text>
                </View>
              </View>
              <Pressable
                testID="book-detail-tech-toggle"
                onPress={() => setTechExpanded((v) => !v)}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityState={{ expanded: techExpanded }}
                accessibilityLabel={techExpanded ? '收起图书信息与校验' : '展开图书信息与校验'}
                style={styles.techInlineBtn}
              >
                <Text style={[styles.techInlineToggle, { color: palette.muted }, WEB_NOWRAP_STYLE]}>
                  {techExpanded ? '收起校验' : '信息与校验'}
                </Text>
                <View
                  style={{
                    transform: [{ rotate: techExpanded ? '-90deg' : '90deg' }],
                  }}
                >
                  <ChevronIcon size={11.5} color={palette.muted} />
                </View>
              </Pressable>
            </View>

            <View style={styles.practiceList}>
              {practiceItems.map((item) => (
                <Pressable
                  key={item.id}
                  testID={`book-detail-scenario-${item.id}`}
                  disabled={busy}
                  onPress={() => onStartDialogue(item.scenario)}
                  accessibilityRole="button"
                  accessibilityLabel={`用情景「${item.badge}」开启对话`}
                  style={({ pressed }) => [
                    styles.scenarioItem,
                    item.isRecommended
                      ? {
                          backgroundColor: palette.pineSoftTint,
                          borderColor: palette.pineBorder,
                          borderWidth: 1.25,
                        }
                      : {
                          backgroundColor: palette.surfaceElevated,
                          borderColor: palette.hairline,
                          borderWidth: 1,
                        },
                    busy && { opacity: 0.55 },
                    !busy && pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.scenarioTopRow}>
                    <Text
                      style={[styles.scenarioBadge, { color: palette.pine }]}
                      numberOfLines={1}
                    >
                      {item.badge}
                    </Text>
                    <View style={styles.scenarioGoRow}>
                      <Text
                        style={[
                          styles.scenarioGoText,
                          { color: item.isRecommended ? palette.pine : palette.muted },
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {item.isRecommended ? '推荐先练' : '开聊'}
                      </Text>
                      <ChevronIcon
                        size={12}
                        color={item.isRecommended ? palette.pine : palette.muted}
                      />
                    </View>
                  </View>
                  <Text
                    {...DAWN_SERIF_WEB_ATTR}
                    style={[styles.scenarioPrompt, { color: palette.ink }]}
                    numberOfLines={3}
                  >
                    {item.prompt}
                  </Text>
                  {item.methodHint ? (
                    <Text
                      style={[styles.scenarioMethodHint, { color: palette.muted }]}
                      numberOfLines={2}
                    >
                      {item.methodHint}
                    </Text>
                  ) : null}
                </Pressable>
              ))}
            </View>

            {techExpanded ? (
              <View
                testID="book-detail-tech-panel"
                style={[
                  styles.techPanel,
                  {
                    backgroundColor: palette.surfaceSubtle,
                    borderTopColor: palette.hairline,
                  },
                ]}
              >
                {sourceName ? (
                  <Text style={[styles.techLine, { color: palette.muted }]}>
                    所属来源：{sourceName}
                    {sourceProtocol === 'opds_1_2'
                      ? '（OPDS 1.2）'
                      : sourceProtocol === 'opds_2_0'
                        ? '（OPDS 2.0）'
                        : '（晴语目录协议）'}
                  </Text>
                ) : null}
                <Text style={[styles.techLine, { color: palette.muted }]}>
                  作品编号：{book.code || book.id}
                  {book.year ? ` · 出版年份：${book.year}` : ''}
                </Text>
                <Text style={[styles.techLine, { color: palette.muted }]}>
                  文件格式：{book.format.toUpperCase()}
                  {book.sizeBytes > 0
                    ? ` · ${formatBookDetailFileSize(book.sizeBytes)}`
                    : ' · 下载时获取大小'}
                  {typeof book.chapterCount === 'number' && book.chapterCount > 0
                    ? ` · 约 ${book.chapterCount} 章`
                    : ''}
                </Text>
                <Text style={[styles.techLine, { color: palette.muted }]}>
                  完整性校验：
                  {book.sha256
                    ? `已启用 SHA-256（${book.sha256.slice(0, 12)}…）`
                    : '下载后自动校验文件头与正文完整性'}
                </Text>
              </View>
            ) : null}
          </View>
        ) : (
          /* 极端情况无情景时保留独立校验折叠 */
          <View style={[styles.previewCard, glassCardStyle]}>
            <Pressable
              testID="book-detail-tech-toggle"
              onPress={() => setTechExpanded((v) => !v)}
              hitSlop={resolveTouchHitSlop(28)}
              accessibilityRole="button"
              accessibilityState={{ expanded: techExpanded }}
              style={styles.previewHeadRow}
            >
              <Text style={[styles.previewTitle, { color: palette.ink }]}>图书信息与校验</Text>
              <Text style={[styles.techInlineToggle, { color: palette.muted }]}>
                {techExpanded ? '收起' : '展开'}
              </Text>
            </Pressable>
            {techExpanded ? (
              <View style={[styles.techPanel, { backgroundColor: palette.surfaceSubtle }]}>
                <Text style={[styles.techLine, { color: palette.muted }]}>
                  作品编号：{book.code || book.id} · 格式：{book.format.toUpperCase()}
                </Text>
                <Text style={[styles.techLine, { color: palette.muted }]}>
                  完整性校验：
                  {book.sha256
                    ? `已启用 SHA-256（${book.sha256.slice(0, 12)}…）`
                    : '下载后自动校验文件头'}
                </Text>
              </View>
            ) : null}
          </View>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 12,
    paddingBottom: 14,
  },
  heroCard: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 22,
    borderWidth: 1,
    padding: 14,
    gap: 11,
  },
  heroSheenStrip: {
    position: 'absolute',
    top: -16,
    bottom: -16,
    left: 0,
    width: 72,
    zIndex: 0,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 13,
    zIndex: 1,
  },
  coverCol: {
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  retryCoverBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  retryCoverText: {
    fontSize: 11,
    fontWeight: '600',
  },
  heroInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 5,
    paddingTop: 1,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  formatPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  formatPillText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  shelfMiniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    minHeight: 26,
    borderRadius: 999,
    borderWidth: 1,
  },
  shelfMiniPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  heroTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 17.5,
    lineHeight: 23.5,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  heroByline: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500',
  },
  heroSourceLine: {
    fontSize: 11.5,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  limitedHintText: {
    fontSize: 11.5,
    lineHeight: 16,
    marginTop: 1,
  },
  descWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    gap: 3,
    zIndex: 1,
  },
  descText: {
    fontSize: 12.5,
    lineHeight: 19,
  },
  descToggleBtn: {
    alignSelf: 'flex-start',
  },
  descToggleText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  primaryBtn: {
    flex: 1.08,
    minHeight: 46,
    borderRadius: 999,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryBtn: {
    flex: 0.92,
    minHeight: 46,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  errorBanner: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorBannerText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  bodyStack: {
    gap: 12,
  },
  previewCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 10,
  },
  previewHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewHeadLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  previewDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 4,
    flexShrink: 0,
  },
  previewTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 0,
  },
  previewHint: {
    fontSize: 12,
    flexShrink: 1,
  },
  previewTogglePill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  previewToggleText: {
    fontSize: 12,
    fontWeight: '700',
  },
  previewExpandedBody: {
    gap: 8,
  },
  previewLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  previewErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 4,
  },
  previewErrorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 17,
  },
  previewRetryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
    flexShrink: 0,
  },
  previewRetryText: {
    fontSize: 12,
    fontWeight: '700',
  },
  excerptBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 13,
    gap: 7,
  },
  excerptChapterTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 13.5,
    fontWeight: '700',
  },
  excerptText: {
    fontSize: 14,
    lineHeight: 23,
  },
  practiceCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    gap: 11,
  },
  practiceHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  practiceHeadLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  practiceTitle: {
    fontSize: 14.5,
    fontWeight: '800',
  },
  practiceSubPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  practiceSubText: {
    fontSize: 11,
    fontWeight: '600',
  },
  techInlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  techInlineToggle: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  practiceList: {
    gap: 9,
  },
  scenarioItem: {
    borderRadius: 16,
    padding: 12,
    gap: 5,
  },
  scenarioTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  scenarioBadge: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '700',
  },
  scenarioGoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  scenarioGoText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  scenarioPrompt: {
    fontFamily: DAWN_SERIF,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: '600',
  },
  scenarioMethodHint: {
    fontSize: 11.5,
    lineHeight: 17,
  },
  techPanel: {
    borderRadius: 13,
    padding: 11,
    gap: 4,
  },
  techLine: {
    fontSize: 11.5,
    lineHeight: 17,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
});
