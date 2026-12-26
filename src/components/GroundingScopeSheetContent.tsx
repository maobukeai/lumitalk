import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type { VoiceBookScope } from '../domain/voiceSessionEngine';
import { copyTextToClipboard } from '../platform/clipboard';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  BookIcon,
  CheckIcon,
  ChevronIcon,
  CompassIcon,
  CopyIcon,
  LinkBookIcon,
  LockIcon,
  SparkIcon,
} from './Icons';
import { useReduceMotion } from './ScreenShell';
import {
  GROUNDING_SCOPE_ITEMS,
  buildGroundingCoverLines,
  cleanGroundingExcerpt,
  formatGroundingBookMeta,
  getGroundingScopeIndex,
  getGroundingScopeMeta,
} from './groundingScopeSheetLogic';
import { useAppTheme } from './useAppTheme';

export interface GroundingScopeSheetContentProps {
  scope: VoiceBookScope;
  onSelectScope: (scope: VoiceBookScope) => void;
  hasBook: boolean;
  bookTitle?: string | null;
  bookAuthor?: string | null;
  chapterTitle?: string | null;
  bookSource?: 'builtin' | 'user' | null;
  coverUri?: string | null;
  coverColor?: string | null;
  localOnly: boolean;
  boundPassage?: string | null;
  onClearBoundPassage?: () => void;
  sourceExcerpt?: string | null;
  sampleLabel: string;
  difficultyLabel: string;
  sampleExpression: string;
  onSwitchBook: () => void;
  onOpenBook?: () => void;
}

const GROUNDING_CSS_ID = 'qingyu-grounding-scope-motion-css';

const DAWN_SERIF = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  default: 'Georgia, "Noto Serif SC", "Songti SC", serif',
});

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

function ensureGroundingWebMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(GROUNDING_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = GROUNDING_CSS_ID;
  styleEl.textContent = `
@keyframes gsReveal {
  0% { opacity: 0; transform: translateY(10px) scale(0.988); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes gsWhisperSwap {
  0% { opacity: 0.25; transform: translateY(4px) scale(0.99); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes gsCopyPop {
  0% { transform: scale(0.76); opacity: 0.4; }
  70% { transform: scale(1.10); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
@keyframes gsSheen {
  0%, 74% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  84% { opacity: 0.48; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-gs-reveal="1"] {
  animation: gsReveal 0.30s cubic-bezier(0.22, 1.16, 0.36, 1) both;
}
[data-gs-whisper="1"] {
  animation: gsWhisperSwap 0.22s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-gs-copy-pop="1"] {
  animation: gsCopyPop 0.24s cubic-bezier(0.22, 1.32, 0.36, 1) both;
}
[data-gs-pill="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), opacity 0.18s ease, box-shadow 0.2s ease, background-color 0.18s ease;
  cursor: pointer;
}
[data-gs-pill="1"]:hover {
  transform: translateY(-1px) scale(1.012);
}
[data-gs-pill="1"]:active {
  transform: scale(0.965);
}
[data-gs-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-gs-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.50), transparent);
  animation: gsSheen 4.4s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-gs-reveal="1"],
  [data-gs-whisper="1"],
  [data-gs-copy-pop="1"],
  [data-gs-shimmer="1"]::after {
    animation: none !important;
  }
  [data-gs-pill="1"] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

function renderScopeGlyph(scope: VoiceBookScope, color: string) {
  if (scope === 'section_only') {
    return <BookIcon size={14} color={color} />;
  }
  if (scope === 'all') {
    return <CompassIcon size={14} color={color} />;
  }
  return <LinkBookIcon size={14} color={color} />;
}

/**
 * 方案 A · 朝霞冰透检索范围台：
 * - 满宽单层磨砂滑块分段器（仅本节 / 仅本书 / 允许跨书）+ 动态范围提示条；
 * - 去重书摘冰玻卡（精致书封 + 去重副标 + 清洗后的左竖引文区）；
 * - 暖霞「试着这样开头」提示条（支持一键复制并带弹跳反馈）；
 * - 底部「换本书 + 打开原书阅读 ›」双效操作栏。
 */
export function GroundingScopeSheetContent({
  scope,
  onSelectScope,
  hasBook,
  bookTitle,
  bookAuthor,
  chapterTitle,
  bookSource,
  coverUri,
  coverColor,
  localOnly,
  boundPassage,
  onClearBoundPassage,
  sourceExcerpt,
  sampleLabel,
  difficultyLabel,
  sampleExpression,
  onSwitchBook,
  onOpenBook,
}: GroundingScopeSheetContentProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [segWidth, setSegWidth] = useState(0);
  const [copiedSample, setCopiedSample] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativeThumbX = useRef(new Animated.Value(0)).current;
  const lockPulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    ensureGroundingWebMotionCss();
  }, []);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!localOnly || reduceMotion) {
      lockPulse.setValue(1);
      return undefined;
    }
    const useNative = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(lockPulse, {
          toValue: 0.58,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(lockPulse, {
          toValue: 1,
          duration: 1300,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [localOnly, reduceMotion, lockPulse]);

  const activeIndex = getGroundingScopeIndex(scope);
  const scopeMeta = getGroundingScopeMeta(scope);

  useEffect(() => {
    if (Platform.OS === 'web' || segWidth <= 0) return;
    const slot = Math.max(0, segWidth - 6) / GROUNDING_SCOPE_ITEMS.length;
    const targetX = activeIndex * slot;
    if (reduceMotion) {
      nativeThumbX.setValue(targetX);
      return;
    }
    Animated.spring(nativeThumbX, {
      toValue: targetX,
      tension: 290,
      friction: 25,
      useNativeDriver: true,
    }).start();
  }, [activeIndex, segWidth, reduceMotion, nativeThumbX]);

  const bookMeta = useMemo(
    () =>
      formatGroundingBookMeta({
        hasBook,
        bookTitle,
        bookAuthor,
        chapterTitle,
        bookSource,
      }),
    [hasBook, bookTitle, bookAuthor, chapterTitle, bookSource]
  );

  const coverLines = useMemo(
    () => buildGroundingCoverLines(bookTitle),
    [bookTitle]
  );

  const cleanedExcerpt = useMemo(
    () => cleanGroundingExcerpt(sourceExcerpt, bookAuthor),
    [sourceExcerpt, bookAuthor]
  );

  const handleCopySample = async () => {
    const text = sampleExpression.trim();
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (!ok) return;
    setCopiedSample(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopiedSample(false);
    }, 1800);
  };

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.15)' : 'rgba(25, 94, 71, 0.095)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.30)' : 'rgba(25, 94, 71, 0.24)';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.14)' : 'rgba(194, 103, 40, 0.095)';
  const warmBorder = isDark ? 'rgba(251, 191, 36, 0.28)' : 'rgba(194, 103, 40, 0.22)';
  const slotBg = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(25, 45, 36, 0.055)';
  const glassBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.82)';
  const glassBorder = isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)';
  const quoteBg = isDark ? 'rgba(255, 255, 255, 0.042)' : 'rgba(25, 94, 71, 0.038)';
  const miniCoverBg = coverColor?.trim() || (isDark ? '#1B4B3B' : '#1E5643');

  const glassWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 8px 24px rgba(0, 0, 0, 0.30), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 16px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const segThumbWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          width: '33.3333%',
          transform: `translateX(${activeIndex * 100}%)`,
          transition: reduceMotion
            ? 'none'
            : 'transform 280ms cubic-bezier(0.22, 1.18, 0.36, 1), background-color 200ms ease',
          boxShadow: isDark
            ? '0 2px 10px rgba(71, 209, 158, 0.16), inset 0 1px 0 rgba(71, 209, 158, 0.28)'
            : '0 2px 8px rgba(24, 38, 32, 0.09), 0 0.5px 1px rgba(24, 38, 32, 0.05)',
        } as unknown as ViewStyle)
      : null;

  const nativeSlotWidth =
    segWidth > 6 ? (segWidth - 6) / GROUNDING_SCOPE_ITEMS.length : 0;

  const webRevealAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { gsReveal: '1' } } as Record<string, unknown>)
      : {};
  const webWhisperAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { gsWhisper: '1' } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { gsPill: '1' } } as Record<string, unknown>)
      : {};
  const webShimmerPillAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { gsPill: '1', gsShimmer: '1' } } as Record<string, unknown>)
      : webPillAttr;
  const webCopyPopAttr =
    Platform.OS === 'web' && !reduceMotion && copiedSample
      ? ({ dataSet: { gsCopyPop: '1' } } as Record<string, unknown>)
      : {};

  return (
    <View testID="grounding-scope-sheet-root" style={s.root}>
      {/* 1. Full-Width Single-Layer Gliding Segmented Control + Dynamic Scope Whisper */}
      <View {...webRevealAttr} style={s.scopeSection}>
        <View
          testID="grounding-scope-bar"
          accessibilityRole="tablist"
          onLayout={(e) => setSegWidth(e.nativeEvent.layout.width)}
          style={[s.segmentedTrack, { backgroundColor: slotBg }]}
        >
          <View style={s.segmentedInner}>
            {Platform.OS === 'web' ? (
              <View
                testID="grounding-scope-thumb"
                pointerEvents="none"
                style={[
                  s.segmentedThumb,
                  {
                    backgroundColor: isDark
                      ? 'rgba(71, 209, 158, 0.20)'
                      : '#FFFFFF',
                    borderColor: isDark
                      ? 'rgba(71, 209, 158, 0.34)'
                      : 'rgba(25, 45, 36, 0.05)',
                  },
                  segThumbWebStyle,
                ]}
              />
            ) : nativeSlotWidth > 0 ? (
              <Animated.View
                testID="grounding-scope-thumb"
                pointerEvents="none"
                style={[
                  s.segmentedThumb,
                  {
                    width: nativeSlotWidth,
                    backgroundColor: isDark
                      ? 'rgba(71, 209, 158, 0.20)'
                      : '#FFFFFF',
                    borderColor: isDark
                      ? 'rgba(71, 209, 158, 0.34)'
                      : 'rgba(25, 45, 36, 0.05)',
                    transform: [{ translateX: nativeThumbX }],
                  },
                ]}
              />
            ) : null}

            {GROUNDING_SCOPE_ITEMS.map((item) => {
              const active = item.scope === scope;
              return (
                <Pressable
                  key={item.scope}
                  testID={`grounding-scope-tab-${item.scope}`}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${item.label}，${item.desc}`}
                  onPress={() => onSelectScope(item.scope)}
                  style={[s.segmentedTab, WEB_NO_OUTLINE_STYLE]}
                >
                  <Text
                    style={[
                      s.segmentedLabel,
                      {
                        color: active
                          ? isDark
                            ? pine
                            : palette.ink
                          : palette.muted,
                        fontWeight: active ? '700' : '600',
                      },
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View
          key={`whisper-${scope}`}
          testID="grounding-scope-whisper"
          {...webWhisperAttr}
          style={[s.whisperPill, { backgroundColor: pineSoft }]}
        >
          {renderScopeGlyph(scope, pine)}
          <Text style={[s.whisperText, { color: pine }]} numberOfLines={2}>
            {scopeMeta.desc}
          </Text>
        </View>
      </View>

      {/* 2. Frosted Book Excerpt Card (Deduplicated Title + Cleaned Excerpt Quote) */}
      <View
        testID="grounding-book-card"
        {...webRevealAttr}
        style={[
          s.bookCard,
          { backgroundColor: glassBg, borderColor: glassBorder },
          glassWebStyle,
          Platform.OS === 'web'
            ? ({ animationDelay: '55ms' } as unknown as ViewStyle)
            : null,
        ]}
      >
        <View style={s.bookHeaderRow}>
          <View style={s.miniCoverWrap}>
            {coverUri ? (
              <Image
                source={{ uri: coverUri }}
                style={s.miniCoverImage}
                resizeMode="cover"
              />
            ) : (
              <View style={[s.miniCoverFallback, { backgroundColor: miniCoverBg }]}>
                <View style={s.miniCoverSpine} />
                <Text style={s.miniCoverTitle} numberOfLines={2}>
                  {coverLines.join('\n')}
                </Text>
              </View>
            )}
            {localOnly ? (
              <View
                style={[
                  s.miniLockBadge,
                  {
                    backgroundColor: isDark ? '#182420' : '#FFFDF9',
                    borderColor: isDark
                      ? 'rgba(251, 191, 36, 0.42)'
                      : 'rgba(194, 103, 40, 0.34)',
                    ...(Platform.OS === 'web'
                      ? ({
                          boxShadow: isDark
                            ? '0 2px 6px rgba(0, 0, 0, 0.45)'
                            : '0 2px 6px rgba(24, 38, 32, 0.14)',
                        } as unknown as ViewStyle)
                      : {}),
                  },
                ]}
              >
                <Animated.View style={{ opacity: lockPulse }}>
                  <LockIcon size={10} color={warm} strokeWidth={2.2} />
                </Animated.View>
              </View>
            ) : null}
          </View>

          <View style={s.bookCopy}>
            <View style={s.bookTitleRow}>
              <Text
                style={[s.bookTitle, { color: palette.ink }]}
                numberOfLines={1}
              >
                {bookMeta.displayTitle}
              </Text>
              {bookMeta.sourceBadge && bookMeta.sourceBadge !== bookMeta.displayTitle ? (
                <View
                  style={[
                    s.statusPill,
                    {
                      backgroundColor: bookMeta.isShelfBook ? pineSoft : slotBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      s.statusPillText,
                      { color: bookMeta.isShelfBook ? pine : palette.muted },
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {bookMeta.sourceBadge}
                  </Text>
                </View>
              ) : null}
              {localOnly ? (
                <View style={[s.statusPill, { backgroundColor: warmSoft }]}>
                  <Text style={[s.statusPillText, { color: warm }, WEB_NOWRAP_STYLE]}>
                    仅本机
                  </Text>
                </View>
              ) : null}
            </View>

            <Text
              style={[s.bookSecondary, { color: palette.muted }]}
              numberOfLines={1}
            >
              {bookMeta.secondaryLine}
            </Text>

            <Text style={[s.bookVisionLine, { color: palette.subtle }]} numberOfLines={1}>
              当前视野 · {scopeMeta.badge}
            </Text>
          </View>
        </View>

        {boundPassage ? (
          <View
            testID="grounding-excerpt-box"
            style={[s.quoteBox, { backgroundColor: quoteBg }]}
          >
            <View pointerEvents="none" style={[s.quoteAccentBar, { backgroundColor: pine }]} />
            <Text style={[s.quoteText, { color: palette.ink }]} numberOfLines={3}>
              “{boundPassage}”
            </Text>
            {onClearBoundPassage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除选段"
                onPress={onClearBoundPassage}
                hitSlop={resolveTouchHitSlop(28)}
                style={[s.clearPassageBtn, WEB_NO_OUTLINE_STYLE]}
              >
                <Text style={[s.clearPassageText, { color: pine }]}>
                  清除选段
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : cleanedExcerpt ? (
          <View
            testID="grounding-excerpt-box"
            style={[s.quoteBox, { backgroundColor: quoteBg }]}
          >
            <View pointerEvents="none" style={[s.quoteAccentBar, { backgroundColor: pine }]} />
            <Text style={[s.quoteText, { color: palette.ink }]} numberOfLines={3}>
              {cleanedExcerpt}
            </Text>
          </View>
        ) : null}
      </View>

      {/* 3. Refined Warm Opening Hint Strip with One-Tap Copy */}
      {sampleExpression.trim() ? (
        <View
          testID="grounding-sample-strip"
          {...webRevealAttr}
          style={[
            s.sampleStrip,
            { backgroundColor: warmSoft, borderColor: warmBorder },
            Platform.OS === 'web'
              ? ({ animationDelay: '105ms' } as unknown as ViewStyle)
              : null,
          ]}
        >
          <View style={s.sampleHeadRow}>
            <View style={s.sampleLabelWrap}>
              <SparkIcon size={12} color={warm} />
              <Text style={[s.sampleLabel, { color: warm }]} numberOfLines={1}>
                {sampleLabel} · {difficultyLabel}
              </Text>
            </View>
            <Pressable
              testID="grounding-copy-sample-btn"
              accessibilityRole="button"
              accessibilityLabel={copiedSample ? '已复制开头示例' : '复制开头示例'}
              onPress={() => void handleCopySample()}
              hitSlop={resolveTouchHitSlop(30)}
              {...webPillAttr}
              style={[
                s.copyPill,
                {
                  backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.08)'
                    : 'rgba(255, 255, 255, 0.86)',
                },
                WEB_NO_OUTLINE_STYLE,
              ]}
            >
              <View
                key={`copy-ico-${copiedSample ? 'done' : 'idle'}`}
                {...webCopyPopAttr}
                style={s.copyPillInner}
              >
                {copiedSample ? (
                  <CheckIcon size={11} color={pine} strokeWidth={2.6} />
                ) : (
                  <CopyIcon size={11} color={warm} />
                )}
                <Text
                  style={[
                    s.copyPillText,
                    { color: copiedSample ? pine : warm },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {copiedSample ? '已复制' : '复制'}
                </Text>
              </View>
            </Pressable>
          </View>
          <Text selectable style={[s.sampleText, { color: palette.ink }]}>
            {sampleExpression}
          </Text>
        </View>
      ) : null}

      {/* 4. Dual Action Footer (换本书 + 打开原书阅读 ›) */}
      <View
        {...webRevealAttr}
        style={[
          s.footerRow,
          Platform.OS === 'web'
            ? ({ animationDelay: '140ms' } as unknown as ViewStyle)
            : null,
        ]}
      >
        {onOpenBook ? (
          <>
            <Pressable
              testID="grounding-switch-book-btn"
              accessibilityRole="button"
              accessibilityLabel="换一本书"
              onPress={onSwitchBook}
              {...webPillAttr}
              style={({ pressed }) => [
                s.switchBtn,
                {
                  backgroundColor: slotBg,
                  borderColor: glassBorder,
                },
                WEB_NO_OUTLINE_STYLE,
                pressed && s.pressed,
              ]}
            >
              <LinkBookIcon size={14} color={palette.muted} />
              <Text style={[s.switchBtnText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
                换本书
              </Text>
            </Pressable>

            <Pressable
              testID="grounding-open-book-btn"
              accessibilityRole="button"
              accessibilityLabel="打开原书阅读"
              onPress={onOpenBook}
              {...webShimmerPillAttr}
              style={({ pressed }) => [
                s.openBookBtn,
                {
                  backgroundColor: pine,
                  ...(Platform.OS === 'web'
                    ? ({ boxShadow: `0 6px 18px ${pineGlow}` } as unknown as ViewStyle)
                    : {}),
                },
                WEB_NO_OUTLINE_STYLE,
                pressed && s.pressed,
              ]}
            >
              <Text style={[s.openBookText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                打开原书阅读
              </Text>
              <ChevronIcon size={13} color={pineBtnText} />
            </Pressable>
          </>
        ) : (
          <Pressable
            testID="grounding-switch-book-btn"
            accessibilityRole="button"
            accessibilityLabel="选择一本书作为依据"
            onPress={onSwitchBook}
            {...webShimmerPillAttr}
            style={({ pressed }) => [
              s.openBookBtn,
              {
                backgroundColor: pine,
                ...(Platform.OS === 'web'
                  ? ({ boxShadow: `0 6px 18px ${pineGlow}` } as unknown as ViewStyle)
                  : {}),
              },
              WEB_NO_OUTLINE_STYLE,
              pressed && s.pressed,
            ]}
          >
            <Text style={[s.openBookText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
              选择一本书作为依据
            </Text>
            <ChevronIcon size={13} color={pineBtnText} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {
    gap: 14,
    paddingBottom: 6,
  },
  scopeSection: {
    gap: 9,
  },
  segmentedTrack: {
    borderRadius: 13,
    padding: 3,
  },
  segmentedInner: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
  },
  segmentedThumb: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: 10,
    borderWidth: 0.75,
  },
  segmentedTab: {
    flex: 1,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  segmentedLabel: {
    fontSize: 13,
    lineHeight: 17,
  },
  whisperPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  whisperText: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
    flexShrink: 1,
  },
  bookCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  bookHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  miniCoverWrap: {
    position: 'relative',
    width: 44,
    height: 60,
    flexShrink: 0,
  },
  miniCoverImage: {
    width: 44,
    height: 60,
    borderRadius: 9,
  },
  miniCoverFallback: {
    width: 44,
    height: 60,
    borderRadius: 9,
    paddingLeft: 9,
    paddingRight: 5,
    paddingVertical: 7,
    justifyContent: 'flex-start',
    overflow: 'hidden',
  },
  miniCoverSpine: {
    position: 'absolute',
    left: 4,
    top: 5,
    bottom: 5,
    width: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.26)',
  },
  miniCoverTitle: {
    color: '#F5FAF7',
    fontSize: 9.5,
    fontWeight: '800',
    lineHeight: 12,
  },
  miniLockBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 19,
    height: 19,
    borderRadius: 9.5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bookCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  bookTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bookTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    flexShrink: 1,
  },
  statusPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  statusPillText: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '700',
  },
  bookSecondary: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  bookVisionLine: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '500',
  },
  quoteBox: {
    position: 'relative',
    borderRadius: 12,
    overflow: 'hidden',
    paddingLeft: 14,
    paddingRight: 11,
    paddingVertical: 9,
    gap: 6,
  },
  quoteAccentBar: {
    position: 'absolute',
    left: 0,
    top: 8,
    bottom: 8,
    width: 3,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
  },
  quoteText: {
    fontFamily: DAWN_SERIF,
    fontSize: 13,
    lineHeight: 20,
  },
  clearPassageBtn: {
    alignSelf: 'flex-end',
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  clearPassageText: {
    fontSize: 12,
    fontWeight: '700',
  },
  sampleStrip: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 7,
  },
  sampleHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sampleLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  sampleLabel: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    flexShrink: 1,
  },
  copyPill: {
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 5,
    justifyContent: 'center',
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  copyPillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  copyPillText: {
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '700',
  },
  sampleText: {
    fontSize: 13.5,
    lineHeight: 21,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
    paddingBottom: 10,
  },
  switchBtn: {
    height: 44,
    paddingHorizontal: 15,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
  },
  switchBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  openBookBtn: {
    flex: 1,
    height: 44,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  openBookText: {
    fontSize: 14,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.8,
  },
});
