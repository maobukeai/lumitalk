import { sectionExcerpt } from '../../src/domain/readingText';
import { SwitchIndicator } from '../../src/components/SwitchIndicator';
import { prepareSpokenReading } from '../../src/state/prepareSpokenReading';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, {
  Circle as SvgCircle,
  Defs,
  RadialGradient as SvgRadialGradient,
  Stop as SvgStop,
} from 'react-native-svg';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import {
  SheetModal,
  PrimaryButton,
  SecondaryButton,
  BackIcon,
  BookmarkIcon,
  CheckIcon,
  LockIcon,
  MOBILE_WEB_FRAME_BREAKPOINT,
  MicIcon,
  useReduceMotion,
  useResponsiveLayout,
} from '../../src/components';
import {
  DIMENSION_META,
  type KnowledgeItem,
  type MasteryLevel,
} from '../../src/domain/types';
import { useAppStore } from '../../src/state/useAppStore';
import { useAppTheme } from '../../src/components/useAppTheme';
import { radius, typography, type AppSurfacePalette } from '../../src/theme/tokens';

const DAWN_ORANGE = '#E4692D';
const DAWN_SERIF_STACK =
  '"Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif';
const DAWN_TITLE_FONT =
  Platform.OS === 'web' ? DAWN_SERIF_STACK : typography.fontFamily.serif;

function formatNextReviewLabel(item: KnowledgeItem, todayDate: string): string {
  if (item.mastery === 'new') return '尚未精读';
  if (!item.nextReviewAt) {
    return item.mastery === 'mastered' ? '已稳定内化' : '随时可复习';
  }
  if (item.nextReviewAt <= todayDate) {
    return '今日待复习';
  }
  return `下次复习 ${item.nextReviewAt}`;
}

function getMasteryPillSpec(mastery: MasteryLevel, palette: AppSurfacePalette): {
  label: string;
  bg: string;
  color: string;
} {
  if (mastery === 'mastered') {
    return { label: '已内化', bg: palette.pineSoft, color: palette.pine };
  }
  if (mastery === 'review') {
    return { label: '待复习', bg: palette.warmSoft, color: palette.isDark ? palette.warm : palette.warmDeep };
  }
  if (mastery === 'learning') {
    return { label: '学习中', bg: palette.pineSoft, color: palette.pine };
  }
  return { label: '尚未精读', bg: palette.pineSoft, color: palette.pine };
}

function MiniDawnVoiceOrb({
  onPress,
  reduceMotion,
}: {
  onPress: () => void;
  reduceMotion: boolean;
}): React.JSX.Element {
  const breatheAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      breatheAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breatheAnim, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(breatheAnim, {
          toValue: 0,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [breatheAnim, reduceMotion]);

  const orbScale = breatheAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.045],
  });
  const haloScale = breatheAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1.13],
  });
  const haloOpacity = breatheAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.46, 0.12],
  });

  const webOrbGrad =
    Platform.OS === 'web'
      ? ({
          backgroundImage:
            'radial-gradient(circle at 30% 26%, #FFE2C7 0%, #F8A16E 44%, #E3682C 92%)',
          boxShadow:
            '0 10px 22px rgba(228,105,45,0.36), inset 0 1px 4px rgba(255,255,255,0.72)',
        } as unknown as ViewStyle)
      : null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="语音抽查"
      style={({ pressed }) => [
        miniOrbStyles.miniOrbTouch,
        pressed && { opacity: 0.9 },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          miniOrbStyles.miniOrbHalo,
          {
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          },
        ]}
      />
      <Animated.View
        style={[
          miniOrbStyles.miniOrbCore,
          webOrbGrad,
          { transform: [{ scale: orbScale }] },
        ]}
      >
        {Platform.OS !== 'web' ? (
          <View style={miniOrbStyles.miniOrbSvgBg} pointerEvents="none">
            <Svg width={48} height={48} viewBox="0 0 48 48">
              <Defs>
                <SvgRadialGradient id="kbMiniOrbGrad" cx="30%" cy="26%" r="72%">
                  <SvgStop offset="0%" stopColor="#FFE2C7" />
                  <SvgStop offset="45%" stopColor="#F8A16E" />
                  <SvgStop offset="100%" stopColor="#E3682C" />
                </SvgRadialGradient>
              </Defs>
              <SvgCircle cx="24" cy="24" r="24" fill="url(#kbMiniOrbGrad)" />
            </Svg>
          </View>
        ) : null}
        <View style={miniOrbStyles.miniOrbIconLayer} pointerEvents="none">
          <MicIcon size={18} color="#FFFFFF" />
        </View>
      </Animated.View>
    </Pressable>
  );
}

