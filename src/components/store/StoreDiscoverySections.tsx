import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import type {
  BookSourceBookItem,
  BookSourceFormat,
  ComicReadingHint,
} from '../../domain/types';
import {
  BackIcon,
  BookIcon,
  ChatIcon,
  CheckIcon,
  ChevronIcon,
  CompassIcon,
  FlameIcon,
  PlusIcon,
  SettingsIcon,
  SparkIcon,
} from '../Icons';
import { resolveComicImageUrlForWeb } from '../reader/comicManifest';
import { useCoverTransition } from '../useCoverTransition';
import { useResponsiveLayout } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { ComicPosterCover, type ComicBadgeMetaLike } from './ComicPosterCard';

const PAPER_SURFACE = '#FFFFFF';
const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const WARM_ORANGE_SOFT = '#FFF2E6';
const CARD_BORDER = 'rgba(25, 74, 59, 0.09)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#6E7873';
const COMIC_SLATE = '#151D20';
const COMIC_SLATE_SOFT = '#222E33';
const DAWN_SERIF =
  Platform.OS === 'web'
    ? '"Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", Georgia, serif'
    : 'serif';

const WEB_CONTAIN_LAYOUT_STYLE: ViewStyle | null =
  Platform.OS === 'web'
    ? ({ contain: 'layout style' } as unknown as ViewStyle)
    : null;

// Small crisp vector icons for view toggle & webtoon/shelves quick links
function GridViewIcon({ size = 14, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="3.5" y="3.5" width="7" height="7" rx="1.6" stroke={color} strokeWidth={2} />
      <Rect x="13.5" y="3.5" width="7" height="7" rx="1.6" stroke={color} strokeWidth={2} />
      <Rect x="3.5" y="13.5" width="7" height="7" rx="1.6" stroke={color} strokeWidth={2} />
      <Rect x="13.5" y="13.5" width="7" height="7" rx="1.6" stroke={color} strokeWidth={2} />
    </Svg>
  );
}

