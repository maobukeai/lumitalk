import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { RefreshIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';

const COMIC_SLATE = '#1C262B';

/** Structurally compatible with `ComicPreviewChapter` from `comicPreviewClient.ts` */
export interface ComicPreviewChapterItem {
  index: number;
  id: string;
  title: string;
  chapterNumber?: string;
  volume?: string;
  language?: string;
  pagesCount?: number;
}

export interface ComicChapterPreviewListProps {
  chapters: readonly ComicPreviewChapterItem[];
  totalCount?: number;
  loading?: boolean;
  error?: string | null;
  note?: string | null;
  hasMore?: boolean;
  loadingMore?: boolean;
  loadMoreError?: string | null;
  onLoadMore?: () => void;
  activeChapterId?: string | null;
  activeChapterIndex?: number | null;
  onSelectChapter: (chapter: ComicPreviewChapterItem, index: number) => void;
  onRetry?: () => void;
  defaultOrder?: 'asc' | 'desc';
  initialLimit?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

function SortOrderIcon({
  order,
  color,
}: {
  order: 'asc' | 'desc';
  color: string;
}): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d={
          order === 'asc'
            ? 'M7 4v16m0 0-3.5-3.5M7 20l3.5-3.5M14 7h6M14 12h4M14 17h2'
            : 'M7 20V4m0 0L3.5 7.5M7 4l3.5 3.5M14 7h2M14 12h4M14 17h6'
        }
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function formatChapterLabel(chapter: ComicPreviewChapterItem): string {
  const num = chapter.chapterNumber?.trim();
  const title = chapter.title?.trim();
  if (num) {
    return /^第|\bch/i.test(num) ? num : `第 ${num} 话`;
  }
  if (title) return title;
  return `第 ${chapter.index + 1} 话`;
}

function formatChapterSubtext(chapter: ComicPreviewChapterItem): string | null {
  const parts: string[] = [];
  if (chapter.chapterNumber?.trim() && chapter.title?.trim()) {
    const cleanNum = chapter.chapterNumber.trim();
    const cleanTitle = chapter.title.trim();
    if (!cleanTitle.includes(cleanNum) && cleanTitle.length <= 18) {
      parts.push(cleanTitle);
    }
  }
  if (typeof chapter.pagesCount === 'number' && chapter.pagesCount > 0) {
    parts.push(`${chapter.pagesCount}P`);
  }
  if (chapter.language?.trim()) {
    const lang = chapter.language.trim().toLowerCase();
    const label =
      lang === 'cn' || lang === 'zh' || lang === 'zh-cn' || lang === 'zh-hans'
        ? '简中'
        : lang === 'zh-hk' || lang === 'zh-tw' || lang === 'zh-hant'
        ? '繁中'
        : lang === 'en'
        ? 'EN'
        : lang === 'ja'
        ? '日文'
        : chapter.language.trim();
    parts.push(label);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * Online comic chapter preview grid rendered inside the Comic detail sheet.
 * Preserves canonical `chapter.index` when toggling asc/desc order.
 */
export function ComicChapterPreviewList({
  chapters,
  totalCount,
  loading = false,
  error = null,
  note = null,
  hasMore = false,
  loadingMore = false,
  loadMoreError = null,
  onLoadMore,
  activeChapterId = null,
  activeChapterIndex = null,
  onSelectChapter,
  onRetry,
  defaultOrder = 'asc',
  initialLimit = 24,
  style,
  testID,
}: ComicChapterPreviewListProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const [order, setOrder] = useState<'asc' | 'desc'>(defaultOrder);
  const [expanded, setExpanded] = useState(false);

  const orderedChapters = useMemo(() => {
    const indexed = chapters.map((chapter, pos) => ({
      chapter,
      canonicalIndex: typeof chapter.index === 'number' ? chapter.index : pos,
    }));
    if (order === 'desc') {
      return indexed.reverse();
    }
    return indexed;
  }, [chapters, order]);

  const displayedCount = totalCount && totalCount > chapters.length ? totalCount : chapters.length;
  const canExpand = orderedChapters.length > initialLimit;
  const visibleChapters =
    canExpand && !expanded
      ? orderedChapters.slice(0, initialLimit)
      : orderedChapters;

  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const activeBg = isDark ? palette.pine : COMIC_SLATE;
  const activeTitleColor = isDark ? '#081611' : '#FFFFFF';
  const activeSubColor = isDark ? 'rgba(8, 22, 17, 0.72)' : 'rgba(255, 255, 255, 0.76)';
  const errorBg = isDark ? 'rgba(220, 76, 62, 0.16)' : '#FCECE8';
  const errorBorder = isDark ? 'rgba(255, 118, 102, 0.34)' : 'rgba(200, 75, 49, 0.22)';
  const errorTextColor = isDark ? '#FF9A8B' : '#9F3721';

  return (
    <View
      style={[
        styles.container,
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
        style,
      ]}
      testID={testID}
    >
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Text style={[styles.title, { color: palette.ink }]}>章节目录</Text>
          {displayedCount > 0 ? (
            <View style={[styles.countBadge, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
              <Text style={[styles.countBadgeText, { color: palette.muted }]}>
                {hasMore ? `已加载 ${chapters.length} 话` : totalCount && totalCount > chapters.length
                  ? `预览 ${chapters.length} / 共 ${totalCount} 话`
                  : `共 ${displayedCount} 话`}
              </Text>
            </View>
          ) : null}
        </View>

        {chapters.length > 1 ? (
          <Pressable
            onPress={() => setOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            hitSlop={resolveTouchHitSlop(36)}
            accessibilityRole="button"
            accessibilityLabel={order === 'asc' ? '切换为倒序排列' : '切换为正序排列'}
            style={({ pressed }) => [
              styles.orderBtn,
              {
                backgroundColor: palette.surfaceElevated,
                borderColor: palette.hairlineStrong,
              },
              pressed && { opacity: 0.72 },
            ]}
          >
            <SortOrderIcon order={order} color={palette.ink} />
            <Text style={[styles.orderBtnText, { color: palette.ink }]}>
              {order === 'asc' ? '正序' : '倒序'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color={palette.pine} />
          <Text style={[styles.loadingText, { color: palette.muted }]}>正在加载在线章节目录…</Text>
        </View>
      ) : error ? (
        <View style={[styles.errorBox, { backgroundColor: errorBg, borderColor: errorBorder }]} accessibilityRole="alert">
          <Text style={[styles.errorText, { color: errorTextColor }]}>{error}</Text>
          {onRetry ? (
            <Pressable
              onPress={onRetry}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="重试加载章节列表"
              style={({ pressed }) => [
                styles.retryBtn,
                { backgroundColor: palette.surfaceElevated, borderColor: palette.pineBorder },
                pressed && { opacity: 0.78 },
              ]}
            >
              <RefreshIcon size={13} color={palette.pine} strokeWidth={2.1} />
              <Text style={[styles.retryBtnText, { color: palette.pine }]}>重试</Text>
            </Pressable>
          ) : null}
        </View>
      ) : visibleChapters.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={[styles.emptyText, { color: palette.subtle }]}>
            {hasMore ? '当前页没有可读章节，可以继续加载。' : note || '该来源暂未返回站内可读章节。'}
          </Text>
          {!hasMore && onRetry ? (
            <Pressable
              onPress={onRetry}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              style={[
                styles.retryBtn,
                { backgroundColor: palette.surfaceElevated, borderColor: palette.pineBorder, alignSelf: 'flex-start', marginTop: 8 },
              ]}
            >
              <RefreshIcon size={13} color={palette.pine} strokeWidth={2.1} />
              <Text style={[styles.retryBtnText, { color: palette.pine }]}>重试</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <>
          <View style={styles.grid}>
            {visibleChapters.map(({ chapter, canonicalIndex }) => {
              const isActive =
                (activeChapterId != null && chapter.id === activeChapterId) ||
                (activeChapterIndex != null && canonicalIndex === activeChapterIndex);
              const label = formatChapterLabel(chapter);
              const subtext = formatChapterSubtext(chapter);
              return (
                <Pressable
                  key={`${chapter.id}-${canonicalIndex}`}
                  onPress={() => onSelectChapter(chapter, canonicalIndex)}
                  accessibilityRole="button"
                  accessibilityLabel={`阅读 ${label}${subtext ? `，${subtext}` : ''}`}
                  {...webLiftAttr}
                  style={({ pressed }) => [
                    styles.pill,
                    {
                      backgroundColor: isActive ? activeBg : palette.surfaceElevated,
                      borderColor: isActive ? activeBg : palette.hairline,
                    },
                    pressed && { opacity: 0.82, backgroundColor: isActive ? activeBg : palette.pineSoft },
                  ]}
                >
                  <Text
                    style={[
                      styles.pillTitle,
                      { color: isActive ? activeTitleColor : palette.ink },
                    ]}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                  {subtext ? (
                    <Text
                      style={[
                        styles.pillSub,
                        { color: isActive ? activeSubColor : palette.subtle },
                      ]}
                      numberOfLines={1}
                    >
                      {subtext}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>

          {canExpand ? (
            <Pressable
              onPress={() => setExpanded((prev) => !prev)}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel={expanded ? '收起章节目录' : `展开全部 ${orderedChapters.length} 话`}
              style={({ pressed }) => [
                styles.expandBtn,
                { backgroundColor: palette.surfaceElevated, borderColor: palette.pineBorder },
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text style={[styles.expandBtnText, { color: palette.pine }]}>
                {expanded ? '收起部分章节' : `展开全部 ${orderedChapters.length} 话`}
              </Text>
            </Pressable>
          ) : null}
        </>
      )}

      {hasMore && onLoadMore ? (
        <View style={styles.emptyBox}>
          {loadMoreError ? (
            <Text style={[styles.errorText, { color: errorTextColor }]} accessibilityRole="alert">
              {loadMoreError}
            </Text>
          ) : null}
          <Pressable
            disabled={loadingMore}
            hitSlop={resolveTouchHitSlop(36)}
            onPress={() => {
              setExpanded(true);
              onLoadMore();
            }}
            accessibilityRole="button"
            style={[
              styles.expandBtn,
              { backgroundColor: palette.surfaceElevated, borderColor: palette.pineBorder, flexDirection: 'row', alignItems: 'center', gap: 8 },
            ]}
          >
            {loadingMore ? <ActivityIndicator size="small" color={palette.pine} /> : null}
            <Text style={[styles.expandBtnText, { color: palette.pine }]}>
              {loadingMore ? '正在加载后续章节…' : loadMoreError ? '重试加载后续章节' : '加载更多章节'}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {note && (loading || error || visibleChapters.length > 0 || hasMore) ? (
        <Text style={[styles.noteText, { color: palette.muted }]}>{note}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    flexWrap: 'wrap',
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  countBadge: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  orderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    minHeight: 36,
    flexShrink: 0,
  },
  orderBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 20,
  },
  loadingText: {
    fontSize: 13,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  errorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 18,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    minHeight: 36,
    flexShrink: 0,
  },
  retryBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  emptyBox: {
    paddingVertical: 12,
    gap: 8,
  },
  emptyText: {
    fontSize: 12,
    lineHeight: 18,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    minWidth: 96,
    maxWidth: '48%',
    flexGrow: 1,
    flexBasis: '29%',
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 2,
  },
  pillTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  pillSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  expandBtn: {
    alignSelf: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    minHeight: 36,
    justifyContent: 'center',
  },
  expandBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  noteText: {
    fontSize: 12,
    lineHeight: 18,
  },
});
