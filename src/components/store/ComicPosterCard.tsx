import React, { useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import type { BookSourceBookItem, ComicReadingHint } from '../../domain/types';
import { CheckIcon } from '../Icons';
import { getComicImageHeaders, resolveComicImageUrlForWeb } from '../reader/comicManifest';
import { useAppTheme } from '../useAppTheme';
import { useCoverTransition } from '../useCoverTransition';

const INK_GREEN = '#195E47';
const COMIC_SLATE = '#161C1F';
const COMIC_BORDER = 'rgba(20, 28, 30, 0.10)';
const CORAL_ACCENT = '#EE7842';
const GOLD_ACCENT = '#E6B866';
const MINT_ACCENT = '#69C9A5';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';

const COMIC_POSTER_CSS_ID = 'lumitalk-comic-poster-css';

const WEB_CONTAIN_LAYOUT_STYLE: ViewStyle | null =
  Platform.OS === 'web'
    ? ({ contain: 'layout style' } as unknown as ViewStyle)
    : null;

function ensureComicPosterWebCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head || doc.getElementById(COMIC_POSTER_CSS_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = COMIC_POSTER_CSS_ID;
  styleEl.textContent = `
[data-comic-poster-card="1"] [data-comic-poster-frame="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease, border-color 0.22s ease;
}
[data-comic-poster-card="1"]:hover [data-comic-poster-frame="1"] {
  transform: translateY(-3px) scale(1.015);
  box-shadow: 0 12px 24px rgba(16, 24, 26, 0.18);
}
html[data-ui-theme="obsidian"] [data-comic-poster-card="1"]:hover [data-comic-poster-frame="1"] {
  border-color: rgba(255, 255, 255, 0.28) !important;
  box-shadow: 0 16px 32px rgba(0, 0, 0, 0.50), inset 0 1px 0 rgba(255, 255, 255, 0.24) !important;
}
@media (prefers-reduced-motion: reduce) {
  [data-comic-poster-card="1"] [data-comic-poster-frame="1"] {
    transition: none !important;
  }
  [data-comic-poster-card="1"]:hover [data-comic-poster-frame="1"] {
    transform: none !important;
  }
}
`;
  doc.head.appendChild(styleEl);
}

/** Structurally compatible with `extractComicBadgeMeta` from `storeCurator.ts` */
export interface ComicBadgeMetaLike {
  isComic?: boolean;
  modeLabel?: string;
  languageLabel?: string | null;
  statusLabel?: string | null;
  readingHint?: ComicReadingHint;
}

export function deriveComicBadgeMeta(
  book: Pick<BookSourceBookItem, 'format' | 'comicReadingHint' | 'chapterCount' | 'code' | 'id' | 'description'>
): ComicBadgeMetaLike {
  const hint = book.comicReadingHint;
  const modeLabel =
    hint === 'webtoon'
      ? '条漫'
      : hint === 'manga_rtl'
      ? '日漫 RTL'
      : hint === 'comic_ltr'
      ? '欧美 LTR'
      : '漫画';

  const statusLabel =
    typeof book.chapterCount === 'number' && book.chapterCount > 0
      ? `全 ${book.chapterCount} 话`
      : book.format === 'cbz'
      ? 'CBZ 单卷'
      : '在线连载';

  const probe = `${book.code ?? ''} ${book.id ?? ''} ${book.description ?? ''}`.toLowerCase();
  let languageLabel: string | null = null;
  if (probe.includes('zh-cn') || probe.includes('zh-hans') || probe.includes('简中') || probe.includes('简体')) {
    languageLabel = '简中';
  } else if (probe.includes('zh-hk') || probe.includes('zh-tw') || probe.includes('zh-hant') || probe.includes('繁中') || probe.includes('繁体')) {
    languageLabel = '繁中';
  } else if (/\bja\b|\bjp\b|日文/.test(probe)) {
    languageLabel = '日文';
  } else if (/\ben\b|英文|english/.test(probe)) {
    languageLabel = 'EN';
  }

  return {
    isComic: book.format === 'comic' || book.format === 'cbz',
    modeLabel,
    languageLabel,
    statusLabel,
    readingHint: hint,
  };
}

function getModeDotColor(modeLabel?: string, hint?: ComicReadingHint): string {
  if (hint === 'webtoon' || modeLabel === '条漫') return CORAL_ACCENT;
  if (hint === 'manga_rtl' || modeLabel?.includes('RTL') || modeLabel?.includes('日漫')) return GOLD_ACCENT;
  if (hint === 'comic_ltr' || modeLabel?.includes('LTR') || modeLabel?.includes('欧美')) return MINT_ACCENT;
  return '#A6C7BA';
}

function getFallbackPalette(seedColor?: string, title?: string): { bg: string; accent: string; line: string } {
  const clean = seedColor?.trim() ?? '';
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return { bg: clean, accent: 'rgba(255,255,255,0.22)', line: 'rgba(255,255,255,0.12)' };
  }
  const fallbackPreset = { bg: '#203330', accent: '#69C9A5', line: 'rgba(255,255,255,0.10)' };
  const presets = [
    fallbackPreset,
    { bg: '#262C38', accent: '#E6B866', line: 'rgba(255,255,255,0.10)' },
    { bg: '#382622', accent: '#EE7842', line: 'rgba(255,255,255,0.10)' },
    { bg: '#1D2E35', accent: '#79B8D1', line: 'rgba(255,255,255,0.10)' },
    { bg: '#2F2636', accent: '#C6A3E6', line: 'rgba(255,255,255,0.10)' },
  ];
  let hash = 0;
  const str = title ?? '';
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return presets[hash % presets.length] ?? fallbackPreset;
}