function ListViewIcon({ size = 14, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="4" y1="6.5" x2="20" y2="6.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Line x1="4" y1="12" x2="20" y2="12" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Line x1="4" y1="17.5" x2="20" y2="17.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function ShelfLayersIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 7.5 12 4l8 3.5-8 3.5-8-3.5Z"
        stroke={color}
        strokeWidth={1.85}
        strokeLinejoin="round"
      />
      <Path
        d="m4 12.2 8 3.5 8-3.5"
        stroke={color}
        strokeWidth={1.85}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="m4 16.8 8 3.5 8-3.5"
        stroke={color}
        strokeWidth={1.85}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function StripScrollIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="3" width="12" height="18" rx="2.2" stroke={color} strokeWidth={1.85} />
      <Line x1="9" y1="8.5" x2="15" y2="8.5" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
      <Line x1="9" y1="13" x2="15" y2="13" stroke={color} strokeWidth={1.7} strokeLinecap="round" />
      <Path d="M10.5 16.5 12 18l1.5-1.5" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

/** Lightweight safe book cover fallback with Web proxy retry (used only when `renderBookCover` is omitted) */
const SimpleBookCoverFallback = React.memo(function SimpleBookCoverFallbackImpl({
  uri,
  title,
  color,
  width,
  height,
  borderRadius = 8,
}: {
  uri?: string | null;
  title: string;
  color?: string;
  width: number;
  height: number;
  borderRadius?: number;
}): React.JSX.Element {
  const rawUri = uri?.trim() ?? '';
  const [proxyFallback, setProxyFallback] = useState(false);
  useEffect(() => {
    setProxyFallback(false);
  }, [rawUri]);
  const normalized =
    Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(rawUri, { forceProxy: proxyFallback })
      : rawUri;
  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } =
    useCoverTransition(normalized);
  const handleError = () => {
    if (Platform.OS === 'web' && !proxyFallback && /^https:\/\//i.test(rawUri)) {
      const proxied = resolveComicImageUrlForWeb(rawUri, { forceProxy: true });
      if (proxied && proxied !== normalized) {
        setProxyFallback(true);
        return;
      }
    }
    onError();
  };
  const showImage = normalized.length > 0 && !imageFailed;
  const bg = color && /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#2B5B4A';

  return (
    <View
      style={{
        width,
        height,
        borderRadius,
        overflow: 'hidden',
        backgroundColor: bg,
        borderWidth: 1,
        borderColor: 'rgba(20, 30, 26, 0.12)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: width < 56 ? 4 : 8,
      }}
    >
      {!showImage || !imageLoaded ? (
        <Text
          numberOfLines={width < 56 ? 2 : 3}
          style={{
            color: '#FAF7F0',
            fontSize: width < 56 ? 9 : 12,
            fontWeight: '700',
            textAlign: 'center',
            lineHeight: width < 56 ? 12 : 16,
          }}
        >
          {title}
        </Text>
      ) : null}
      {showImage ? (
        <Animated.Image
          source={{ uri: normalized }}
          resizeMode="cover"
          fadeDuration={0}
          onLoad={onLoad}
          onError={handleError}
          style={[
            StyleSheet.absoluteFill,
            { width: '100%', height: '100%', opacity: imageOpacity },
          ]}
        />
      ) : null}
    </View>
  );
});

// ---------------------------------------------------------------------------
// 1. StoreHeroCarousel
// ---------------------------------------------------------------------------

export interface StoreHeroItem {
  id: string;
  title: string;
  author?: string;
  description?: string;
  eyebrow?: string;
  badge?: string;
  coverUri?: string | null;
  coverColor?: string;
  code?: string;
  shelved?: boolean;
  book?: BookSourceBookItem;
  comicMeta?: ComicBadgeMetaLike;
}

export interface StoreHeroCarouselProps {
  items: readonly StoreHeroItem[];
  variant: 'book' | 'comic';
  onPrimaryPress: (item: StoreHeroItem) => void;
  onDetailPress: (item: StoreHeroItem) => void;
  primaryLabel?: string;
  detailLabel?: string;
  renderBookCover?: (item: StoreHeroItem, width: number, height: number) => React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const GRID24_THEMES_DARK = [
  {
    bg: '#1A1614',
    webBg:
      'radial-gradient(circle at 82% 20%, rgba(255, 138, 76, 0.34) 0%, rgba(227, 107, 44, 0.12) 42%, rgba(16, 19, 27, 0.96) 100%)',
    border: 'rgba(255, 168, 118, 0.28)',
    accent: '#FFB280',
  },
  {
    bg: '#121826',
    webBg:
      'radial-gradient(circle at 82% 20%, rgba(90, 152, 255, 0.32) 0%, rgba(45, 92, 180, 0.14) 44%, rgba(15, 19, 28, 0.96) 100%)',
    border: 'rgba(130, 178, 255, 0.28)',
    accent: '#9EC5FF',
  },
  {
    bg: '#111E1B',
    webBg:
      'radial-gradient(circle at 82% 20%, rgba(76, 224, 168, 0.30) 0%, rgba(25, 94, 71, 0.16) 44%, rgba(14, 20, 22, 0.96) 100%)',
    border: 'rgba(76, 224, 168, 0.28)',
    accent: '#7AF0C2',
  },
] as const;

const GRID24_THEMES_LIGHT = [
  {
    bg: '#FDF7EE',
    webBg:
      'linear-gradient(135deg, #FFFDF9 0%, #FDF2E4 58%, #F8E7D2 100%)',
    border: 'rgba(238, 120, 66, 0.20)',
    accent: '#C9602E',
  },
  {
    bg: '#F3F7FC',
    webBg:
      'linear-gradient(135deg, #FCFDFE 0%, #EDF3FA 58%, #E1ECF7 100%)',
    border: 'rgba(65, 114, 180, 0.18)',
    accent: '#2B5B8A',
  },
  {
    bg: '#F1F8F4',
    webBg:
      'linear-gradient(135deg, #FCFEFD 0%, #EBF5F0 58%, #DFEFE7 100%)',
    border: 'rgba(25, 94, 71, 0.18)',
    accent: '#195E47',
  },
] as const;

function StoreHeroCarouselImpl({
  items,
  variant,
  onPrimaryPress,
  onDetailPress,
  primaryLabel,
  detailLabel = '详情',
  renderBookCover,
  style,
  testID,
}: StoreHeroCarouselProps): React.JSX.Element | null {
  const { isWide, width } = useResponsiveLayout();
  const { isDark, palette } = useAppTheme();
  const isMobileCompact = !isWide && width > 0 && width < 600;
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [focusedColIdx, setFocusedColIdx] = useState(0);
  const lastFocusChangeAtRef = useRef(0);
  const [containerWidth, setContainerWidth] = useState(0);

  const visibleItems = useMemo(() => items.slice(0, 5), [items]);
  const grid24Items = useMemo(() => items.slice(0, 3), [items]);
  const isComic = variant === 'comic';
  const resolvedPrimaryLabel = primaryLabel ?? (isComic ? '开始追漫' : '聊这本');

  useEffect(() => {
    if (activeIndex >= visibleItems.length) {
      setActiveIndex(0);
      scrollRef.current?.scrollTo({ x: 0, animated: false });
    }
  }, [activeIndex, visibleItems.length]);

  useEffect(() => {
    if (focusedColIdx >= grid24Items.length) {
      setFocusedColIdx(0);
    }
  }, [focusedColIdx, grid24Items.length]);

  if (visibleItems.length === 0) return null;

  // 桌面端（>=840px）且精选 >= 3 本：呈现 Ant Design 24 栏焦点弹性三卡栅格（12 / 6 / 6）
  if (isWide && grid24Items.length === 3) {
    const useDarkCards = isComic || isDark;
    const themeBank = useDarkCards ? GRID24_THEMES_DARK : GRID24_THEMES_LIGHT;

    return (
      <View style={[styles.heroWrap, style]} testID={testID}>
        <View style={styles.grid24Row}>
          {grid24Items.map((item, idx) => {
            const isFocused = focusedColIdx === idx;
            const colSpan = isFocused ? 12 : 6;
            const cardTheme = themeBank[idx % themeBank.length]!;
            const eyebrowText =
              item.eyebrow ??
              (isComic
                ? [item.comicMeta?.modeLabel, item.badge].filter(Boolean).join(' · ') || '编辑精选'
                : item.badge || '编辑精选');
            const summary =
              item.description?.trim() ||
              (item.author ? `${item.author} · 点击立即探讨或阅读详情` : '点击进入详情或直接语音对话');

            return (
              <View
                key={item.id}
                {...(Platform.OS === 'web'
                  ? ({
                      dataSet: { grid24Card: '1' },
                      onMouseEnter: () => {
                        if (focusedColIdx !== idx) {
                          lastFocusChangeAtRef.current = Date.now();
                          setFocusedColIdx(idx);
                        }
                      },
                    } as Record<string, unknown>)
                  : null)}
                style={[
                  styles.grid24Card,
                  {
                    flex: colSpan,
                    backgroundColor: cardTheme.bg,
                    borderColor: isFocused ? cardTheme.border : palette.hairline,
                  },
                  Platform.OS === 'web'
                    ? ({
                        backgroundImage: cardTheme.webBg,
                        boxShadow: useDarkCards
                          ? isFocused
                            ? '0 16px 38px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.22)'
                            : '0 8px 22px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
                          : isFocused
                            ? '0 12px 28px rgba(25, 64, 50, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.90)'
                            : '0 4px 14px rgba(25, 64, 50, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
                      } as unknown as ViewStyle)
                    : null,
                ]}
              >
                <Pressable
                  onPress={() => {
                    if (isFocused && Date.now() - lastFocusChangeAtRef.current > 220) {
                      onDetailPress(item);
                    } else if (!isFocused) {
                      lastFocusChangeAtRef.current = Date.now();
                      setFocusedColIdx(idx);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isFocused ? `查看精选 ${item.title} 详情` : `聚焦精选卡片 ${item.title}`
                  }
                  style={StyleSheet.absoluteFill}
                />
                <View
                  pointerEvents="none"
                  style={[
                    styles.grid24TopRim,
                    {
                      backgroundColor: useDarkCards
                        ? 'rgba(255, 255, 255, 0.22)'
                        : 'rgba(255, 255, 255, 0.88)',
                    },
                  ]}
                />

                {isFocused ? (
                  <View pointerEvents="box-none" style={styles.grid24FocusedInner}>
                    <View pointerEvents="box-none" style={styles.grid24FocusedCopy}>
                      <View style={styles.grid24MetaRow}>
                        <View
                          style={[
                            styles.heroEyebrowPill,
                            {
                              backgroundColor: useDarkCards
                                ? 'rgba(255, 255, 255, 0.10)'
                                : 'rgba(25, 94, 71, 0.09)',
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.heroEyebrowText,
                              { color: cardTheme.accent },
                            ]}
                            numberOfLines={1}
                          >
                            {eyebrowText}
                          </Text>
                        </View>
                      </View>

                      <Text
                        style={[
                          styles.grid24TitleFocused,
                          {
                            color: useDarkCards ? '#F5F8FC' : DAWN_INK,
                            fontFamily: isComic ? undefined : DAWN_SERIF,
                          },
                        ]}
                        numberOfLines={2}
                      >
                        {item.title}
                      </Text>

                      {item.author ? (
                        <Text
                          style={[
                            styles.grid24Author,
                            { color: useDarkCards ? 'rgba(226, 234, 244, 0.72)' : DAWN_MUTED },
                          ]}
                          numberOfLines={1}
                        >
                          {item.author}
                        </Text>
                      ) : null}

                      <Text
                        style={[
                          styles.grid24Desc,
                          { color: useDarkCards ? 'rgba(218, 228, 240, 0.78)' : '#4F5A54' },
                        ]}
                        numberOfLines={2}
                      >
                        {summary}
                      </Text>

                      <View style={styles.grid24CtaRow}>
                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation?.();
                            onPrimaryPress(item);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`${resolvedPrimaryLabel}：${item.title}`}
                          style={({ pressed }) => [
                            styles.heroPrimaryBtn,
                            useDarkCards ? styles.heroPrimaryBtnComic : styles.heroPrimaryBtnBook,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          {isComic ? (
                            <SparkIcon size={14} color={COMIC_SLATE} strokeWidth={2} />
                          ) : (
                            <ChatIcon
                              size={14}
                              color={useDarkCards ? COMIC_SLATE : '#FFFFFF'}
                              strokeWidth={2}
                            />
                          )}
                          <Text
                            style={[
                              styles.heroPrimaryBtnText,
                              useDarkCards
                                ? styles.heroPrimaryBtnTextComic
                                : styles.heroPrimaryBtnTextBook,
                            ]}
                          >
                            {resolvedPrimaryLabel}
                          </Text>
                        </Pressable>

                        <Pressable
                          onPress={(e) => {
                            e.stopPropagation?.();
                            onDetailPress(item);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`${detailLabel}：${item.title}`}
                          style={({ pressed }) => [
                            styles.heroSecondaryBtn,
                            useDarkCards ? styles.heroSecondaryBtnComic : styles.heroSecondaryBtnBook,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.heroSecondaryBtnText,
                              useDarkCards
                                ? styles.heroSecondaryBtnTextComic
                                : styles.heroSecondaryBtnTextBook,
                            ]}
                          >
                            {detailLabel}
                          </Text>
                          <ChevronIcon
                            size={14}
                            color={useDarkCards ? '#DCE7E2' : INK_GREEN}
                            strokeWidth={2}
                          />
                        </Pressable>
                      </View>
                    </View>

                    <View pointerEvents="none" style={styles.grid24FocusedCover}>
                      {isComic ? (
                        <ComicPosterCover
                          width={108}
                          height={156}
                          coverUri={item.coverUri ?? item.book?.coverUrl ?? null}
                          title={item.title}
                          coverColor={item.coverColor ?? item.book?.coverColor}
                          modeLabel={item.comicMeta?.modeLabel}
                          languageLabel={item.comicMeta?.languageLabel}
                          statusLabel={item.comicMeta?.statusLabel}
                          readingHint={item.comicMeta?.readingHint ?? item.book?.comicReadingHint}
                          shelved={item.shelved}
                          showModeBadge={false}
                          showStatusBadge={false}
                          borderRadius={12}
                        />
                      ) : renderBookCover ? (
                        renderBookCover(item, 102, 144)
                      ) : (
                        <SimpleBookCoverFallback
                          uri={item.coverUri ?? item.book?.coverUrl ?? null}
                          title={item.title}
                          color={item.coverColor ?? item.book?.coverColor}
                          width={102}
                          height={144}
                          borderRadius={10}
                        />
                      )}
                    </View>
                  </View>
                ) : (
                  <View pointerEvents="box-none" style={styles.grid24CompactInner}>
                    <View pointerEvents="none" style={styles.grid24CompactCoverRow}>
                      {isComic ? (
                        <ComicPosterCover
                          width={64}
                          height={92}
                          coverUri={item.coverUri ?? item.book?.coverUrl ?? null}
                          title={item.title}
                          coverColor={item.coverColor ?? item.book?.coverColor}
                          shelved={item.shelved}
                          compact
                          showModeBadge={false}
                          showStatusBadge={false}
                          borderRadius={10}
                        />
                      ) : renderBookCover ? (
                        renderBookCover(item, 62, 88)
                      ) : (
                        <SimpleBookCoverFallback
                          uri={item.coverUri ?? item.book?.coverUrl ?? null}
                          title={item.title}
                          color={item.coverColor ?? item.book?.coverColor}
                          width={62}
                          height={88}
                          borderRadius={8}
                        />
                      )}
                    </View>

                    <View pointerEvents="box-none" style={styles.grid24CompactBottom}>
                      <View pointerEvents="none" style={styles.grid24CompactCopy}>
                        <Text
                          style={[
                            styles.grid24TitleCompact,
                            {
                              color: useDarkCards ? '#F3F6FA' : DAWN_INK,
                              fontFamily: isComic ? undefined : DAWN_SERIF,
                            },
                          ]}
                          numberOfLines={2}
                        >
                          {item.title}
                        </Text>
                        {item.author ? (
                          <Text
                            style={[
                              styles.grid24AuthorCompact,
                              { color: useDarkCards ? 'rgba(216, 226, 238, 0.68)' : DAWN_MUTED },
                            ]}
                            numberOfLines={1}
                          >
                            {item.author}
                          </Text>
                        ) : null}
                      </View>

                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation?.();
                          onPrimaryPress(item);
                        }}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="button"
                        accessibilityLabel={`${resolvedPrimaryLabel}：${item.title}`}
                        style={({ pressed }) => [
                          styles.grid24ActionOrb,
                          {
                            backgroundColor: useDarkCards
                              ? 'rgba(255, 255, 255, 0.14)'
                              : 'rgba(255, 255, 255, 0.84)',
                            borderColor: useDarkCards
                              ? 'rgba(255, 255, 255, 0.22)'
                              : cardTheme.border,
                          },
                          pressed && styles.btnPressed,
                        ]}
                      >
                        <ChevronIcon
                          size={15}
                          color={useDarkCards ? '#FFFFFF' : cardTheme.accent}
                          strokeWidth={2.2}
                        />
                      </Pressable>
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && nextWidth !== containerWidth) {
      setContainerWidth(nextWidth);
      if (activeIndex > 0) {
        requestAnimationFrame(() => {
          scrollRef.current?.scrollTo({ x: activeIndex * nextWidth, animated: false });
        });
      }
    }
  };

  const goToIndex = (index: number) => {
    const count = visibleItems.length;
    if (count === 0) return;
    const target = ((index % count) + count) % count;
    setActiveIndex(target);
    if (containerWidth > 0) {
      scrollRef.current?.scrollTo({ x: target * containerWidth, animated: true });
    }
  };

  const handleMomentumEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (containerWidth <= 0) return;
    const idx = Math.round(event.nativeEvent.contentOffset.x / containerWidth);
    if (idx >= 0 && idx < visibleItems.length && idx !== activeIndex) {
      setActiveIndex(idx);
    }
  };

  const coverW = isWide
    ? isComic
      ? 124
      : 114
    : isMobileCompact
      ? isComic
        ? 74
        : 72
      : isComic
        ? 96
        : 88;
  const coverH = isComic ? Math.round(coverW * 1.48) : Math.round(coverW * 1.4);
  const showArrows = isWide && visibleItems.length > 1;
  const useDarkHero = isComic || isDark;

  return (
    <View style={[styles.heroWrap, isMobileCompact && styles.heroWrapCompact, style]} testID={testID}>
      <View
        onLayout={handleLayout}
        style={[
          styles.heroFrame,
          isMobileCompact && styles.heroFrameCompact,
          useDarkHero
            ? {
                backgroundColor: isComic ? COMIC_SLATE : '#131A22',
                borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.08)',
              }
            : styles.heroFrameBook,
          Platform.OS === 'web'
            ? ({
                backgroundImage: isComic
                  ? 'linear-gradient(128deg, #131B1E 0%, #1C292A 56%, #183029 100%)'
                  : isDark
                    ? 'linear-gradient(132deg, #141C24 0%, #17252B 56%, #152D28 100%)'
                    : 'linear-gradient(132deg, #FFFDF8 0%, #F7EFE2 56%, #EBF4EF 100%)',
                boxShadow: useDarkHero
                  ? `0 14px 32px rgba(0, 0, 0, 0.42), inset 0 1px 0 ${palette.specularRim}`
                  : `0 8px 20px rgba(25, 64, 50, 0.08), inset 0 1px 0 ${palette.specularRim}`,
              } as unknown as ViewStyle)
            : null,
        ]}
      >
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onMomentumScrollEnd={handleMomentumEnd}
          onScrollEndDrag={handleMomentumEnd}
        >
          {visibleItems.map((item) => {
            const slideWidth = containerWidth > 0 ? containerWidth : undefined;
            const eyebrowText =
              item.eyebrow ??
              (isComic
                ? [item.comicMeta?.modeLabel, item.comicMeta?.languageLabel, item.badge]
                    .filter(Boolean)
                    .join(' · ') || '编辑精选漫画'
                : item.badge || '精选导读');
            const summary =
              item.description?.trim() ||
              (item.author
                ? `${item.author} · ${isComic ? '点击海报查看章节与在线试读' : '点击进入导读详情或直接对话探讨'}`
                : isComic
                ? '点击海报查看在线话数与阅读模式'
                : '点击进入导读详情或直接开始阅读');

            return (
              <View
                key={item.id}
                style={[
                  styles.heroSlide,
                  isMobileCompact && styles.heroSlideCompact,
                  isWide && styles.heroSlideWide,
                  showArrows && styles.heroSlideWithArrows,
                  slideWidth ? { width: slideWidth } : styles.heroSlideFallbackWidth,
                ]}
              >
                <View style={[styles.heroCopy, isMobileCompact && styles.heroCopyCompact]}>
                  <View style={styles.heroEyebrowRow}>
                    <View
                      style={[
                        styles.heroEyebrowPill,
                        isMobileCompact && styles.heroEyebrowPillCompact,
                        isComic
                          ? styles.heroEyebrowPillComic
                          : isDark
                            ? {
                                backgroundColor: palette.pineSoft,
                                borderWidth: 1,
                                borderColor: palette.pineBorder,
                              }
                            : styles.heroEyebrowPillBook,
                      ]}
                    >
                      <Text
                        style={[
                          styles.heroEyebrowText,
                          isComic
                            ? styles.heroEyebrowTextComic
                            : isDark
                              ? { color: palette.pine }
                              : styles.heroEyebrowTextBook,
                        ]}
                        numberOfLines={1}
                      >
                        {eyebrowText}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={() => onDetailPress(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`查看 ${item.title} 详情`}
                    style={({ pressed }) => pressed && { opacity: 0.78 }}
                  >
                    <Text
                      style={[
                        styles.heroTitle,
                        isMobileCompact && styles.heroTitleCompact,
                        isWide && styles.heroTitleWide,
                        useDarkHero ? styles.heroTitleComic : styles.heroTitleBook,
                        !isComic && { fontFamily: DAWN_SERIF },
                      ]}
                      numberOfLines={isMobileCompact ? 1 : 2}
                    >
                      {item.title}
                    </Text>
                  </Pressable>

                  {item.author ? (
                    <Text
                      style={[
                        styles.heroAuthor,
                        isMobileCompact && styles.heroAuthorCompact,
                        useDarkHero ? styles.heroAuthorComic : styles.heroAuthorBook,
                      ]}
                      numberOfLines={1}
                    >
                      {item.author}
                    </Text>
                  ) : null}

                  <Text
                    style={[
                      styles.heroDesc,
                      isMobileCompact && styles.heroDescCompact,
                      useDarkHero ? styles.heroDescComic : styles.heroDescBook,
                    ]}
                    numberOfLines={isMobileCompact ? 1 : 2}
                  >
                    {summary}
                  </Text>

                  <View style={[styles.heroCtaRow, isMobileCompact && styles.heroCtaRowCompact]}>
                    <Pressable
                      onPress={() => onPrimaryPress(item)}
                      hitSlop={resolveTouchHitSlop(isMobileCompact ? 34 : 38)}
                      accessibilityRole="button"
                      accessibilityLabel={`${resolvedPrimaryLabel}：${item.title}`}
                      style={({ pressed }) => [
                        styles.heroPrimaryBtn,
                        isMobileCompact && styles.heroPrimaryBtnCompact,
                        isComic
                          ? styles.heroPrimaryBtnComic
                          : isDark
                            ? { backgroundColor: palette.pine }
                            : styles.heroPrimaryBtnBook,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      {isComic ? (
                        <SparkIcon size={isMobileCompact ? 13 : 14} color={COMIC_SLATE} strokeWidth={2} />
                      ) : (
                        <ChatIcon size={isMobileCompact ? 13 : 14} color={isDark ? '#081611' : '#FFFFFF'} strokeWidth={2} />
                      )}
                      <Text
                        style={[
                          styles.heroPrimaryBtnText,
                          isMobileCompact && styles.heroPrimaryBtnTextCompact,
                          isComic
                            ? styles.heroPrimaryBtnTextComic
                            : isDark
                              ? { color: '#081611' }
                              : styles.heroPrimaryBtnTextBook,
                        ]}
                      >
                        {resolvedPrimaryLabel}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => onDetailPress(item)}
                      hitSlop={resolveTouchHitSlop(isMobileCompact ? 34 : 38)}
                      accessibilityRole="button"
                      accessibilityLabel={`${detailLabel}：${item.title}`}
                      style={({ pressed }) => [
                        styles.heroSecondaryBtn,
                        isMobileCompact && styles.heroSecondaryBtnCompact,
                        useDarkHero ? styles.heroSecondaryBtnComic : styles.heroSecondaryBtnBook,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.heroSecondaryBtnText,
                          isMobileCompact && styles.heroSecondaryBtnTextCompact,
                          useDarkHero ? styles.heroSecondaryBtnTextComic : styles.heroSecondaryBtnTextBook,
                        ]}
                      >
                        {detailLabel}
                      </Text>
                      <ChevronIcon
                        size={isMobileCompact ? 13 : 14}
                        color={useDarkHero ? '#DCE7E2' : INK_GREEN}
                        strokeWidth={2}
                      />
                    </Pressable>
                  </View>
                </View>

                <Pressable
                  onPress={() => onDetailPress(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`打开 ${item.title}`}
                  style={({ pressed }) => [
                    styles.heroCoverWrap,
                    pressed && { opacity: 0.88, transform: [{ scale: 0.98 }] },
                  ]}
                >
                  {isComic ? (
                    <ComicPosterCover
                      width={coverW}
                      height={coverH}
                      coverUri={item.coverUri ?? item.book?.coverUrl ?? null}
                      title={item.title}
                      coverColor={item.coverColor ?? item.book?.coverColor}
                      modeLabel={item.comicMeta?.modeLabel}
                      languageLabel={item.comicMeta?.languageLabel}
                      statusLabel={item.comicMeta?.statusLabel}
                      readingHint={item.comicMeta?.readingHint ?? item.book?.comicReadingHint}
                      shelved={item.shelved}
                      compact={!isWide}
                      showModeBadge={isWide && Boolean(item.comicMeta?.modeLabel)}
                      showStatusBadge={isWide && Boolean(item.comicMeta?.statusLabel)}
                      borderRadius={12}
                    />
                  ) : renderBookCover ? (
                    renderBookCover(item, coverW, coverH)
                  ) : (
                    <SimpleBookCoverFallback
                      uri={item.coverUri ?? item.book?.coverUrl ?? null}
                      title={item.title}
                      color={item.coverColor ?? item.book?.coverColor}
                      width={coverW}
                      height={coverH}
                      borderRadius={8}
                    />
                  )}
                </Pressable>
              </View>
            );
          })}
        </ScrollView>

        {showArrows ? (
          <>
            <Pressable
              onPress={() => goToIndex(activeIndex - 1)}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="上一张精选"
              style={({ pressed }) => [
                styles.heroArrowBtn,
                styles.heroArrowLeft,
                useDarkHero ? styles.heroArrowBtnComic : styles.heroArrowBtnBook,
                pressed && styles.btnPressed,
              ]}
            >
              <BackIcon size={16} color={useDarkHero ? '#F2F7F4' : DAWN_INK} strokeWidth={2.2} />
            </Pressable>
            <Pressable
              onPress={() => goToIndex(activeIndex + 1)}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="下一张精选"
              style={({ pressed }) => [
                styles.heroArrowBtn,
                styles.heroArrowRight,
                useDarkHero ? styles.heroArrowBtnComic : styles.heroArrowBtnBook,
                pressed && styles.btnPressed,
              ]}
            >
              <ChevronIcon size={16} color={useDarkHero ? '#F2F7F4' : DAWN_INK} strokeWidth={2.2} />
            </Pressable>
          </>
        ) : null}
      </View>

      {visibleItems.length > 1 ? (
        <View style={styles.heroDotsRow}>
          {visibleItems.map((item, idx) => {
            const isActive = idx === activeIndex;
            return (
              <Pressable
                key={item.id}
                onPress={() => goToIndex(idx)}
                hitSlop={resolveTouchHitSlop(16)}
                accessibilityRole="button"
                accessibilityLabel={`切换到第 ${idx + 1} 项：${item.title}`}
                style={styles.heroDotHit}
              >
                <View
                  style={[
                    styles.heroDot,
                    isActive
                      ? { width: 20, backgroundColor: isDark ? palette.pine : isComic ? COMIC_SLATE_SOFT : INK_GREEN }
                      : {
                          width: 6,
                          backgroundColor: isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(27, 33, 30, 0.20)',
                        },
                  ]}
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export const StoreHeroCarousel = React.memo(StoreHeroCarouselImpl);
StoreHeroCarousel.displayName = 'StoreHeroCarousel';

// ---------------------------------------------------------------------------
// 2. StoreQuickLinksBar
// ---------------------------------------------------------------------------

export type StoreQuickLinkIconKey =
  | 'ranking'
  | 'shelves'
  | 'library'
  | 'source'
  | 'webtoon'
  | 'compass'
  | 'flame'
  | 'spark';

export interface StoreQuickLinkItem {
  id: string;
  label: string;
  sublabel?: string;
  icon: StoreQuickLinkIconKey;
  badge?: string;
  accentColor?: string;
  onPress: () => void;
}

export interface StoreQuickLinksBarProps {
  items: readonly StoreQuickLinkItem[];
  variant?: 'book' | 'comic';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function renderQuickLinkIcon(icon: StoreQuickLinkIconKey, color: string): React.JSX.Element {
  switch (icon) {
    case 'ranking':
    case 'flame':
      return <FlameIcon size={16} color={color} strokeWidth={1.9} />;
    case 'shelves':
      return <ShelfLayersIcon size={16} color={color} />;
    case 'library':
      return <BookIcon size={16} color={color} strokeWidth={1.85} />;
    case 'source':
      return <PlusIcon size={16} color={color} strokeWidth={2} />;
    case 'webtoon':
      return <StripScrollIcon size={16} color={color} />;
    case 'spark':
      return <SparkIcon size={16} color={color} strokeWidth={1.9} />;
    case 'compass':
    default:
      return <CompassIcon size={16} color={color} strokeWidth={1.85} />;
  }
}

function StoreQuickLinksBarImpl({
  items,
  variant = 'book',
  style,
  testID,
}: StoreQuickLinksBarProps): React.JSX.Element | null {
  const { width } = useResponsiveLayout();
  const { isDark, palette } = useAppTheme();
  if (items.length === 0) return null;
  const isComic = variant === 'comic';
  const useStackedRow = width > 0 && width < 580;
  const isUltraNarrow = width > 0 && width < 360;

  return (
    <View
      testID={testID}
      style={[
        styles.quickRow,
        useStackedRow && styles.quickRowCompact,
        isUltraNarrow && styles.quickRowUltraNarrow,
        style,
      ]}
    >
      {items.map((item) => {
        const isWarm = item.icon === 'ranking' || item.icon === 'flame';
        const iconColor =
          item.accentColor ??
          (isWarm
            ? isDark
              ? palette.warm
              : '#C9632B'
            : item.icon === 'source'
            ? palette.pine
            : isComic
            ? isDark
              ? '#9EC5FF'
              : '#203136'
            : palette.pine);
        const iconBg = isWarm
          ? palette.warmSoft
          : isComic
          ? isDark
            ? 'rgba(130, 178, 255, 0.14)'
            : '#EDF2F3'
          : palette.pineSoft;

        return (
          <Pressable
            key={item.id}
            onPress={item.onPress}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>)
              : null)}
            style={({ pressed }) => [
              styles.quickPill,
              styles.quickPillFlex,
              {
                backgroundColor: palette.surfaceTranslucent,
                borderColor: palette.hairline,
              },
              Platform.OS === 'web'
                ? ({
                    backdropFilter: 'blur(18px) saturate(170%)',
                    WebkitBackdropFilter: 'blur(18px) saturate(170%)',
                    boxShadow: isDark
                      ? '0 8px 22px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
                      : '0 4px 14px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
                  } as unknown as ViewStyle)
                : null,
              useStackedRow && styles.quickPillStacked,
              WEB_CONTAIN_LAYOUT_STYLE,
              pressed && [styles.quickPillPressed, isDark && { backgroundColor: palette.surfaceSubtle }],
            ]}
          >
            <View
              style={[
                styles.quickIconCircle,
                useStackedRow && styles.quickIconCircleStacked,
                { backgroundColor: iconBg },
              ]}
            >
              {renderQuickLinkIcon(item.icon, iconColor)}
            </View>
            <View style={useStackedRow ? styles.quickCopyStacked : styles.quickCopy}>
              <Text
                style={[
                  styles.quickLabel,
                  { color: palette.ink },
                  useStackedRow && styles.quickLabelStacked,
                ]}
                numberOfLines={1}
              >
                {item.label}
              </Text>
              {item.sublabel ? (
                <Text
                  style={[
                    styles.quickSublabel,
                    { color: palette.subtle },
                    useStackedRow && styles.quickSublabelStacked,
                  ]}
                  numberOfLines={1}
                >
                  {item.sublabel}
                </Text>
              ) : null}
            </View>
            {item.badge ? (
              <View
                style={[
                  styles.quickBadge,
                  { backgroundColor: palette.warmSoft },
                  useStackedRow && styles.quickBadgeStacked,
                ]}
              >
                <Text style={[styles.quickBadgeText, { color: isDark ? palette.warm : '#B95419' }]} numberOfLines={1}>
                  {item.badge}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export const StoreQuickLinksBar = React.memo(StoreQuickLinksBarImpl);
StoreQuickLinksBar.displayName = 'StoreQuickLinksBar';

// ---------------------------------------------------------------------------
// 3. StoreHorizontalShelf
// ---------------------------------------------------------------------------

export interface StoreHorizontalShelfProps<T> {
  title: string;
  subtitle?: string;
  badge?: string;
  seeAllLabel?: string;
  onSeeAll?: () => void;
  items: readonly T[];
  keyExtractor: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
  itemGap?: number;
  contentPaddingHorizontal?: number;
  emptyText?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function StoreHorizontalShelfImpl<T>({
  title,
  subtitle,
  badge,
  seeAllLabel = '查看全部',
  onSeeAll,
  items,
  keyExtractor,
  renderItem,
  itemGap = 16,
  contentPaddingHorizontal = 0,
  emptyText,
  style,
  testID,
}: StoreHorizontalShelfProps<T>): React.JSX.Element | null {
  const { palette } = useAppTheme();
  if (items.length === 0 && !emptyText) return null;

  return (
    <View style={[styles.sectionWrap, style]} testID={testID}>
      <View style={styles.sectionHeader}>
        <View style={styles.sectionHeaderCopy}>
          <View style={styles.sectionTitleRow}>
            <Text style={[styles.sectionTitle, { color: palette.ink }]} accessibilityRole="header">
              {title}
            </Text>
            {badge ? (
              <View style={[styles.sectionBadge, { backgroundColor: palette.pineSoft }]}>
                <Text style={[styles.sectionBadgeText, { color: palette.pine }]}>{badge}</Text>
              </View>
            ) : null}
          </View>
          {subtitle ? (
            <Text style={[styles.sectionSubtitle, { color: palette.muted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {onSeeAll ? (
          <Pressable
            onPress={onSeeAll}
            hitSlop={resolveTouchHitSlop(32)}
            accessibilityRole="button"
            accessibilityLabel={`${seeAllLabel}：${title}`}
            style={({ pressed }) => [styles.seeAllBtn, pressed && { opacity: 0.65 }]}
          >
            <Text style={[styles.seeAllText, { color: palette.pine }]}>{seeAllLabel}</Text>
            <ChevronIcon size={14} color={palette.pine} strokeWidth={2} />
          </Pressable>
        ) : null}
      </View>

      {items.length === 0 ? (
        <Text style={[styles.emptyShelfText, { color: palette.subtle }]}>{emptyText}</Text>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={contentPaddingHorizontal === 0 ? { marginHorizontal: -16 } : undefined}
          contentContainerStyle={[
            styles.shelfScrollContent,
            {
              gap: itemGap,
              paddingHorizontal: contentPaddingHorizontal === 0 ? 16 : contentPaddingHorizontal,
            },
          ]}
        >
          {items.map((item, index) => (
            <View key={keyExtractor(item, index)} style={WEB_CONTAIN_LAYOUT_STYLE}>
              {renderItem(item, index)}
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

export const StoreHorizontalShelf = React.memo(StoreHorizontalShelfImpl) as <T>(
  props: StoreHorizontalShelfProps<T>
) => React.JSX.Element | null;

// ---------------------------------------------------------------------------
// 4. StoreRankingBoard
// ---------------------------------------------------------------------------

export interface StoreRankingEntry {
  rank: number;
  book: BookSourceBookItem;
  badgeText?: string;
  subtitle?: string;
  coverUri?: string | null;
  shelved?: boolean;
  comicMeta?: ComicBadgeMetaLike;
}

export interface StoreRankingBoardProps {
  title?: string;
  subtitle?: string;
  entries: readonly StoreRankingEntry[];
  variant: 'book' | 'comic';
  onPressItem: (entry: StoreRankingEntry) => void;
  onSeeAll?: () => void;
  seeAllLabel?: string;
  renderBookMiniCover?: (entry: StoreRankingEntry, width: number, height: number) => React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function getRankTone(
  rank: number,
  isDark = false,
): { bg: string; text: string; border: string } {
  if (isDark) {
    if (rank === 1) {
      return { bg: 'rgba(255, 198, 86, 0.18)', text: '#FFD479', border: 'rgba(255, 212, 121, 0.36)' };
    }
    if (rank === 2) {
      return { bg: 'rgba(186, 206, 224, 0.16)', text: '#D4E1EE', border: 'rgba(212, 225, 238, 0.28)' };
    }
    if (rank === 3) {
      return { bg: 'rgba(255, 148, 96, 0.18)', text: '#FFB48A', border: 'rgba(255, 180, 138, 0.34)' };
    }
    return { bg: 'rgba(255, 255, 255, 0.06)', text: '#94A1B2', border: 'transparent' };
  }
  if (rank === 1) {
    return { bg: '#FDF3DC', text: '#A86E12', border: 'rgba(197, 139, 42, 0.30)' };
  }
  if (rank === 2) {
    return { bg: '#EEF2F3', text: '#505B5E', border: 'rgba(80, 91, 94, 0.22)' };
  }
  if (rank === 3) {
    return { bg: '#FBEDE4', text: '#9A542A', border: 'rgba(169, 106, 68, 0.26)' };
  }
  return { bg: '#F4F2ED', text: DAWN_MUTED, border: 'transparent' };
}

function StoreRankingBoardImpl({
  title,
  subtitle,
  entries,
  variant,
  onPressItem,
  onSeeAll,
  seeAllLabel = '完整榜单',
  renderBookMiniCover,
  style,
  testID,
}: StoreRankingBoardProps): React.JSX.Element | null {
  const { width } = useResponsiveLayout();
  const { isDark, palette } = useAppTheme();
  const isComic = variant === 'comic';
  const resolvedTitle = title ?? (isComic ? '追漫热榜 TOP 9' : '人气精读榜 TOP 9');
  const resolvedSubtitle =
    subtitle ?? (isComic ? '精选高人气与连载热度排行' : '按主题口碑与书目热度编排');

  const topEntries = useMemo(() => entries.slice(0, 9), [entries]);
  const columns = useMemo(() => {
    const groups: StoreRankingEntry[][] = [];
    for (let i = 0; i < topEntries.length; i += 3) {
      groups.push(topEntries.slice(i, i + 3));
    }
    return groups;
  }, [topEntries]);

  if (topEntries.length === 0) return null;

  const useThreeColumnGrid = width >= 760;
  const mobileColumnWidth = Math.min(296, Math.max(244, Math.round(width * 0.8)));

  const renderRankRow = (entry: StoreRankingEntry) => {
    const rankStr = String(entry.rank).padStart(2, '0');
    const tone = getRankTone(entry.rank, isDark);
    const metaText = entry.subtitle || entry.book.author || '佚名';
    return (
      <Pressable
        key={`${entry.book.id}-${entry.rank}`}
        onPress={() => onPressItem(entry)}
        accessibilityRole="button"
        accessibilityLabel={`第 ${entry.rank} 名：${entry.book.title}`}
        style={({ pressed }) => [
          styles.rankRow,
          WEB_CONTAIN_LAYOUT_STYLE,
          pressed && styles.rankRowPressed,
        ]}
      >
        <View style={[styles.rankBadge, { backgroundColor: tone.bg, borderColor: tone.border }]}>
          <Text style={[styles.rankBadgeText, { color: tone.text }]}>{rankStr}</Text>
        </View>

        <View style={styles.rankCoverWrap}>
          {isComic ? (
            <ComicPosterCover
              width={42}
              height={63}
              coverUri={entry.coverUri ?? entry.book.coverUrl ?? null}
              title={entry.book.title}
              coverColor={entry.book.coverColor}
              readingHint={entry.comicMeta?.readingHint ?? entry.book.comicReadingHint}
              shelved={entry.shelved}
              borderRadius={7}
              compact
            />
          ) : renderBookMiniCover ? (
            renderBookMiniCover(entry, 42, 60)
          ) : (
            <SimpleBookCoverFallback
              uri={entry.coverUri ?? entry.book.coverUrl ?? null}
              title={entry.book.title}
              color={entry.book.coverColor}
              width={42}
              height={60}
              borderRadius={6}
            />
          )}
        </View>

        <View style={styles.rankCopy}>
          <Text style={[styles.rankTitle, { color: palette.ink }]} numberOfLines={1}>
            {entry.book.title}
          </Text>
          <Text style={[styles.rankAuthor, { color: palette.muted }]} numberOfLines={1}>
            {metaText}
          </Text>
          {entry.badgeText ? (
            <View style={styles.rankChipRow}>
              <View
                style={[
                  styles.rankMiniChip,
                  {
                    backgroundColor: isComic
                      ? isDark
                        ? 'rgba(130, 178, 255, 0.14)'
                        : '#EFF2F3'
                      : palette.pineSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.rankMiniChipText,
                    { color: isComic ? (isDark ? '#9EC5FF' : '#2B3A3F') : palette.pine },
                  ]}
                  numberOfLines={1}
                >
                  {entry.badgeText}
                </Text>
              </View>
            </View>
          ) : null}
        </View>
      </Pressable>
    );
  };

  return (
    <View style={[styles.sectionWrap, style]} testID={testID}>
      <View
        style={[
          styles.rankCard,
          {
            backgroundColor: palette.surfaceTranslucent,
            borderColor: palette.hairline,
          },
          Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(20px) saturate(175%)',
                WebkitBackdropFilter: 'blur(20px) saturate(175%)',
                boxShadow: isDark
                  ? '0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
                  : '0 6px 20px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
              } as unknown as ViewStyle)
            : null,
          isComic && styles.rankCardComicAccent,
        ]}
      >
        <View style={styles.sectionHeader}>
          <View style={styles.sectionHeaderCopy}>
            <View style={styles.sectionTitleRow}>
              <FlameIcon size={16} color={palette.warm} strokeWidth={2} />
              <Text style={[styles.sectionTitle, { color: palette.ink }]} accessibilityRole="header">
                {resolvedTitle}
              </Text>
            </View>
            <Text style={[styles.sectionSubtitle, { color: palette.muted }]} numberOfLines={1}>
              {resolvedSubtitle}
            </Text>
          </View>
          {onSeeAll ? (
            <Pressable
              onPress={onSeeAll}
              hitSlop={resolveTouchHitSlop(32)}
              accessibilityRole="button"
              accessibilityLabel={seeAllLabel}
              style={({ pressed }) => [styles.seeAllBtn, pressed && { opacity: 0.65 }]}
            >
              <Text style={[styles.seeAllText, { color: palette.pine }]}>{seeAllLabel}</Text>
              <ChevronIcon size={14} color={palette.pine} strokeWidth={2} />
            </Pressable>
          ) : null}
        </View>

        {useThreeColumnGrid ? (
          <View style={styles.rankGridWide}>
            {columns.map((col, colIdx) => (
              <View
                key={`rank-col-${colIdx}`}
                style={[
                  styles.rankColumnWide,
                  colIdx < columns.length - 1 && [
                    styles.rankColumnDivider,
                    { borderRightColor: palette.hairline },
                  ],
                ]}
              >
                {col.map(renderRankRow)}
              </View>
            ))}
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            decelerationRate="fast"
            snapToInterval={mobileColumnWidth + 12}
            snapToAlignment="start"
            contentContainerStyle={styles.rankScrollNarrow}
          >
            {columns.map((col, colIdx) => (
              <View
                key={`rank-col-m-${colIdx}`}
                style={[
                  styles.rankColumnNarrow,
                  {
                    width: mobileColumnWidth,
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: palette.hairline,
                  },
                ]}
              >
                {col.map(renderRankRow)}
              </View>
            ))}
          </ScrollView>
        )}
      </View>
    </View>
  );
}

export const StoreRankingBoard = React.memo(StoreRankingBoardImpl);
StoreRankingBoard.displayName = 'StoreRankingBoard';

// ---------------------------------------------------------------------------
// 5. StoreFilterSortBar
// ---------------------------------------------------------------------------

export type StoreStatusFilter = 'all' | 'unshelved' | 'shelved';
export type StoreSortBy = 'default' | 'title' | 'size' | 'chapters' | 'year';
export type StoreViewMode = 'grid' | 'list';

/** Structurally compatible with `StoreFilterState` from `storeCurator.ts` */
export interface StoreFilterBarState {
  status: StoreStatusFilter;
  format: 'all' | BookSourceFormat;
  comicHint: 'all' | ComicReadingHint;
  hasCoverOnly: boolean;
  sortBy: StoreSortBy;
}

export interface StoreFilterSortBarProps {
  variant: 'book' | 'comic';
  minimal?: boolean;
  filter: StoreFilterBarState;
  onChangeFilter: (next: StoreFilterBarState) => void;
  viewMode: StoreViewMode;
  onChangeViewMode: (mode: StoreViewMode) => void;
  totalCount?: number;
  filteredCount?: number;
  availableFormats?: readonly BookSourceFormat[];
  availableComicHints?: readonly ComicReadingHint[];
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const COMIC_HINT_LABELS: Record<ComicReadingHint, string> = {
  webtoon: '条漫',
  manga_rtl: '日漫 RTL',
  comic_ltr: '欧美 LTR',
};

const FORMAT_LABELS: Record<BookSourceFormat, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  docx: 'DOCX',
  txt: 'TXT',
  md: 'MD',
  cbz: 'CBZ',
  comic: '在线漫',
};

const SORT_OPTIONS: readonly { key: StoreSortBy; label: string }[] = [
  { key: 'default', label: '默认' },
  { key: 'title', label: '书名' },
  { key: 'chapters', label: '章节' },
  { key: 'size', label: '体积' },
];

function StoreFilterSortBarImpl({
  variant,
  minimal = false,
  filter,
  onChangeFilter,
  viewMode,
  onChangeViewMode,
  totalCount,
  filteredCount,
  availableFormats,
  availableComicHints,
  style,
  testID,
}: StoreFilterSortBarProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const isComic = variant === 'comic';
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const formatsToShow: readonly BookSourceFormat[] =
    availableFormats ?? (isComic ? ['comic', 'cbz'] : ['epub', 'pdf', 'txt', 'md']);
  const hintsToShow: readonly ComicReadingHint[] =
    availableComicHints ?? ['webtoon', 'manga_rtl', 'comic_ltr'];

  const statusChips: readonly { key: StoreStatusFilter; label: string }[] = [
    { key: 'all', label: '全部' },
    { key: 'unshelved', label: isComic ? '未追更' : '未入架' },
    { key: 'shelved', label: isComic ? '已追更' : '已入架' },
  ];

  const update = (patch: Partial<StoreFilterBarState>) => {
    onChangeFilter({ ...filter, ...patch });
  };

  const activeFilterCount =
    (filter.status !== 'all' ? 1 : 0) +
    (isComic ? (filter.comicHint !== 'all' ? 1 : 0) : filter.format !== 'all' ? 1 : 0) +
    (filter.hasCoverOnly ? 1 : 0);

  const countText =
    typeof filteredCount === 'number'
      ? typeof totalCount === 'number' && filteredCount !== totalCount
        ? `${filteredCount}/${totalCount}`
        : `${filteredCount}`
      : null;

  const accentColor = isComic ? (isDark ? palette.ink : COMIC_SLATE) : palette.pine;
  const activeBg = isComic ? (isDark ? palette.pine : COMIC_SLATE_SOFT) : palette.pine;
  const activeChipTextColor = isDark && (!isComic || activeBg === palette.pine) ? '#0B1311' : '#FFFFFF';
  const neutralChipBg = isDark ? 'rgba(255, 255, 255, 0.06)' : '#F4F1EA';
  const sortActiveBg = isDark ? 'rgba(62, 207, 158, 0.14)' : '#F1EFEA';
  const toggleGroupBg = isDark ? 'rgba(255, 255, 255, 0.06)' : '#F3F0E9';
  const toggleBtnActiveBg = isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF';
  const filterTriggerActive = filtersExpanded || activeFilterCount > 0;
  const filterTriggerTextColor = activeFilterCount > 0 || filterTriggerActive ? activeChipTextColor : accentColor;

  return (
    <View
      style={[
        styles.filterBarRoot,
        minimal
          ? styles.filterBarRootMinimal
          : {
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.specularRim,
              ...(Platform.OS === 'web'
                ? ({
                    backdropFilter: 'blur(18px) saturate(140%)',
                    WebkitBackdropFilter: 'blur(18px) saturate(140%)',
                    boxShadow: isDark
                      ? '0 8px 22px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
                      : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
                  } as object)
                : {}),
            },
        style,
      ]}
      testID={testID}
    >
      <View style={styles.sortAndViewRow}>
        <Pressable
          onPress={() => setFiltersExpanded((prev) => !prev)}
          hitSlop={resolveTouchHitSlop(32)}
          accessibilityRole="button"
          accessibilityLabel={activeFilterCount > 0 ? `筛选，已启用 ${activeFilterCount} 项` : '展开筛选条件'}
          accessibilityState={{ expanded: filtersExpanded }}
          style={({ pressed }) => [
            styles.filterToggleTrigger,
            { backgroundColor: neutralChipBg },
            filterTriggerActive && {
              backgroundColor: activeBg,
              borderColor: activeBg,
            },
            pressed && { opacity: 0.78 },
          ]}
        >
          <SettingsIcon
            size={13}
            color={filterTriggerTextColor}
            strokeWidth={1.9}
          />
          <Text
            style={[
              styles.filterToggleTriggerText,
              { color: filterTriggerTextColor },
            ]}
          >
            {activeFilterCount > 0 ? `筛选 ${activeFilterCount}` : '筛选'}
          </Text>
        </Pressable>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.sortScroll}
          contentContainerStyle={styles.sortChipRow}
        >
          {SORT_OPTIONS.map((opt) => {
            const active = filter.sortBy === opt.key;
            return (
              <Pressable
                key={opt.key}
                onPress={() => update({ sortBy: opt.key })}
                hitSlop={resolveTouchHitSlop(32)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.sortChip,
                  active && { backgroundColor: sortActiveBg },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text
                  style={[
                    styles.sortChipText,
                    { color: isDark ? '#A8B7B0' : palette.subtle },
                    active && { color: accentColor, fontWeight: '700' },
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.viewRightGroup}>
          {countText ? (
            <Text style={[styles.countLabel, { color: palette.subtle }]} numberOfLines={1}>
              {countText}{isComic ? '部' : '本'}
            </Text>
          ) : null}

          <View style={[styles.viewToggleGroup, { backgroundColor: toggleGroupBg }]}>
            <Pressable
              onPress={() => onChangeViewMode('grid')}
              hitSlop={resolveTouchHitSlop(28)}
              accessibilityRole="button"
              accessibilityLabel="网格视图"
              accessibilityState={{ selected: viewMode === 'grid' }}
              style={[
                styles.viewToggleBtn,
                viewMode === 'grid' && { backgroundColor: toggleBtnActiveBg },
              ]}
            >
              <GridViewIcon
                size={13}
                color={viewMode === 'grid' ? palette.ink : isDark ? '#A8B7B0' : palette.subtle}
              />
            </Pressable>
            <Pressable
              onPress={() => onChangeViewMode('list')}
              hitSlop={resolveTouchHitSlop(28)}
              accessibilityRole="button"
              accessibilityLabel="列表视图"
              accessibilityState={{ selected: viewMode === 'list' }}
              style={[
                styles.viewToggleBtn,
                viewMode === 'list' && { backgroundColor: toggleBtnActiveBg },
              ]}
            >
              <ListViewIcon
                size={13}
                color={viewMode === 'list' ? palette.ink : isDark ? '#A8B7B0' : palette.subtle}
              />
            </Pressable>
          </View>
        </View>
      </View>

      {filtersExpanded ? (
        <View style={[styles.filterDrawerWrap, { borderTopColor: palette.hairline }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterChipRow}
          >
            {statusChips.map((chip) => {
              const active = filter.status === chip.key;
              return (
                <Pressable
                  key={chip.key}
                  onPress={() => update({ status: chip.key })}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [
                    styles.filterChip,
                    { backgroundColor: neutralChipBg },
                    active && { backgroundColor: activeBg, borderColor: activeBg },
                    pressed && { opacity: 0.78 },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      { color: palette.muted },
                      active && { color: activeChipTextColor },
                    ]}
                  >
                    {chip.label}
                  </Text>
                </Pressable>
              );
            })}

            <View style={[styles.filterDivider, { backgroundColor: palette.hairline }]} />

            {isComic
              ? hintsToShow.map((hint) => {
                  const active = filter.comicHint === hint;
                  return (
                    <Pressable
                      key={hint}
                      onPress={() =>
                        update({ comicHint: active ? 'all' : hint })
                      }
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.filterChip,
                        { backgroundColor: neutralChipBg },
                        active && { backgroundColor: activeBg, borderColor: activeBg },
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          { color: palette.muted },
                          active && { color: activeChipTextColor },
                        ]}
                      >
                        {COMIC_HINT_LABELS[hint]}
                      </Text>
                    </Pressable>
                  );
                })
              : formatsToShow.map((fmt) => {
                  const active = filter.format === fmt;
                  return (
                    <Pressable
                      key={fmt}
                      onPress={() => update({ format: active ? 'all' : fmt })}
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.filterChip,
                        { backgroundColor: neutralChipBg },
                        active && { backgroundColor: activeBg, borderColor: activeBg },
                        pressed && { opacity: 0.78 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.filterChipText,
                          { color: palette.muted },
                          active && { color: activeChipTextColor },
                        ]}
                      >
                        {FORMAT_LABELS[fmt]}
                      </Text>
                    </Pressable>
                  );
                })}

            <View style={[styles.filterDivider, { backgroundColor: palette.hairline }]} />

            <Pressable
              onPress={() => update({ hasCoverOnly: !filter.hasCoverOnly })}
              hitSlop={resolveTouchHitSlop(32)}
              accessibilityRole="button"
              accessibilityState={{ selected: filter.hasCoverOnly }}
              style={({ pressed }) => [
                styles.filterChip,
                styles.filterToggleChip,
                { backgroundColor: neutralChipBg, borderColor: palette.hairline },
                filter.hasCoverOnly && { backgroundColor: activeBg, borderColor: activeBg },
                pressed && { opacity: 0.78 },
              ]}
            >
              {filter.hasCoverOnly ? (
                <CheckIcon size={11} color={activeChipTextColor} strokeWidth={2.5} />
              ) : null}
              <Text
                style={[
                  styles.filterChipText,
                  { color: palette.muted },
                  filter.hasCoverOnly && { color: activeChipTextColor },
                ]}
              >
                仅看有封面
              </Text>
            </Pressable>

            {activeFilterCount > 0 ? (
              <Pressable
                onPress={() => update({ status: 'all', format: 'all', comicHint: 'all', hasCoverOnly: false })}
                hitSlop={resolveTouchHitSlop(32)}
                accessibilityRole="button"
                accessibilityLabel="重置筛选"
                style={({ pressed }) => [
                  styles.filterResetChip,
                  { backgroundColor: palette.pineSoft },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <Text style={[styles.filterResetChipText, { color: accentColor }]}>重置</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      ) : null}
    </View>
  );
}

export const StoreFilterSortBar = React.memo(StoreFilterSortBarImpl);
StoreFilterSortBar.displayName = 'StoreFilterSortBar';

const styles = StyleSheet.create({
  // Hero Carousel
  heroWrap: {
    gap: 10,
  },
  heroWrapCompact: {
    gap: 6,
  },
  heroFrame: {
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
    borderWidth: 1,
  },
  heroFrameCompact: {
    borderRadius: 17,
  },
  heroFrameBook: {
    backgroundColor: '#F7F1E6',
    borderColor: 'rgba(25, 94, 71, 0.11)',
  },
  grid24Row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 16,
    minHeight: 224,
  },
  grid24Card: {
    position: 'relative',
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    padding: 20,
    minWidth: 0,
  },
  grid24TopRim: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
    zIndex: 2,
  },
  grid24FocusedInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 20,
  },
  grid24FocusedCopy: {
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  grid24MetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  grid24TitleFocused: {
    fontSize: 22,
    lineHeight: 30,
    fontWeight: '700',
  },
  grid24Author: {
    fontSize: 13,
    fontWeight: '500',
  },
  grid24Desc: {
    fontSize: 13,
    lineHeight: 20,
  },
  grid24CtaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  grid24FocusedCover: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grid24CompactInner: {
    flex: 1,
    justifyContent: 'space-between',
    gap: 12,
  },
  grid24CompactCoverRow: {
    alignItems: 'flex-start',
  },
  grid24CompactBottom: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 8,
  },
  grid24CompactCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  grid24TitleCompact: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  grid24AuthorCompact: {
    fontSize: 12,
    fontWeight: '500',
  },
  grid24ActionOrb: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroFrameComic: {
    backgroundColor: COMIC_SLATE,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  heroSlide: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    paddingHorizontal: 18,
    paddingVertical: 18,
  },
  heroSlideCompact: {
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  heroSlideWide: {
    gap: 28,
    paddingHorizontal: 32,
    paddingVertical: 24,
  },
  heroSlideWithArrows: {
    paddingHorizontal: 56,
  },
  heroSlideFallbackWidth: {
    width: '100%',
  },
  heroCopy: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  heroCopyCompact: {
    gap: 3,
  },
  heroEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  heroEyebrowPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  heroEyebrowPillCompact: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  heroEyebrowPillBook: {
    backgroundColor: 'rgba(25, 94, 71, 0.10)',
  },
  heroEyebrowPillComic: {
    backgroundColor: 'rgba(238, 120, 66, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(238, 120, 66, 0.36)',
  },
  heroEyebrowText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  heroEyebrowTextBook: {
    color: INK_GREEN,
  },
  heroEyebrowTextComic: {
    color: '#FFCAAE',
  },
  heroTitle: {
    fontSize: 20,
    fontWeight: '700',
    lineHeight: 27,
    letterSpacing: 0.1,
  },
  heroTitleCompact: {
    fontSize: 17,
    lineHeight: 22,
  },
  heroTitleWide: {
    fontSize: 26,
    lineHeight: 34,
  },
  heroTitleBook: {
    color: DAWN_INK,
  },
  heroTitleComic: {
    color: '#FAFBF9',
  },
  heroAuthor: {
    fontSize: 13,
    fontWeight: '500',
  },
  heroAuthorCompact: {
    fontSize: 12,
    lineHeight: 16,
  },
  heroAuthorBook: {
    color: DAWN_MUTED,
  },
  heroAuthorComic: {
    color: 'rgba(220, 231, 226, 0.72)',
  },
  heroDesc: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 2,
  },
  heroDescCompact: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 0,
  },
  heroDescBook: {
    color: '#4F5A54',
  },
  heroDescComic: {
    color: 'rgba(220, 231, 226, 0.78)',
  },
  heroCtaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 8,
  },
  heroCtaRowCompact: {
    gap: 8,
    marginTop: 5,
  },
  heroPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 9,
  },
  heroPrimaryBtnCompact: {
    paddingHorizontal: 12,
    paddingVertical: 6.5,
    gap: 5,
  },
  heroPrimaryBtnBook: {
    backgroundColor: INK_GREEN,
  },
  heroPrimaryBtnComic: {
    backgroundColor: '#FAF7F2',
  },
  heroPrimaryBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  heroPrimaryBtnTextCompact: {
    fontSize: 12.5,
  },
  heroPrimaryBtnTextBook: {
    color: '#FFFFFF',
  },
  heroPrimaryBtnTextComic: {
    color: COMIC_SLATE,
  },
  heroSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
  },
  heroSecondaryBtnCompact: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  heroSecondaryBtnBook: {
    borderColor: 'rgba(25, 94, 71, 0.22)',
    backgroundColor: 'rgba(255, 255, 255, 0.65)',
  },
  heroSecondaryBtnComic: {
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  heroSecondaryBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  heroSecondaryBtnTextCompact: {
    fontSize: 12,
  },
  heroSecondaryBtnTextBook: {
    color: INK_GREEN,
  },
  heroSecondaryBtnTextComic: {
    color: '#E5EFEA',
  },
  heroCoverWrap: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroArrowBtn: {
    position: 'absolute',
    top: '50%',
    marginTop: -17,
    width: 34,
    height: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  heroArrowLeft: {
    left: 8,
  },
  heroArrowRight: {
    right: 8,
  },
  heroArrowBtnBook: {
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
    borderColor: 'rgba(25, 94, 71, 0.14)',
  },
  heroArrowBtnComic: {
    backgroundColor: 'rgba(21, 29, 32, 0.78)',
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  heroDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  heroDotHit: {
    padding: 4,
  },
  heroDot: {
    height: 5,
    borderRadius: 999,
  },
  heroDotActiveBook: {
    width: 18,
    backgroundColor: INK_GREEN,
  },
  heroDotActiveComic: {
    width: 18,
    backgroundColor: COMIC_SLATE_SOFT,
  },
  heroDotInactive: {
    width: 5,
    backgroundColor: 'rgba(27, 33, 30, 0.20)',
  },
  btnPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.97 }],
  },

  // Quick Links Bar
  quickRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
  },
  quickRowCompact: {
    gap: 8,
  },
  quickRowUltraNarrow: {
    gap: 6,
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: PAPER_SURFACE,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 11,
    paddingVertical: 10,
    minWidth: 0,
  },
  quickPillFlex: {
    flex: 1,
  },
  quickPillStacked: {
    position: 'relative',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 4,
    paddingVertical: 7,
  },
  quickPillPressed: {
    opacity: 0.82,
    backgroundColor: '#F5F2EC',
  },
  quickIconCircle: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  quickIconCircleStacked: {
    width: 32,
    height: 32,
    borderRadius: 10,
  },
  quickCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  quickCopyStacked: {
    width: '100%',
    alignItems: 'center',
    gap: 1,
  },
  quickLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: DAWN_INK,
  },
  quickLabelStacked: {
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    maxWidth: '100%',
  },
  quickSublabel: {
    fontSize: 12,
    lineHeight: 16,
    color: DAWN_SUBTLE,
  },
  quickSublabelStacked: {
    fontSize: 12,
    lineHeight: 15,
    textAlign: 'center',
    maxWidth: '100%',
  },
  quickBadge: {
    backgroundColor: WARM_ORANGE_SOFT,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexShrink: 0,
  },
  quickBadgeStacked: {
    position: 'absolute',
    top: 4,
    right: 4,
  },
  quickBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: '#B95419',
  },

  // Horizontal Shelf
  sectionWrap: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  sectionHeaderCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: DAWN_INK,
    letterSpacing: 0.1,
  },
  sectionBadge: {
    backgroundColor: INK_GREEN_SOFT,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  sectionBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: INK_GREEN,
  },
  sectionSubtitle: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  seeAllText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  shelfScrollContent: {
    paddingVertical: 4,
    paddingRight: 8,
  },
  emptyShelfText: {
    fontSize: 12.5,
    color: DAWN_SUBTLE,
    paddingVertical: 12,
  },

  // Ranking Board
  rankCard: {
    backgroundColor: PAPER_SURFACE,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 16,
    gap: 16,
  },
  rankCardComicAccent: {
    borderTopWidth: 3,
    borderTopColor: COMIC_SLATE_SOFT,
  },
  rankGridWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
  },
  rankColumnWide: {
    flex: 1,
    minWidth: 0,
    gap: 10,
  },
  rankColumnDivider: {
    paddingRight: 14,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: CARD_BORDER,
  },
  rankScrollNarrow: {
    gap: 12,
    paddingRight: 4,
  },
  rankColumnNarrow: {
    gap: 10,
    backgroundColor: '#FAF9F6',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1,
    borderColor: 'rgba(25, 74, 59, 0.06)',
  },
  rankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 3,
    borderRadius: 10,
  },
  rankRowPressed: {
    opacity: 0.72,
  },
  rankBadge: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rankBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  rankCoverWrap: {
    flexShrink: 0,
  },
  rankCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rankTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: DAWN_INK,
    lineHeight: 18,
  },
  rankAuthor: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  rankChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  rankMiniChip: {
    borderRadius: 5,
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    maxWidth: '100%',
  },
  rankMiniChipBook: {
    backgroundColor: INK_GREEN_SOFT,
  },
  rankMiniChipComic: {
    backgroundColor: '#EFF2F3',
  },
  rankMiniChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  rankMiniChipTextBook: {
    color: INK_GREEN,
  },
  rankMiniChipTextComic: {
    color: '#2B3A3F',
  },

  // Filter & Sort Bar (compact 1-row toolbar + expandable filter drawer)
  filterBarRoot: {
    gap: 8,
    backgroundColor: PAPER_SURFACE,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  filterBarRootMinimal: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
    paddingHorizontal: 0,
    paddingVertical: 2,
  },
  filterToggleTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 32,
    borderRadius: 999,
    paddingHorizontal: 10,
    backgroundColor: '#F4F1EA',
    borderWidth: 1,
    borderColor: 'transparent',
    flexShrink: 0,
  },
  filterToggleTriggerActiveBook: {
    backgroundColor: INK_GREEN,
    borderColor: INK_GREEN,
  },
  filterToggleTriggerActiveComic: {
    backgroundColor: COMIC_SLATE_SOFT,
    borderColor: COMIC_SLATE_SOFT,
  },
  filterToggleTriggerText: {
    fontSize: 12,
    fontWeight: '700',
  },
  filterDrawerWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(25, 74, 59, 0.09)',
    paddingTop: 7,
  },
  filterChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 4,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
    backgroundColor: '#F4F1EA',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  filterResetChip: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 5,
    backgroundColor: 'rgba(25, 74, 59, 0.07)',
  },
  filterResetChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  filterToggleChip: {
    borderColor: 'rgba(25, 74, 59, 0.12)',
  },
  filterChipActiveBook: {
    backgroundColor: INK_GREEN,
    borderColor: INK_GREEN,
  },
  filterChipActiveComic: {
    backgroundColor: COMIC_SLATE_SOFT,
    borderColor: COMIC_SLATE_SOFT,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: DAWN_MUTED,
  },
  filterChipTextActive: {
    color: '#FFFFFF',
  },
  filterDivider: {
    width: 1,
    height: 14,
    backgroundColor: 'rgba(27, 33, 30, 0.12)',
    marginHorizontal: 1,
  },
  sortAndViewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 32,
  },
  sortScroll: {
    flex: 1,
    minWidth: 0,
  },
  sortChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingRight: 4,
  },
  sortPrefix: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    fontWeight: '500',
    marginRight: 2,
  },
  sortChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  sortChipActive: {
    backgroundColor: '#F1EFEA',
  },
  sortChipText: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    fontWeight: '500',
  },
  sortChipTextActiveBook: {
    color: INK_GREEN,
    fontWeight: '700',
  },
  sortChipTextActiveComic: {
    color: COMIC_SLATE,
    fontWeight: '700',
  },
  viewRightGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  countLabel: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    fontVariant: ['tabular-nums'],
  },
  viewToggleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F0E9',
    borderRadius: 10,
    padding: 2,
    gap: 2,
  },
  viewToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    width: 30,
    height: 30,
    borderRadius: 8,
  },
  viewToggleBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  viewToggleText: {
    fontSize: 12,
    fontWeight: '500',
    color: DAWN_SUBTLE,
  },
  viewToggleTextActive: {
    color: DAWN_INK,
    fontWeight: '700',
  },
});
