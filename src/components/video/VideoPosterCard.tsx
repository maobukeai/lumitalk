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
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import { resolveComicImageUrlForWeb } from '../reader/comicManifest';
import { useAppTheme } from '../useAppTheme';
import { useCoverTransition } from '../useCoverTransition';
import { tryLoadNativeFqapi } from '../../platform/nativeFqapi';
import { isTauriDesktop } from '../../platform/desktopRuntime';

const HUANGGUO_COVER_HOST_RE = /^https:\/\/(?:[^/]+\.)?hfdqcn\.cn\//i;

const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const CINEMA_SLATE = '#141B1E';
const CINEMA_BORDER = 'rgba(20, 28, 30, 0.11)';
const AMBER_ACCENT = '#E8A849';
const LIVE_CORAL = '#E8683C';
const ADULT_RED = '#C83E32';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#6E7873';

const VIDEO_POSTER_CSS_ID = 'lumitalk-video-poster-css';

const WEB_CONTAIN_LAYOUT_STYLE: ViewStyle | null =
  Platform.OS === 'web'
    ? ({ contain: 'layout style' } as unknown as ViewStyle)
    : null;

function ensureVideoPosterWebCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head || doc.getElementById(VIDEO_POSTER_CSS_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = VIDEO_POSTER_CSS_ID;
  styleEl.textContent = `
[data-video-poster-card="1"] [data-video-poster-frame="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease, border-color 0.22s ease;
}
[data-video-poster-card="1"]:hover [data-video-poster-frame="1"] {
  transform: translateY(-3px) scale(1.015);
  box-shadow: 0 12px 24px rgba(14, 21, 24, 0.20);
}
html[data-ui-theme="obsidian"] [data-video-poster-card="1"]:hover [data-video-poster-frame="1"] {
  border-color: rgba(255, 255, 255, 0.28) !important;
  box-shadow: 0 16px 32px rgba(0, 0, 0, 0.50), inset 0 1px 0 rgba(255, 255, 255, 0.24) !important;
}
@media (prefers-reduced-motion: reduce) {
  [data-video-poster-card="1"] [data-video-poster-frame="1"] {
    transition: none !important;
  }
  [data-video-poster-card="1"]:hover [data-video-poster-frame="1"] {
    transform: none !important;
  }
}
`;
  doc.head.appendChild(styleEl);
}

/** Structurally compatible with `MacCmsVideo` from `src/infrastructure/video/macCmsClient.ts` */
export interface VideoItemLike {
  id: string;
  title: string;
  category: string | null;
  rating: 'adult' | 'general' | 'unknown';
  posterUrl: string | null;
  description: string | null;
  updatedAt: string | null;
  remarks: string | null;
  year: string | null;
  actors?: string | null;
  director?: string | null;
  area?: string | null;
  language?: string | null;
  isLive?: boolean;
  lines: {
    id: string;
    label: string;
    episodes: {
      id: string;
      title: string;
      url: string;
      contentType: 'hls' | 'progressive';
    }[];
  }[];
}

/** Structurally compatible with `VideoWatchRecord` from `src/infrastructure/video/videoWatchHistory.ts` */
export interface VideoWatchHintLike {
  episodeTitle: string;
  episodeIndex: number;
  positionSec: number;
  durationSec: number;
}

function getCinemaFallbackPalette(title: string): { bg: string; accent: string; line: string } {
  const fallback = { bg: '#1B272B', accent: '#69C9A5', line: 'rgba(255,255,255,0.10)' };
  const presets = [
    fallback,
    { bg: '#25212C', accent: '#E8A849', line: 'rgba(255,255,255,0.10)' },
    { bg: '#2B221E', accent: '#EE7842', line: 'rgba(255,255,255,0.10)' },
    { bg: '#1B2D28', accent: '#7AD3B2', line: 'rgba(255,255,255,0.10)' },
    { bg: '#1E2534', accent: '#8CB8E8', line: 'rgba(255,255,255,0.10)' },
  ];
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return presets[hash % presets.length] ?? fallback;
}

