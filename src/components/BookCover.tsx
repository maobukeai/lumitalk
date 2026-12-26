import React, { useState } from 'react';
import { useCoverTransition } from './useCoverTransition';
import {
  Animated,
  Image,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import type { KnowledgeSource } from '../domain/types';
import { PersonalJacket } from './PersonalJacket';
import { resolveComicImageUrlForWeb } from './reader/comicManifest';
import { useAppTheme } from './useAppTheme';

export type BookCoverSize = 'sm' | 'md' | 'lg';

export interface BookCoverPaletteOption {
  readonly id: string;
  readonly label: string;
  readonly coverColor: string;
  readonly coverAccent: string;
}

/** 晴语成长图书馆 6 款暖色精装书封色板 */
export const BOOK_COVER_PALETTE: readonly BookCoverPaletteOption[] = [
  {
    id: 'terracotta',
    label: '暖陶橙',
    coverColor: '#C85A28',
    coverAccent: '#FCE8D5',
  },
  {
    id: 'jade',
    label: '青瓷绿',
    coverColor: '#2A6F68',
    coverAccent: '#DCF1EE',
  },
  {
    id: 'slate',
    label: '黛青蓝',
    coverColor: '#4A5D7E',
    coverAccent: '#E2E9F5',
  },
  {
    id: 'amber',
    label: '琥珀金',
    coverColor: '#D47A2A',
    coverAccent: '#FDF0DC',
  },
  {
    id: 'rosewood',
    label: '胭脂木',
    coverColor: '#B84B59',
    coverAccent: '#FAE1E4',
  },
  {
    id: 'olive',
    label: '松烟绿',
    coverColor: '#6D7F53',
    coverAccent: '#E7EFE0',
  },
] as const;

export interface BookCoverProps {
  size?: BookCoverSize;
  /** 开启后宽度自适应父容器（aspectRatio 0.72），适合网格书架零溢出排版 */
  fluid?: boolean;
  /** v5.0 真实封面图片地址（支持 http/https/data URI，加载失败自动平滑回退暖色文字书封） */
  coverUri?: string | null;
  coverColor?: string;
  coverAccent?: string;
  title: string;
  author?: string;
  categoryLabel?: string;
  source?: KnowledgeSource;
  localOnly?: boolean;
  showBadge?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const SIZE_PRESETS: Record<
  BookCoverSize,
  {
    width: number;
    height: number;
    spineWidth: number;
    padH: number;
    padV: number;
    categoryFont: number;
    titleFont: number;
    titleLineHeight: number;
    authorFont: number;
    badgeFont: number;
    badgePadH: number;
    badgePadV: number;
    radiusRight: number;
  }
> = {
  sm: {
    width: 78,
    height: 108,
    spineWidth: 7,
    padH: 7,
    padV: 7,
    categoryFont: 12,
    titleFont: 12,
    titleLineHeight: 16,
    authorFont: 12,
    badgeFont: 12,
    badgePadH: 6,
    badgePadV: 2,
    radiusRight: 7,
  },
  md: {
    width: 108,
    height: 150,
    spineWidth: 9,
    padH: 10,
    padV: 10,
    categoryFont: 12,
    titleFont: 14,
    titleLineHeight: 19,
    authorFont: 12,
    badgeFont: 12,
    badgePadH: 6,
    badgePadV: 2,
    radiusRight: 9,
  },
  lg: {
    width: 128,
    height: 178,
    spineWidth: 11,
    padH: 12,
    padV: 12,
    categoryFont: 12,
    titleFont: 16,
    titleLineHeight: 22,
    authorFont: 12,
    badgeFont: 12,
    badgePadH: 8,
    badgePadV: 2,
    radiusRight: 11,
  },
};

function resolveBadgeText(
  source?: KnowledgeSource,
  localOnly?: boolean
): string | null {
  if (localOnly) return '仅本机';
  if (source === 'user') return '个人书';
  return null;
}

function compactAuthorText(author?: string): string {
  const trimmed = author?.trim() ?? '';
  if (!trimmed) return '';
  // 去掉冗长前缀，保留精简作者或精读标识在书封底部展示
  const short = trimmed
    .replace(/^晴语原创精读\s*[·・]\s*致敬\s*/, '')
    .replace(/^晴语原创精读\s*[·・]\s*/, '')
    .trim();
  return short || trimmed;
}

function BookCoverImpl({
  size = 'md',
  fluid = false,
  coverUri,
  coverColor = '#C85A28',
  coverAccent = '#FCE8D5',
  title,
  author,
  categoryLabel,
  source,
  localOnly = false,
  showBadge = true,
  style,
  testID,
}: BookCoverProps): React.JSX.Element {
  const { isDark } = useAppTheme();
  const preset = SIZE_PRESETS[size];
  const badgeText = showBadge ? resolveBadgeText(source, localOnly) : null;
  const cleanTitle = title.trim() || '未命名书目';
  const displayAuthor = compactAuthorText(author);
  const rawCoverUri = coverUri?.trim() || '';
  const [proxiedCoverUri, setProxiedCoverUri] = useState<string | null>(null);
  const proxyFallback = proxiedCoverUri === rawCoverUri;
  const normalizedCoverUri =
    Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: proxyFallback })
      : rawCoverUri;
  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } = useCoverTransition(normalizedCoverUri);
  const handleImageError = () => {
    if (
      Platform.OS === 'web' &&
      !proxyFallback &&
      /^https:\/\//i.test(rawCoverUri)
    ) {
      const proxied = resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: true });
      if (proxied && proxied !== normalizedCoverUri) {
        setProxiedCoverUri(rawCoverUri);
        return;
      }
    }
    onError();
  };
  const showRealCover = normalizedCoverUri.length > 0 && !imageFailed;

  const containerDimensions: ViewStyle = fluid
    ? {
        width: '100%',
        aspectRatio: 0.72,
      }
    : {
        width: preset.width,
        height: preset.height,
      };

  return (
    <View
      testID={testID}
      style={[
        styles.bookShell,
        containerDimensions,
        {
          backgroundColor: coverColor,
          borderTopRightRadius: preset.radiusRight,
          borderBottomRightRadius: preset.radiusRight,
          borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(48, 42, 37, 0.14)',
        },
        isDark && Platform.OS === 'web'
          ? ({
              boxShadow:
                '0 10px 24px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.18)',
            } as unknown as ViewStyle)
          : null,
        style,
      ]}
    >
      {!showRealCover || !imageLoaded ? (
        <PersonalJacket
          title={cleanTitle} color={coverColor} accent={coverAccent}
          imprint={displayAuthor && displayAuthor !== '我的导入' ? displayAuthor : categoryLabel}
        />
      ) : null}
      {showRealCover ? (
        <Animated.View
          pointerEvents="none"
          accessibilityElementsHidden={!imageLoaded}
          style={[
            styles.photoCoverLayer,
            {
              backgroundColor: coverColor,
              opacity: imageOpacity,
            },
          ]}
        >
          {Platform.OS === 'web' ? (
            <img
              key={normalizedCoverUri}
              src={normalizedCoverUri}
              alt={`${cleanTitle} 封面`}
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              onLoad={onLoad}
              onError={handleImageError}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                zIndex: 1,
              }}
            />
          ) : (
            <Image
              key={normalizedCoverUri}
              testID={testID ? `${testID}-image` : undefined}
              source={{ uri: normalizedCoverUri }}
              resizeMode="cover"
              accessibilityLabel={`${cleanTitle} 封面`}
              fadeDuration={0}
              onLoad={onLoad}
              onError={handleImageError}
              style={styles.coverImage}
            />
          )}

          {/* 精致的左侧书脊光影折痕 */}
          <View
            pointerEvents="none"
            style={[
              styles.spineTrack,
              styles.spineTrackPhoto,
              { width: preset.spineWidth },
            ]}
          >
            <View style={styles.spineShadowBandPhoto} />
            <View style={styles.spineHighlightLinePhoto} />
            <View style={styles.spineCreaseLinePhoto} />
          </View>

          {/* 右侧微弱书页边缘质感线 */}
          <View pointerEvents="none" style={styles.rightPageEdge} />

          {/* 右上角低调角标（如 仅本机 / 个人书 / 精读） */}
          {badgeText ? (
            <View
              pointerEvents="none"
              style={[
                styles.photoBadgeWrap,
                {
                  top: Math.max(4, preset.padV - 3),
                  right: Math.max(4, preset.padH - 3),
                },
              ]}
            >
              <View
                style={[
                  styles.badgePill,
                  styles.badgePillPhoto,
                  localOnly && styles.badgePillLocal,
                  {
                    paddingHorizontal: preset.badgePadH,
                    paddingVertical: preset.badgePadV,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.badgeText,
                    localOnly && styles.badgeTextLocal,
                    { fontSize: preset.badgeFont },
                  ]}
                >
                  {badgeText}
                </Text>
              </View>
            </View>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

export const BookCover = React.memo(BookCoverImpl);

const styles = StyleSheet.create({
  bookShell: {
    position: 'relative',
    overflow: 'hidden',
    borderTopLeftRadius: 4,
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(48, 42, 37, 0.14)',
    shadowColor: '#302A25',
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 2, height: 4 },
    elevation: 3,
  },
  photoCoverLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 4,
  },
  coverImage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100%',
    height: '100%',
    zIndex: 1,
  },
  spineTrack: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
    zIndex: 2,
  },
  spineTrackPhoto: {
    opacity: 0.82,
  },
  spineShadowBandPhoto: {
    flex: 1,
    backgroundColor: 'rgba(18, 14, 10, 0.24)',
  },
  spineHighlightLinePhoto: {
    width: 1.25,
    backgroundColor: 'rgba(255, 252, 246, 0.36)',
  },
  spineCreaseLinePhoto: {
    width: 1,
    backgroundColor: 'rgba(18, 14, 10, 0.2)',
  },
  photoBadgeWrap: {
    position: 'absolute',
    zIndex: 3,
  },
  badgePillPhoto: {
    backgroundColor: 'rgba(28, 24, 20, 0.62)',
    borderColor: 'rgba(255, 252, 246, 0.34)',
  },
  rightPageEdge: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    right: 0,
    width: 2,
    backgroundColor: 'rgba(255, 248, 238, 0.28)',
    zIndex: 2,
  },
  badgePill: {
    borderRadius: 999,
    backgroundColor: 'rgba(255, 252, 246, 0.22)',
    borderWidth: 0.75,
    borderColor: 'rgba(255, 252, 246, 0.38)',
    flexShrink: 0,
  },
  badgePillLocal: {
    backgroundColor: 'rgba(35, 110, 88, 0.88)',
    borderColor: 'rgba(220, 244, 234, 0.65)',
  },
  badgeText: {
    color: '#FFFDF9',
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  badgeTextLocal: {
    color: '#F4FBF7',
  },

});