function renderHighlightedTitle(
  text: string,
  query: string | undefined,
  highlightStyle: TextStyle
): React.ReactNode {
  const q = query?.trim() ?? '';
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <Text style={highlightStyle}>{text.slice(idx, idx + q.length)}</Text>
      {text.slice(idx + q.length)}
    </>
  );
}

/** Graceful illustrated comic panel fallback when cover image is missing or fails */
function ComicPosterFallback({
  title,
  modeLabel,
  seedColor,
  compact,
  width,
}: {
  title: string;
  modeLabel?: string;
  seedColor?: string;
  compact: boolean;
  width: number;
}): React.JSX.Element {
  const palette = useMemo(() => getFallbackPalette(seedColor, title), [seedColor, title]);
  return (
    <View style={[StyleSheet.absoluteFill, styles.fallbackRoot, { backgroundColor: palette.bg }]}>
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 120 180"
        preserveAspectRatio="xMidYMid slice"
        style={StyleSheet.absoluteFill}
      >
        <Rect x="10" y="10" width="100" height="62" rx="6" stroke={palette.line} strokeWidth="1.5" fill="none" />
        <Rect x="10" y="80" width="46" height="90" rx="6" stroke={palette.line} strokeWidth="1.5" fill="none" />
        <Rect x="64" y="80" width="46" height="40" rx="6" stroke={palette.line} strokeWidth="1.5" fill="none" />
        <Rect x="64" y="128" width="46" height="42" rx="6" stroke={palette.line} strokeWidth="1.5" fill="none" />
        <Line x1="16" y1="64" x2="104" y2="18" stroke={palette.accent} strokeOpacity="0.24" strokeWidth="1.5" />
        <Path d="M18 156 L48 102" stroke={palette.accent} strokeOpacity="0.2" strokeWidth="2" />
      </Svg>
      <View style={[styles.fallbackContent, compact && styles.fallbackContentCompact]}>
        {!compact && modeLabel ? (
          <View style={styles.fallbackKicker}>
            <Text style={styles.fallbackKickerText} numberOfLines={1}>
              {modeLabel}
            </Text>
          </View>
        ) : null}
        <Text
          numberOfLines={compact ? 2 : 3}
          style={[
            styles.fallbackTitle,
            compact
              ? styles.fallbackTitleCompact
              : { fontSize: width >= 150 ? 15 : 13, lineHeight: width >= 150 ? 21 : 18 },
          ]}
        >
          {title}
        </Text>
      </View>
    </View>
  );
}

