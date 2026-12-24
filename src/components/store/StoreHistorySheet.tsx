import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  formatRelativeHistoryTime,
  groupStoreHistoryByDay,
  type StoreHistoryFilter,
  type StoreHistoryKind,
  type StoreMediaHistoryItem,
} from '../../application/storeMediaHistory';
import { BookIcon, ChevronIcon } from '../Icons';
import { SheetModal, useResponsiveLayout } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { VideoPosterCover } from '../video/VideoPosterCard';
import { ComicPosterCover } from './ComicPosterCard';
import type { ViewStyle } from 'react-native';

const PAPER_CANVAS = '#FAF8F4';
const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const CARD_BORDER = 'rgba(25, 74, 59, 0.09)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#66706A';

const KIND_LABELS: Record<StoreHistoryKind, string> = {
  book: '图书',
  comic: '漫画',
  video: '影视',
  drama: '短剧',
};

const FILTER_LABELS: Record<StoreHistoryFilter, string> = {
  all: '全部',
  book: '图书',
  comic: '漫画',
  video: '影视',
  drama: '短剧',
};

const STRIP_TITLES: Record<StoreHistoryKind, string> = {
  book: '最近在读',
  comic: '最近在追',
  video: '最近在看',
  drama: '最近在追',
};

const ACTION_LABELS: Record<StoreHistoryKind, string> = {
  book: '续读',
  comic: '续漫',
  video: '续播',
  drama: '续播',
};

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

function HistoryItemCover({
  item,
  width,
  height,
}: {
  item: StoreMediaHistoryItem;
  width: number;
  height: number;
}) {
  if (item.kind === 'comic') {
    return (
      <ComicPosterCover
        width={width}
        height={height}
        coverUri={item.coverUri}
        title={item.title}
        readingHint={item.comicRecord?.comicReadingHint}
        borderRadius={7}
        compact
      />
    );
  }
  if (item.kind === 'video' || item.kind === 'drama') {
    return (
      <VideoPosterCover
        width={width}
        height={height}
        posterUrl={item.coverUri}
        title={item.title}
        rating={item.videoRecord?.rating}
        borderRadius={7}
        compact
      />
    );
  }
  if (item.coverUri) {
    return (
      <View style={[styles.bookCoverFrame, { width, height }]}>
        <Image
          source={{ uri: item.coverUri }}
          style={styles.bookCoverImg}
          resizeMode="cover"
        />
      </View>
    );
  }
  const bg = item.bookCoverMeta?.coverColor || INK_GREEN;
  return (
    <View style={[styles.bookCoverFallback, { width, height, backgroundColor: bg }]}>
      <View style={styles.bookCoverSpine} />
      <BookIcon size={Math.max(13, Math.round(width * 0.42))} color="rgba(255,255,255,0.9)" />
    </View>
  );
}

export interface StoreRecentHistoryStripProps {
  channel: StoreHistoryKind;
  items: readonly StoreMediaHistoryItem[];
  busyItemId?: string | null;
  onResumeItem: (item: StoreMediaHistoryItem) => void;
  onOpenAllHistory: () => void;
  onChatBook?: (item: StoreMediaHistoryItem) => void;
}

/**
 * 方案 C：频道内紧凑「最近在读 / 最近在追 / 最近在看」续看带。
 * 1 条时渲染精巧通栏卡；2 条及以上时渲染可横滑卡片带（最多 6 条），右侧「全部历史 >」展开三合一抽屉。
 */
