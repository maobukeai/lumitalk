import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { RefreshIcon } from '../Icons';

const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const COMIC_SLATE = '#1C262B';
const CARD_BORDER = 'rgba(25, 74, 59, 0.10)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#6E7873';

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

  return (
    <View style={[styles.container, style]} testID={testID}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Text style={styles.title}>章节目录</Text>
          {displayedCount > 0 ? (
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>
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
            accessibilityRole="button"
            accessibilityLabel={order === 'asc' ? '切换为倒序排列' : '切换为正序排列'}
            style={({ pressed }) => [styles.orderBtn, pressed && { opacity: 0.72 }]}
          >
            <SortOrderIcon order={order} color={DAWN_INK} />
            <Text style={styles.orderBtnText}>
              {order === 'asc' ? '正序' : '倒序'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="small" color={INK_GREEN} />
          <Text style={styles.loadingText}>正在加载在线章节目录…</Text>
        </View>
      ) : error ? (
        <View style={styles.errorBox} accessibilityRole="alert">
          <Text style={styles.errorText}>{error}</Text>
          {onRetry ? (
            <Pressable
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="重试加载章节列表"
              style={({ pressed }) => [styles.retryBtn, pressed && { opacity: 0.78 }]}
            >
              <RefreshIcon size={13} color={INK_GREEN} strokeWidth={2.1} />
              <Text style={styles.retryBtnText}>重试</Text>
            </Pressable>
          ) : null}
        </View>
      ) : visibleChapters.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            {hasMore ? '当前页没有可读章节，可以继续加载。' : note || '该来源暂未返回站内可读章节。'}
          </Text>
          {!hasMore && onRetry ? (
            <Pressable onPress={onRetry} accessibilityRole="button" style={styles.retryBtn}>
              <RefreshIcon size={13} color={INK_GREEN} strokeWidth={2.1} />
              <Text style={styles.retryBtnText}>重试</Text>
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
                  style={({ pressed }) => [
                    styles.pill,
                    isActive && styles.pillActive,
                    pressed && styles.pillPressed,
                  ]}
                >
                  <Text
                    style={[styles.pillTitle, isActive && styles.pillTitleActive]}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                  {subtext ? (
                    <Text
                      style={[styles.pillSub, isActive && styles.pillSubActive]}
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
              accessibilityRole="button"
              accessibilityLabel={expanded ? '收起章节目录' : `展开全部 ${orderedChapters.length} 话`}
              style={({ pressed }) => [styles.expandBtn, pressed && { opacity: 0.72 }]}
            >
              <Text style={styles.expandBtnText}>
                {expanded ? '收起部分章节' : `展开全部 ${orderedChapters.length} 话`}
              </Text>
            </Pressable>
          ) : null}
        </>
      )}

      {hasMore && onLoadMore ? (
        <View style={styles.emptyBox}>
          {loadMoreError ? <Text style={styles.errorText} accessibilityRole="alert">{loadMoreError}</Text> : null}
          <Pressable
            disabled={loadingMore}
            onPress={() => {
              setExpanded(true);
              onLoadMore();
            }}
            accessibilityRole="button"
            style={styles.expandBtn}
          >
            {loadingMore ? <ActivityIndicator size="small" color={INK_GREEN} /> : null}
            <Text style={styles.expandBtnText}>{loadingMore ? '正在加载后续章节…' : loadMoreError ? '重试加载后续章节' : '加载更多章节'}</Text>
          </Pressable>
        </View>
      ) : null}
      {note && (loading || error || visibleChapters.length > 0 || hasMore) ? <Text style={styles.noteText}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
    backgroundColor: '#FAF8F4',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 13,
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
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  countBadge: {
    backgroundColor: '#EEF2F3',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  countBadgeText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#344449',
    fontVariant: ['tabular-nums'],
  },
  orderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 8,
    paddingVertical: 4.5,
    flexShrink: 0,
  },
  orderBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: DAWN_INK,
  },
  loadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 20,
  },
  loadingText: {
    fontSize: 12.5,
    color: DAWN_MUTED,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FCECE8',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(200, 75, 49, 0.20)',
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  errorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: '#9F3721',
    lineHeight: 17,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.24)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexShrink: 0,
  },
  retryBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: INK_GREEN,
  },
  emptyBox: {
    paddingVertical: 14,
  },
  emptyText: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    lineHeight: 18,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    minWidth: 90,
    maxWidth: '48%',
    flexGrow: 1,
    flexBasis: '29%',
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(25, 74, 59, 0.11)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  pillActive: {
    backgroundColor: COMIC_SLATE,
    borderColor: COMIC_SLATE,
  },
  pillPressed: {
    opacity: 0.78,
    backgroundColor: INK_GREEN_SOFT,
  },
  pillTitle: {
    fontSize: 12.5,
    fontWeight: '600',
    color: DAWN_INK,
  },
  pillTitleActive: {
    color: '#FFFFFF',
  },
  pillSub: {
    fontSize: 10,
    color: DAWN_SUBTLE,
  },
  pillSubActive: {
    color: 'rgba(255, 255, 255, 0.72)',
  },
  expandBtn: {
    alignSelf: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.20)',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  expandBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  noteText: {
    fontSize: 11,
    color: DAWN_MUTED,
    lineHeight: 16,
  },
});