export interface ComicPosterCoverProps {
  width: number;
  height?: number;
  coverUri?: string | null;
  title: string;
  coverColor?: string;
  modeLabel?: string;
  languageLabel?: string | null;
  statusLabel?: string | null;
  readingHint?: ComicReadingHint;
  shelved?: boolean;
  borderRadius?: number;
  compact?: boolean;
  showModeBadge?: boolean;
  showLangBadge?: boolean;
  showStatusBadge?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Pure visual 2:3 comic poster cover (no hardcover 3D spine, no page edge, no ribbon).
 * Handles Web proxy resolution with one-time `forceProxy: true` retry on image error.
 */
function ComicPosterCoverImpl({
  width,
  height,
  coverUri,
  title,
  coverColor,
  modeLabel,
  languageLabel,
  statusLabel,
  readingHint,
  shelved = false,
  borderRadius = 12,
  compact = false,
  showModeBadge,
  showLangBadge,
  showStatusBadge,
  style,
  testID,
}: ComicPosterCoverProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const resolvedHeight = height ?? Math.round(width * 1.5);
  const rawCoverUri = coverUri?.trim() ?? '';
  const [proxyFallback, setProxyFallback] = useState(false);

  useEffect(() => {
    setProxyFallback(false);
  }, [rawCoverUri]);

  const normalizedUri =
    Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: proxyFallback })
      : rawCoverUri;

  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } =
    useCoverTransition(normalizedUri);

  const handleImageError = () => {
    if (
      Platform.OS === 'web' &&
      !proxyFallback &&
      /^https:\/\//i.test(rawCoverUri)
    ) {
      const proxied = resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: true });
      if (proxied && proxied !== normalizedUri) {
        setProxyFallback(true);
        return;
      }
    }
    onError();
  };

  const showRealImage = normalizedUri.length > 0 && !imageFailed;
  const isNarrowCover = width > 0 && width <= 120;
  const trimmedStatus = statusLabel?.trim() ?? '';
  const isGenericFillerStatus =
    trimmedStatus === '可选话' || trimmedStatus === '在线连载' || trimmedStatus === '连载中';
  const shouldShowMode = (showModeBadge ?? !compact) && Boolean(modeLabel);
  // 3 列窄卡（~102dp）顶部仅保留 1 枚精简主标，彻底消除「● 条..」与「简中」互相挤压截断
  const shouldShowLang =
    (showLangBadge ?? !compact) && Boolean(languageLabel) && !(isNarrowCover && shouldShowMode);
  // 窄卡隐藏每本重复的通用“可选话/在线连载”噪音字样，仅保留具体话数等高价值信息
  const shouldShowStatus =
    (showStatusBadge ?? !compact) &&
    Boolean(trimmedStatus) &&
    !(isNarrowCover && isGenericFillerStatus);
  const modeDotColor = getModeDotColor(modeLabel, readingHint);
  const displayModeLabel = useMemo(() => {
    if (!modeLabel) return modeLabel;
    if (!isNarrowCover) return modeLabel;
    if (modeLabel.startsWith('日漫')) return '日漫';
    if (modeLabel.startsWith('欧美')) return '欧美';
    return modeLabel;
  }, [isNarrowCover, modeLabel]);

  const webFrameAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { comicPosterFrame: '1' } } as Record<string, unknown>)
      : {};

  return (
    <View
      testID={testID}
      {...webFrameAttr}
      style={[
        styles.posterFrame,
        {
          width,
          height: resolvedHeight,
          borderRadius,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : COMIC_BORDER,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: isDark
                ? '0 10px 24px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
                : '0 6px 16px rgba(16, 24, 26, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.35)',
              contain: 'layout style',
            } as unknown as ViewStyle)
          : styles.posterNativeShadow,
        style,
      ]}
    >
      <View style={[styles.posterInnerClip, { borderRadius: Math.max(0, borderRadius - 1) }]}>
        {!showRealImage ? (
          <ComicPosterFallback
            title={title}
            modeLabel={modeLabel}
            seedColor={coverColor}
            compact={compact}
            width={width}
          />
        ) : !imageLoaded ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: getFallbackPalette(coverColor, title).bg },
            ]}
          />
        ) : null}

        {showRealImage && Platform.OS === 'web' ? (
          <img
            key={normalizedUri}
            src={normalizedUri}
            alt=""
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            onLoad={onLoad}
            onError={handleImageError}
            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: imageLoaded ? 1 : 0 }}
          />
        ) : showRealImage ? (
          <Animated.Image
            source={(() => {
              const headers = getComicImageHeaders(rawCoverUri);
              return headers ? { uri: normalizedUri, headers } : { uri: normalizedUri };
            })()}
            resizeMode="cover"
            fadeDuration={0}
            onLoad={onLoad}
            onError={handleImageError}
            style={[
              StyleSheet.absoluteFill,
              { width: '100%', height: '100%', opacity: imageOpacity },
            ]}
          />
        ) : null}

        {shouldShowStatus || (shouldShowLang && shelved) ? (
          <View
            pointerEvents="none"
            style={[
              styles.bottomScrim,
              Platform.OS === 'web'
                ? ({
                    backgroundImage:
                      'linear-gradient(180deg, rgba(14,20,24,0) 0%, rgba(14,20,24,0.82) 100%)',
                  } as unknown as ViewStyle)
                : styles.bottomScrimNative,
            ]}
          />
        ) : null}

        {shouldShowMode || (shouldShowLang && !shelved) || shelved ? (
          <View pointerEvents="none" style={[styles.topCornerRow, (compact || isNarrowCover) && styles.topCornerRowCompact]}>
            {shouldShowMode ? (
              <View style={[styles.modePill, isNarrowCover && styles.modePillNarrow]}>
                {!isNarrowCover ? (
                  <View style={[styles.modeDot, { backgroundColor: modeDotColor }]} />
                ) : null}
                <Text
                  style={[styles.modePillText, isNarrowCover && styles.modePillTextNarrow]}
                  numberOfLines={1}
                >
                  {displayModeLabel}
                </Text>
              </View>
            ) : (
              <View />
            )}

            {shelved ? (
              <View
                style={[
                  styles.shelvedDot,
                  { backgroundColor: palette.pine },
                  compact && styles.shelvedDotCompact,
                ]}
                accessibilityLabel="已追更"
              >
                <CheckIcon size={compact ? 8 : 10} color={isDark ? '#081611' : '#FFFFFF'} strokeWidth={2.8} />
              </View>
            ) : shouldShowLang ? (
              <View
                style={[
                  styles.langPill,
                  isDark && {
                    backgroundColor: 'rgba(15, 20, 26, 0.84)',
                    borderColor: 'rgba(255, 255, 255, 0.22)',
                  },
                  isNarrowCover && styles.langPillNarrow,
                ]}
              >
                <Text style={[styles.langPillText, isDark && { color: '#F3F6FA' }]} numberOfLines={1}>
                  {languageLabel}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {shouldShowStatus || (shouldShowLang && shelved) ? (
          <View pointerEvents="none" style={styles.bottomCornerRow}>
            {shouldShowStatus ? (
              <Text style={styles.statusText} numberOfLines={1}>
                {statusLabel}
              </Text>
            ) : (
              <View />
            )}
            {shouldShowLang && shelved ? (
              <View style={styles.bottomLangTag}>
                <Text style={styles.bottomLangTagText} numberOfLines={1}>
                  {languageLabel}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

export const ComicPosterCover = React.memo(ComicPosterCoverImpl);
ComicPosterCover.displayName = 'ComicPosterCover';

export interface ComicPosterCardProps {
  book: BookSourceBookItem;
  coverUri?: string | null;
  badgeMeta?: ComicBadgeMetaLike;
  shelved?: boolean;
  width?: number;
  height?: number;
  compact?: boolean;
  highlightQuery?: string;
  onPress: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Interactive 2:3 comic poster card with title & author metadata below the poster.
 * Single outer `<Pressable>` guarantees zero nested interactive elements on Web.
 */
function ComicPosterCardImpl({
  book,
  coverUri,
  badgeMeta,
  shelved = false,
  width = 138,
  height,
  compact = false,
  highlightQuery,
  onPress,
  accessibilityLabel,
  style,
  testID,
}: ComicPosterCardProps): React.JSX.Element {
  const { palette } = useAppTheme();
  useEffect(() => {
    ensureComicPosterWebCss();
  }, []);

  const meta = useMemo(
    () => badgeMeta ?? deriveComicBadgeMeta(book),
    [badgeMeta, book]
  );

  const webCardAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { comicPosterCard: '1', cardLift: '1' } } as Record<string, unknown>)
      : {};

  const highlightStyle = useMemo<TextStyle>(
    () => ({
      color: palette.pine,
      fontWeight: '700',
      backgroundColor: palette.pineSoft,
    }),
    [palette.pine, palette.pineSoft]
  );

  const a11yLabel =
    accessibilityLabel ??
    `${book.title}${book.author ? `，${book.author}` : ''}${meta.modeLabel ? `，${meta.modeLabel}` : ''}${shelved ? '，已追更' : ''}`;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      testID={testID}
      {...webCardAttr}
      style={({ pressed }) => [
        styles.cardRoot,
        { width },
        WEB_CONTAIN_LAYOUT_STYLE,
        pressed && styles.cardPressed,
        style,
      ]}
    >
      <ComicPosterCover
        width={width}
        height={height}
        coverUri={coverUri ?? book.coverUrl ?? null}
        title={book.title}
        coverColor={book.coverColor}
        modeLabel={meta.modeLabel}
        languageLabel={meta.languageLabel}
        statusLabel={meta.statusLabel}
        readingHint={meta.readingHint ?? book.comicReadingHint}
        shelved={shelved}
        compact={compact}
      />
      <View style={styles.cardMeta}>
        <Text style={[styles.cardTitle, { color: palette.ink }]} numberOfLines={2}>
          {renderHighlightedTitle(book.title, highlightQuery, highlightStyle)}
        </Text>
        <Text style={[styles.cardAuthor, { color: palette.muted }]} numberOfLines={1}>
          {renderHighlightedTitle(book.author || '佚名', highlightQuery, highlightStyle)}
        </Text>
      </View>
    </Pressable>
  );
}

export const ComicPosterCard = React.memo(ComicPosterCardImpl);
ComicPosterCard.displayName = 'ComicPosterCard';

const styles = StyleSheet.create({
  posterFrame: {
    backgroundColor: COMIC_SLATE,
    borderWidth: 1,
    borderColor: COMIC_BORDER,
    padding: 0,
  },
  posterNativeShadow: {
    shadowColor: '#10181A',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  posterInnerClip: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  fallbackRoot: {
    justifyContent: 'flex-end',
  },
  fallbackContent: {
    paddingHorizontal: 10,
    paddingBottom: 12,
    gap: 6,
  },
  fallbackContentCompact: {
    paddingHorizontal: 6,
    paddingBottom: 6,
    gap: 4,
  },
  fallbackKicker: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  fallbackKickerText: {
    color: '#F4F7F5',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  fallbackTitle: {
    color: '#FFFFFF',
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  fallbackTitleCompact: {
    fontSize: 12,
    lineHeight: 15,
  },
  topCornerRow: {
    position: 'absolute',
    top: 8,
    left: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  topCornerRowCompact: {
    top: 4,
    left: 4,
    right: 4,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(16, 22, 26, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.20)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    flexShrink: 1,
    minWidth: 0,
  },
  modePillNarrow: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    gap: 3,
    flexShrink: 0,
  },
  modeDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
    flexShrink: 0,
  },
  modePillText: {
    color: '#F7FAF8',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  modePillTextNarrow: {
    fontSize: 10.5,
    lineHeight: 14,
    flexShrink: 0,
  },
  langPill: {
    backgroundColor: 'rgba(250, 248, 244, 0.92)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: 'rgba(20, 27, 30, 0.10)',
    flexShrink: 0,
  },
  langPillNarrow: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  langPillText: {
    color: DAWN_INK,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  shelvedDot: {
    width: 20,
    height: 20,
    borderRadius: 999,
    backgroundColor: INK_GREEN,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  shelvedDotCompact: {
    width: 16,
    height: 16,
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 48,
  },
  bottomScrimNative: {
    backgroundColor: 'rgba(16, 22, 25, 0.48)',
  },
  bottomCornerRow: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  statusText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  bottomLangTag: {
    backgroundColor: 'rgba(16, 22, 26, 0.72)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  bottomLangTagText: {
    color: '#F5F7F6',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  cardRoot: {
    flexDirection: 'column',
  },
  cardPressed: {
    opacity: 0.86,
  },
  cardMeta: {
    paddingTop: 8,
    gap: 4,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: DAWN_INK,
    lineHeight: 18,
  },
  cardAuthor: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 16,
  },
  highlightText: {
    color: INK_GREEN,
    fontWeight: '700',
    backgroundColor: 'rgba(25, 94, 71, 0.12)',
  },
});
