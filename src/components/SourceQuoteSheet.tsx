import React, {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { radius, resolveTouchHitSlop, type AppSurfacePalette } from '../theme/tokens';
import { LinkBookIcon } from './Icons';
import { useReduceMotion, useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

export interface SourceQuoteSheetProps {
  visible: boolean;
  onClose: () => void;
  cardTitle: string;
  sectionLabel?: string | null;
  rawSourceText?: string | null;
  highlightExcerpt?: string | null;
  summaryFallback?: string | null;
  onPracticeCard?: () => void;
}

export interface SourceHighlightRange {
  readonly start: number;
  readonly end: number;
}

interface NormalizedTextMap {
  readonly text: string;
  readonly indexMap: readonly number[];
}

interface SourceParagraph {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const SHEET_ENTER_MS = 230;
const SHEET_EXIT_MS = 160;
const SHEET_SLIDE_DISTANCE = 36;

interface BrowserWindowKeyEvent {
  key?: string;
}

interface BrowserWindowLike {
  addEventListener?: (
    event: 'keydown',
    listener: (e: BrowserWindowKeyEvent) => void,
  ) => void;
  removeEventListener?: (
    event: 'keydown',
    listener: (e: BrowserWindowKeyEvent) => void,
  ) => void;
}

function buildNormalizedMap(input: string): NormalizedTextMap {
  let normalized = '';
  const indexMap: number[] = [];
  let prevWasSpace = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';
    if (/\s/.test(ch)) {
      if (normalized.length > 0 && !prevWasSpace) {
        normalized += ' ';
        indexMap.push(i);
        prevWasSpace = true;
      }
    } else {
      normalized += ch.toLowerCase();
      indexMap.push(i);
      prevWasSpace = false;
    }
  }

  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    indexMap.pop();
  }

  return { text: normalized, indexMap };
}

function stripQuoteDecorators(input: string): string {
  return input
    .trim()
    .replace(/^[「『“"'《【(\s.…·•\-]+/, '')
    .replace(/[」』”"'》】)\s.…·•\-]+$/, '')
    .trim();
}

function matchViaNormalizedMap(
  rawSourceText: string,
  normalizedSource: NormalizedTextMap,
  candidate: string,
): SourceHighlightRange | null {
  const cleaned = candidate.trim();
  if (cleaned.length < 2) {
    return null;
  }

  const exactIdx = rawSourceText.indexOf(cleaned);
  if (exactIdx >= 0) {
    return { start: exactIdx, end: exactIdx + cleaned.length };
  }

  const lowerRaw = rawSourceText.toLowerCase();
  const lowerIdx = lowerRaw.indexOf(cleaned.toLowerCase());
  if (lowerIdx >= 0) {
    return { start: lowerIdx, end: lowerIdx + cleaned.length };
  }

  const normalizedQuery = buildNormalizedMap(cleaned).text;
  if (normalizedQuery.length < 2) {
    return null;
  }

  const normIdx = normalizedSource.text.indexOf(normalizedQuery);
  if (normIdx < 0) {
    return null;
  }

  const origStart = normalizedSource.indexMap[normIdx];
  const origLastChar =
    normalizedSource.indexMap[normIdx + normalizedQuery.length - 1];
  if (origStart === undefined || origLastChar === undefined) {
    return null;
  }

  return { start: origStart, end: origLastChar + 1 };
}

/**
 * 在原文 `rawSourceText` 中定位 `highlightExcerpt`（支持精确匹配、空白归一化与核心子句匹配）。
 * 绝不伪造出处：若无法可靠匹配真实片段则返回 null。
 */
export function findSourceHighlightRange(
  rawSourceText: string | null | undefined,
  highlightExcerpt: string | null | undefined,
): SourceHighlightRange | null {
  const source = rawSourceText?.trim();
  const excerpt = highlightExcerpt?.trim();
  if (!source || !excerpt || !rawSourceText) {
    return null;
  }

  const normalizedSource = buildNormalizedMap(rawSourceText);

  // 1. 直接匹配原摘录
  const direct = matchViaNormalizedMap(rawSourceText, normalizedSource, excerpt);
  if (direct) {
    return direct;
  }

  // 2. 去除首尾引号与省略号后匹配
  const stripped = stripQuoteDecorators(excerpt);
  if (stripped && stripped !== excerpt) {
    const strippedMatch = matchViaNormalizedMap(
      rawSourceText,
      normalizedSource,
      stripped,
    );
    if (strippedMatch) {
      return strippedMatch;
    }
  }

  // 3. 按标点拆分为核心子句，优先匹配最长有效子句（长度 >= 4）
  const baseForClauses = stripped || excerpt;
  const clauses = baseForClauses
    .split(/[。！？；.!?\n，,、：:]+/)
    .map((part) => stripQuoteDecorators(part))
    .filter((part) => part.replace(/\s+/g, '').length >= 4)
    .sort((a, b) => b.length - a.length);

  for (const clause of clauses) {
    const clauseMatch = matchViaNormalizedMap(
      rawSourceText,
      normalizedSource,
      clause,
    );
    if (clauseMatch) {
      return clauseMatch;
    }
  }

  // 4. 长摘录滑动核心窗口兜底（仅接受连续 >= 6 个有效字符的真实子串）
  const compact = baseForClauses.replace(/\s+/g, ' ').trim();
  if (compact.length >= 8) {
    const windowSizes = [14, 10, 6];
    for (const size of windowSizes) {
      if (compact.length < size) continue;
      const step = Math.max(2, Math.floor(size / 2));
      for (let pos = 0; pos <= compact.length - size; pos += step) {
        const slice = compact.slice(pos, pos + size).trim();
        if (slice.replace(/\s+/g, '').length < 6) continue;
        const winMatch = matchViaNormalizedMap(
          rawSourceText,
          normalizedSource,
          slice,
        );
        if (winMatch) {
          return winMatch;
        }
      }
    }
  }

  return null;
}

function splitParagraphsWithOffsets(rawText: string): SourceParagraph[] {
  const paragraphs: SourceParagraph[] = [];
  const regex = /[^\r\n]+/g;
  let match: RegExpExecArray | null = regex.exec(rawText);

  while (match !== null) {
    const text = match[0];
    if (text.trim().length > 0) {
      paragraphs.push({
        text,
        start: match.index,
        end: match.index + text.length,
      });
    }
    match = regex.exec(rawText);
  }

  return paragraphs;
}

function CloseIcon({
  size = 18,
  color = '#302A25',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6 6l12 12M18 6L6 18"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function SourceQuoteSheet({
  visible,
  onClose,
  cardTitle,
  sectionLabel,
  rawSourceText,
  highlightExcerpt,
  summaryFallback,
  onPracticeCard,
}: SourceQuoteSheetProps): React.JSX.Element | null {
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const { isWide, isCompact, height } = useResponsiveLayout();
  const safeInsets = useContext(SafeAreaInsetsContext) ?? {
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  };
  const reduceMotion = useReduceMotion();
  const useNativeDriver = Platform.OS !== 'web';

  const [mounted, setMounted] = useState<boolean>(visible);
  const visibleRef = useRef<boolean>(visible);
  visibleRef.current = visible;

  const backdropOpacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const sheetOpacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const sheetTranslateY = useRef(
    new Animated.Value(visible || reduceMotion ? 0 : SHEET_SLIDE_DISTANCE),
  ).current;

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const hasAutoScrolledRef = useRef<boolean>(false);

  // 230ms 滑入+淡入（减少动态效果模式下直接显示）
  useEffect(() => {
    backdropOpacity.stopAnimation();
    sheetOpacity.stopAnimation();
    sheetTranslateY.stopAnimation();

    if (visible) {
      hasAutoScrolledRef.current = false;
      setMounted(true);

      if (reduceMotion) {
        backdropOpacity.setValue(1);
        sheetOpacity.setValue(1);
        sheetTranslateY.setValue(0);
        return;
      }

      backdropOpacity.setValue(0);
      sheetOpacity.setValue(0.5);
      sheetTranslateY.setValue(SHEET_SLIDE_DISTANCE);

      const enterAnim = Animated.parallel([
        Animated.timing(backdropOpacity, {
          toValue: 1,
          duration: SHEET_ENTER_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
        Animated.timing(sheetOpacity, {
          toValue: 1,
          duration: SHEET_ENTER_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
        Animated.timing(sheetTranslateY, {
          toValue: 0,
          duration: SHEET_ENTER_MS,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
      ]);
      enterAnim.start();

      return () => {
        enterAnim.stop();
      };
    }

    if (!mounted) {
      return;
    }

    if (reduceMotion) {
      backdropOpacity.setValue(0);
      sheetOpacity.setValue(0);
      sheetTranslateY.setValue(0);
      setMounted(false);
      return;
    }

    const exitAnim = Animated.parallel([
      Animated.timing(backdropOpacity, {
        toValue: 0,
        duration: SHEET_EXIT_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver,
      }),
      Animated.timing(sheetOpacity, {
        toValue: 0,
        duration: SHEET_EXIT_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver,
      }),
      Animated.timing(sheetTranslateY, {
        toValue: 28,
        duration: SHEET_EXIT_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver,
      }),
    ]);
    exitAnim.start(({ finished }) => {
      if (finished && !visibleRef.current) {
        setMounted(false);
      }
    });

    return () => {
      exitAnim.stop();
    };
  }, [
    backdropOpacity,
    mounted,
    reduceMotion,
    sheetOpacity,
    sheetTranslateY,
    useNativeDriver,
    visible,
  ]);

  // 切换出处内容时重置自动定位标记
  useEffect(() => {
    hasAutoScrolledRef.current = false;
  }, [rawSourceText, highlightExcerpt]);

  // Web Escape 键关闭支持
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) {
      return;
    }
    const win = (globalThis as { window?: BrowserWindowLike }).window;
    if (typeof win?.addEventListener !== 'function') {
      return;
    }

    const handleKeyDown = (event: BrowserWindowKeyEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    win.addEventListener('keydown', handleKeyDown);
    return () => {
      win.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [onClose, visible]);

  const trimmedRawSource = rawSourceText?.trim() ?? '';
  const trimmedExcerpt = highlightExcerpt?.trim() ?? '';
  const trimmedSummary = summaryFallback?.trim() ?? '';

  const highlightRange = useMemo(
    () =>
      trimmedRawSource && trimmedExcerpt
        ? findSourceHighlightRange(rawSourceText, trimmedExcerpt)
        : null,
    [rawSourceText, trimmedExcerpt, trimmedRawSource],
  );

  const paragraphs = useMemo(
    () => (trimmedRawSource && rawSourceText ? splitParagraphsWithOffsets(rawSourceText) : []),
    [rawSourceText, trimmedRawSource],
  );

  const firstMatchedParagraphIndex = useMemo(() => {
    if (!highlightRange) return -1;
    return paragraphs.findIndex(
      (p) => p.end > highlightRange.start && p.start < highlightRange.end,
    );
  }, [highlightRange, paragraphs]);

  const handleMatchedParagraphLayout = (event: LayoutChangeEvent): void => {
    if (hasAutoScrolledRef.current || !visible) {
      return;
    }
    const y = event.nativeEvent.layout.y;
    hasAutoScrolledRef.current = true;
    scrollRef.current?.scrollTo({
      y: Math.max(0, y - 28),
      animated: !reduceMotion,
    });
  };

  if (!mounted) {
    return null;
  }

  const hasRawSource = trimmedRawSource.length > 0;
  const hasExcerpt = trimmedExcerpt.length > 0;
  const hasMatchedHighlight = hasRawSource && highlightRange !== null;
  const hasNoSourceEvidence = !hasRawSource && !hasExcerpt;
  const hasUnmatchedExcerpt =
    hasRawSource && hasExcerpt && highlightRange === null;

  const showSummaryTip =
    trimmedSummary.length > 0 &&
    trimmedSummary !== trimmedRawSource &&
    trimmedSummary !== trimmedExcerpt;

  const maxSheetHeight = Math.max(
    320,
    Math.round(height * (isWide ? 0.82 : 0.84)),
  );
  const bottomPadding = isWide
    ? 24
    : Math.max(safeInsets.bottom, 12) + 14;

  const handlePressPractice = (): void => {
    onPracticeCard?.();
    onClose();
  };

  const renderHighlightedParagraph = (
    para: SourceParagraph,
    index: number,
  ): React.JSX.Element => {
    const isMatchedPara =
      highlightRange !== null &&
      para.end > highlightRange.start &&
      para.start < highlightRange.end;

    const isFirstMatched = index === firstMatchedParagraphIndex;

    const isLastParagraph = index === paragraphs.length - 1;

    if (!isMatchedPara || !highlightRange) {
      return (
        <View
          key={`p-${para.start}`}
          style={[
            styles.paragraphBlock,
            isLastParagraph && styles.paragraphBlockLast,
          ]}
        >
          <Text style={styles.sourceParagraph}>{para.text}</Text>
        </View>
      );
    }

    const localStart = Math.max(0, highlightRange.start - para.start);
    const localEnd = Math.min(para.text.length, highlightRange.end - para.start);
    const before = para.text.slice(0, localStart);
    const matched = para.text.slice(localStart, localEnd);
    const after = para.text.slice(localEnd);

    return (
      <View
        key={`p-${para.start}`}
        style={[
          styles.paragraphBlock,
          isLastParagraph && styles.paragraphBlockLast,
        ]}
        onLayout={isFirstMatched ? handleMatchedParagraphLayout : undefined}
      >
        <Text style={styles.sourceParagraph}>
          {before}
          <Text style={styles.mark}>{matched}</Text>
          {after}
        </Text>
      </View>
    );
  };

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View
        style={[
          styles.modalRoot,
          isWide ? styles.modalRootWide : styles.modalRootNarrow,
        ]}
      >
        {/* 半透明遮罩（点击关闭） */}
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.backdrop,
            { opacity: backdropOpacity },
          ]}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="关闭原文出处弹窗"
          />
        </Animated.View>

        {/* 230ms 滑入暖纸抽屉 */}
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel="原文出处"
          style={[
            styles.sheet,
            isWide ? styles.sheetWide : styles.sheetNarrow,
            {
              maxHeight: maxSheetHeight,
              paddingBottom: bottomPadding,
              opacity: sheetOpacity,
              transform: [{ translateY: sheetTranslateY }],
            },
          ]}
        >
          {!isWide ? <View style={styles.handleBar} /> : null}

          {/* 头部：章节标签 + 卡片标题 + 右上角圆形关闭按钮 */}
          <View style={styles.headerRow}>
            <View style={styles.headerCopy}>
              {sectionLabel ? (
                <View style={styles.sectionRow}>
                  <LinkBookIcon size={13} color={palette.pine} />
                  <Text style={styles.sectionLabel} numberOfLines={2}>
                    {sectionLabel}
                  </Text>
                </View>
              ) : (
                <Text style={styles.sectionLabelMuted}>原文出处对照</Text>
              )}
              <Text
                style={[styles.title, isCompact && styles.titleCompact]}
                accessibilityRole="header"
                numberOfLines={2}
              >
                {cardTitle}
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭原文"
              hitSlop={resolveTouchHitSlop(36)}
              style={({ pressed }) => [
                styles.closeCircleBtn,
                pressed && styles.closeCircleBtnPressed,
              ]}
            >
              <CloseIcon size={17} color={palette.ink} />
            </Pressable>
          </View>

          {/* 诚实定位状态提示条 */}
          {hasMatchedHighlight ? (
            <View style={styles.statusChipMatched}>
              <View style={styles.statusDotMatched} />
              <Text style={styles.statusChipMatchedText}>
                已定位并高亮原文出处
              </Text>
            </View>
          ) : hasUnmatchedExcerpt ? (
            <View style={styles.statusChipNotice}>
              <Text style={styles.statusChipNoticeText}>
                未在原文中找到完全一致的片段，以下同时展示引用摘录与原文全文供核对
              </Text>
            </View>
          ) : !hasRawSource && hasExcerpt ? (
            <View style={styles.statusChipMatched}>
              <View style={styles.statusDotMatched} />
              <Text style={styles.statusChipMatchedText}>
                以下为本次检索命中的原文片段
              </Text>
            </View>
          ) : null}

          {/* 正文滚动区域 */}
          <ScrollView
            ref={scrollRef}
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator
          >
            {hasNoSourceEvidence ? (
              <View style={styles.emptyEvidenceCard}>
                <Text style={styles.emptyEvidenceTitle}>
                  当前知识卡暂无可定位的原文片段（缺少原文依据）
                </Text>
                <Text style={styles.emptyEvidenceDesc}>
                  该卡片尚未保存可逐字核对的原始文档正文，晴语不会编造或补写不存在的原文出处。
                </Text>
              </View>
            ) : hasRawSource ? (
              <>
                {hasUnmatchedExcerpt ? (
                  <View style={styles.unmatchedQuoteBox}>
                    <Text style={styles.unmatchedQuoteLabel}>引用片段</Text>
                    <Text style={styles.unmatchedQuoteText}>
                      {trimmedExcerpt}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.sourcePaper}>
                  {paragraphs.map((para, index) =>
                    renderHighlightedParagraph(para, index),
                  )}
                </View>
              </>
            ) : (
              <View style={styles.sourcePaper}>
                <Text style={styles.sourceParagraph}>
                  <Text style={styles.mark}>{trimmedExcerpt}</Text>
                </Text>
              </View>
            )}

            {showSummaryTip ? (
              <View style={styles.tipBox}>
                <Text style={styles.tipTitle}>
                  {hasNoSourceEvidence ? '摘要参考（非原文出处）' : '要点参考'}
                </Text>
                <Text style={styles.tipText}>{trimmedSummary}</Text>
              </View>
            ) : null}
          </ScrollView>

          {/* 底部操作按钮：回到回答（主） + 可选用这篇练一句（次） */}
          <View
            style={[
              styles.footerActions,
              !isCompact && onPracticeCard ? styles.footerActionsRow : null,
            ]}
          >
            {onPracticeCard ? (
              <Pressable
                {...(Platform.OS === 'web'
                  ? ({ dataSet: { cardLift: '1' } } as object)
                  : null)}
                onPress={handlePressPractice}
                accessibilityRole="button"
                accessibilityLabel="用这篇练一句"
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  !isCompact && styles.footerBtnHalf,
                  pressed && styles.secondaryBtnPressed,
                ]}
              >
                <Text style={styles.secondaryBtnText}>用这篇练一句</Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="回到回答"
              style={({ pressed }) => [
                styles.primaryBtn,
                !isCompact && onPracticeCard ? styles.footerBtnHalf : null,
                pressed && styles.primaryBtnPressed,
              ]}
            >
              <Text style={styles.primaryBtnText}>回到回答</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const primarySolidBg = isDark ? '#18755A' : palette.pine;
  const primarySolidPressed = isDark ? '#135E48' : palette.pineDark;
  const webCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
            : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
        } as object)
      : null;
  const webSheetGlass =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(24px) saturate(160%)',
          WebkitBackdropFilter: 'blur(24px) saturate(160%)',
          boxShadow: isDark
            ? '0 18px 48px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
            : '0 12px 36px rgba(25, 74, 59, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
        } as object)
      : null;
  const webBackdropBlur =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(10px) saturate(135%)',
          WebkitBackdropFilter: 'blur(10px) saturate(135%)',
        } as object)
      : null;

  return StyleSheet.create({
    modalRoot: {
      flex: 1,
    },
    modalRootNarrow: {
      justifyContent: 'flex-end',
    },
    modalRootWide: {
      justifyContent: 'center',
      alignItems: 'center',
      padding: 24,
    },
    backdrop: {
      backgroundColor: isDark ? 'rgba(4, 6, 10, 0.68)' : 'rgba(24, 30, 27, 0.36)',
      ...webBackdropBlur,
    },
    sheet: {
      backgroundColor: isDark ? 'rgba(18, 22, 31, 0.94)' : 'rgba(255, 254, 250, 0.96)',
      borderColor: palette.hairlineStrong,
      shadowColor: isDark ? '#000000' : '#1B211E',
      shadowOpacity: isDark ? 0.42 : 0.16,
      shadowRadius: 28,
      shadowOffset: { width: 0, height: -6 },
      elevation: 12,
      ...webSheetGlass,
    },
    sheetNarrow: {
      width: '100%',
      borderTopLeftRadius: 26,
      borderTopRightRadius: 26,
      borderTopWidth: 1,
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    sheetWide: {
      width: '100%',
      maxWidth: 560,
      borderRadius: 26,
      borderWidth: 1,
      paddingHorizontal: 24,
      paddingTop: 24,
    },
    handleBar: {
      width: 40,
      height: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(25, 74, 59, 0.20)',
      alignSelf: 'center',
      marginBottom: 16,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 12,
      marginBottom: 12,
    },
    headerCopy: {
      flex: 1,
      minWidth: 0,
    },
    sectionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginBottom: 4,
    },
    sectionLabel: {
      fontSize: 12.5,
      lineHeight: 18,
      color: palette.pine,
      fontWeight: '600',
      flexShrink: 1,
    },
    sectionLabelMuted: {
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
      marginBottom: 4,
    },
    title: {
      fontSize: 19,
      lineHeight: 26,
      fontWeight: '700',
      color: palette.ink,
      letterSpacing: -0.2,
    },
    titleCompact: {
      fontSize: 17,
      lineHeight: 24,
    },
    closeCircleBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    closeCircleBtnPressed: {
      backgroundColor: palette.surfaceSubtle,
    },
    statusChipMatched: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 6,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: radius.pill,
      marginBottom: 12,
    },
    statusDotMatched: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: palette.pine,
    },
    statusChipMatchedText: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: '600',
      color: palette.pine,
    },
    statusChipNotice: {
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 12,
    },
    statusChipNoticeText: {
      fontSize: 12.5,
      lineHeight: 18,
      color: isDark ? '#FFD099' : '#9C5A14',
    },
    scrollArea: {
      flexGrow: 0,
    },
    scrollContent: {
      paddingBottom: 8,
      gap: 12,
    },
    sourcePaper: {
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 16,
      ...webCardShadow,
    },
    paragraphBlock: {
      marginBottom: 12,
    },
    paragraphBlockLast: {
      marginBottom: 0,
    },
    sourceParagraph: {
      fontSize: 15,
      lineHeight: 28,
      color: palette.ink,
    },
    mark: {
      backgroundColor: isDark ? 'rgba(255, 196, 92, 0.28)' : '#FFDFAA',
      color: isDark ? '#FFF4DB' : palette.ink,
      fontWeight: '600',
    },
    unmatchedQuoteBox: {
      borderLeftWidth: 3,
      borderLeftColor: palette.pine,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
    },
    unmatchedQuoteLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
      marginBottom: 4,
    },
    unmatchedQuoteText: {
      fontSize: 14,
      lineHeight: 22,
      color: palette.ink,
    },
    emptyEvidenceCard: {
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 16,
      padding: 16,
      gap: 8,
      ...webCardShadow,
    },
    emptyEvidenceTitle: {
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '600',
      color: palette.ink,
    },
    emptyEvidenceDesc: {
      fontSize: 13,
      lineHeight: 20,
      color: palette.muted,
    },
    tipBox: {
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 12,
      gap: 4,
    },
    tipTitle: {
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '700',
      color: palette.pine,
    },
    tipText: {
      fontSize: 13.5,
      lineHeight: 22,
      color: isDark ? '#D2F2E5' : '#245846',
    },
    footerActions: {
      marginTop: 16,
      gap: 12,
    },
    footerActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    footerBtnHalf: {
      flex: 1,
    },
    primaryBtn: {
      minHeight: 48,
      borderRadius: radius.pill,
      backgroundColor: primarySolidBg,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      paddingHorizontal: 20,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    primaryBtnPressed: {
      backgroundColor: primarySolidPressed,
    },
    primaryBtnText: {
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: '700',
    },
    secondaryBtn: {
      minHeight: 48,
      borderRadius: radius.pill,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      paddingHorizontal: 16,
      paddingVertical: 12,
      alignItems: 'center',
      justifyContent: 'center',
      ...webCardShadow,
    },
    secondaryBtnPressed: {
      backgroundColor: palette.surfaceSubtle,
    },
    secondaryBtnText: {
      color: palette.pine,
      fontSize: 15,
      fontWeight: '600',
    },
  });
}