export function StoreRecentHistoryStrip({
  channel,
  items,
  busyItemId,
  onResumeItem,
  onOpenAllHistory,
  onChatBook,
}: StoreRecentHistoryStripProps): React.JSX.Element | null {
  const { width } = useResponsiveLayout();
  const { isDark, palette } = useAppTheme();
  if (items.length === 0) return null;

  const isBook = channel === 'book';
  const accentColor = isBook ? palette.pine : palette.warm;
  const accentSoft = isBook ? palette.pineSoft : palette.warmSoft;
  const accentPillText = isBook ? palette.pine : isDark ? palette.warm : '#B8541A';
  const solidBtnText = isDark ? '#081611' : '#FFFFFF';
  const visibleItems = items.slice(0, 6);
  const singleItem = visibleItems.length === 1 ? visibleItems[0]! : null;
  const isMobileCompact = width > 0 && width < 600;
  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};
  const glassCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? `0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`
            : `0 6px 18px rgba(24, 38, 32, 0.05), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : null;

  if (isMobileCompact) {
    const latest = visibleItems[0]!;
    const isBusy = busyItemId === latest.id;
    const relativeTime = formatRelativeHistoryTime(latest.updatedAtMs);
    const metaLine = [latest.progressText, relativeTime].filter(Boolean).join(' · ');

    return (
      <View style={styles.mobileBarRoot} testID="store-recent-history-strip">
        <View
          {...webLiftAttr}
          style={[
            styles.mobileBarCard,
            {
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.hairline,
            },
            glassCardShadow,
          ]}
        >
          <Pressable
            onPress={() => onResumeItem(latest)}
            disabled={isBusy}
            accessibilityRole="button"
            accessibilityLabel={`${ACTION_LABELS[channel]}《${latest.title}》`}
            style={({ pressed }) => [styles.mobileBarMain, pressed && styles.pressed]}
          >
            <HistoryItemCover item={latest} width={28} height={38} />
            <View style={styles.mobileBarCopy}>
              <Text style={[styles.mobileBarTitle, { color: palette.ink }]} numberOfLines={1}>
                {latest.title}
              </Text>
              <View style={styles.mobileBarTitleRow}>
                <View
                  style={[
                    styles.mobileBarBadge,
                    { backgroundColor: accentSoft },
                  ]}
                >
                  <View style={[styles.mobileBarDot, { backgroundColor: accentColor }]} />
                  <Text
                    style={[
                      styles.mobileBarBadgeText,
                      { color: accentPillText },
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {STRIP_TITLES[channel]}
                  </Text>
                </View>
                <Text style={[styles.mobileBarMeta, { color: palette.subtle, flex: 1, minWidth: 0 }]} numberOfLines={1}>
                  {metaLine}
                </Text>
              </View>
            </View>
          </Pressable>

          <View style={styles.mobileBarActions}>
            <Pressable
              onPress={() => onResumeItem(latest)}
              disabled={isBusy}
              hitSlop={resolveTouchHitSlop(32)}
              accessibilityRole="button"
              accessibilityLabel={`${ACTION_LABELS[channel]}《${latest.title}》`}
              style={({ pressed }) => [
                styles.mobileResumeBtn,
                { backgroundColor: accentColor },
                pressed && styles.pressed,
              ]}
            >
              {isBusy ? (
                <ActivityIndicator size="small" color={solidBtnText} />
              ) : (
                <Text style={[styles.mobileResumeBtnText, { color: solidBtnText }, WEB_NOWRAP_STYLE]}>
                  {ACTION_LABELS[channel]}
                </Text>
              )}
            </Pressable>
            <Pressable
              onPress={onOpenAllHistory}
              hitSlop={resolveTouchHitSlop(32)}
              accessibilityRole="button"
              accessibilityLabel="查看全部阅读与观看历史"
              style={({ pressed }) => [
                styles.mobileHistoryBtn,
                { backgroundColor: palette.pineSoft },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.mobileHistoryBtnText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>
                {items.length > 1 ? `${items.length}条` : '历史'}
              </Text>
              <ChevronIcon size={12} color={palette.pine} />
            </Pressable>
          </View>

          {latest.progressPercent > 0 ? (
            <View pointerEvents="none" style={[styles.mobileBarProgressTrack, { backgroundColor: palette.hairline }]}>
              <View
                style={[
                  styles.mobileBarProgressFill,
                  { width: `${latest.progressPercent}%`, backgroundColor: accentColor },
                ]}
              />
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.stripRoot} testID="store-recent-history-strip">
      <View style={styles.stripHeader}>
        <View style={styles.stripTitleRow}>
          <View style={[styles.stripDot, { backgroundColor: accentColor }]} />
          <Text style={[styles.stripTitle, { color: palette.ink }]}>{STRIP_TITLES[channel]}</Text>
          {items.length > 1 ? (
            <View style={[styles.stripCountPill, { backgroundColor: palette.surfaceSubtle }]}>
              <Text style={[styles.stripCountText, { color: palette.muted }]}>{items.length}</Text>
            </View>
          ) : null}
        </View>
        <Pressable
          onPress={onOpenAllHistory}
          hitSlop={resolveTouchHitSlop(32)}
          accessibilityRole="button"
          accessibilityLabel="查看全部阅读与观看历史"
          style={({ pressed }) => [
            styles.stripMoreBtn,
            { backgroundColor: palette.pineSoft },
            pressed && styles.pressed,
          ]}
        >
          <Text style={[styles.stripMoreText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>全部历史</Text>
          <ChevronIcon size={12} color={palette.pine} />
        </Pressable>
      </View>

      {singleItem ? (
        <View
          {...webLiftAttr}
          style={[
            styles.singleCard,
            {
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.hairline,
            },
            glassCardShadow,
          ]}
        >
          <Pressable
            onPress={() => onResumeItem(singleItem)}
            disabled={busyItemId === singleItem.id}
            accessibilityRole="button"
            accessibilityLabel={`${ACTION_LABELS[channel]}《${singleItem.title}》`}
            style={({ pressed }) => [styles.singleCardMain, pressed && styles.pressed]}
          >
            <HistoryItemCover item={singleItem} width={36} height={48} />
            <View style={styles.singleCardCopy}>
              <Text style={[styles.singleCardTitle, { color: palette.ink }]} numberOfLines={1}>
                《{singleItem.title}》
              </Text>
              <Text style={[styles.singleCardMeta, { color: palette.muted }]} numberOfLines={1}>
                {singleItem.progressText}
              </Text>
              {singleItem.progressPercent > 0 ? (
                <View style={[styles.progressTrack, { backgroundColor: palette.hairline }]}>
                  <View
                    style={[
                      styles.progressFill,
                      { width: `${singleItem.progressPercent}%`, backgroundColor: accentColor },
                    ]}
                  />
                </View>
              ) : null}
            </View>
          </Pressable>

          <View style={styles.singleCardActions}>
            {isBook && onChatBook ? (
              <Pressable
                onPress={() => onChatBook(singleItem)}
                hitSlop={resolveTouchHitSlop(34)}
                accessibilityRole="button"
                accessibilityLabel={`聊《${singleItem.title}》`}
                style={({ pressed }) => [
                  styles.chatChipBtn,
                  { backgroundColor: palette.pineSoft },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.chatChipText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>聊这节</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => onResumeItem(singleItem)}
              disabled={busyItemId === singleItem.id}
              hitSlop={resolveTouchHitSlop(34)}
              accessibilityRole="button"
              accessibilityLabel={`${ACTION_LABELS[channel]}《${singleItem.title}》`}
              style={({ pressed }) => [
                styles.resumePillBtn,
                { backgroundColor: accentColor },
                pressed && styles.pressed,
              ]}
            >
              {busyItemId === singleItem.id ? (
                <ActivityIndicator size="small" color={solidBtnText} />
              ) : (
                <Text style={[styles.resumePillText, { color: solidBtnText }, WEB_NOWRAP_STYLE]}>
                  {ACTION_LABELS[channel]}
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.horizontalScrollContent}
        >
          {visibleItems.map((item) => {
            const isBusy = busyItemId === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => onResumeItem(item)}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityLabel={`${ACTION_LABELS[item.kind]}《${item.title}》，${item.shortProgressText}`}
                {...webLiftAttr}
                style={({ pressed }) => [
                  styles.miniCard,
                  {
                    backgroundColor: palette.surfaceTranslucent,
                    borderColor: palette.hairline,
                  },
                  glassCardShadow,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.miniCardTop}>
                  <HistoryItemCover item={item} width={36} height={48} />
                  <View style={styles.miniCardCopy}>
                    <Text style={[styles.miniCardTitle, { color: palette.ink }]} numberOfLines={1}>
                      《{item.title}》
                    </Text>
                    <Text style={[styles.miniCardMeta, { color: palette.muted }]} numberOfLines={1}>
                      {item.shortProgressText}
                    </Text>
                    <View style={styles.miniCardFoot}>
                      <Text style={[styles.miniCardTime, { color: palette.subtle }]} numberOfLines={1}>
                        {formatRelativeHistoryTime(item.updatedAtMs)}
                      </Text>
                      {isBusy ? (
                        <ActivityIndicator size="small" color={accentColor} />
                      ) : (
                        <Text style={[styles.miniCardAction, { color: accentColor }]}>
                          {ACTION_LABELS[item.kind]} ›
                        </Text>
                      )}
                    </View>
                  </View>
                </View>
                <View style={[styles.progressTrack, { backgroundColor: palette.hairline }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.max(item.progressPercent > 0 ? 4 : 0, item.progressPercent)}%`,
                        backgroundColor: accentColor,
                      },
                    ]}
                  />
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