export default function KnowledgeDetailScreen(): React.JSX.Element {
  const router = useRouter();
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;
  const { width: rawWindowWidth } = useWindowDimensions();
  const { isWide } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const useFramedWebMobile =
    Platform.OS === 'web' && rawWindowWidth > MOBILE_WEB_FRAME_BREAKPOINT;

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const todayDate = useAppStore((s) => s.todayDate);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const saveKnowledgeNote = useAppStore((s) => s.saveKnowledgeNote);
  const toggleKnowledgeBookmark = useAppStore((s) => s.toggleKnowledgeBookmark);
  const setKnowledgeLocalOnly = useAppStore((s) => s.setKnowledgeLocalOnly);
  const markKnowledgeUnderstood = useAppStore((s) => s.markKnowledgeUnderstood);
  const markCardStudied = useAppStore((s) => s.markCardStudied);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const scrollCssId = 'lumitalk-reader-scroll-css';
    if (!document.getElementById(scrollCssId)) {
      const scrollEl = document.createElement('style');
      scrollEl.id = scrollCssId;
      scrollEl.textContent =
        '[data-reader-scroll="1"] { scrollbar-width: none !important; } [data-reader-scroll="1"]::-webkit-scrollbar { display: none !important; }';
      document.head.appendChild(scrollEl);
    }
  }, []);

  const kb = useMemo(() => knowledgeItems.find(item => item.id === rawId) ?? null, [knowledgeItems, rawId]);
  const [unlockId, setUnlockId] = useState<string | null>(null);
  const [sheetError, setSheetError] = useState('');
  const [noteDraft, setNoteDraft] = useState(kb?.userNote ?? '');
  const [savingNote, setSavingNote] = useState(false);
  const [togglingLocalOnly, setTogglingLocalOnly] = useState(false);
  const [markingRead, setMarkingRead] = useState(false);
  const [rawSourceExpanded, setRawSourceExpanded] = useState(false);
  const [noteSheetOpen, setNoteSheetOpen] = useState(false);

  const depthScaleAnim = useRef(new Animated.Value(1)).current;
  const bookmarkPopAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const target = noteSheetOpen ? 0.955 : 1;
    if (reduceMotion) {
      depthScaleAnim.setValue(target);
      return;
    }
    Animated.timing(depthScaleAnim, {
      toValue: target,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [noteSheetOpen, depthScaleAnim, reduceMotion]);

  useEffect(() => {
    if (kb) {
      setNoteDraft(kb.userNote);
      setRawSourceExpanded(false);
      setUnlockId(null);
      setSheetError('');
      setNoteSheetOpen(false);
    }
  }, [kb?.id, kb?.userNote]);

  // 打开知识卡详情时自动记录最近学习进度，驱动「今日继续学习」同步更新
  useEffect(() => {
    if (kb?.id) {
      markCardStudied(kb.id);
    }
  }, [kb?.id, markCardStudied]);

  // 同书 / 同文档分章列表（按 sectionIndex 排序）
  const siblingChapters = useMemo(() => {
    if (!kb?.sourceGroupId) return [];
    return knowledgeItems
      .filter((item) => item.sourceGroupId === kb.sourceGroupId)
      .sort((a, b) => {
        const diff = (a.sectionIndex ?? 0) - (b.sectionIndex ?? 0);
        if (diff !== 0) return diff;
        return a.createdAt.localeCompare(b.createdAt);
      });
  }, [knowledgeItems, kb?.sourceGroupId]);

  const currentChapterIdx = useMemo(() => {
    if (!kb || siblingChapters.length === 0) return -1;
    return siblingChapters.findIndex((item) => item.id === kb.id);
  }, [siblingChapters, kb]);

  const prevChapter =
    currentChapterIdx > 0 ? siblingChapters[currentChapterIdx - 1]! : null;
  const nextChapter =
    currentChapterIdx >= 0 && currentChapterIdx < siblingChapters.length - 1
      ? siblingChapters[currentChapterIdx + 1]!
      : null;

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/knowledge');
    }
  };

  const handleSaveNote = async () => {
    if (!kb) return;
    setSavingNote(true);
    try {
      await saveKnowledgeNote(kb.id, noteDraft);
      setNoteSheetOpen(false);
    } catch {
      setSheetError('批注没有保存，请重试。');
    } finally {
      setSavingNote(false);
    }
  };

  const handleToggleLocalOnly = async (confirmed = false) => {
    if (!kb || togglingLocalOnly || (confirmed && unlockId !== kb.id)) return;
    setSheetError('');
    if (kb.localOnly && !confirmed) {
      setUnlockId(kb.id);
      return;
    }
    setTogglingLocalOnly(true);
    try {
      await setKnowledgeLocalOnly(kb.id, !kb.localOnly);
      setUnlockId(null);
    } catch {
      setSheetError('权限更新失败，请重试。');
    } finally {
      setTogglingLocalOnly(false);
    }
  };

  const handleToggleBookmarkWithPop = () => {
    if (!kb) return;
    if (!reduceMotion) {
      bookmarkPopAnim.setValue(0.84);
      Animated.spring(bookmarkPopAnim, {
        toValue: 1,
        friction: 5,
        tension: 180,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    }
    void toggleKnowledgeBookmark(kb.id);
  };

  const handleMarkUnderstood = async () => {
    if (!kb || kb.mastery !== 'new') return;
    setMarkingRead(true);
    try {
      await markKnowledgeUnderstood(kb.id);
    } catch {
      useAppStore.getState().showToast('复习计划未能更新，请稍后重试。', 'error');
    } finally {
      setMarkingRead(false);
    }
  };

  const handleVoiceQuiz = async () => {
    if (!kb) return;
    const target = await prepareSpokenReading(kb.id);
    if (target) router.dismissTo(target as Href);
  };

  const handleOpenBookReader = () => {
    const targetBookId = kb?.bookId?.trim();
    if (!kb || !targetBookId) return;
    router.push(
      `/book/${encodeURIComponent(targetBookId)}?cardId=${encodeURIComponent(kb.id)}` as Href
    );
  };

  const webBlurStyle =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(18px)',
          WebkitBackdropFilter: 'blur(18px)',
        } as unknown as ViewStyle)
      : null;

  const webScrollDataSet =
    Platform.OS === 'web' ? { readerScroll: '1' } : undefined;

  if (!kb) {
    return (
      <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={styles.root}>
        <View
          style={[
            styles.topBar,
            useFramedWebMobile ? { paddingTop: 38 } : null,
          ]}
        >
          <View style={styles.topLeft}>
            <Pressable
              onPress={handleBack}
              accessibilityRole="button"
              accessibilityLabel="返回上一页"
              style={styles.silkCircleBtn}
            >
              <BackIcon size={16} color={palette.ink} />
            </Pressable>
            <Text style={styles.topTitle}>知识精读</Text>
          </View>
        </View>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyTitle}>{initialized ? '这节内容已变化，请返回书架重新选择。' : '正在载入知识卡片…'}</Text>
        </View>
      </SafeAreaView>
    );
  }

  const unread = kb.mastery === 'new';
  const masterySpec = getMasteryPillSpec(kb.mastery, palette);
  const rawSourceText = kb.rawSourceText?.trim() ?? '';
  const hasRawSource = rawSourceText.length > 0;
  const sectionTitle = kb.sectionTitle?.trim() ?? '';
  const bookId = kb.bookId?.trim() || null;
  const bookTitle = kb.bookTitle?.trim() ?? '';
  const chapterTitle = kb.chapterTitle?.trim() ?? '';
  const lifeCase = kb.lifeCase?.trim() ?? '';
  const hasBookBreadcrumb = Boolean(bookId || bookTitle);
  const bookBreadcrumbLabel = bookTitle
    ? chapterTitle
      ? `📖 《${bookTitle}》 · ${chapterTitle}`
      : `📖 《${bookTitle}》`
    : chapterTitle
      ? `📖 ${chapterTitle}`
      : '📖 返回所属图书';

  const unrefined = hasRawSource && kb.source === 'user' && !kb.aiRefinedAt;
  const unlockPending = unlockId === kb.id && kb.localOnly;
  const closeNotes = () => {
    if (savingNote || togglingLocalOnly) return;
    setSheetError('');
    if (unlockPending) setUnlockId(null);
    else setNoteSheetOpen(false);
  };

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={styles.root}
    >
      {/* 7A1 朝霞书房柔光背景 */}
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundImage:
                'radial-gradient(ellipse 88% 42% at 88% 6%, rgba(255,176,120,0.16) 0%, transparent 62%), radial-gradient(ellipse 86% 44% at 10% 8%, rgba(25,94,71,0.10) 0%, transparent 60%)',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <Animated.View
        style={[
          styles.depthLayer,
          {
            transform: [{ scale: depthScaleAnim }],
            borderRadius: noteSheetOpen ? 22 : 0,
          },
        ]}
      >
        {/* 1. 7A1 极简丝绸顶栏（返回 + 宋体标题 + 隐私锁圆钮 + 书签圆钮） */}
        <View
          style={[
            styles.topBar,
            useFramedWebMobile ? { paddingTop: 38 } : null,
          ]}
        >
          <View style={styles.topLeft}>
            <Pressable
              onPress={handleBack}
              accessibilityRole="button"
              accessibilityLabel="返回上一页"
              hitSlop={6}
              style={({ pressed }) => [
                styles.silkCircleBtn,
                pressed && styles.tactilePressed,
              ]}
            >
              <BackIcon size={16} color={palette.ink} />
            </Pressable>
            <Text style={styles.topTitle}>知识精读</Text>
          </View>

          <View style={styles.topRight}>
            <Pressable
              onPress={() => void handleToggleLocalOnly()}
              disabled={togglingLocalOnly}
              accessibilityRole="button"
              accessibilityLabel={
                kb.localOnly ? '当前仅本机使用，点击解除限制' : '设为仅本机使用'
              }
              accessibilityState={{ selected: Boolean(kb.localOnly) }}
              style={({ pressed }) => [
                styles.silkCircleBtn,
                kb.localOnly && styles.silkCircleBtnLockOn,
                pressed && styles.tactilePressed,
              ]}
            >
              <LockIcon
                size={13}
                color={kb.localOnly ? palette.pine : palette.muted}
              />
            </Pressable>

            <Pressable
              onPress={handleToggleBookmarkWithPop}
              accessibilityRole="button"
              accessibilityLabel={kb.bookmarked ? '取消收藏' : '收藏知识'}
              accessibilityState={{ selected: kb.bookmarked }}
              style={({ pressed }) => [
                styles.silkCircleBtn,
                kb.bookmarked && styles.silkCircleBtnBmOn,
                pressed && styles.tactilePressed,
              ]}
            >
              <Animated.View style={{ transform: [{ scale: bookmarkPopAnim }] }}>
                <BookmarkIcon
                  size={14}
                  filled={kb.bookmarked}
                  color={kb.bookmarked ? DAWN_ORANGE : '#4A5752'}
                />
              </Animated.View>
            </Pressable>
          </View>
        </View>

        {/* 2. 主体滚动区 */}
        <ScrollView
          style={styles.scrollFlex}
          contentContainerStyle={[
            styles.scrollContent,
            isWide && styles.scrollContentWide,
          ]}
          showsVerticalScrollIndicator={false}
          {...(webScrollDataSet ? ({ dataSet: webScrollDataSet } as object) : {})}
          keyboardShouldPersistTaps="handled"
        >
          {/* 所属图书轻带 */}
          {hasBookBreadcrumb ? (
            <Pressable
              onPress={handleOpenBookReader}
              disabled={!bookId}
              accessibilityRole="button"
              accessibilityLabel={
                bookId ? `进入${bookBreadcrumbLabel}整书精读` : bookBreadcrumbLabel
              }
              style={({ pressed }) => [
                styles.bookCrumbPill,
                pressed && bookId && styles.tactilePressed,
              ]}
            >
              <Text style={styles.bookCrumbLeft} numberOfLines={1}>
                {bookBreadcrumbLabel}
              </Text>
              {bookId ? (
                <Text style={styles.bookCrumbRight}>整书精读 ›</Text>
              ) : null}
            </Pressable>
          ) : null}

          {/* 7A1 宣纸长笺主卡 */}
          <View style={styles.parchmentCard}>
            <View style={styles.metaRow}>
              <Text style={styles.sourceMetaText} numberOfLines={1}>
                {kb.sourceLabel} · {DIMENSION_META[kb.dimension].label}
              </Text>
              <View style={styles.metaPillGroup}>
                {kb.localOnly ? (
                  <View style={styles.localPill}>
                    <Text style={styles.localPillText}>仅本机</Text>
                  </View>
                ) : null}
                <View
                  style={[
                    styles.masteryPill,
                    { backgroundColor: masterySpec.bg },
                  ]}
                >
                  <Text
                    style={[
                      styles.masteryPillText,
                      { color: masterySpec.color },
                    ]}
                  >
                    {masterySpec.label}
                  </Text>
                </View>
              </View>
            </View>

            <Text style={styles.kbTitle} accessibilityRole="header">
              {kb.title}
            </Text>

            <Text style={styles.kbSub}>
              {formatNextReviewLabel(kb, todayDate)}
              {kb.reviewCount > 0 ? ` · 已复习 ${kb.reviewCount} 次` : ''}
              {sectionTitle && sectionTitle !== chapterTitle
                ? ` · 第 ${(kb.sectionIndex ?? 0) + 1} 章「${sectionTitle}」`
                : ''}
            </Text>

            {unrefined ? (
              <View style={styles.caseBox}>
                <Text style={styles.secHeading}>本节原文</Text>
                <Text selectable style={styles.bodyText}>{sectionExcerpt(kb, 520)}{rawSourceText.length > 520 ? '…' : ''}</Text>
              </View>
            ) : (
            <>
            {kb.aiRefinedAt && <Text style={styles.kbSub}>AI 提炼 · 可展开原文核对</Text>}
            <View
              style={[
                styles.mantraProBox,
                Platform.OS === 'web'
                  ? ({
                      backgroundImage:
                        'linear-gradient(135deg, #FFF5EA 0%, #FFFCF7 100%)',
                    } as unknown as ViewStyle)
                  : null,
              ]}
            >
              <Text style={styles.mantraKicker}>记忆口诀</Text>
              <Text style={styles.mantraQuote}>{kb.mantra}</Text>
            </View>

            {/* 核心原理 */}
            <View style={styles.secHeadRow}>
              <View style={styles.secDot} />
              <Text style={styles.secHeading}>核心原理</Text>
            </View>
            <Text style={styles.bodyText}>{kb.coreMechanism}</Text>

            {/* 生活案例轻纸盒 */}
            {lifeCase ? (
              <View style={styles.caseBox}>
                <Text style={styles.caseText}>
                  <Text style={styles.caseLeadLabel}>生活案例：</Text>
                  {lifeCase}
                </Text>
              </View>
            ) : null}

            {/* 红绿双色「✗ 常见误区 / ✓ 示范开口」对照 */}
            <View style={styles.compareStack}>
              <View style={[styles.cmpBox, styles.cmpBoxBad]}>
                <Text style={styles.cmpTagBad}>✗ 常见误区</Text>
                <Text style={styles.cmpTextBad}>{kb.commonPitfall}</Text>
              </View>

              <View style={[styles.cmpBox, styles.cmpBoxGood]}>
                <Text style={styles.cmpTagGood}>✓ 示范开口</Text>
                <Text style={styles.cmpTextGood}>{kb.exampleDialogue}</Text>
              </View>
            </View>

            </>
            )}

            {/* 已有批注轻展示（点击打开抽屉编辑） */}
            {kb.userNote?.trim() ? (
              <Pressable
                onPress={() => setNoteSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="编辑我的本卡批注"
                style={styles.savedNotePreview}
              >
                <Text style={styles.savedNoteKicker}>我的批注（轻点编辑）</Text>
                <Text style={styles.savedNoteText} numberOfLines={3}>
                  {kb.userNote.trim()}
                </Text>
              </Pressable>
            ) : null}

            {/* 完整未截断原文折叠区 */}
            {hasRawSource ? (
              <View style={styles.rawFoldBox}>
                <Pressable
                  onPress={() => setRawSourceExpanded((prev) => !prev)}
                  accessibilityRole="button"
                  aria-expanded={rawSourceExpanded}
                  style={styles.rawFoldHead}
                >
                  <View style={styles.rawFoldCopy}>
                    <Text style={styles.rawFoldTitle}>
                      {rawSourceExpanded ? '收起完整原文' : '展开查看完整原文'}
                    </Text>
                    <Text style={styles.rawFoldSub}>
                      {sectionTitle ? `章节：${sectionTitle} · ` : ''}共{' '}
                      {rawSourceText.length} 字
                    </Text>
                  </View>
                  <View style={styles.rawFoldChip}>
                    <Text style={styles.rawFoldChipText}>
                      {rawSourceExpanded ? '收起' : '展开'}
                    </Text>
                  </View>
                </Pressable>

                {rawSourceExpanded ? (
                  <View style={styles.rawFoldBody}>
                    <Text selectable style={styles.rawFoldText}>
                      {kb.rawSourceText}
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          {/* 同文档 / 同书相邻章节快捷翻页 */}
          {siblingChapters.length > 1 ? (
            <View style={styles.siblingPagerRow}>
              <Pressable
                disabled={!prevChapter}
                onPress={() => {
                  if (prevChapter) {
                    router.replace(`/knowledge/${prevChapter.id}`);
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel="上一章"
                style={({ pressed }) => [
                  styles.sibBtn,
                  !prevChapter && styles.sibBtnDisabled,
                  pressed && prevChapter && styles.tactilePressed,
                ]}
              >
                <Text style={styles.sibKey}>‹ 上一章</Text>
                <Text style={styles.sibVal} numberOfLines={1}>
                  {prevChapter
                    ? prevChapter.sectionTitle || prevChapter.title
                    : '已是第一章'}
                </Text>
              </Pressable>

              <Pressable
                disabled={!nextChapter}
                onPress={() => {
                  if (nextChapter) {
                    router.replace(`/knowledge/${nextChapter.id}`);
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel="下一章"
                style={({ pressed }) => [
                  styles.sibBtn,
                  styles.sibBtnRight,
                  !nextChapter && styles.sibBtnDisabled,
                  pressed && nextChapter && styles.tactilePressed,
                ]}
              >
                <Text style={styles.sibKey}>下一章 ›</Text>
                <Text style={styles.sibVal} numberOfLines={1}>
                  {nextChapter
                    ? nextChapter.sectionTitle || nextChapter.title
                    : '已是最后一章'}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>

        {/* 3. 7A1 底部悬浮操作舱（磨砂丝绸胶囊 + 呼吸朝霞迷你语音球） */}
        <View pointerEvents="box-none" style={styles.bottomDockWrap}>
          <View style={styles.bottomDockInner}>
            <View style={[styles.dockCapsule, webBlurStyle]}>
              <Pressable
                onPress={() => void handleMarkUnderstood()}
                disabled={!unread || markingRead}
                accessibilityRole="button"
                accessibilityLabel={
                  unread ? '加入复习' : kb.nextReviewAt ? '已安排复习' : '已学习'
                }
                style={({ pressed }) => [
                  styles.dockBtn,
                  styles.dockBtnWide,
                  !unread && styles.dockBtnDone,
                  pressed && unread && styles.tactilePressed,
                ]}
              >
                <CheckIcon
                  size={13}
                  color={!unread ? palette.pine : palette.muted}
                />
                <Text
                  style={[
                    styles.dockBtnText,
                    !unread && styles.dockBtnTextDone,
                  ]}
                  numberOfLines={1}
                >
                  {markingRead ? '记录中' : unread ? '加入复习' : kb.nextReviewAt ? '已安排' : '已学习'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setNoteSheetOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="写批注与隐私设置"
                style={({ pressed }) => [
                  styles.dockBtn,
                  styles.dockBtnCompact,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={styles.dockBtnText} numberOfLines={1}>
                  写批注
                </Text>
              </Pressable>

              <Pressable
                onPress={() =>
                  router.push({
                    pathname: '/quiz',
                    params: { kbId: kb.id },
                  })
                }
                accessibilityRole="button"
                accessibilityLabel="文字自测"
                style={({ pressed }) => [
                  styles.dockBtn,
                  styles.dockBtnPine,
                  Platform.OS === 'web'
                    ? ({
                        backgroundImage:
                          `linear-gradient(135deg, ${palette.primarySolid}, ${isDark ? palette.primarySolid : palette.pineDark})`,
                        boxShadow: '0 4px 12px rgba(25,94,71,0.22)',
                      } as unknown as ViewStyle)
                    : null,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={styles.dockBtnPineText} numberOfLines={1}>
                  文字自测
                </Text>
              </Pressable>
            </View>

            <MiniDawnVoiceOrb
              onPress={handleVoiceQuiz}
              reduceMotion={reduceMotion}
            />
          </View>
        </View>
      </Animated.View>

      <SheetModal
        visible={noteSheetOpen || Boolean(unlockPending)}
        onClose={closeNotes}
        title={unlockPending ? '允许本节在线使用？' : '我的批注与隐私'}
        footer={
          <View style={{gap: 9}}>
            {!!sheetError && <Text accessibilityRole="alert" style={{color:'#AC4029'}}>{sheetError}</Text>}
            {unlockPending ? (
              <View style={{flexDirection:'row',gap:8}}>
                <SecondaryButton fullWidth={false} style={{flex:1}} label="保持仅本机" onPress={closeNotes} />
                <PrimaryButton fullWidth={false} style={{flex:1}} label="允许本节" loading={togglingLocalOnly}
                  onPress={() => void handleToggleLocalOnly(true)} />
              </View>
            ) : (
              <PrimaryButton label="保存批注到本机" loading={savingNote} onPress={() => void handleSaveNote()} />
            )}
          </View>
        }>
        {unlockPending ? (
          <View style={{gap:14}}>
            <Text style={styles.secHeading}>{kb.title}</Text>
            <Text style={styles.bodyText}>使用在线语音、朗读或文字 AI 时，本节内容可以发送给你配置的服务。其他章节权限不变。你可以随时从这里改回仅本机。</Text>
          </View>
        ) : (
          <>
            <Pressable accessibilityRole="switch" accessibilityLabel="仅在本机使用"
              aria-checked={!!kb.localOnly} style={styles.privSwitchRow}
              disabled={togglingLocalOnly} onPress={() => void handleToggleLocalOnly()}>
              <View style={styles.privSwitchCopy}>
                <Text style={styles.privSwitchTitle}>仅在本机使用</Text>
                <Text style={styles.privSwitchSub}>{kb.localOnly ? '本节不参与在线练习。' : '已允许在线使用本节。'}</Text>
              </View>
              <SwitchIndicator value={Boolean(kb.localOnly)} activeColor={palette.primarySolid} />
            </Pressable>
            <TextInput value={noteDraft} onChangeText={setNoteDraft} multiline maxLength={4000}
              textAlignVertical="top" placeholder="写下你的理解，或下次想试试的说法…"
              placeholderTextColor={palette.subtle} accessibilityLabel="我的批注" style={styles.noteSheetInput} />
          </>
        )}
      </SheetModal>
    </SafeAreaView>
  );
}

const miniOrbStyles = StyleSheet.create({
  miniOrbTouch: {
    width: 54,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'visible',
  },
  miniOrbHalo: {
    position: 'absolute',
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    borderColor: 'rgba(240, 123, 64, 0.36)',
  },
  miniOrbCore: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: '#E3682C',
    shadowColor: '#E4692D',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.36,
    shadowRadius: 16,
    elevation: 7,
  },
  miniOrbSvgBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 0,
  },
  miniOrbIconLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const pineColor = palette.pine;
  const warmAccent = isDark ? palette.warm : '#C4521B';
  const glassShadow: ViewStyle =
    isDark && Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          boxShadow:
            '0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
        } as unknown as ViewStyle)
      : {};
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.canvas,
    },
    depthLayer: {
      flex: 1,
      overflow: 'hidden',
    },
    tactilePressed: {
      opacity: 0.78,
    },
    topBar: {
      minHeight: 48,
      paddingHorizontal: 16,
      paddingVertical: 6,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    topLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    topRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    silkCircleBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: palette.surfaceTranslucent,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#18211E',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: isDark ? 0.25 : 0.05,
      shadowRadius: 8,
      elevation: 2,
    },
    silkCircleBtnLockOn: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    silkCircleBtnBmOn: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warmBorder,
    },
    topTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 16.5,
      fontWeight: '700',
      color: palette.ink,
    },
    emptyWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 32,
    },
    emptyTitle: {
      fontSize: 14.5,
      color: palette.muted,
    },
    scrollFlex: {
      flex: 1,
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 104,
      gap: 12,
    },
    scrollContentWide: {
      maxWidth: 720,
      width: '100%',
      alignSelf: 'center',
    },
    bookCrumbPill: {
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: radius.pill,
      minHeight: 40,
      paddingHorizontal: 14,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    bookCrumbLeft: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    bookCrumbRight: {
      fontSize: 12,
      fontWeight: '700',
      color: pineColor,
      flexShrink: 0,
    },
    parchmentCard: {
      backgroundColor: isDark ? palette.surfaceTranslucent : 'rgba(255, 255, 255, 0.93)',
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 22,
      padding: 16,
      gap: 12,
      shadowColor: '#18211E',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.32 : 0.055,
      shadowRadius: 24,
      elevation: 3,
      ...glassShadow,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    sourceMetaText: {
      flex: 1,
      minWidth: 0,
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    metaPillGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    localPill: {
      backgroundColor: palette.pineSoft,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radius.pill,
    },
    localPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: pineColor,
    },
    masteryPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: radius.pill,
    },
    masteryPillText: {
      fontSize: 12,
      fontWeight: '700',
    },
    kbTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 21,
      lineHeight: 28,
      fontWeight: '700',
      color: palette.ink,
    },
    kbSub: {
      fontSize: 12,
      color: palette.muted,
      marginTop: -4,
    },
    mantraProBox: {
      backgroundColor: isDark ? palette.warmSoft : '#FFF7EE',
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderLeftWidth: 3.5,
      borderLeftColor: palette.warm,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 4,
    },
    mantraKicker: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccent,
      letterSpacing: 0.4,
    },
    mantraQuote: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 15,
      lineHeight: 24,
      fontWeight: '700',
      color: palette.ink,
    },
    secHeadRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 2,
    },
    secDot: {
      width: 5,
      height: 5,
      borderRadius: 2.5,
      backgroundColor: pineColor,
    },
    secHeading: {
      fontSize: 12.5,
      fontWeight: '700',
      color: pineColor,
    },
    bodyText: {
      fontSize: 13.5,
      lineHeight: 22,
      color: palette.ink,
    },
    caseBox: {
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    caseLeadLabel: {
      fontWeight: '700',
      color: pineColor,
    },
    caseText: {
      fontSize: 13,
      lineHeight: 21,
      color: palette.muted,
    },
    compareStack: {
      gap: 8,
    },
    cmpBox: {
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      gap: 4,
    },
    cmpBoxBad: {
      backgroundColor: isDark ? 'rgba(255, 108, 86, 0.12)' : '#FDF3F0',
      borderColor: isDark ? 'rgba(255, 108, 86, 0.28)' : 'rgba(201, 77, 51, 0.16)',
    },
    cmpBoxGood: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    cmpTagBad: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#FF8B7A' : '#B8422A',
    },
    cmpTextBad: {
      fontSize: 13,
      lineHeight: 21,
      color: isDark ? palette.ink : '#5C2E24',
    },
    cmpTagGood: {
      fontSize: 12,
      fontWeight: '700',
      color: pineColor,
    },
    cmpTextGood: {
      fontSize: 13,
      lineHeight: 21,
      color: isDark ? palette.ink : '#1D3E33',
    },
    savedNotePreview: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 4,
    },
    savedNoteKicker: {
      fontSize: 12,
      fontWeight: '700',
      color: pineColor,
    },
    savedNoteText: {
      fontSize: 12.5,
      lineHeight: 20,
      color: palette.ink,
    },
    rawFoldBox: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      overflow: 'hidden',
    },
    rawFoldHead: {
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 10,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    rawFoldCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    rawFoldTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    rawFoldSub: {
      fontSize: 12,
      color: palette.muted,
    },
    rawFoldChip: {
      backgroundColor: palette.warmSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radius.pill,
    },
    rawFoldChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccent,
    },
    rawFoldBody: {
      paddingHorizontal: 12,
      paddingVertical: 12,
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    rawFoldText: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 13.5,
      lineHeight: 24,
      color: palette.ink,
    },
    siblingPagerRow: {
      flexDirection: 'row',
      gap: 8,
    },
    sibBtn: {
      flex: 1,
      minWidth: 0,
      minHeight: 48,
      backgroundColor: palette.surfaceTranslucent,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 2,
    },
    sibBtnRight: {
      alignItems: 'flex-end',
    },
    sibBtnDisabled: {
      opacity: 0.42,
    },
    sibKey: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.ink,
    },
    sibVal: {
      fontSize: 12,
      color: palette.muted,
    },
    bottomDockWrap: {
      position: 'absolute',
      left: 16,
      right: 16,
      bottom: 16,
      zIndex: 25,
      alignItems: 'center',
    },
    bottomDockInner: {
      width: '100%',
      maxWidth: 420,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    dockCapsule: {
      flex: 1,
      minWidth: 0,
      height: 48,
      borderRadius: radius.pill,
      backgroundColor: palette.surfaceElevated,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      paddingHorizontal: 4,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 2,
      shadowColor: '#18211E',
      shadowOffset: { width: 0, height: 10 },
      shadowOpacity: isDark ? 0.36 : 0.09,
      shadowRadius: 24,
      elevation: 6,
    },
    dockBtn: {
      flex: 1,
      minWidth: 0,
      height: 36,
      borderRadius: radius.pill,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 3,
      paddingHorizontal: 4,
    },
    dockBtnWide: {
      flex: 1.2,
    },
    dockBtnCompact: {
      flex: 0.85,
    },
    dockBtnDone: {
      backgroundColor: palette.pineSoft,
    },
    dockBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    dockBtnTextDone: {
      color: pineColor,
    },
    dockBtnPine: {
      backgroundColor: palette.primarySolid,
    },
    dockBtnPineText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
      flexShrink: 1,
    },
    privSwitchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: palette.surfaceSubtle,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
    },
    privSwitchCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    privSwitchTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    privSwitchSub: {
      fontSize: 12,
      lineHeight: 17,
      color: palette.muted,
    },
    noteSheetInput: {
      minHeight: 137,
      marginVertical: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 15,
      lineHeight: 23,
      color: palette.ink,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none' } as Record<string, unknown>)
        : {}),
    },
  });
}