function renderHighlightedText(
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

function formatWatchProgressPill(record?: VideoWatchHintLike | null): string | null {
  if (!record) return null;
  const label = record.episodeTitle?.trim();
  if (label && label.length <= 10) {
    return `已看 ${label}`;
  }
  return `已看到 ${record.episodeIndex + 1} 集`;
}

/** Graceful cinema filmstrip SVG fallback when poster image is missing or fails */
function VideoPosterFallback({
  title,
  category,
  compact,
  width,
  hasBottomBadge,
  hasTopCategoryBadge,
}: {
  title: string;
  category?: string | null;
  compact: boolean;
  width: number;
  hasBottomBadge?: boolean;
  hasTopCategoryBadge?: boolean;
}): React.JSX.Element {
  const palette = useMemo(() => getCinemaFallbackPalette(title), [title]);
  return (
    <View style={[StyleSheet.absoluteFill, styles.fallbackRoot, { backgroundColor: palette.bg }]}>
      <Svg
        width="100%"
        height="100%"
        viewBox="0 0 120 180"
        preserveAspectRatio="xMidYMid slice"
        style={StyleSheet.absoluteFill}
      >
        <Rect x="10" y="14" width="100" height="152" rx="8" stroke={palette.line} strokeWidth="1.5" fill="none" />
        <Line x1="22" y1="14" x2="22" y2="166" stroke={palette.line} strokeWidth="1.2" />
        <Line x1="98" y1="14" x2="98" y2="166" stroke={palette.line} strokeWidth="1.2" />
        <Circle cx="60" cy="70" r="19" stroke={palette.accent} strokeOpacity="0.32" strokeWidth="1.5" fill="none" />
        <Path d="M55 62 L69 70 L55 78 Z" fill={palette.accent} fillOpacity="0.38" />
      </Svg>
      <View
        style={[
          styles.fallbackContent,
          compact && styles.fallbackContentCompact,
          !compact && hasBottomBadge && styles.fallbackContentWithBottomBadge,
        ]}
      >
        {!compact && category && !hasTopCategoryBadge ? (
          <View style={styles.fallbackKicker}>
            <Text style={styles.fallbackKickerText} numberOfLines={1}>
              {category}
            </Text>
          </View>
        ) : null}
        <Text
          numberOfLines={compact ? 2 : 3}
          style={[
            styles.fallbackTitle,
            compact
              ? styles.fallbackTitleCompact
              : { fontSize: width >= 148 ? 14.5 : 12.5, lineHeight: width >= 148 ? 20 : 17 },
          ]}
        >
          {title}
        </Text>
      </View>
    </View>
  );
}

export interface VideoPosterCoverProps {
  width: number;
  aboveFold?: boolean;
  height?: number;
  posterUrl?: string | null;
  title: string;
  category?: string | null;
  remarks?: string | null;
  year?: string | null;
  rating?: 'adult' | 'general' | 'unknown';
  isLive?: boolean;
  watchProgressLabel?: string | null;
  borderRadius?: number;
  compact?: boolean;
  resizeMode?: 'cover' | 'contain';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Pure visual 2:3 cinema poster cover (NO 3D book spine).
 * Handles Web anti-hotlink proxy fallback with 1-time `forceProxy: true` retry on error.
 */
function VideoPosterCoverImpl({
  width,
  aboveFold = false,
  height,
  posterUrl,
  title,
  category,
  remarks,
  year,
  rating = 'general',
  isLive = false,
  watchProgressLabel,
  borderRadius = 12,
  compact = false,
  resizeMode = 'cover',
  style,
  testID,
}: VideoPosterCoverProps): React.JSX.Element {
  const { isDark } = useAppTheme();
  const resolvedHeight = height ?? Math.round(width * 1.5);
  const rawUri = posterUrl?.trim() ?? '';
  const [proxyFallback, setProxyFallback] = useState(false);
  const [decryptedNativeUri, setDecryptedNativeUri] = useState<string | null>(null);
  const needsNativeHuangguoDecrypt =
    (Platform.OS === 'android' || isTauriDesktop()) && HUANGGUO_COVER_HOST_RE.test(rawUri);

  useEffect(() => {
    setProxyFallback(false);
    setDecryptedNativeUri(null);
    if (!needsNativeHuangguoDecrypt) return;
    const native = tryLoadNativeFqapi();
    if (!native || typeof native.decryptHuangguoCover !== 'function') return;
    let cancelled = false;
    void native
      .decryptHuangguoCover(rawUri)
      .then((localUri) => {
        if (!cancelled && localUri) setDecryptedNativeUri(localUri);
      })
      .catch(() => {
        // 失败保持占位海报，不崩溃
      });
    return () => {
      cancelled = true;
    };
  }, [rawUri, needsNativeHuangguoDecrypt]);

  const normalizedUri =
    Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(rawUri, { forceProxy: proxyFallback })
      : needsNativeHuangguoDecrypt
        ? (decryptedNativeUri ?? '')
        : rawUri;

  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } =
    useCoverTransition(normalizedUri);

  const handleImageError = () => {
    if (Platform.OS === 'web' && !proxyFallback && /^https:\/\//i.test(rawUri)) {
      const proxied = resolveComicImageUrlForWeb(rawUri, { forceProxy: true });
      if (proxied && proxied !== normalizedUri) {
        setProxyFallback(true);
        return;
      }
    }
    onError();
  };

  const showRealImage = normalizedUri.length > 0 && !imageFailed;
  const topLeftBadge =
    rating === 'adult'
      ? { label: '18+', tone: 'adult' as const }
      : isLive
      ? { label: '直播', tone: 'live' as const }
      : !compact && category?.trim()
      ? { label: category.trim(), tone: 'category' as const }
      : null;

  const isNarrowCover = width > 0 && width <= 120;
  const rawBottomText = !compact ? remarks?.trim() || year?.trim() || null : null;
  // 3 列窄卡精简「5824万热度 · 全72集」为「5824万」，彻底消除「5824万热...」截断
  const bottomRightText =
    rawBottomText && isNarrowCover
      ? (rawBottomText.split(/\s*[·|｜]\s*/)[0] ?? rawBottomText)
          .replace(/万热度/gu, '万')
          .replace(/热度/gu, '')
          .trim()
      : rawBottomText;
  const showWatchPill = !compact && Boolean(watchProgressLabel);

  const webFrameAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { videoPosterFrame: '1' } } as Record<string, unknown>)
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
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : CINEMA_BORDER,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: isDark
                ? '0 10px 24px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
                : '0 6px 16px rgba(14, 21, 24, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.35)',
              contain: 'layout style',
            } as unknown as ViewStyle)
          : styles.posterNativeShadow,
        style,
      ]}
    >
      <View style={[styles.posterInnerClip, { borderRadius: Math.max(0, borderRadius - 1) }]}>
        {!showRealImage ? (
          <VideoPosterFallback
            title={title}
            category={category}
            compact={compact}
            width={width}
            hasBottomBadge={Boolean(bottomRightText || showWatchPill)}
            hasTopCategoryBadge={topLeftBadge?.tone === 'category'}
          />
        ) : !imageLoaded ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: getCinemaFallbackPalette(title).bg },
            ]}
          />
        ) : null}

        {showRealImage && Platform.OS === 'web' ? (
          <img
            key={normalizedUri}
            src={normalizedUri}
            alt=""
            loading={aboveFold ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={aboveFold ? 'auto' : 'low'}
            onLoad={onLoad}
            onError={handleImageError}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: resizeMode,
              opacity: imageLoaded ? 1 : 0,
              transition: 'opacity 140ms ease',
            }}
          />
        ) : showRealImage ? (
          <Animated.Image
            source={{ uri: normalizedUri }}
            resizeMethod="resize"
            resizeMode={resizeMode}
            fadeDuration={0}
            onLoad={onLoad}
            onError={handleImageError}
            style={[
              StyleSheet.absoluteFill,
              { width: '100%', height: '100%', opacity: imageOpacity },
            ]}
          />
        ) : null}

        {bottomRightText || showWatchPill ? (
          <View
            pointerEvents="none"
            style={[
              styles.bottomScrim,
              Platform.OS === 'web'
                ? ({
                    backgroundImage:
                      'linear-gradient(180deg, rgba(10,14,18,0) 0%, rgba(10,14,18,0.62) 48%, rgba(10,14,18,0.88) 100%)',
                  } as unknown as ViewStyle)
                : styles.bottomScrimNative,
            ]}
          />
        ) : null}

        {topLeftBadge ? (
          <View pointerEvents="none" style={[styles.topCornerRow, compact && styles.topCornerRowCompact]}>
            <View
              style={[
                styles.topPill,
                topLeftBadge.tone === 'adult'
                  ? styles.topPillAdult
                  : topLeftBadge.tone === 'live'
                  ? styles.topPillLive
                  : styles.topPillCategory,
              ]}
            >
              {topLeftBadge.tone === 'live' ? <View style={styles.liveDot} /> : null}
              <Text style={styles.topPillText} numberOfLines={1}>
                {topLeftBadge.label}
              </Text>
            </View>
          </View>
        ) : null}

        {bottomRightText || showWatchPill ? (
          <View pointerEvents="none" style={styles.bottomCornerRow}>
            {showWatchPill ? (
              <View style={styles.watchPill}>
                <Text style={styles.watchPillText} numberOfLines={1}>
                  {watchProgressLabel}
                </Text>
              </View>
            ) : (
              <View />
            )}
            {bottomRightText ? (
              <Text style={styles.remarksText} numberOfLines={1}>
                {bottomRightText}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

export const VideoPosterCover = React.memo(VideoPosterCoverImpl);
VideoPosterCover.displayName = 'VideoPosterCover';

type PrepareVideo = (
  video: VideoItemLike, record: VideoWatchHintLike | null | undefined, intent: 'hover' | 'press',
) => (() => void) | undefined;

function useVideoCardIntent(video: VideoItemLike, record?: VideoWatchHintLike | null, prepare?: PrepareVideo) {
  const intent = useMemo(() => {
    if (!prepare || video.isLive || video.rating === 'adult') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hover: (() => void) | undefined;
    let press: (() => void) | undefined;
    const reset = () => {
      clearTimeout(timer);
      hover?.();
      press?.();
      hover = press = undefined;
    };
    const start = (kind: 'hover' | 'press') => {
      clearTimeout(timer);
      // 悬停只准备清单。随后按下可复用同一请求，并开始取首片，不必等到松开。
      if (kind === 'press') press ??= prepare(video, record, kind);
      else if (!press) hover ??= prepare(video, record, kind);
    };
    // 按钮可能先收到 pressOut，再收到 onPress。让点击在同一轮事件中先接管网络请求。
    const leave = () => {
      clearTimeout(timer);
      timer = setTimeout(reset, 0);
    };
    return { reset, events: {
      onHoverIn: () => {
        clearTimeout(timer);
        timer = setTimeout(() => start('hover'), 160);
      },
      onHoverOut: leave,
      onPressIn: () => start('press'),
      onPressOut: leave,
    } };
  }, [prepare, video, record]);
  useEffect(() => intent?.reset, [intent]);
  return intent?.events;
}

export interface VideoPosterCardProps {
  video: VideoItemLike;
  aboveFold?: boolean;
  width?: number;
  height?: number;
  watchRecord?: VideoWatchHintLike | null;
  compact?: boolean;
  highlightQuery?: string;
  onPrepare?: PrepareVideo;
  onPress: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Interactive 2:3 cinema poster card with title and concise subtitle below.
 * Single outer Pressable ensures zero nested buttons on Web.
 */
function VideoPosterCardImpl({
  video,
  aboveFold,
  width = 138,
  height,
  watchRecord,
  compact = false,
  highlightQuery,
  onPrepare,
  onPress,
  accessibilityLabel,
  style,
  testID,
}: VideoPosterCardProps): React.JSX.Element {
  const { palette } = useAppTheme();
  useEffect(() => {
    ensureVideoPosterWebCss();
  }, []);

  const intent = useVideoCardIntent(video, watchRecord, onPrepare);
  const watchLabel = useMemo(() => formatWatchProgressPill(watchRecord), [watchRecord]);
  const epCount = video.lines[0]?.episodes.length ?? 0;
  const isNarrowCard = width > 0 && width <= 120;
  const remarksEpisodePart = useMemo(() => {
    const m = video.remarks?.match(/(?:全|共)\s*\d+\s*集|更新至\s*\d+\s*集/u);
    return m ? m[0].replace(/\s+/g, '') : null;
  }, [video.remarks]);
  const subline = useMemo(() => {
    const parts: string[] = [];
    if (video.year) parts.push(video.year);
    // 海报左上角已显示题材标签时，优先展示集数/地区等增量信息，避免上下重复
    if (epCount > 1) {
      parts.push(`共 ${epCount} 集`);
    } else if (remarksEpisodePart) {
      parts.push(remarksEpisodePart);
    } else if (video.area && video.area.trim() !== video.category?.trim()) {
      parts.push(video.area.trim());
    } else if (video.category && !isNarrowCard) {
      parts.push(video.category);
    }
    if (parts.length === 0 && video.isLive) parts.push('在线直播');
    if (parts.length === 0 && video.category) parts.push(video.category);
    return parts.join(' · ') || '在线点播';
  }, [epCount, isNarrowCard, remarksEpisodePart, video.area, video.category, video.isLive, video.year]);

  const webCardAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { videoPosterCard: '1', cardLift: '1' } } as Record<string, unknown>)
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
    `${video.title}${video.remarks ? `，${video.remarks}` : ''}${video.category ? `，${video.category}` : ''}`;

  return (
    <Pressable
      {...intent}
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
      <VideoPosterCover
        width={width}
        aboveFold={aboveFold}
        height={height}
        posterUrl={video.posterUrl}
        title={video.title}
        category={video.category}
        remarks={video.remarks}
        year={video.year}
        rating={video.rating}
        isLive={video.isLive}
        watchProgressLabel={watchLabel}
        compact={compact}
      />
      <View style={styles.cardMeta}>
        <Text style={[styles.cardTitle, { color: palette.ink }]} numberOfLines={2}>
          {renderHighlightedText(video.title, highlightQuery, highlightStyle)}
        </Text>
        <Text style={[styles.cardSub, { color: palette.muted }]} numberOfLines={1}>
          {subline}
        </Text>
      </View>
    </Pressable>
  );
}

export const VideoPosterCard = React.memo(VideoPosterCardImpl);
VideoPosterCard.displayName = 'VideoPosterCard';

export interface VideoListRowProps {
  video: VideoItemLike;
  aboveFold?: boolean;
  watchRecord?: VideoWatchHintLike | null;
  sourceBadge?: string | null;
  highlightQuery?: string;
  onPrepare?: PrepareVideo;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Horizontal cinema list row for list view and cross-source search results.
 * Single outer Pressable ensures zero nested interactive elements on Web.
 */
function VideoListRowImpl({
  video,
  aboveFold,
  watchRecord,
  sourceBadge,
  highlightQuery,
  onPrepare,
  onPress,
  style,
  testID,
}: VideoListRowProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const intent = useVideoCardIntent(video, watchRecord, onPrepare);
  const watchLabel = useMemo(() => formatWatchProgressPill(watchRecord), [watchRecord]);
  const totalEpisodes = video.lines[0]?.episodes.length ?? 0;

  const metaParts = useMemo(() => {
    const parts: string[] = [];
    if (video.year) parts.push(video.year);
    if (video.area) parts.push(video.area);
    if (video.remarks) parts.push(video.remarks);
    else if (totalEpisodes > 1) parts.push(`共 ${totalEpisodes} 集`);
    if (video.lines.length > 1) parts.push(`${video.lines.length} 条线路`);
    return parts.join(' · ');
  }, [totalEpisodes, video.area, video.lines.length, video.remarks, video.year]);

  const highlightStyle = useMemo<TextStyle>(
    () => ({
      color: palette.pine,
      fontWeight: '700',
      backgroundColor: palette.pineSoft,
    }),
    [palette.pine, palette.pineSoft]
  );

  const webLiftAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>)
      : {};

  return (
    <Pressable
      {...intent}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`播放 ${video.title}`}
      testID={testID}
      {...webLiftAttr}
      style={({ pressed }) => [
        styles.listRowRoot,
        {
          backgroundColor: palette.surfaceTranslucent,
          borderColor: palette.hairline,
        },
        Platform.OS === 'web'
          ? ({
              boxShadow: isDark
                ? `0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
                : `0 6px 18px rgba(24, 38, 32, 0.05), inset 0 1px 0 ${palette.specularRim}`,
            } as unknown as ViewStyle)
          : null,
        WEB_CONTAIN_LAYOUT_STYLE,
        pressed && [styles.listRowPressed, { backgroundColor: palette.surfaceSubtle }],
        style,
      ]}
    >
      <VideoPosterCover
        width={68}
        aboveFold={aboveFold}
        height={102}
        posterUrl={video.posterUrl}
        title={video.title}
        category={video.category}
        rating={video.rating}
        isLive={video.isLive}
        borderRadius={10}
        compact
      />

      <View style={styles.listRowCopy}>
        <View style={styles.listRowTitleLine}>
          <Text style={[styles.listRowTitle, { color: palette.ink }]} numberOfLines={1}>
            {renderHighlightedText(video.title, highlightQuery, highlightStyle)}
          </Text>
          {video.rating === 'adult' ? (
            <View style={styles.listAdultTag}>
              <Text style={styles.listAdultTagText}>18+</Text>
            </View>
          ) : video.isLive ? (
            <View style={[styles.listLiveTag, { backgroundColor: palette.warmSoft }]}>
              <Text style={[styles.listLiveTagText, { color: isDark ? palette.warm : '#B9471F' }]}>直播</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.listBadgeRow}>
          {sourceBadge ? (
            <View
              style={[
                styles.listSourcePill,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : '#EFF2F3',
                  borderColor: palette.hairline,
                },
              ]}
            >
              <Text
                style={[styles.listSourcePillText, { color: isDark ? palette.ink : '#2B3A3F' }]}
                numberOfLines={1}
              >
                {sourceBadge}
              </Text>
            </View>
          ) : null}
          {video.category ? (
            <View
              style={[
                styles.listCatPill,
                { backgroundColor: palette.surfaceSubtle },
              ]}
            >
              <Text style={[styles.listCatPillText, { color: palette.muted }]} numberOfLines={1}>
                {video.category}
              </Text>
            </View>
          ) : null}
          {watchLabel ? (
            <View style={[styles.listWatchPill, { backgroundColor: palette.pineSoft }]}>
              <Text style={[styles.listWatchPillText, { color: palette.pine }]} numberOfLines={1}>
                {watchLabel}
              </Text>
            </View>
          ) : null}
        </View>

        {metaParts ? (
          <Text style={[styles.listMetaText, { color: palette.subtle }]} numberOfLines={1}>
            {metaParts}
          </Text>
        ) : null}

        {video.actors ? (
          <Text style={[styles.listActorsText, { color: palette.muted }]} numberOfLines={1}>
            主演：{video.actors}
          </Text>
        ) : video.description ? (
          <Text style={[styles.listDescText, { color: palette.muted }]} numberOfLines={2}>
            {video.description}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export const VideoListRow = React.memo(VideoListRowImpl);
VideoListRow.displayName = 'VideoListRow';

const styles = StyleSheet.create({
  posterFrame: {
    backgroundColor: CINEMA_SLATE,
    borderWidth: 1,
    borderColor: CINEMA_BORDER,
  },
  posterNativeShadow: {
    shadowColor: '#0E1518',
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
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
    gap: 5,
  },
  fallbackContentWithBottomBadge: {
    paddingBottom: 30,
  },
  fallbackContentCompact: {
    paddingHorizontal: 6,
    paddingBottom: 6,
    gap: 2,
  },
  fallbackKicker: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  fallbackKickerText: {
    color: '#F3F7F5',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  fallbackTitle: {
    color: '#FFFFFF',
    fontWeight: '700',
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
  topPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
    maxWidth: '86%',
  },
  topPillCategory: {
    backgroundColor: 'rgba(18, 25, 29, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  topPillLive: {
    backgroundColor: 'rgba(20, 27, 30, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(232, 104, 60, 0.45)',
  },
  topPillAdult: {
    backgroundColor: ADULT_RED,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 999,
    backgroundColor: LIVE_CORAL,
  },
  topPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 56,
  },
  bottomScrimNative: {
    backgroundColor: 'rgba(10, 14, 18, 0.58)',
  },
  bottomCornerRow: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  watchPill: {
    backgroundColor: 'rgba(25, 94, 71, 0.90)',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    maxWidth: '58%',
  },
  watchPillText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  remarksText: {
    color: '#FBFBF9',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'right',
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
  cardSub: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 16,
  },
  highlightText: {
    color: INK_GREEN,
    fontWeight: '700',
    backgroundColor: 'rgba(25, 94, 71, 0.12)',
  },
  listRowRoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(25, 74, 59, 0.09)',
    padding: 12,
  },
  listRowPressed: {
    opacity: 0.84,
    backgroundColor: '#F7F5F0',
  },
  listRowCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  listRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  listRowTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: DAWN_INK,
    flexShrink: 1,
  },
  listAdultTag: {
    backgroundColor: ADULT_RED,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },
  listAdultTagText: {
    color: '#FFFFFF',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '800',
  },
  listLiveTag: {
    backgroundColor: '#FCEEE8',
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },
  listLiveTagText: {
    color: '#B9471F',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  listBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  listSourcePill: {
    backgroundColor: '#EFF2F3',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  listSourcePillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: '#2B3A3F',
  },
  listCatPill: {
    backgroundColor: '#F4F1EA',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  listCatPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: DAWN_MUTED,
  },
  listWatchPill: {
    backgroundColor: INK_GREEN_SOFT,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  listWatchPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: INK_GREEN,
  },
  listMetaText: {
    fontSize: 12,
    lineHeight: 16,
    color: DAWN_SUBTLE,
  },
  listActorsText: {
    fontSize: 12,
    lineHeight: 17,
    color: DAWN_MUTED,
  },
  listDescText: {
    fontSize: 12,
    lineHeight: 18,
    color: DAWN_MUTED,
  },
});

export { AMBER_ACCENT };
