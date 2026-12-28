import React, { useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { FollowedComicEntry } from '../../application/followedComics';
import { formatRelativeHistoryTime } from '../../application/storeMediaHistory';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { ChevronIcon, SearchIcon } from '../Icons';
import { SheetModal } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { ComicPosterCover } from './ComicPosterCard';

const WEB_NOWRAP_STYLE =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as Record<string, unknown>)
    : null;

function RemoveXGlyph({ color = '#6D7973', size = 13 }: { color?: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M18 6L6 18M6 6L18 18"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export interface FollowedComicsSheetProps {
  visible: boolean;
  entries: readonly FollowedComicEntry[];
  onClose: () => void;
  onOpenComic: (entry: FollowedComicEntry) => void;
  onUnfollow: (entry: FollowedComicEntry) => void;
  onGoToShelf?: () => void;
}

/**
 * 书城漫画频道「我的追漫」跨源汇总浮窗：
 * - 一览全部漫源下收藏的在线漫画，展示来源、章节/页码进度与最近时间；
 * - 点击封面或「继续看 / 开始看」0ms 直接打开在线漫画阅读器；
 * - 支持关键词筛选、单条取消追漫以及直达底部「书架」页。
 */
export function FollowedComicsSheet({
  visible,
  entries,
  onClose,
  onOpenComic,
  onUnfollow,
  onGoToShelf,
}: FollowedComicsSheetProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const [query, setQuery] = useState('');

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => {
      const hay = `${entry.record.title} ${entry.record.author} ${entry.sourceName} ${entry.record.chapterTitle}`.toLowerCase();
      return hay.includes(q);
    });
  }, [entries, query]);

  const solidBtnText = isDark ? '#081611' : '#FFFFFF';
  const glassShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? `0 8px 22px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
            : `0 4px 14px rgba(24, 38, 32, 0.05), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : null;

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      title="我的追漫"
      subtitle={
        entries.length > 0
          ? `共 ${entries.length} 部 · 已同步至底部「书架」`
          : '在漫画详情或阅读器右上角点「+ 追漫」，会汇总在这里与底部「书架」'
      }
      footer={
        onGoToShelf ? (
          <Pressable
            onPress={() => {
              onClose();
              onGoToShelf();
            }}
            accessibilityRole="button"
            accessibilityLabel="前往书架查看全部藏书与追漫"
            style={({ pressed }) => [
              styles.footerShelfBtn,
              {
                backgroundColor: palette.pineSoft,
                borderColor: palette.pineBorder,
              },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.footerShelfText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>
              去底部「书架」统一管理
            </Text>
            <ChevronIcon size={13} color={palette.pine} />
          </Pressable>
        ) : undefined
      }
    >
      <View style={styles.sheetBody} testID="followed-comics-sheet">
        {entries.length > 4 ? (
          <View
            {...(Platform.OS === 'web' ? ({ dataSet: { searchShell: '1' } } as object) : null)}
            style={[
              styles.searchRow,
              {
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.hairline,
              },
            ]}
          >
            <SearchIcon size={14} color={palette.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="搜索已追漫书名、作者或漫源..."
              placeholderTextColor={palette.subtle}
              style={[styles.searchInput, { color: palette.ink }]}
            />
            {query.trim() ? (
              <Pressable
                onPress={() => setQuery('')}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityLabel="清空追漫搜索词"
              >
                <RemoveXGlyph size={13} color={palette.muted} />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {entries.length === 0 ? (
          <View
            style={[
              styles.emptyBox,
              {
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.hairline,
              },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              还没有正在追的漫画
            </Text>
            <Text style={[styles.emptySub, { color: palette.muted }]}>
              浏览任意漫画源时点击「+ 追漫」，就会自动归档到此处与底部「书架」，跨源随时秒开续看。
            </Text>
          </View>
        ) : filteredEntries.length === 0 ? (
          <View
            style={[
              styles.emptyBox,
              {
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.hairline,
              },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>
              没有找到匹配的追漫作品
            </Text>
            <Text style={[styles.emptySub, { color: palette.muted }]}>
              换个关键词，或清空搜索词查看全部 {entries.length} 部追漫。
            </Text>
          </View>
        ) : (
          <View style={styles.listStack}>
            {filteredEntries.map((entry) => {
              const relTime = formatRelativeHistoryTime(entry.record.updatedAt);
              return (
                <View
                  key={entry.key}
                  testID={`followed-comic-row-${entry.record.bookId}`}
                  style={[
                    styles.itemCard,
                    {
                      backgroundColor: palette.surfaceTranslucent,
                      borderColor: palette.hairline,
                    },
                    glassShadow,
                  ]}
                >
                  <Pressable
                    onPress={() => onOpenComic(entry)}
                    accessibilityRole="button"
                    accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                    style={({ pressed }) => [styles.itemMain, pressed && styles.pressed]}
                  >
                    <ComicPosterCover
                      width={46}
                      height={62}
                      coverUri={entry.record.coverUrl}
                      title={entry.record.title}
                      readingHint={entry.record.comicReadingHint}
                      borderRadius={8}
                      compact
                    />
                    <View style={styles.itemCopy}>
                      <View style={styles.itemTitleRow}>
                        <Text
                          style={[styles.itemTitle, { color: palette.ink }]}
                          numberOfLines={1}
                        >
                          {entry.record.title}
                        </Text>
                      </View>
                      <View style={styles.itemMetaRow}>
                        <View
                          style={[
                            styles.sourcePill,
                            {
                              backgroundColor: entry.sourceAvailable
                                ? palette.pineSoft
                                : palette.surfaceSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.sourcePillText,
                              {
                                color: entry.sourceAvailable
                                  ? palette.pine
                                  : palette.muted,
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {entry.sourceName}
                            {!entry.sourceAvailable ? ' (已停用)' : ''}
                          </Text>
                        </View>
                        {relTime ? (
                          <Text
                            style={[styles.timeText, { color: palette.subtle }]}
                            numberOfLines={1}
                          >
                            {relTime}
                          </Text>
                        ) : null}
                      </View>
                      <Text
                        style={[styles.progressText, { color: palette.muted }]}
                        numberOfLines={1}
                      >
                        {entry.progressLabel}
                      </Text>
                      {entry.progressPercent > 0 ? (
                        <View
                          style={[
                            styles.progressTrack,
                            { backgroundColor: palette.hairline },
                          ]}
                        >
                          <View
                            style={[
                              styles.progressFill,
                              {
                                width: `${entry.progressPercent}%`,
                                backgroundColor: palette.pine,
                              },
                            ]}
                          />
                        </View>
                      ) : null}
                    </View>
                  </Pressable>

                  <View style={styles.itemActions}>
                    <Pressable
                      onPress={() => onOpenComic(entry)}
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                      style={({ pressed }) => [
                        styles.openBtn,
                        { backgroundColor: palette.pine },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.openBtnText,
                          { color: solidBtnText },
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {entry.actionLabel}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => onUnfollow(entry)}
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityLabel={`取消追漫《${entry.record.title}》`}
                      style={({ pressed }) => [
                        styles.unfollowBtn,
                        {
                          backgroundColor: palette.surfaceSubtle,
                          borderColor: palette.hairline,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <RemoveXGlyph size={12} color={palette.muted} />
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  sheetBody: {
    gap: 12,
    paddingBottom: 6,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 6,
  },
  emptyBox: {
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 26,
    paddingHorizontal: 18,
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  listStack: {
    gap: 10,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    padding: 10,
  },
  itemMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  itemCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  itemMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sourcePill: {
    maxWidth: '72%',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  sourcePillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  timeText: {
    fontSize: 11,
    flexShrink: 0,
  },
  progressText: {
    fontSize: 12,
  },
  progressTrack: {
    height: 3,
    borderRadius: 2,
    overflow: 'hidden',
    marginTop: 2,
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  itemActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  openBtn: {
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  unfollowBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerShelfBtn: {
    minHeight: 42,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  footerShelfText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.97 }],
  },
});
