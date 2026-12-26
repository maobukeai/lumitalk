import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type {
  EnhancedBookChapterSummary,
  EnhancedBookShelfItem,
} from '../domain/libraryEngine';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  CompassIcon,
  LockIcon,
  PlusIcon,
  SearchIcon,
} from './Icons';
import { SheetModal, useReduceMotion, useResponsiveLayout } from './ScreenShell';
import {
  buildBookPickerCoverLines,
  formatBookPickerCardMeta,
  formatBookPickerProgressTag,
  formatBookPickerSheetSubtitle,
} from './bookPickerSheetLogic';
import { useAppTheme } from './useAppTheme';

export interface BookPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  allBooksCount: number;
  query: string;
  onChangeQuery: (text: string) => void;
  categories: readonly string[];
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  filteredUserBooks: readonly EnhancedBookShelfItem[];
  filteredBuiltinBooks: readonly EnhancedBookShelfItem[];
  hasUserInterests: boolean;
  activeBookId: string | null;
  activeChapterId: string | null;
  activeChapterTitle: string;
  selectedBook: EnhancedBookShelfItem | null;
  onSelectBookForChapters: (bookId: string | null) => void;
  onPickBookAndChapter: (
    book: EnhancedBookShelfItem,
    chapter: EnhancedBookChapterSummary | null
  ) => void;
  onOpenImport: () => void;
  onOpenStore: () => void;
}

const BOOK_PICKER_CSS_ID = 'qingyu-book-picker-motion-css';

const DAWN_SERIF = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  default: 'Georgia, "Noto Serif SC", "Songti SC", serif',
});

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as unknown as TextStyle)
    : undefined;

const WEB_NO_OUTLINE_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
    : undefined;

const TABULAR_STYLE: TextStyle = { fontVariant: ['tabular-nums'] };

function ensureBookPickerMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(BOOK_PICKER_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = BOOK_PICKER_CSS_ID;
  styleEl.textContent = `
@keyframes bpCardReveal {
  0% { opacity: 0; transform: translateY(8px) scale(0.988); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes bpChapterSlide {
  0% { opacity: 0; transform: translateX(18px); }
  100% { opacity: 1; transform: translateX(0); }
}
@keyframes bpListReturn {
  0% { opacity: 0.35; transform: translateX(-12px); }
  100% { opacity: 1; transform: translateX(0); }
}
@keyframes bpSheen {
  0%, 74% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  84% { opacity: 0.48; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-bp-reveal="1"] {
  animation: bpCardReveal 0.28s cubic-bezier(0.22, 1.16, 0.36, 1) both;
}
[data-bp-chapter-in="1"] {
  animation: bpChapterSlide 0.25s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-bp-list-return="1"] {
  animation: bpListReturn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both;
}
[data-bp-card="1"] {
  transition: transform 0.20s cubic-bezier(0.22, 1.28, 0.36, 1), border-color 0.2s ease, box-shadow 0.22s ease, background-color 0.2s ease;
  cursor: pointer;
}
[data-bp-card="1"]:hover {
  transform: translateY(-2px);
}
[data-bp-card="1"]:active {
  transform: scale(0.97);
}
[data-bp-pill="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), opacity 0.18s ease, box-shadow 0.2s ease, background-color 0.18s ease;
  cursor: pointer;
}
[data-bp-pill="1"]:hover {
  transform: translateY(-1px) scale(1.015);
}
[data-bp-pill="1"]:active {
  transform: scale(0.96);
}
[data-bp-row] {
  transition: background-color 0.18s ease, transform 0.18s cubic-bezier(0.22, 1.24, 0.36, 1);
  cursor: pointer;
}
[data-bp-row="day"]:hover {
  background-color: rgba(25, 94, 71, 0.048);
}
[data-bp-row="dark"]:hover {
  background-color: rgba(71, 209, 158, 0.08);
}
[data-bp-row]:active {
  transform: scale(0.988);
}
[data-bp-search="day"] {
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.22s ease;
}
[data-bp-search="day"]:focus-within {
  background-color: rgba(255, 255, 255, 0.94);
  border-color: rgba(25, 94, 71, 0.32);
  box-shadow: 0 0 0 3px rgba(25, 94, 71, 0.09);
}
[data-bp-search="dark"] {
  transition: background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.22s ease;
}
[data-bp-search="dark"]:focus-within {
  background-color: rgba(255, 255, 255, 0.10);
  border-color: rgba(71, 209, 158, 0.40);
  box-shadow: 0 0 0 3px rgba(71, 209, 158, 0.14);
}
[data-bp-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-bp-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.48), transparent);
  animation: bpSheen 4.4s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-bp-reveal="1"],
  [data-bp-chapter-in="1"],
  [data-bp-list-return="1"],
  [data-bp-shimmer="1"]::after {
    animation: none !important;
  }
  [data-bp-card="1"],
  [data-bp-pill="1"],
  [data-bp-row],
  [data-bp-search] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

/**
 * 方案 A · 朝霞冰透精装书卡换书弹窗：
 * - 吸顶搜书与分类筛选栏，去除重复副标题与刷屏「已入架」标签；
 * - 2 列精致冰玻精装书卡：迷你书封（带书脊线与实底角锁）+ 作者/分类 + 章节/仅本机辨识标 + 在聊勾选圆标 + 细丝进度条；
 * - 点选任意书籍平滑滑入冰透章节目录，底栏支持整本开聊或快捷导入 / 去书城。
 */
export function BookPickerSheet({
  visible,
  onClose,
  allBooksCount,
  query,
  onChangeQuery,
  categories,
  selectedCategory,
  onSelectCategory,
  filteredUserBooks,
  filteredBuiltinBooks,
  hasUserInterests,
  activeBookId,
  activeChapterId,
  activeChapterTitle,
  selectedBook,
  onSelectBookForChapters,
  onPickBookAndChapter,
  onOpenImport,
  onOpenStore,
}: BookPickerSheetProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const { isCompact } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [returnedFromChapter, setReturnedFromChapter] = useState(false);

  useEffect(() => {
    ensureBookPickerMotionCss();
  }, []);

  useEffect(() => {
    if (!visible) {
      setReturnedFromChapter(false);
    }
  }, [visible]);

  const handleOpenBookChapters = (bookId: string) => {
    setReturnedFromChapter(false);
    onSelectBookForChapters(bookId);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleBackToBooks = () => {
    setReturnedFromChapter(true);
    onSelectBookForChapters(null);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.15)' : 'rgba(25, 94, 71, 0.095)';
  const pineBorder = isDark ? 'rgba(71, 209, 158, 0.32)' : 'rgba(25, 94, 71, 0.24)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.28)' : 'rgba(25, 94, 71, 0.22)';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.15)' : 'rgba(194, 103, 40, 0.11)';
  const glassBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.84)';
  const glassBorder = isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)';
  const slotBg = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(25, 45, 36, 0.052)';
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.085)' : 'rgba(25, 45, 36, 0.075)';

  const glassWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 8px 22px rgba(0, 0, 0, 0.30), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 14px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const activeCardWebShadow: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          boxShadow: isDark
            ? '0 8px 22px rgba(71, 209, 158, 0.14), inset 0 1px 0 rgba(71, 209, 158, 0.22)'
            : '0 6px 18px rgba(25, 94, 71, 0.11), inset 0 1px 0 rgba(255, 255, 255, 0.98)',
        } as unknown as ViewStyle)
      : null;

  const webGridStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          display: 'grid',
          // 360dp 窄屏改为单列精装横卡，杜绝双列下书名/作者/封面文字全面截断
          gridTemplateColumns: isCompact ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))',
          gap: 10,
        } as unknown as ViewStyle)
      : null;

  const webCardAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { bpCard: '1', ...(reduceMotion ? {} : { bpReveal: '1' }) } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { bpPill: '1' } } as Record<string, unknown>)
      : {};
  const webShimmerAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { bpPill: '1', bpShimmer: '1' } } as Record<string, unknown>)
      : webPillAttr;
  const webRowAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { bpRow: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};
  const webSearchAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { bpSearch: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};
  const webChapterInAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { bpChapterIn: '1' } } as Record<string, unknown>)
      : {};
  const webListReturnAttr =
    Platform.OS === 'web' && !reduceMotion && returnedFromChapter
      ? ({ dataSet: { bpListReturn: '1' } } as Record<string, unknown>)
      : {};

  const renderMiniCover = (book: EnhancedBookShelfItem, localOnly: boolean) => {
    const coverBg = book.coverColor?.trim() || (isDark ? '#1B4B3B' : '#1E5643');
    const coverLines = buildBookPickerCoverLines(book.title);
    return (
      <View style={s.coverWrap}>
        {book.coverUri ? (
          <Image
            source={{ uri: book.coverUri }}
            style={s.coverImage}
            resizeMode="cover"
          />
        ) : (
          <View style={[s.coverFallback, { backgroundColor: coverBg }]}>
            <View style={s.coverSpine} />
            <Text style={s.coverTitle} numberOfLines={2}>
              {coverLines.join('\n')}
            </Text>
          </View>
        )}
        {localOnly ? (
          <View
            style={[
              s.coverLockBadge,
              {
                backgroundColor: isDark ? '#182420' : '#FFFDF9',
                borderColor: isDark
                  ? 'rgba(251, 191, 36, 0.42)'
                  : 'rgba(194, 103, 40, 0.34)',
                ...(Platform.OS === 'web'
                  ? ({
                      boxShadow: isDark
                        ? '0 2px 6px rgba(0, 0, 0, 0.45)'
                        : '0 2px 6px rgba(24, 38, 32, 0.14)',
                    } as unknown as ViewStyle)
                  : {}),
              },
            ]}
          >
            <LockIcon size={9.5} color={warm} strokeWidth={2.3} />
          </View>
        ) : null}
      </View>
    );
  };

  const renderBookCard = (book: EnhancedBookShelfItem, idx: number) => {
    const isSelected = activeBookId === book.id;
    const accent = book.coverColor?.trim() || pine;
    const meta = formatBookPickerCardMeta({
      title: book.title,
      author: book.author,
      categoryLabel: book.categoryLabel,
      source: book.source,
      privacyScope: book.privacyScope,
      chapterCount: book.chapters.length,
      totalCards: book.totalCards,
      readProgressPercent: book.readProgressPercent,
    });
    const progressTag = formatBookPickerProgressTag(
      isSelected,
      meta.progressPercent
    );

    return (
      <Pressable
        key={`pick-card-${book.id}`}
        testID={`book-picker-card-${book.id}`}
        onPress={() => handleOpenBookChapters(book.id)}
        accessibilityRole="button"
        accessibilityState={{ selected: isSelected }}
        accessibilityLabel={`查看《${meta.displayTitle}》章节，${meta.detailLabel}`}
        {...webCardAttr}
        style={({ pressed }) => [
          s.bookCard,
          Platform.OS !== 'web' && !isCompact && s.bookCardNativeHalf,
          {
            backgroundColor: isSelected
              ? isDark
                ? 'rgba(71, 209, 158, 0.10)'
                : 'rgba(25, 94, 71, 0.055)'
              : glassBg,
            borderColor: isSelected ? pine : glassBorder,
            borderWidth: isSelected ? 1.5 : 1,
          },
          isSelected ? activeCardWebShadow : glassWebStyle,
          Platform.OS === 'web'
            ? ({
                animationDelay: `${Math.min(idx, 7) * 35}ms`,
              } as unknown as ViewStyle)
            : null,
          WEB_NO_OUTLINE_STYLE,
          pressed && s.pressed,
        ]}
      >
        <View style={s.cardTopRow}>
          {renderMiniCover(book, meta.isLocalOnly)}
          <View style={s.cardCopy}>
            <View style={s.cardTitleRow}>
              <Text
                style={[s.cardTitle, { color: palette.ink }]}
                numberOfLines={1}
              >
                {meta.displayTitle}
              </Text>
              {isSelected ? (
                <View style={[s.activeCheckDot, { backgroundColor: pine }]}>
                  <CheckIcon size={9.5} color={pineBtnText} strokeWidth={2.8} />
                </View>
              ) : null}
            </View>

            <Text
              style={[s.cardSecondary, { color: palette.muted }]}
              numberOfLines={1}
            >
              {meta.secondaryLine}
            </Text>

            <View style={s.cardBadgeRow}>
              {meta.isLocalOnly ? (
                <View style={[s.localTagPill, { backgroundColor: warmSoft }]}>
                  <Text style={[s.localTagText, { color: warm }, WEB_NOWRAP_STYLE]}>
                    {meta.detailLabel}
                  </Text>
                </View>
              ) : (
                <Text
                  style={[s.chapterCountText, { color: palette.subtle }]}
                  numberOfLines={1}
                >
                  {meta.detailLabel}
                </Text>
              )}
            </View>
          </View>
        </View>

        <View style={s.cardProgressRow}>
          <View style={[s.progressTrack, { backgroundColor: slotBg }]}>
            {meta.progressPercent > 0 || isSelected ? (
              <View
                style={[
                  s.progressFill,
                  {
                    width: `${meta.progressBarWidth}%`,
                    backgroundColor: isSelected ? pine : accent,
                  },
                ]}
              />
            ) : null}
          </View>
          <Text
            style={[
              s.progressLabel,
              {
                color: isSelected ? pine : palette.subtle,
                fontWeight: isSelected ? '700' : '500',
              },
              WEB_NOWRAP_STYLE,
              TABULAR_STYLE,
            ]}
          >
            {progressTag}
          </Text>
        </View>
      </Pressable>
    );
  };

  const listToolbar = !selectedBook ? (
    <View testID="book-picker-toolbar" style={s.toolbarWrap}>
      <View
        {...webSearchAttr}
        style={[s.searchSlot, { backgroundColor: slotBg, borderColor: 'transparent' }]}
      >
        <SearchIcon size={15} color={palette.subtle} />
        <TextInput
          testID="book-picker-search-input"
          value={query}
          onChangeText={onChangeQuery}
          placeholder="搜书名、作者或分类…"
          placeholderTextColor={palette.subtle}
          style={[s.searchInput, { color: palette.ink }, WEB_NO_OUTLINE_STYLE]}
          accessibilityLabel="搜索书籍"
          returnKeyType="search"
        />
        {query.trim().length > 0 ? (
          <Pressable
            testID="book-picker-search-clear"
            onPress={() => onChangeQuery('')}
            hitSlop={resolveTouchHitSlop(28)}
            accessibilityRole="button"
            accessibilityLabel="清除搜索"
            style={[
              s.clearPill,
              {
                backgroundColor: isDark
                  ? 'rgba(255,255,255,0.12)'
                  : 'rgba(25,45,36,0.09)',
              },
            ]}
          >
            <Text style={[s.clearPillText, { color: palette.ink }]}>清空</Text>
          </Pressable>
        ) : null}
      </View>

      {categories.length > 2 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={s.catRow}
        >
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <Pressable
                key={`pcat-${cat}`}
                testID={`book-picker-cat-${cat}`}
                onPress={() => onSelectCategory(cat)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                {...webPillAttr}
                style={({ pressed }) => [
                  s.catChip,
                  {
                    backgroundColor: active ? pine : slotBg,
                    ...(active && Platform.OS === 'web'
                      ? ({ boxShadow: `0 4px 10px ${pineGlow}` } as unknown as ViewStyle)
                      : {}),
                  },
                  WEB_NO_OUTLINE_STYLE,
                  pressed && s.pressed,
                ]}
              >
                <Text
                  style={[
                    s.catChipText,
                    {
                      color: active ? pineBtnText : palette.muted,
                      fontWeight: active ? '700' : '600',
                    },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {cat}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  ) : undefined;

  const sheetFooter = selectedBook ? (
    <Pressable
      testID="book-picker-whole-book-btn"
      accessibilityRole="button"
      onPress={() => onPickBookAndChapter(selectedBook, null)}
      {...webShimmerAttr}
      style={({ pressed }) => [
        s.primaryFooterBtn,
        {
          backgroundColor: pine,
          ...(Platform.OS === 'web'
            ? ({ boxShadow: `0 6px 18px ${pineGlow}` } as unknown as ViewStyle)
            : {}),
        },
        WEB_NO_OUTLINE_STYLE,
        pressed && s.pressed,
      ]}
    >
      <Text style={[s.primaryFooterBtnText, { color: pineBtnText }]} numberOfLines={1}>
        用整本《{selectedBook.title}》开聊
      </Text>
    </Pressable>
  ) : (
    <View style={s.dualFooterRow}>
      <Pressable
        testID="book-picker-import-btn"
        accessibilityRole="button"
        accessibilityLabel="导入本地电子书"
        onPress={onOpenImport}
        {...webPillAttr}
        style={({ pressed }) => [
          s.importBtn,
          { backgroundColor: slotBg, borderColor: glassBorder },
          WEB_NO_OUTLINE_STYLE,
          pressed && s.pressed,
        ]}
      >
        <PlusIcon size={14} color={palette.ink} />
        <Text style={[s.importBtnText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
          导入
        </Text>
      </Pressable>

      <Pressable
        testID="book-picker-store-btn"
        accessibilityRole="button"
        accessibilityLabel="去书城挑更多书"
        onPress={onOpenStore}
        {...webPillAttr}
        style={({ pressed }) => [
          s.storeBtn,
          { backgroundColor: pineSoft, borderColor: pineBorder },
          WEB_NO_OUTLINE_STYLE,
          pressed && s.pressed,
        ]}
      >
        <CompassIcon size={14} color={pine} />
        <Text style={[s.storeBtnText, { color: pine }, WEB_NOWRAP_STYLE]}>
          去书城挑更多书
        </Text>
        <ChevronIcon size={13} color={pine} />
      </Pressable>
    </View>
  );

  const selectedBookMeta = selectedBook
    ? formatBookPickerCardMeta({
        title: selectedBook.title,
        author: selectedBook.author,
        categoryLabel: selectedBook.categoryLabel,
        source: selectedBook.source,
        privacyScope: selectedBook.privacyScope,
        chapterCount: selectedBook.chapters.length,
        totalCards: selectedBook.totalCards,
        readProgressPercent: selectedBook.readProgressPercent,
      })
    : null;

  return (
    <SheetModal
      testID="book-picker-sheet"
      visible={visible}
      onClose={onClose}
      maxHeightRatio={0.88}
      keepHeightOnFilter
      scrollRef={scrollRef}
      title={selectedBook ? `《${selectedBook.title}》` : '精装书架 · 换书'}
      subtitle={formatBookPickerSheetSubtitle(Boolean(selectedBook), allBooksCount)}
      toolbar={listToolbar}
      footer={sheetFooter}
    >
      {selectedBook && selectedBookMeta ? (
        <View
          key={`chapters-${selectedBook.id}`}
          testID="book-picker-chapter-step"
          {...webChapterInAttr}
          style={s.chapterStepRoot}
        >
          <View style={s.stepNavRow}>
            <Pressable
              testID="book-picker-back-btn"
              onPress={handleBackToBooks}
              accessibilityRole="button"
              accessibilityLabel="返回书单"
              hitSlop={resolveTouchHitSlop(32)}
              {...webPillAttr}
              style={({ pressed }) => [
                s.backPill,
                { backgroundColor: pineSoft },
                WEB_NO_OUTLINE_STYLE,
                pressed && s.pressed,
              ]}
            >
              <BackIcon size={13} color={pine} />
              <Text style={[s.backPillText, { color: pine }, WEB_NOWRAP_STYLE]}>
                返回书单
              </Text>
            </Pressable>
            <Text style={[s.stepHint, { color: palette.subtle }]}>
              选择章节聚焦开聊
            </Text>
          </View>

          {/* Selected Book Frosted Summary Card */}
          <View
            style={[
              s.selectedSummaryCard,
              { backgroundColor: glassBg, borderColor: glassBorder },
              glassWebStyle,
            ]}
          >
            {renderMiniCover(selectedBook, selectedBookMeta.isLocalOnly)}
            <View style={s.selectedSummaryCopy}>
              <View style={s.cardTitleRow}>
                <Text
                  style={[s.selectedSummaryTitle, { color: palette.ink }]}
                  numberOfLines={1}
                >
                  《{selectedBookMeta.displayTitle}》
                </Text>
                {selectedBookMeta.isLocalOnly ? (
                  <View style={[s.localTagPill, { backgroundColor: warmSoft }]}>
                    <Text style={[s.localTagText, { color: warm }, WEB_NOWRAP_STYLE]}>
                      仅本机
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text style={[s.cardSecondary, { color: palette.muted }]} numberOfLines={1}>
                {selectedBookMeta.secondaryLine} · 共 {selectedBook.chapters.length} 章
                {selectedBook.totalCards > selectedBook.chapters.length
                  ? ` · ${selectedBook.totalCards} 节`
                  : ''}
              </Text>
              <Text style={[s.selectedProgressText, { color: pine }, TABULAR_STYLE]}>
                已读 {selectedBookMeta.progressPercent}%
              </Text>
            </View>
          </View>

          {/* Unified Frosted Chapter List */}
          <View
            testID="book-picker-chapter-list"
            style={[
              s.chapterListBox,
              { backgroundColor: glassBg, borderColor: glassBorder },
              glassWebStyle,
            ]}
          >
            {selectedBook.chapters.map((ch, idx) => {
              const isCurrentChapter =
                activeBookId === selectedBook.id &&
                (ch.chapterId === activeChapterId ||
                  ch.chapterTitle === activeChapterTitle);
              return (
                <View key={`pick-detail-ch-${ch.chapterId}`}>
                  {idx > 0 ? (
                    <View
                      style={[s.chapterDivider, { backgroundColor: dividerColor }]}
                    />
                  ) : null}
                  <Pressable
                    testID={`book-picker-chapter-${idx}`}
                    onPress={() => onPickBookAndChapter(selectedBook, ch)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrentChapter }}
                    accessibilityLabel={`练习章节：${ch.chapterTitle}`}
                    {...webRowAttr}
                    style={({ pressed }) => [
                      s.chapterRow,
                      isCurrentChapter && { backgroundColor: pineSoft },
                      WEB_NO_OUTLINE_STYLE,
                      pressed && s.pressed,
                    ]}
                  >
                    <Text
                      style={[
                        s.chapterRowTitle,
                        {
                          color: isCurrentChapter ? pine : palette.ink,
                          fontWeight: isCurrentChapter ? '700' : '600',
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {ch.chapterTitle}
                    </Text>
                    <View
                      style={[
                        s.chapterTrailingBadge,
                        isCurrentChapter && { backgroundColor: pine },
                      ]}
                    >
                      {isCurrentChapter ? (
                        <CheckIcon size={11} color={pineBtnText} strokeWidth={2.8} />
                      ) : (
                        <ChevronIcon size={13} color={palette.subtle} />
                      )}
                    </View>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ) : (
        <View
          key="book-list-step"
          testID="book-picker-list-step"
          {...webListReturnAttr}
          style={s.listStepRoot}
        >
          {allBooksCount === 0 ? (
            <View style={s.emptyWrap}>
              <Text style={[s.emptyText, { color: palette.muted }]}>
                书架里还没有书。导入本地电子书或到书城添加书源后，就能围绕书本展开练习。
              </Text>
            </View>
          ) : filteredUserBooks.length === 0 && filteredBuiltinBooks.length === 0 ? (
            <View style={s.emptyWrap}>
              <Text style={[s.emptyText, { color: palette.muted }]}>
                没有找到匹配「{query.trim() || selectedCategory}」的书籍
              </Text>
              <Pressable
                onPress={() => {
                  onChangeQuery('');
                  onSelectCategory('全部');
                }}
                {...webPillAttr}
                style={[s.resetFilterBtn, { backgroundColor: pineSoft }]}
              >
                <Text style={[s.resetFilterText, { color: pine }]}>清除筛选</Text>
              </Pressable>
            </View>
          ) : null}

          {filteredUserBooks.length > 0 ? (
            <View style={s.sectionBlock}>
              <View style={s.sectionHeadRow}>
                <Text style={[s.sectionTitle, { color: palette.subtle }]}>
                  我的书架
                </Text>
                <Text style={[s.sectionCount, { color: palette.subtle }, TABULAR_STYLE]}>
                  {filteredUserBooks.length} 本
                </Text>
              </View>
              <View
                testID="book-picker-user-grid"
                style={[
                  Platform.OS !== 'web' && s.gridNativeWrap,
                  webGridStyle,
                ]}
              >
                {filteredUserBooks.map((book, idx) => renderBookCard(book, idx))}
              </View>
            </View>
          ) : null}

          {filteredBuiltinBooks.length > 0 ? (
            <View style={s.sectionBlock}>
              <View style={s.sectionHeadRow}>
                <Text style={[s.sectionTitle, { color: palette.subtle }]}>
                  {hasUserInterests ? '按兴趣推荐 · 内置精选' : '内置精选'}
                </Text>
                <Text style={[s.sectionCount, { color: palette.subtle }, TABULAR_STYLE]}>
                  {filteredBuiltinBooks.length} 本
                </Text>
              </View>
              <View
                testID="book-picker-builtin-grid"
                style={[
                  Platform.OS !== 'web' && s.gridNativeWrap,
                  webGridStyle,
                ]}
              >
                {filteredBuiltinBooks.map((book, idx) =>
                  renderBookCard(book, idx + filteredUserBooks.length)
                )}
              </View>
            </View>
          ) : null}
        </View>
      )}
    </SheetModal>
  );
}

const s = StyleSheet.create({
  toolbarWrap: {
    gap: 9,
    paddingBottom: 4,
  },
  searchSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    paddingVertical: 0,
    height: 36,
  },
  clearPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  clearPillText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  catRow: {
    flexDirection: 'row',
    gap: 7,
    paddingRight: 8,
  },
  catChip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catChipText: {
    fontSize: 12,
    lineHeight: 15,
  },
  listStepRoot: {
    gap: 14,
    paddingTop: 4,
    paddingBottom: 6,
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
  },
  sectionCount: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  gridNativeWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  bookCard: {
    borderRadius: 17,
    padding: 11,
    gap: 10,
    justifyContent: 'space-between',
  },
  bookCardNativeHalf: {
    width: '48.2%',
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  coverWrap: {
    position: 'relative',
    width: 40,
    height: 54,
    flexShrink: 0,
  },
  coverImage: {
    width: 40,
    height: 54,
    borderRadius: 8,
  },
  coverFallback: {
    width: 40,
    height: 54,
    borderRadius: 8,
    paddingLeft: 8,
    paddingRight: 4,
    paddingVertical: 6,
    justifyContent: 'flex-start',
    overflow: 'hidden',
  },
  coverSpine: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    width: 2,
    borderRadius: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.26)',
  },
  coverTitle: {
    color: '#F5FAF7',
    fontSize: 8.5,
    lineHeight: 11,
    fontWeight: '800',
  },
  coverLockBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
    paddingTop: 1,
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 5,
  },
  cardTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  activeCheckDot: {
    width: 17,
    height: 17,
    borderRadius: 8.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardSecondary: {
    fontSize: 11.5,
    lineHeight: 16,
  },
  cardBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 1,
  },
  localTagPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 6,
  },
  localTagText: {
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '700',
  },
  chapterCountText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '500',
  },
  cardProgressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  progressTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
  },
  progressLabel: {
    fontSize: 10.5,
    lineHeight: 13,
  },
  chapterStepRoot: {
    gap: 12,
    paddingTop: 2,
    paddingBottom: 6,
  },
  stepNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  backPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  stepHint: {
    fontSize: 12,
    fontWeight: '500',
  },
  selectedSummaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 18,
    borderWidth: 1,
    padding: 12,
  },
  selectedSummaryCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  selectedSummaryTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    flexShrink: 1,
  },
  selectedProgressText: {
    fontSize: 12,
    fontWeight: '700',
  },
  chapterListBox: {
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
  },
  chapterDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 14,
  },
  chapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 46,
  },
  chapterRowTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    lineHeight: 19,
  },
  chapterTrailingBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  emptyWrap: {
    paddingVertical: 32,
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 12,
  },
  emptyText: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  resetFilterBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  resetFilterText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  dualFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  importBtn: {
    height: 42,
    paddingHorizontal: 15,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    flexShrink: 0,
  },
  importBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  storeBtn: {
    flex: 1,
    height: 42,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  storeBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  primaryFooterBtn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryFooterBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
  pressed: {
    opacity: 0.78,
  },
});
