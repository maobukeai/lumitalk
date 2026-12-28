import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { FollowedMediaEntry } from '../../application/followedMedia';
import type { MediaFavoriteKind } from '../../infrastructure/video/dramaFavorites';
import { formatRelativeHistoryTime } from '../../application/storeMediaHistory';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { ChevronIcon, SearchIcon } from '../Icons';
import { SheetModal } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { VideoPosterCover } from '../video/VideoPosterCard';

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

export interface FollowedMediaSheetProps {
  visible: boolean;
  kind: MediaFavoriteKind;
  entries: readonly FollowedMediaEntry[];
  busyKey?: string | null;
  onClose: () => void;
  onOpenEntry: (entry: FollowedMediaEntry) => void;
  onRemoveEntry: (entry: FollowedMediaEntry) => void;
  onGoToShelf?: () => void;
}

/**
 * 书城「短剧 · 我的追剧」与「影视 · 我的收藏」跨源汇总冰玻浮窗：
 * - 统一展示跨源已追短剧或已收藏影视，附带来源、完结/集数标注与实时观看进度；
 * - 点击封面或「继续看 / 开始看」即可秒开直达续播；
 * - 支持关键词筛选、单条取消收藏以及一键直达底部「书架」统一管理。
 */
export function FollowedMediaSheet({
  visible,
  kind,
  entries,
  busyKey = null,
  onClose,
  onOpenEntry,
  onRemoveEntry,
  onGoToShelf,
}: FollowedMediaSheetProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const [query, setQuery] = useState('');

  const isDrama = kind === 'drama';
  const titleText = isDrama ? '我的追剧' : '我的影视收藏';
  const emptyTitle = isDrama ? '还没有正在追的短剧' : '还没有收藏的影视作品';
  const emptySub = isDrama
    ? '看短剧时点击右侧「追剧」或双击画面点赞，就会自动归档到这里与底部「书架」，跨源随时一键续看。'
    : '在任意影视详情页点击「收藏」，就会自动归档到这里与底部「书架」，跨源随时一键续播。';
  const searchPlaceholder = isDrama
    ? '搜索已追短剧名、分类或剧源...'
    : '搜索已收藏片名、分类或片源...';
  const accentColor = isDrama ? '#FF6B3D' : palette.pine;
  const accentSoft = isDrama
    ? isDark
      ? 'rgba(255, 107, 61, 0.20)'
      : 'rgba(255, 107, 61, 0.12)'
    : palette.pineSoft;
  const accentBorder = isDrama
    ? isDark
      ? 'rgba(255, 134, 96, 0.45)'
      : 'rgba(255, 107, 61, 0.30)'
    : palette.pineBorder;
  const accentTextOnSoft = isDrama ? (isDark ? '#FFB299' : '#C9471E') : palette.pine;
  const solidBtnText = isDrama ? '#FFFFFF' : isDark ? '#081611' : '#FFFFFF';

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => {
      const hay = [
        entry.record.title,
        entry.record.category,
        entry.record.remarks,
        entry.sourceName,
        entry.watchRecord?.episodeTitle,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [entries, query]);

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
      title={titleText}
      subtitle={
        entries.length > 0
          ? `共 ${entries.length} 部 · 已同步至底部「书架」`
          : isDrama
            ? '播放短剧点「追剧」或双击画面，会同步到这里与底部「书架」'
            : '影片详情页点「收藏」，会同步到这里与底部「书架」'
      }
      footer={
        onGoToShelf ? (
          <Pressable
            onPress={() => {
              onClose();
              onGoToShelf();
            }}
            accessibilityRole="button"
            accessibilityLabel="前往书架查看全部藏书、追漫与追剧"
            style={({ pressed }) => [
              styles.footerShelfBtn,
              {
                backgroundColor: accentSoft,
                borderColor: accentBorder,
              },
              pressed && styles.pressed,
            ]}
          >
            <Text style={[styles.footerShelfText, { color: accentTextOnSoft }, WEB_NOWRAP_STYLE]}>
              去底部「书架」统一管理
            </Text>
            <ChevronIcon size={13} color={accentTextOnSoft} />
          </Pressable>
        ) : undefined
      }
    >
      <View
        style={styles.sheetBody}
        testID={isDrama ? 'followed-dramas-sheet' : 'followed-videos-sheet'}
      >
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
              placeholder={searchPlaceholder}
              placeholderTextColor={palette.subtle}
              style={[styles.searchInput, { color: palette.ink }]}
            />
            {query.trim() ? (
              <Pressable
                onPress={() => setQuery('')}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityLabel="清空搜索词"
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
            <Text style={[styles.emptyTitle, { color: palette.ink }]}>{emptyTitle}</Text>
            <Text style={[styles.emptySub, { color: palette.muted }]}>{emptySub}</Text>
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
              没有找到匹配的作品
            </Text>
            <Text style={[styles.emptySub, { color: palette.muted }]}>
              换个关键词，或清空搜索词查看全部 {entries.length} 部作品。
            </Text>
          </View>
        ) : (
          <View style={styles.listStack}>
            {filteredEntries.map((entry) => {
              const relTime = formatRelativeHistoryTime(entry.sortTimestamp);
              const isBusy = busyKey === entry.key;
              return (
                <View
                  key={entry.key}
                  testID={`followed-media-row-${entry.record.videoId}`}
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
                    onPress={() => onOpenEntry(entry)}
                    disabled={isBusy}
                    accessibilityRole="button"
                    accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                    style={({ pressed }) => [styles.itemMain, pressed && styles.pressed]}
                  >
                    <VideoPosterCover
                      width={46}
                      height={62}
                      title={entry.record.title}
                      posterUrl={entry.record.posterUrl}
                      rating={entry.record.rating}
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
                                ? accentSoft
                                : palette.surfaceSubtle,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.sourcePillText,
                              {
                                color: entry.sourceAvailable
                                  ? accentTextOnSoft
                                  : palette.muted,
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {entry.sourceName}
                            {!entry.sourceAvailable ? ' (已停用)' : ''}
                          </Text>
                        </View>
                        {entry.record.category || relTime ? (
                          <Text
                            style={[styles.catText, { color: palette.subtle }]}
                            numberOfLines={1}
                          >
                            {[entry.record.category, relTime].filter(Boolean).join(' · ')}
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
                                backgroundColor: accentColor,
                              },
                            ]}
                          />
                        </View>
                      ) : null}
                    </View>
                  </Pressable>

                  <View style={styles.itemActions}>
                    <Pressable
                      onPress={() => onOpenEntry(entry)}
                      disabled={isBusy}
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                      style={({ pressed }) => [
                        styles.openBtn,
                        { backgroundColor: accentColor },
                        pressed && styles.pressed,
                      ]}
                    >
                      {isBusy ? (
                        <ActivityIndicator size="small" color={solidBtnText} />
                      ) : (
                        <Text
                          style={[
                            styles.openBtnText,
                            { color: solidBtnText },
                            WEB_NOWRAP_STYLE,
                          ]}
                        >
                          {entry.actionLabel}
                        </Text>
                      )}
                    </Pressable>
                    <Pressable
                      onPress={() => onRemoveEntry(entry)}
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityLabel={
                        isDrama
                          ? `取消追剧《${entry.record.title}》`
                          : `取消收藏《${entry.record.title}》`
                      }
                      style={({ pressed }) => [
                        styles.unfollowBtn,
                        {
                          backgroundColor: palette.surfaceSubtle,
                          borderColor: palette.hairline,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <RemoveXGlyph size={13} color={palette.muted} />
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
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 11,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  emptyBox: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 26,
    alignItems: 'center',
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 320,
  },
  listStack: {
    gap: 10,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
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
    flexShrink: 1,
    fontSize: 14.5,
    fontWeight: '700',
  },
  itemMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'nowrap',
  },
  sourcePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    maxWidth: 132,
  },
  sourcePillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  catText: {
    fontSize: 11,
    flexShrink: 1,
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
    minWidth: 62,
    minHeight: 32,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  unfollowBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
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
    paddingHorizontal: 14,
  },
  footerShelfText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
});
