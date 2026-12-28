import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { ComicPreviewChapter } from '../../infrastructure/bookSource/comicPreviewClient';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import {
  getComicImageHeaders,
  resolveComicImageUrlForWeb,
} from './comicManifest';
import {
  buildTocRangeBuckets,
  FROSTED_GLASS_GRAIN_DATA_URI,
  getFloatingIslandGlassStyle,
  getFloatingIslandInnerChipBg,
  getFloatingIslandNativeBackdropProps,
  getFloatingIslandRimColor,
  type FrostedGlassTokens,
} from './frostedGlass';
import {
  computeTocReadingProgressPct,
  estimateTocScrollOffset,
  filterAndOrderTocChapters,
  parseChapterBadgeAndTitle,
} from './comicTocLogic';

export interface ComicTocFloatingSheetProps {
  visible: boolean;
  isWide: boolean;
  viewportHeight: number;
  glass: FrostedGlassTokens;
  bookTitle: string;
  bookCoverUrl?: string;
  offline: boolean;
  chapters: readonly ComicPreviewChapter[];
  activeChapterIdx: number;
  chaptersLoading: boolean;
  hasMoreChapters: boolean;
  loadingMoreChapters: boolean;
  loadMoreChaptersError: string | null;
  topSafePad: number;
  bottomSafePad: number;
  desktopBottomOffset?: number;
  desktopLeftOffset?: number;
  onSelectChapter: (idx: number) => void;
  onLoadMoreChapters: () => void;
  onLocateToast?: (label: string) => void;
  onClose: () => void;
}

function SearchGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
      <Circle cx={11} cy={11} r={7} stroke={color} strokeWidth={2.1} />
      <Path d="M20 20L16.5 16.5" stroke={color} strokeWidth={2.1} strokeLinecap="round" />
    </Svg>
  );
}

function SortGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
      <Path
        d="M7 4V20M7 20L4 17M7 20L10 17M17 20V4M17 4L14 7M17 4L20 7"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function GridGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Rect x={4} y={4} width={6} height={6} rx={1.4} stroke={color} strokeWidth={2} />
      <Rect x={14} y={4} width={6} height={6} rx={1.4} stroke={color} strokeWidth={2} />
      <Rect x={4} y={14} width={6} height={6} rx={1.4} stroke={color} strokeWidth={2} />
      <Rect x={14} y={14} width={6} height={6} rx={1.4} stroke={color} strokeWidth={2} />
    </Svg>
  );
}

function ListGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path d="M4 6H20M4 12H20M4 18H20" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function LocateGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Circle cx={12} cy={12} r={4} stroke={color} strokeWidth={2} />
      <Path d="M12 2V5M12 19V22M2 12H5M19 12H22" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function CloseGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
      <Path d="M6 6L18 18M18 6L6 18" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

function BookFallbackGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
      <Path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Path
        d="M6.5 2H20V22H6.5A2.5 2.5 0 0 1 4 19.5V4.5A2.5 2.5 0 0 1 6.5 2Z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ComicTocFloatingSheet({
  visible,
  isWide,
  viewportHeight,
  glass,
  bookTitle,
  bookCoverUrl,
  offline,
  chapters,
  activeChapterIdx,
  chaptersLoading,
  hasMoreChapters,
  loadingMoreChapters,
  loadMoreChaptersError,
  topSafePad,
  bottomSafePad,
  desktopBottomOffset = 142,
  desktopLeftOffset = 18,
  onSelectChapter,
  onLoadMoreChapters,
  onLocateToast,
  onClose,
}: ComicTocFloatingSheetProps): React.JSX.Element | null {
  const isWeb = Platform.OS === 'web';
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [rangeKey, setRangeKey] = useState<string>('all');

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const searchInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  const sheetAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const headerAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const bodyAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const sheenAnim = useRef(new Animated.Value(0)).current;
  const searchAnim = useRef(new Animated.Value(0)).current;
  const sortSpinAnim = useRef(new Animated.Value(0)).current;
  const listFlowAnim = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const locateFlashAnim = useRef(new Animated.Value(0)).current;
  const progressBarAnim = useRef(new Animated.Value(0)).current;
  const progressTrackWidthRef = useRef(180);
  const [progressTrackWidth, setProgressTrackWidth] = useState(180);

  const progressPct = computeTocReadingProgressPct(activeChapterIdx, chapters.length);

  const rangeBuckets = useMemo(
    () => buildTocRangeBuckets(chapters.length),
    [chapters.length]
  );

  const filteredChapters = useMemo(
    () =>
      filterAndOrderTocChapters(chapters, {
        query: searchQuery,
        rangeKey,
        rangeBuckets,
        order,
      }),
    [chapters, searchQuery, rangeKey, rangeBuckets, order]
  );

  // 打开 / 关闭浮岛弹簧 + 冰晶扫光动效
  useEffect(() => {
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        sheetAnim.setValue(1);
        headerAnim.setValue(1);
        bodyAnim.setValue(1);
        progressBarAnim.setValue(progressPct);
        sheenAnim.setValue(0);
        return;
      }
      sheetAnim.setValue(0);
      headerAnim.setValue(0);
      bodyAnim.setValue(0);
      sheenAnim.setValue(0);
      progressBarAnim.setValue(0);

      const enter = Animated.parallel([
        Animated.spring(sheetAnim, {
          toValue: 1,
          tension: 210,
          friction: 20,
          useNativeDriver: !isWeb,
        }),
        Animated.stagger(48, [
          Animated.spring(headerAnim, {
            toValue: 1,
            tension: 220,
            friction: 19,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(bodyAnim, {
            toValue: 1,
            tension: 205,
            friction: 19,
            useNativeDriver: !isWeb,
          }),
        ]),
        Animated.timing(progressBarAnim, {
          toValue: progressPct / 100,
          duration: 460,
          delay: 120,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: !isWeb,
        }),
        Animated.sequence([
          Animated.delay(130),
          Animated.timing(sheenAnim, {
            toValue: 1,
            duration: 600,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: !isWeb,
          }),
        ]),
      ]);
      enter.start();
      return () => enter.stop();
    }

    if (!mounted) return;
    const exit = Animated.timing(sheetAnim, {
      toValue: 0,
      duration: reduceMotion ? 90 : 185,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: !isWeb,
    });
    exit.start(({ finished }) => {
      if (finished) setMounted(false);
    });
    return () => exit.stop();
  }, [
    visible,
    mounted,
    reduceMotion,
    progressPct,
    sheetAnim,
    headerAnim,
    bodyAnim,
    sheenAnim,
    progressBarAnim,
    isWeb,
  ]);

  // 实时更新进度条宽度（GPU transform scaleX + translateX，零 layout 重算）
  useEffect(() => {
    if (!visible) return;
    if (reduceMotion) {
      progressBarAnim.setValue(progressPct / 100);
      return;
    }
    const anim = Animated.timing(progressBarAnim, {
      toValue: progressPct / 100,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: !isWeb,
    });
    anim.start();
    return () => anim.stop();
  }, [progressPct, visible, reduceMotion, progressBarAnim, isWeb]);

  // 当前在看翡翠呼吸点循环
  useEffect(() => {
    if (!visible || reduceMotion) {
      pulseAnim.setValue(0);
      return;
    }
    pulseAnim.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 950,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: !isWeb,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 950,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: !isWeb,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [visible, reduceMotion, pulseAnim, isWeb]);

  // 搜索框折叠/展开弹性动效
  useEffect(() => {
    const anim = reduceMotion
      ? Animated.timing(searchAnim, {
          toValue: searchOpen ? 1 : 0,
          duration: 90,
          useNativeDriver: false,
        })
      : Animated.spring(searchAnim, {
          toValue: searchOpen ? 1 : 0,
          tension: 235,
          friction: 21,
          useNativeDriver: false,
        });
    anim.start();
    if (searchOpen) {
      const t = setTimeout(() => searchInputRef.current?.focus(), 140);
      return () => {
        clearTimeout(t);
        anim.stop();
      };
    }
    return () => anim.stop();
  }, [searchOpen, searchAnim, reduceMotion]);

  const triggerListKineticReflow = useCallback(() => {
    if (reduceMotion) return;
    listFlowAnim.setValue(0.35);
    Animated.spring(listFlowAnim, {
      toValue: 1,
      tension: 230,
      friction: 20,
      useNativeDriver: !isWeb,
    }).start();
  }, [listFlowAnim, reduceMotion, isWeb]);

  const handleToggleSort = useCallback(() => {
    const nextOrder = order === 'asc' ? 'desc' : 'asc';
    setOrder(nextOrder);
    if (!reduceMotion) {
      Animated.spring(sortSpinAnim, {
        toValue: nextOrder === 'desc' ? 1 : 0,
        tension: 240,
        friction: 16,
        useNativeDriver: !isWeb,
      }).start();
    } else {
      sortSpinAnim.setValue(nextOrder === 'desc' ? 1 : 0);
    }
    triggerListKineticReflow();
  }, [order, sortSpinAnim, triggerListKineticReflow, reduceMotion, isWeb]);

  const handleToggleViewMode = useCallback(() => {
    setViewMode((prev) => (prev === 'grid' ? 'list' : 'grid'));
    triggerListKineticReflow();
  }, [triggerListKineticReflow]);

  const handleSelectRange = useCallback(
    (nextKey: string) => {
      setRangeKey(nextKey);
      if (searchQuery) setSearchQuery('');
      triggerListKineticReflow();
      scrollRef.current?.scrollTo({ y: 0, animated: !reduceMotion });
    },
    [searchQuery, triggerListKineticReflow, reduceMotion]
  );

  const handleToggleSearch = useCallback(() => {
    setSearchOpen((prev) => {
      if (prev) setSearchQuery('');
      return !prev;
    });
  }, []);

  const handleLocateCurrent = useCallback(() => {
    setSearchQuery('');
    setSearchOpen(false);
    setRangeKey('all');
    const visualIdx =
      order === 'desc'
        ? Math.max(0, chapters.length - 1 - activeChapterIdx)
        : activeChapterIdx;
    const targetY = estimateTocScrollOffset(visualIdx, viewMode);
    setTimeout(() => {
      scrollRef.current?.scrollTo({ y: targetY, animated: !reduceMotion });
    }, 30);

    if (!reduceMotion) {
      locateFlashAnim.setValue(0);
      Animated.sequence([
        Animated.timing(locateFlashAnim, {
          toValue: 1,
          duration: 180,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: !isWeb,
        }),
        Animated.timing(locateFlashAnim, {
          toValue: 0.25,
          duration: 160,
          useNativeDriver: !isWeb,
        }),
        Animated.timing(locateFlashAnim, {
          toValue: 1,
          duration: 170,
          useNativeDriver: !isWeb,
        }),
        Animated.timing(locateFlashAnim, {
          toValue: 0,
          duration: 280,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: !isWeb,
        }),
      ]).start();
    }

    const activeCh = chapters[activeChapterIdx];
    if (activeCh && onLocateToast) {
      const parsed = parseChapterBadgeAndTitle(activeCh, activeChapterIdx);
      onLocateToast(`${parsed.badge} ${parsed.cleanTitle}`);
    }
  }, [
    order,
    chapters,
    activeChapterIdx,
    viewMode,
    reduceMotion,
    locateFlashAnim,
    isWeb,
    onLocateToast,
  ]);

  if (!mounted) return null;

  const islandRim = getFloatingIslandRimColor(glass);
  const chipBg = getFloatingIslandInnerChipBg(glass);
  const dockGlassStyle = getFloatingIslandGlassStyle(glass, 'dock', isWeb);
  const dockBackdropProps = getFloatingIslandNativeBackdropProps(glass, 'dock');
  const accent = glass.isDark ? '#6EEBC0' : glass.accentBright;
  const trackBg = glass.isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(22, 42, 34, 0.08)';
  const webNowrap = isWeb ? ({ whiteSpace: 'nowrap' } as unknown as object) : undefined;
  const webIslandProps = isWeb ? ({ dataSet: { liquidIsland: '1' } } as object) : {};
  const webBtnProps = isWeb ? ({ dataSet: { dockTab: '1' } } as object) : {};

  // 计算浮岛高度：手机端留出顶部 ~26% 漫画透景，桌面端紧凑悬停于底栏上方
  const bottom = isWide ? desktopBottomOffset : bottomSafePad + 12;
  const available = Math.max(0, viewportHeight - topSafePad - bottom - 10);
  const contentHeight = chaptersLoading || hasMoreChapters ? available : 212 + chapters.length * 54;
  const sheetHeight = Math.min(available, contentHeight, isWide
    ? 480
    : Math.min(560, Math.max(340, Math.round(viewportHeight * 0.68))));

  const sheetTranslateY = sheetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 36, 0],
  });
  const sheetScale = sheetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.94, 1],
  });
  const headerY = headerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 10, 0],
  });
  const bodyY = bodyAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 14, 0],
  });
  const sheenX = sheenAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-180, 460],
  });
  const sheenOpacity = sheenAnim.interpolate({
    inputRange: [0, 0.2, 0.8, 1],
    outputRange: [0, 0.38, 0.22, 0],
  });
  const searchHeight = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 42],
  });
  const searchMarginTop = searchAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 2],
  });
  const sortRotate = sortSpinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });
  const listFlowY = listFlowAnim.interpolate({
    inputRange: [0.35, 1],
    outputRange: [reduceMotion ? 0 : 8, 0],
  });
  const pulseScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.92, 1.32],
  });
  const pulseOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.52],
  });
  const locateCardScale = locateFlashAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.045],
  });
  const progressBarTranslateX = progressBarAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-progressTrackWidth / 2, 0],
  });

  const coverSource = bookCoverUrl
    ? (() => {
        const uri = isWeb ? resolveComicImageUrlForWeb(bookCoverUrl) || bookCoverUrl : bookCoverUrl;
        const headers = isWeb ? undefined : getComicImageHeaders(bookCoverUrl);
        return headers ? { uri, headers } : { uri };
      })()
    : null;

  return (
    <View style={styles.backdropWrap} pointerEvents="box-none">
      {/* 极轻点击外部关闭层（保留上方漫画实景呼吸感） */}
      <Animated.View
        pointerEvents={visible ? 'auto' : 'none'}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: glass.isDark ? 'rgba(0, 0, 0, 0.22)' : 'rgba(15, 28, 22, 0.12)',
            opacity: sheetAnim,
          },
        ]}
      >
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="关闭章节目录"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* 方案 A · 冰透双列浮岛目录 */}
      <Animated.View
        {...webIslandProps}
        testID="comic-toc-floating-sheet"
        accessibilityViewIsModal
        style={[
          styles.floatingIsland,
          isWide ? styles.floatingIslandWide : styles.floatingIslandMobile,
          dockGlassStyle as object,
          {
            height: sheetHeight,
            borderColor: islandRim,
            bottom,
            ...(isWide ? { left: desktopLeftOffset } : null),
            opacity: sheetAnim,
            transform: [{ translateY: sheetTranslateY }, { scale: sheetScale }],
          },
        ]}
      >
        <FrostedGlassBackdrop
          variant={glass.key}
          kind="bottom"
          borderRadius={28}
          webStyleHandled
          {...dockBackdropProps}
          tintColor={glass.islandBase ?? dockBackdropProps.tintColor}
        />

        {isWeb ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: 0.04,
                backgroundImage: FROSTED_GLASS_GRAIN_DATA_URI,
              } as object,
            ]}
          />
        ) : null}

        {/* 进场冰晶扫光 */}
        {!reduceMotion ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sheenBeam,
              {
                opacity: sheenOpacity,
                backgroundColor: glass.isDark
                  ? 'rgba(255, 255, 255, 0.16)'
                  : 'rgba(255, 255, 255, 0.62)',
                transform: [{ translateX: sheenX }, { rotate: '18deg' }],
              },
            ]}
          />
        ) : null}

        <View style={styles.innerStack}>
          {/* 1. 精简 1 层头部：书封 + 书名 + 阅读进度条 + 搜索/正倒序/关闭三圆钮 */}
          <Animated.View
            style={[
              styles.headerRow,
              { opacity: headerAnim, transform: [{ translateY: headerY }] },
            ]}
          >
            <View
              style={[
                styles.coverThumb,
                { borderColor: islandRim, backgroundColor: glass.accent },
                isWeb &&
                  ({
                    backgroundImage: 'linear-gradient(145deg, #25916A 0%, #E7A857 100%)',
                  } as object),
              ]}
            >
              {coverSource ? (
                <Image source={coverSource} resizeMode="cover" style={StyleSheet.absoluteFill} />
              ) : (
                <BookFallbackGlyph color="#FFFFFF" />
              )}
            </View>

            <View style={styles.headerCopy}>
              <View style={styles.titleLine}>
                <Text numberOfLines={1} style={[styles.bookTitle, { color: glass.ink }]}>
                  {bookTitle}
                </Text>
                <View style={[styles.progressPill, { backgroundColor: glass.accentSoft }]}>
                  <Text style={[styles.progressPillText, { color: accent }, webNowrap]}>
                    {Math.min(activeChapterIdx + 1, Math.max(1, chapters.length))}/{chapters.length}
                    {hasMoreChapters ? '+' : ''}话
                  </Text>
                </View>
              </View>
              <View style={styles.progressTrackRow}>
                <View
                  style={[styles.progressTrack, { backgroundColor: trackBg }]}
                  onLayout={(e) => {
                    const w = e.nativeEvent.layout.width;
                    if (w > 0 && Math.abs(w - progressTrackWidthRef.current) > 1) {
                      progressTrackWidthRef.current = w;
                      setProgressTrackWidth(w);
                    }
                  }}
                >
                  <Animated.View
                    style={[
                      styles.progressFill,
                      {
                        width: '100%',
                        backgroundColor: accent,
                        transform: [
                          { translateX: progressBarTranslateX },
                          { scaleX: progressBarAnim },
                        ],
                      },
                    ]}
                  />
                </View>
                <Text style={[styles.progressSubText, { color: glass.muted }, webNowrap]}>
                  {offline ? '离线阅读' : '在线阅读'}
                </Text>
              </View>
            </View>

            <View style={styles.headerActions}>
              <Pressable
                {...webBtnProps}
                testID="comic-toc-search-toggle"
                onPress={handleToggleSearch}
                accessibilityRole="button"
                accessibilityLabel={searchOpen ? '收起章节搜索' : '搜索章节'}
                style={({ pressed }) => [
                  styles.iconCircle,
                  searchOpen
                    ? { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder }
                    : { backgroundColor: chipBg, borderColor: islandRim },
                  pressed && styles.pressed,
                ]}
              >
                <SearchGlyph color={searchOpen ? accent : glass.ink} />
              </Pressable>

              <Pressable
                {...webBtnProps}
                testID="comic-toc-sort-btn"
                onPress={handleToggleSort}
                accessibilityRole="button"
                accessibilityLabel={order === 'asc' ? '切换倒序排列' : '切换正序排列'}
                style={({ pressed }) => [
                  styles.iconCircle,
                  order === 'desc'
                    ? { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder }
                    : { backgroundColor: chipBg, borderColor: islandRim },
                  pressed && styles.pressed,
                ]}
              >
                <Animated.View style={{ transform: [{ rotate: sortRotate }] }}>
                  <SortGlyph color={order === 'desc' ? accent : glass.ink} />
                </Animated.View>
              </Pressable>

              <Pressable
                {...webBtnProps}
                testID="comic-toc-close-btn"
                onPress={onClose}
                accessibilityRole="button"
                accessibilityLabel="关闭目录"
                style={({ pressed }) => [
                  styles.iconCircle,
                  { backgroundColor: chipBg, borderColor: islandRim },
                  pressed && styles.pressed,
                ]}
              >
                <CloseGlyph color={glass.ink} />
              </Pressable>
            </View>
          </Animated.View>

          {/* 2. 可折叠弹性搜索胶囊（默认收起，点放大镜丝滑滑开） */}
          <Animated.View
            style={[
              styles.searchCollapseWrap,
              {
                height: searchHeight,
                marginTop: searchMarginTop,
                opacity: searchAnim,
              },
            ]}
            pointerEvents={searchOpen ? 'auto' : 'none'}
          >
            <View
              style={[
                styles.searchInputBar,
                { backgroundColor: chipBg, borderColor: glass.accentBorder },
              ]}
            >
              <SearchGlyph color={glass.muted} />
              <TextInput
                ref={searchInputRef}
                testID="comic-toc-search-input"
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="输入话数或标题关键词…"
                placeholderTextColor={glass.muted}
                style={[styles.searchInput, { color: glass.ink }]}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {searchQuery.length > 0 ? (
                <Pressable
                  onPress={() => setSearchQuery('')}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索"
                >
                  <Text style={[styles.searchClearText, { color: glass.muted }]}>清空</Text>
                </Pressable>
              ) : null}
            </View>
          </Animated.View>

          {/* 3. 分段区间胶囊 + 网格/列表切换 + 一键定位 */}
          <Animated.View
            style={[
              styles.toolbarRow,
              { opacity: bodyAnim, transform: [{ translateY: bodyY }] },
            ]}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={[
                styles.rangeScroll,
                isWeb
                  ? ({
                      maskImage: 'linear-gradient(to right, #000 calc(100% - 14px), transparent)',
                      WebkitMaskImage:
                        'linear-gradient(to right, #000 calc(100% - 14px), transparent)',
                    } as object)
                  : null,
              ]}
              contentContainerStyle={styles.rangeScrollContent}
            >
              {rangeBuckets.map((bucket) => {
                const active = !searchQuery.trim() && rangeKey === bucket.key;
                const chipLabel = bucket.key === 'all' ? '全部' : bucket.label;
                return (
                  <Pressable
                    key={bucket.key}
                    {...webBtnProps}
                    testID={`comic-toc-range-${bucket.key}`}
                    onPress={() => handleSelectRange(bucket.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.rangeChip,
                      active
                        ? {
                            backgroundColor: glass.accentSoft,
                            borderColor: glass.accentBorder,
                            borderWidth: 1.5,
                          }
                        : {
                            backgroundColor: chipBg,
                            borderColor: islandRim,
                            borderWidth: 1,
                          },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.rangeChipText,
                        {
                          color: active ? accent : glass.ink2,
                          fontWeight: active ? '700' : '500',
                        },
                        webNowrap,
                      ]}
                    >
                      {chipLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.toolbarRight}>
              <Pressable
                {...webBtnProps}
                testID="comic-toc-view-btn"
                onPress={handleToggleViewMode}
                accessibilityRole="button"
                accessibilityLabel={viewMode === 'grid' ? '切换列表视图' : '切换双列卡片'}
                style={({ pressed }) => [
                  styles.miniCircleBtn,
                  { backgroundColor: chipBg, borderColor: islandRim },
                  pressed && styles.pressed,
                ]}
              >
                {viewMode === 'grid' ? (
                  <ListGlyph color={glass.ink} />
                ) : (
                  <GridGlyph color={glass.ink} />
                )}
              </Pressable>

              <Pressable
                {...webBtnProps}
                testID="comic-toc-locate-btn"
                onPress={handleLocateCurrent}
                accessibilityRole="button"
                accessibilityLabel="定位当前章节"
                style={({ pressed }) => [
                  styles.locatePill,
                  { backgroundColor: glass.accentSoft, borderColor: glass.accentBorder },
                  pressed && styles.pressed,
                ]}
              >
                <LocateGlyph color={accent} />
                <Text style={[styles.locatePillText, { color: accent }, webNowrap]}>定位</Text>
              </Pressable>
            </View>
          </Animated.View>

          {/* 4. 双列冰透宽卡（去重序号徽标 + 呼吸在看点 + 已读柔和淡化 + 底部柔边羽化） */}
          <Animated.View
            style={[
              styles.listWrap,
              isWeb
                ? ({
                    maskImage: 'linear-gradient(to bottom, #000 calc(100% - 14px), transparent)',
                    WebkitMaskImage:
                      'linear-gradient(to bottom, #000 calc(100% - 14px), transparent)',
                  } as object)
                : null,
              {
                opacity: Animated.multiply(bodyAnim, listFlowAnim),
                transform: [{ translateY: listFlowY }],
              },
            ]}
          >
            <ScrollView
              ref={scrollRef}
              style={styles.listScroll}
              contentContainerStyle={[
                styles.listContent,
                viewMode === 'grid' && styles.gridContent,
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {filteredChapters.length === 0 ? (
                <Text style={[styles.emptyHint, { color: glass.muted }]}>
                  {chaptersLoading
                    ? '正在加载章节…'
                    : searchQuery.trim()
                      ? '没有匹配的已载入章节'
                      : '暂无可读章节'}
                </Text>
              ) : null}

              {filteredChapters.map(({ chapter, idx }) => {
                const isCurrent = idx === activeChapterIdx;
                const isRead = idx < activeChapterIdx;
                const { badge, cleanTitle } = parseChapterBadgeAndTitle(chapter, idx);

                const cardInner = (
                  <Pressable
                    {...webBtnProps}
                    testID={`comic-toc-item-${idx}`}
                    onPress={() => onSelectChapter(idx)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    style={({ pressed }) => [
                      viewMode === 'grid' ? styles.gridCard : styles.listCard,
                      isCurrent
                        ? {
                            backgroundColor: glass.accentSoft,
                            borderColor: glass.accentBorder,
                            borderWidth: 1.5,
                          }
                        : {
                            backgroundColor: chipBg,
                            borderColor: islandRim,
                            borderWidth: 1,
                          },
                      isRead && styles.readCardDim,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.numBadge,
                        {
                          backgroundColor: isCurrent
                            ? accent
                            : glass.isDark
                              ? 'rgba(255, 255, 255, 0.14)'
                              : 'rgba(22, 42, 34, 0.09)',
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.numBadgeText,
                          {
                            color: isCurrent
                              ? glass.isDark
                                ? '#082018'
                                : '#FFFFFF'
                              : glass.isDark
                                ? 'rgba(242, 248, 245, 0.84)'
                                : 'rgba(22, 42, 34, 0.72)',
                          },
                        ]}
                      >
                        {badge}
                      </Text>
                    </View>

                    <Text
                      numberOfLines={1}
                      style={[
                        styles.chapterTitleText,
                        {
                          color: isCurrent ? accent : glass.ink,
                          fontWeight: isCurrent ? '700' : '500',
                        },
                      ]}
                    >
                      {cleanTitle}
                    </Text>

                    {isCurrent ? (
                      <Animated.View
                        style={[
                          styles.currentDot,
                          {
                            backgroundColor: accent,
                            opacity: pulseOpacity,
                            transform: [{ scale: pulseScale }],
                          },
                        ]}
                      />
                    ) : viewMode === 'list' && isRead ? (
                      <Text style={[styles.readTagText, { color: glass.muted }, webNowrap]}>
                        已看
                      </Text>
                    ) : null}
                  </Pressable>
                );

                return isCurrent ? (
                  <Animated.View
                    key={`${chapter.id}-${idx}`}
                    style={[
                      viewMode === 'grid' ? styles.gridCellWrap : styles.listCellWrap,
                      { transform: [{ scale: locateCardScale }] },
                    ]}
                  >
                    {cardInner}
                  </Animated.View>
                ) : (
                  <View
                    key={`${chapter.id}-${idx}`}
                    style={viewMode === 'grid' ? styles.gridCellWrap : styles.listCellWrap}
                  >
                    {cardInner}
                  </View>
                );
              })}

              {loadMoreChaptersError ? (
                <Text accessibilityRole="alert" style={[styles.errorHint, { color: glass.amber }]}>
                  {loadMoreChaptersError}
                </Text>
              ) : null}

              {hasMoreChapters ? (
                <Pressable
                  {...webBtnProps}
                  onPress={onLoadMoreChapters}
                  disabled={loadingMoreChapters}
                  accessibilityRole="button"
                  accessibilityLabel="加载更多章节"
                  style={({ pressed }) => [
                    styles.loadMoreBtn,
                    { backgroundColor: chipBg, borderColor: islandRim },
                    pressed && styles.pressed,
                  ]}
                >
                  {loadingMoreChapters ? (
                    <ActivityIndicator size="small" color={accent} />
                  ) : (
                    <Text style={[styles.loadMoreText, { color: accent }]}>
                      {loadMoreChaptersError ? '重试加载后续章节' : '加载更多章节'}
                    </Text>
                  )}
                </Pressable>
              ) : null}
            </ScrollView>
          </Animated.View>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdropWrap: {
    ...StyleSheet.absoluteFill,
    zIndex: 42,
  },
  floatingIsland: {
    position: 'absolute',
    borderRadius: 28,
    borderWidth: 1,
    padding: 13,
    overflow: 'hidden',
    zIndex: 2,
  },
  floatingIslandMobile: {
    left: 10,
    right: 10,
  },
  floatingIslandWide: {
    width: 416,
  },
  sheenBeam: {
    position: 'absolute',
    top: -60,
    bottom: -60,
    width: 78,
    zIndex: 1,
  },
  innerStack: {
    flex: 1,
    gap: 8,
    zIndex: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 0,
  },
  coverThumb: {
    width: 36,
    height: 46,
    borderRadius: 9,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bookTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  progressPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    flexShrink: 0,
  },
  progressPillText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  progressTrackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  progressSubText: {
    fontSize: 12,
    flexShrink: 0,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  iconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchCollapseWrap: {
    overflow: 'hidden',
    flexShrink: 0,
    justifyContent: 'center',
  },
  searchInputBar: {
    height: 38,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    padding: 0,
  },
  searchClearText: {
    fontSize: 12,
    fontWeight: '600',
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  rangeScroll: {
    flex: 1,
    minWidth: 0,
  },
  rangeScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: 12,
  },
  rangeChip: {
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rangeChipText: {
    fontSize: 12,
  },
  toolbarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  miniCircleBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locatePill: {
    height: 30,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  locatePillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  listWrap: {
    flex: 1,
    minHeight: 0,
  },
  listScroll: {
    flex: 1,
  },
  listContent: {
    paddingBottom: 14,
    gap: 6,
  },
  gridContent: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  gridCellWrap: {
    width: '48.5%',
    flexGrow: 1,
  },
  listCellWrap: {
    width: '100%',
  },
  gridCard: {
    minHeight: 42,
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  listCard: {
    minHeight: 44,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  readCardDim: {
    opacity: 0.72,
  },
  numBadge: {
    minWidth: 26,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  numBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  chapterTitleText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
  },
  currentDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  readTagText: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 0,
  },
  emptyHint: {
    width: '100%',
    textAlign: 'center',
    fontSize: 12.5,
    paddingVertical: 22,
  },
  errorHint: {
    width: '100%',
    textAlign: 'center',
    fontSize: 12,
    paddingVertical: 6,
  },
  loadMoreBtn: {
    width: '100%',
    minHeight: 42,
    marginTop: 4,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.94 }],
  },
});