export interface StoreHistorySheetProps {
  visible: boolean;
  initialFilter: StoreHistoryFilter;
  items: readonly StoreMediaHistoryItem[];
  busyItemId?: string | null;
  onClose: () => void;
  onResumeItem: (item: StoreMediaHistoryItem) => void;
  onChatBook?: (item: StoreMediaHistoryItem) => void;
  onRemoveItem: (item: StoreMediaHistoryItem) => void;
  onClearFilter: (filter: StoreHistoryFilter) => void;
}

/**
 * 方案 A：书城三合一「阅读与观看历史」抽屉。
 * 统一汇总图书、漫画、影视进度，按 今天 / 昨天 / 更早 分组，支持筛选、直达续看、单条删除与二次确认清空。
 */
export function StoreHistorySheet(
  props: StoreHistorySheetProps
): React.JSX.Element | null {
  if (!props.visible) return null;
  return <StoreHistorySheetContent {...props} />;
}

function StoreHistorySheetContent({
  visible,
  initialFilter,
  items,
  busyItemId,
  onClose,
  onResumeItem,
  onChatBook,
  onRemoveItem,
  onClearFilter,
}: StoreHistorySheetProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const [activeFilter, setActiveFilter] = useState<StoreHistoryFilter>(initialFilter);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (visible) {
      setActiveFilter(initialFilter);
      setConfirmingClear(false);
    }
    return () => {
      if (confirmTimerRef.current) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
    };
  }, [visible, initialFilter]);

  useEffect(() => {
    setConfirmingClear(false);
  }, [activeFilter]);

  const counts = useMemo(() => {
    let book = 0;
    let comic = 0;
    let video = 0;
    let drama = 0;
    for (const item of items) {
      if (item.kind === 'book') book += 1;
      else if (item.kind === 'comic') comic += 1;
      else if (item.kind === 'drama') drama += 1;
      else video += 1;
    }
    return { all: items.length, book, comic, video, drama };
  }, [items]);

  const filteredItems = useMemo(
    () => (activeFilter === 'all' ? items : items.filter((item) => item.kind === activeFilter)),
    [items, activeFilter]
  );

  const daySections = useMemo(
    () => groupStoreHistoryByDay(filteredItems),
    [filteredItems]
  );

  const handlePressClear = () => {
    if (filteredItems.length === 0) return;
    if (!confirmingClear) {
      setConfirmingClear(true);
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = setTimeout(() => {
        setConfirmingClear(false);
        confirmTimerRef.current = null;
      }, 3500);
      return;
    }
    if (confirmTimerRef.current) {
      clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmingClear(false);
    onClearFilter(activeFilter);
  };

  const filterKeys: readonly StoreHistoryFilter[] = ['all', 'book', 'comic', 'video', 'drama'];
  const selectedChipTextColor = isDark ? '#081611' : '#FFFFFF';
  const neutralChipBg = isDark ? 'rgba(255, 255, 255, 0.06)' : '#EEF2EE';
  const webLiftAttr = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>) : {};

  const toolbar = (
    <View style={styles.sheetToolbar}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {filterKeys.map((key) => {
          const selected = activeFilter === key;
          const cnt = counts[key];
          return (
            <Pressable
              key={key}
              onPress={() => setActiveFilter(key)}
              hitSlop={resolveTouchHitSlop(34)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={`筛选${FILTER_LABELS[key]}历史`}
              style={({ pressed }) => [
                styles.filterChip,
                {
                  backgroundColor: selected ? palette.pine : neutralChipBg,
                  borderColor: selected ? palette.pine : palette.hairline,
                },
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.filterChipText,
                  { color: selected ? selectedChipTextColor : palette.muted },
                  selected && { fontWeight: '700' },
                  WEB_NOWRAP_STYLE,
                ]}
              >
                {FILTER_LABELS[key]}
                {cnt > 0 ? ` ${cnt}` : ''}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Pressable
        onPress={handlePressClear}
        disabled={filteredItems.length === 0}
        hitSlop={resolveTouchHitSlop(34)}
        accessibilityRole="button"
        accessibilityLabel={
          confirmingClear ? `确认清空${FILTER_LABELS[activeFilter]}历史` : `清空${FILTER_LABELS[activeFilter]}历史`
        }
        style={({ pressed }) => [
          styles.clearBtn,
          {
            backgroundColor: confirmingClear
              ? palette.warmSoft
              : isDark
                ? 'rgba(255, 255, 255, 0.06)'
                : 'rgba(25, 74, 59, 0.06)',
          },
          filteredItems.length === 0 && styles.clearBtnDisabled,
          pressed && filteredItems.length > 0 && styles.pressed,
        ]}
      >
        <Text
          style={[
            styles.clearBtnText,
            { color: confirmingClear ? (isDark ? palette.warm : '#C84B1C') : palette.muted },
            WEB_NOWRAP_STYLE,
          ]}
        >
          {confirmingClear ? '确认清空？' : '清空'}
        </Text>
      </Pressable>
    </View>
  );

  return (
    <SheetModal
      visible={visible}
      onClose={onClose}
      title="阅读与观看历史"
      subtitle="自动记录上次看到的位置，点一下接着看"
      toolbar={toolbar}
      keepHeightOnFilter
      maxHeightRatio={0.84}
      testID="store-history-sheet"
    >
      {daySections.length === 0 ? (
        <View
          style={[
            styles.emptyBox,
            {
              backgroundColor: palette.surfaceSubtle,
              borderColor: palette.hairlineStrong,
            },
          ]}
        >
          <Text style={[styles.emptyTitle, { color: palette.ink }]}>
            暂无{activeFilter === 'all' ? '阅读或观看' : FILTER_LABELS[activeFilter]}历史
          </Text>
          <Text style={[styles.emptyDesc, { color: palette.muted }]}>
            打开图书、漫画、影视或短剧开始浏览后，这里会自动记录上次看到的位置。
          </Text>
        </View>
      ) : (
        <View style={styles.sectionsWrap}>
          {daySections.map((section) => (
            <View key={section.key} style={styles.daySection}>
              <Text style={[styles.dayLabel, { color: palette.subtle }]}>{section.label}</Text>
              <View style={styles.dayList}>
                {section.items.map((item) => {
                  const isBook = item.kind === 'book';
                  const accentColor = isBook ? palette.pine : palette.warm;
                  const accentSoft = isBook ? palette.pineSoft : palette.warmSoft;
                  const isBusy = busyItemId === item.id;
                  return (
                    <View
                      key={item.id}
                      {...webLiftAttr}
                      style={[
                        styles.historyRow,
                        {
                          backgroundColor: palette.surfaceTranslucent,
                          borderColor: palette.hairline,
                        },
                      ]}
                    >
                      <Pressable
                        onPress={() => onResumeItem(item)}
                        disabled={isBusy}
                        accessibilityRole="button"
                        accessibilityLabel={`${ACTION_LABELS[item.kind]}《${item.title}》，${item.progressText}`}
                        style={({ pressed }) => [styles.historyRowMain, pressed && styles.pressed]}
                      >
                        <HistoryItemCover item={item} width={40} height={54} />
                        <View style={styles.historyCopy}>
                          <Text style={[styles.historyTitle, { color: palette.ink }]} numberOfLines={1}>
                            {item.title}
                          </Text>
                          <View style={styles.historyTitleLine}>
                            {activeFilter === 'all' ? (
                              <View
                                style={[
                                  styles.kindBadge,
                                  { backgroundColor: accentSoft },
                                ]}
                              >
                                <Text style={[styles.kindBadgeText, { color: accentColor }]}>
                                  {KIND_LABELS[item.kind]}
                                </Text>
                              </View>
                            ) : null}
                            <Text style={[styles.historyMeta, { color: palette.muted, flex: 1, minWidth: 0 }]} numberOfLines={1}>
                              {item.progressText} · {item.sourceName}
                            </Text>
                            <Text style={[styles.historyTime, { color: palette.subtle }]}>
                              {formatRelativeHistoryTime(item.updatedAtMs)}
                            </Text>
                          </View>

                          {item.progressPercent > 0 ? (
                            <View style={[styles.progressTrack, { backgroundColor: palette.hairline }]}>
                              <View
                                style={[
                                  styles.progressFill,
                                  {
                                    width: `${item.progressPercent}%`,
                                    backgroundColor: accentColor,
                                  },
                                ]}
                              />
                            </View>
                          ) : null}
                        </View>
                        {isBusy ? (
                          <ActivityIndicator size="small" color={accentColor} />
                        ) : null}
                      </Pressable>

                      <View style={styles.rowRightActions}>
                        {isBook && onChatBook ? (
                          <Pressable
                            onPress={() => onChatBook(item)}
                            hitSlop={resolveTouchHitSlop(32)}
                            accessibilityRole="button"
                            accessibilityLabel={`聊《${item.title}》`}
                            style={({ pressed }) => [
                              styles.rowChatBtn,
                              { backgroundColor: palette.pineSoft },
                              pressed && styles.pressed,
                            ]}
                          >
                            <Text style={[styles.rowChatText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>聊</Text>
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => onRemoveItem(item)}
                          hitSlop={resolveTouchHitSlop(32)}
                          accessibilityRole="button"
                          accessibilityLabel={`移除《${item.title}》历史`}
                          style={({ pressed }) => [
                            styles.rowRemoveBtn,
                            { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(25, 74, 59, 0.06)' },
                            pressed && styles.pressed,
                          ]}
                        >
                          <RemoveXGlyph size={13} color={palette.subtle} />
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          ))}
        </View>
      )}
    </SheetModal>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.86,
    transform: [{ scale: 0.97 }],
  },
  // Plan C: 频道内最近在看横滑带
  mobileBarRoot: {
    marginBottom: 8,
  },
  mobileBarCard: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 12,
    paddingVertical: 8,
    overflow: 'hidden',
  },
  mobileBarMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  mobileBarCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  mobileBarTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  mobileBarBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    flexShrink: 0,
  },
  mobileBarDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  mobileBarBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  mobileBarTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: '700',
    color: DAWN_INK,
  },
  mobileBarMeta: {
    fontSize: 12,
    lineHeight: 16,
    color: DAWN_SUBTLE,
  },
  mobileBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  mobileResumeBtn: {
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mobileResumeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  mobileHistoryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 8,
    minHeight: 32,
    borderRadius: 999,
    backgroundColor: INK_GREEN_SOFT,
  },
  mobileHistoryBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  mobileBarProgressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    backgroundColor: 'rgba(25, 74, 59, 0.06)',
  },
  mobileBarProgressFill: {
    height: '100%',
    borderRadius: 999,
  },
  stripRoot: {
    gap: 8,
    marginBottom: 12,
  },
  stripHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  stripTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stripDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  stripTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: DAWN_INK,
  },
  stripCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: 'rgba(25, 74, 59, 0.08)',
  },
  stripCountText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: DAWN_MUTED,
  },
  stripMoreBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    minHeight: 32,
    borderRadius: 999,
    backgroundColor: INK_GREEN_SOFT,
  },
  stripMoreText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  singleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  singleCardMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  singleCardCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  singleCardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  singleCardMeta: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  singleCardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  chatChipBtn: {
    paddingHorizontal: 12,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: INK_GREEN_SOFT,
  },
  chatChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  resumePillBtn: {
    minWidth: 56,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  horizontalScrollContent: {
    gap: 12,
    paddingRight: 4,
  },
  miniCard: {
    width: 244,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    padding: 12,
    gap: 8,
  },
  miniCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  miniCardCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  miniCardTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: DAWN_INK,
  },
  miniCardMeta: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  miniCardFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  miniCardTime: {
    fontSize: 12,
    color: DAWN_SUBTLE,
  },
  miniCardAction: {
    fontSize: 12,
    fontWeight: '700',
  },
  // 通用封面 & 进度条
  bookCoverFrame: {
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: INK_GREEN_SOFT,
    flexShrink: 0,
  },
  bookCoverImg: {
    width: '100%',
    height: '100%',
  },
  bookCoverFallback: {
    borderRadius: 8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    position: 'relative',
  },
  bookCoverSpine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.16)',
  },
  progressTrack: {
    height: 4,
    width: '100%',
    borderRadius: 999,
    backgroundColor: '#E6ECE7',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  // Plan A: 历史抽屉
  sheetToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingBottom: 4,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 4,
  },
  filterChip: {
    paddingHorizontal: 12,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: '#EEF2EE',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#46534C',
  },
  clearBtn: {
    paddingHorizontal: 12,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: 'rgba(25, 74, 59, 0.06)',
    flexShrink: 0,
  },
  clearBtnDisabled: {
    opacity: 0.42,
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: DAWN_MUTED,
  },
  emptyBox: {
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD4CE',
    backgroundColor: PAPER_CANVAS,
    paddingVertical: 32,
    paddingHorizontal: 20,
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  emptyDesc: {
    fontSize: 12,
    lineHeight: 18,
    color: DAWN_MUTED,
    textAlign: 'center',
  },
  sectionsWrap: {
    gap: 16,
    paddingBottom: 12,
  },
  daySection: {
    gap: 8,
  },
  dayLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: DAWN_SUBTLE,
    paddingHorizontal: 2,
  },
  dayList: {
    gap: 8,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: PAPER_CANVAS,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  historyRowMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  historyCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  historyTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  historyTitle: {
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: DAWN_INK,
  },
  kindBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    flexShrink: 0,
  },
  kindBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  historyTime: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    marginLeft: 'auto',
    flexShrink: 0,
  },
  historyMeta: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  rowRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  rowChatBtn: {
    minWidth: 32,
    minHeight: 32,
    borderRadius: 16,
    backgroundColor: INK_GREEN_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  rowChatText: {
    fontSize: 12,
    fontWeight: '700',
    color: INK_GREEN,
  },
  rowRemoveBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(25, 74, 59, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
