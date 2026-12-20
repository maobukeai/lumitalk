import { ProfileOverview } from '../../src/components/ProfileOverview';
import { prepareSpokenReading } from '../../src/state/prepareSpokenReading';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import {
  Badge,
  CalendarIcon,
  CheckIcon,
  ChevronIcon,
  GhostButton,
  MicIcon,
  MoodPicker,
  PaperCard,
  PlusIcon,
  PracticeBars,
  PrimaryButton,
  RadarChart,
  RefreshIcon,
  ScreenShell,
  SecondaryButton,
  SettingsIcon,
  SheetModal,
  SparkIcon,
  useReduceMotion,
  useResponsiveLayout,
} from '../../src/components';
import {
  DIMENSIONS,
  DIMENSION_META,
  type Dimension,
} from '../../src/domain/types';
import {
  GOOD_THING_MAX_LENGTH,
  USER_INTEREST_OPTIONS,
  useAppStore,
  validateGoodThingsInput,
} from '../../src/state/useAppStore';
import { colors, radius, typography } from '../../src/theme/tokens';

// 4B 晴窗个人馆（Personal Atelier）局部视觉常量（不改动全局 src/theme/tokens.ts）
const PAPER_CANVAS = '#FAF8F4';
const PAPER_SURFACE = Platform.OS === 'android' ? '#FFFEFC' : 'rgba(255, 255, 255, 0.86)';
const PAPER_SURFACE_SOLID = '#FFFFFF';
const INK_GREEN = '#195E47';
const INK_GREEN_SOFT = '#E8F4EF';
const WARM_ORANGE = '#EE7842';
const WARM_ORANGE_SOFT = '#FFF2E6';
const CARD_BORDER = 'rgba(25, 74, 59, 0.085)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#66706A';
const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;

const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

function ensureWebDawnProfileCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head) return;
  if (!doc.getElementById('lumitalk-dawn-serif-css')) {
    const serifEl = doc.createElement('style');
    serifEl.id = 'lumitalk-dawn-serif-css';
    serifEl.textContent = `
[data-dawn-serif="1"] {
  font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif !important;
}
`;
    doc.head.appendChild(serifEl);
  }
}

const RELATION_PRESETS = ['心动对象', '挚友', '家人', '同事', '合作伙伴'] as const;

function parseLocalDateForDisplay(dateStr: string): Date {
  const parts = dateStr.split('-').map((p) => Number(p));
  const now = new Date();
  if (
    parts.length === 3 &&
    parts.every((n) => Number.isFinite(n)) &&
    parts[0]! > 1970 &&
    parts[1]! >= 1 &&
    parts[1]! <= 12 &&
    parts[2]! >= 1 &&
    parts[2]! <= 31
  ) {
    return new Date(
      parts[0]!,
      parts[1]! - 1,
      parts[2]!,
      now.getHours(),
      now.getMinutes(),
      now.getSeconds()
    );
  }
  return now;
}

export default function PersonalCenterScreen(): React.JSX.Element {
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const { isWide } = useResponsiveLayout();
  const surfaceDepthAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    ensureWebDawnProfileCss();
  }, []);

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const todayDate = useAppStore((s) => s.todayDate);
  const datasetEpoch = useAppStore((s) => s.datasetEpoch);

  // 兴趣偏好与阅读/对话概览数据
  const userInterests = useAppStore((s) => s.userInterests);
  const toggleUserInterest = useAppStore((s) => s.toggleUserInterest);
  const bookShelf = useAppStore((s) => s.bookShelf);
  const readingProgressByBook = useAppStore((s) => s.readingProgressByBook);
  const readingNotes = useAppStore((s) => s.readingNotes);
  const showGrowthWidgets = useAppStore((s) => s.showGrowthWidgets);
  const setShowGrowthWidgets = useAppStore((s) => s.setShowGrowthWidgets);

  // 成长与用心数据（关闭开关仅隐藏 UI，绝不清除数据）
  const todayCheckin = useAppStore((s) => s.todayCheckin);
  const recommendedAction = useAppStore((s) => s.recommendedAction);
  const xpTotals = useAppStore((s) => s.xpTotals);
  const radarScores = useAppStore((s) => s.radarScores);
  const streak = useAppStore((s) => s.streak);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const speakingTrend = useAppStore((s) => s.speakingTrend);
  const weeklyGrowthReport = useAppStore((s) => s.weeklyGrowthReport);
  const upcomingReminders = useAppStore((s) => s.upcomingReminders);
  const careProfiles = useAppStore((s) => s.careProfiles);
  const careNotesByProfile = useAppStore((s) => s.careNotesByProfile);
  const goodThingsError = useAppStore((s) => s.goodThingsError);

  const setTodayMood = useAppStore((s) => s.setTodayMood);
  const completeCheckinSlot = useAppStore((s) => s.completeCheckinSlot);
  const swapDailyMicroAction = useAppStore((s) => s.swapDailyMicroAction);
  const saveGoodThings = useAppStore((s) => s.saveGoodThings);
  const clearGoodThingsError = useAppStore((s) => s.clearGoodThingsError);
  const createCareProfile = useAppStore((s) => s.createCareProfile);
  const selectKnowledge = useAppStore((s) => s.selectKnowledge);
  const showToast = useAppStore((s) => s.showToast);

  // 睡前三件好事草稿态 & 展开更多周报趋势态
  const [gratitudeOpen, setGratitudeOpen] = useState(false);
  const [moreTrendsOpen, setMoreTrendsOpen] = useState(false);
  const [goodDrafts, setGoodDrafts] = useState<[string, string, string]>([
    '',
    '',
    '',
  ]);
  const [localGoodError, setLocalGoodError] = useState<string | null>(null);
  const [goodSavedHint, setGoodSavedHint] = useState<string | null>(null);
  const [savingGood, setSavingGood] = useState(false);
  const lastGoodSyncRef = useRef<{ date: string; key: string } | null>(null);

  // 新建用心人物档案抽屉态
  const [createOpen, setCreateOpen] = useState(false);
  const [nickname, setNickname] = useState('');
  const [relationship, setRelationship] = useState('挚友');
  const [likes, setLikes] = useState('');
  const [dislikesTaboos, setDislikesTaboos] = useState('');
  const [careDetails, setCareDetails] = useState('');
  const [recentEvents, setRecentEvents] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  const savedGoodKey = useMemo(
    () => (todayCheckin?.goodThings ?? []).join('\u0000'),
    [todayCheckin?.goodThings]
  );

  useEffect(() => {
    const currentDateKey = todayCheckin?.date ?? todayDate;
    const prev = lastGoodSyncRef.current;
    if (prev && prev.date === currentDateKey && prev.key === savedGoodKey) {
      return;
    }
    lastGoodSyncRef.current = { date: currentDateKey, key: savedGoodKey };
    const existing = todayCheckin?.goodThings ?? [];
    setGoodDrafts([existing[0] ?? '', existing[1] ?? '', existing[2] ?? '']);
  }, [todayCheckin?.date, todayCheckin?.goodThings, todayDate, savedGoodKey]);

  const referenceDate = useMemo(
    () => parseLocalDateForDisplay(todayDate),
    [todayDate]
  );

  // 阅读概览指标
  const readingOverview = useMemo(() => {
    const totalReadSections = bookShelf.reduce((sum, book) => sum + book.readCardsCount, 0);
    let totalBookmarks = 0;
    for (const prog of Object.values(readingProgressByBook)) {
      totalBookmarks += prog.bookmarkedCardIds?.length ?? 0;
    }
    return {
      totalReadSections,
      notesCount: readingNotes.length,
      bookmarksCount: totalBookmarks,
    };
  }, [bookShelf, readingProgressByBook, readingNotes]);

  const totalXp = useMemo(
    () => DIMENSIONS.reduce((sum, dim) => sum + (xpTotals[dim] ?? 0), 0),
    [xpTotals]
  );

  const masteredCount = useMemo(
    () => knowledgeItems.filter((k) => k.mastery === 'mastered').length,
    [knowledgeItems]
  );

  const reminderByProfile = useMemo(() => {
    const map = new Map<string, { label: string; daysUntil: number }>();
    for (const rem of upcomingReminders) {
      if (!map.has(rem.profileId)) {
        map.set(rem.profileId, { label: rem.label, daysUntil: rem.daysUntil });
      }
    }
    return map;
  }, [upcomingReminders]);

  const weakestCard = useMemo(() => {
    const weakDim = weeklyGrowthReport?.weakestDimension.dimension;
    if (!weakDim || knowledgeItems.length === 0) return null;
    const dimItems = knowledgeItems.filter((k) => k.dimension === weakDim);
    return (
      dimItems.find((k) => k.mastery === 'review') ??
      dimItems.find((k) => k.mastery === 'learning') ??
      dimItems.find((k) => k.mastery === 'new') ??
      dimItems[0] ??
      knowledgeItems[0] ??
      null
    );
  }, [weeklyGrowthReport?.weakestDimension.dimension, knowledgeItems]);

  const energyDone = Boolean(todayCheckin?.tasks.energy.completed);
  const actionDone = Boolean(todayCheckin?.tasks.action.completed);
  const gratitudeDone = Boolean(todayCheckin?.tasks.gratitude.completed);
  const checkinCompletedCount =
    (energyDone ? 1 : 0) + (actionDone ? 1 : 0) + (gratitudeDone ? 1 : 0);

  const actionTitle =
    recommendedAction?.title ??
    todayCheckin?.tasks.action.title ??
    '真诚夸赞对方一个具体细节';
  const actionDim: Dimension =
    recommendedAction?.dimension ??
    todayCheckin?.tasks.action.dimension ??
    'charm';
  const actionDimLabel = DIMENSION_META[actionDim].label;

  const relaxationDeltaValue =
    speakingTrend.relaxationDelta !== null
      ? `${speakingTrend.relaxationDelta >= 0 ? '+' : ''}${speakingTrend.relaxationDelta.toFixed(1)}`
      : undefined;

  const primaryReminder = upcomingReminders[0] ?? null;

  const handleSaveGoodThings = async () => {
    if (savingGood) return;
    setGoodSavedHint(null);
    const validation = validateGoodThingsInput(goodDrafts);
    if (!validation.ok) {
      setLocalGoodError(validation.error);
      await saveGoodThings([...goodDrafts]);
      return;
    }
    setLocalGoodError(null);
    setSavingGood(true);
    try {
      const ok = await saveGoodThings([...goodDrafts]);
      if (ok) {
        clearGoodThingsError();
        setGoodSavedHint('已保存');
      } else {
        setLocalGoodError(
          useAppStore.getState().goodThingsError ?? '保存未完成，草稿已保留'
        );
      }
    } finally {
      setSavingGood(false);
    }
  };

  const handleCreateProfile = async () => {
    const cleanName = nickname.trim();
    const cleanRel = relationship.trim();
    if (!cleanName) {
      showToast('请先填写对方的昵称或代号', 'warning');
      return;
    }
    if (!cleanRel) {
      showToast('请先填写关系标签', 'warning');
      return;
    }

    setCreating(true);
    try {
      const created = await createCareProfile({
        nickname: cleanName,
        relationship: cleanRel,
        likes: likes.trim(),
        dislikesTaboos: dislikesTaboos.trim(),
        careDetails: careDetails.trim(),
        recentEvents: recentEvents.trim(),
      });
      setNickname('');
      setRelationship('挚友');
      setLikes('');
      setDislikesTaboos('');
      setCareDetails('');
      setRecentEvents('');
      setCreateOpen(false);
      router.push(`/care/${created.id}` as Href);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '创建档案失败，请重试',
        'error'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleStrengthenWeakQuiz = () => {
    if (!weakestCard) {
      router.navigate('/(tabs)/knowledge?tab=guides' as Href);
      return;
    }
    selectKnowledge(weakestCard.id);
    router.push({
      pathname: '/quiz',
      params: { kbId: weakestCard.id },
    } as unknown as Href);
  };

  const userInterestSet = useMemo(
    () => new Set(userInterests),
    [userInterests]
  );

  const handleStrengthenWeakVoice = async () => {
    const target = weakestCard ? await prepareSpokenReading(weakestCard.id) :
      {pathname:'/(tabs)', params:{channel:'voice',fresh:String(Date.now())}};
    if (target) router.navigate(target as Href);
  };

  const activeGoodError = localGoodError ?? goodThingsError;

  useEffect(() => {
    if (reduceMotion) {
      surfaceDepthAnim.setValue(createOpen ? 1 : 0);
      return;
    }
    const anim = Animated.timing(surfaceDepthAnim, {
      toValue: createOpen ? 1 : 0,
      duration: 380,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    anim.start();
    return () => anim.stop();
  }, [createOpen, reduceMotion, surfaceDepthAnim]);

  const surfaceDepthScale = surfaceDepthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.955],
  });
  const surfaceDepthY = surfaceDepthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 8],
  });

  const weeklySpeakingMinutes =
    weeklyGrowthReport?.speakingMinutes ?? speakingTrend.totalMinutes ?? 0;

  return (
    <View style={styles.root}>
      {/* 4B 朝霞微光与宣纸细点肌理 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage:
                  'radial-gradient(ellipse 88% 44% at 50% 48%, rgba(255,176,120,0.11) 0%, transparent 68%), radial-gradient(ellipse 94% 50% at 10% 4%, rgba(25,94,71,0.11) 0%, transparent 66%)',
              } as unknown as ViewStyle)
            : null,
        ]}
      />
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: 0.22,
              backgroundImage:
                'radial-gradient(rgba(25,40,34,0.07) 0.55px, transparent 0.55px)',
              backgroundSize: '16px 16px',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <Animated.View
        style={[
          styles.surfaceDepthWrap,
          {
            transform: [
              { scale: surfaceDepthScale },
              { translateY: surfaceDepthY },
            ],
          },
          createOpen && styles.surfaceDepthWrapOpen,
        ]}
      >
        <ScreenShell
          maxWidthVariant="reading"
          safeEdges={isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={styles.shellBg}
          contentContainerStyle={styles.shellContent}
        >
          {/* 顶部唯一标题栏：「我的」+ 右上丝绸设置圆钮 */}
          <View style={[styles.topBar, isWide && styles.topBarWide]}>
            <Text
              {...DAWN_SERIF_WEB_ATTR}
              style={[
                styles.pageTitle,
                isWide && styles.pageTitleWide,
              ]}
              accessibilityRole="header"
            >
              我的
            </Text>

            {!isWide && <Pressable
              onPress={() => router.push('/settings' as Href)}
              accessibilityRole="button"
              accessibilityLabel="打开设置"
              style={({ pressed }) => [
                styles.settingsGearBtn,
                pressed && styles.tactilePressed,
              ]}
            >
              <SettingsIcon size={19} color="#3A433E" />
            </Pressable>}
          </View>

          <ProfileOverview
            minutes={speakingTrend.totalMinutes}
            calls={speakingTrend.sessionCount}
            read={readingOverview.totalReadSections}
            notes={readingOverview.notesCount}
            bookmarks={readingOverview.bookmarksCount}
          />

          <View style={styles.interestCard}>
            <View style={styles.interestHead}>
              <View style={styles.interestHeadCopy}>
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.interestTitle}>
                  想练习哪些话题？
                </Text>
                <Text style={styles.interestSub}>
                  推荐书和场景，保留当前选书。
                </Text>
              </View>
              <Pressable
                onPress={() => router.navigate('/(tabs)/store' as Href)}
                accessibilityRole="button"
                accessibilityLabel="按兴趣去书城挑书"
                style={({ pressed }) => [styles.pickByInterestBtn, pressed && styles.tactilePressed]}
              >
                <Text style={styles.pickByInterestText}>去挑书</Text>
                <ChevronIcon size={13} color={INK_GREEN} />
              </Pressable>
            </View>

            <View style={styles.interestChipsWrap}>
              {USER_INTEREST_OPTIONS.map((opt) => {
                const selected = userInterestSet.has(opt.id);
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => void toggleUserInterest(opt.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${opt.label}，${selected ? '已选择' : '未选择'}`}
                    style={({ pressed }) => [
                      styles.interestChip,
                      selected && styles.interestChipActive,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.interestChipText,
                        selected && styles.interestChipTextActive,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* 4B 可折叠成长舱开关（打卡 · 六维雷达 · 用心档案） */}
          <View style={styles.growthToggleCard}>
            <View style={styles.growthToggleHead}>
              <View style={styles.growthToggleCopy}>
                <Text style={styles.growthToggleMainLabel}>
                  成长与生活
                </Text>
                <Text style={styles.growthToggleSub}>
                  打卡、思维手账、能力雷达和人物档案
                </Text>
              </View>
              <Switch
                value={showGrowthWidgets}
                onValueChange={(next) => void setShowGrowthWidgets(next)}
                accessibilityLabel="展开或收起更多成长工具"
                trackColor={{
                  false: 'rgba(25,40,34,0.16)',
                  true: INK_GREEN,
                }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          {/* 当 showGrowthWidgets === true 时，严格按 4B 顺序呈现 4 块：微行动打卡 → 暖橙思维排雷 → 六维雷达 → 用心档案，其余周报/心情折进底部二级展开 */}
          {showGrowthWidgets ? (
          <View style={styles.growthSectionStack}>
            {/* 1. 今日微行动打卡（4B 统一右侧圆形勾选槽 + +5 XP） */}
            <PaperCard style={styles.checkinCard}>
              <View style={styles.panelHeader}>
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.panelTitle}>
                  今日微行动打卡
                </Text>
                <Badge
                  label={`${checkinCompletedCount} / 3 已完成`}
                  tone={checkinCompletedCount === 3 ? 'sage' : 'warm'}
                />
              </View>

              {/* 槽位 1：阳光精力 */}
              <View style={styles.taskRow}>
                <View style={styles.taskCopy}>
                  <Text
                    style={[
                      styles.taskTitle,
                      energyDone && styles.taskTitleDone,
                    ]}
                    numberOfLines={1}
                  >
                    快走或晒太阳 15 分钟
                  </Text>
                  <Text style={styles.taskMeta}>阳光心态 · +5 XP</Text>
                </View>
                <Pressable
                  onPress={() => {
                    if (!energyDone) void completeCheckinSlot('energy');
                  }}
                  disabled={energyDone}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: energyDone }}
                  accessibilityLabel="完成快走或晒太阳 15 分钟"
                  style={[
                    styles.checkCircle,
                    energyDone && styles.checkCircleDone,
                  ]}
                >
                  {energyDone ? (
                    <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.6} />
                  ) : null}
                </Pressable>
              </View>

              {/* 槽位 2：弱项微行动 */}
              <View style={[styles.taskRow, styles.taskRowBorder]}>
                <View style={styles.taskCopy}>
                  <Text
                    style={[
                      styles.taskTitle,
                      actionDone && styles.taskTitleDone,
                    ]}
                    numberOfLines={1}
                  >
                    {actionTitle}
                  </Text>
                  <View style={styles.taskMetaRow}>
                    <Text style={styles.taskMeta}>
                      {actionDimLabel} · +5 XP
                    </Text>
                    {!actionDone ? (
                      <Pressable
                        onPress={() => void swapDailyMicroAction()}
                        style={styles.swapActionBtn}
                      >
                        <RefreshIcon size={11} color={WARM_ORANGE} />
                        <Text style={styles.swapActionText}>换一条</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
                <Pressable
                  onPress={() => {
                    if (!actionDone) {
                      void completeCheckinSlot(
                        'action',
                        recommendedAction?.id
                      );
                    }
                  }}
                  disabled={actionDone}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: actionDone }}
                  accessibilityLabel={`完成微行动：${actionTitle}`}
                  style={[
                    styles.checkCircle,
                    actionDone && styles.checkCircleDone,
                  ]}
                >
                  {actionDone ? (
                    <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.6} />
                  ) : null}
                </Pressable>
              </View>

              {/* 槽位 3：睡前三件好事 */}
              <Pressable
                onPress={() => setGratitudeOpen((prev) => !prev)}
                accessibilityRole="button"
                accessibilityState={{ expanded: gratitudeOpen }}
                style={[styles.taskRow, styles.taskRowBorder]}
              >
                <View style={styles.taskCopy}>
                  <Text
                    style={[
                      styles.taskTitle,
                      gratitudeDone && styles.taskTitleDone,
                    ]}
                    numberOfLines={1}
                  >
                    睡前三件好事
                  </Text>
                  <Text style={styles.taskMeta}>
                    {gratitudeDone
                      ? '温柔复盘 · 已完成 +5 XP'
                      : '温柔复盘 · +5 XP（轻点记录）'}
                  </Text>
                </View>
                <View
                  style={[
                    styles.checkCircle,
                    gratitudeDone && styles.checkCircleDone,
                  ]}
                >
                  {gratitudeDone ? (
                    <CheckIcon size={12} color="#FFFFFF" strokeWidth={2.6} />
                  ) : null}
                </View>
              </Pressable>

              {gratitudeOpen ? (
                <View style={styles.gratitudeBox}>
                  {[0, 1, 2].map((idx) => (
                    <TextInput
                      key={idx}
                      value={goodDrafts[idx]}
                      onChangeText={(text) => {
                        setGoodDrafts((prev) => {
                          const next: [string, string, string] = [
                            prev[0],
                            prev[1],
                            prev[2],
                          ];
                          next[idx] = text;
                          return next;
                        });
                        if (localGoodError) setLocalGoodError(null);
                        if (goodThingsError) clearGoodThingsError();
                        if (goodSavedHint) setGoodSavedHint(null);
                      }}
                      maxLength={GOOD_THING_MAX_LENGTH + 20}
                      placeholder={`第 ${idx + 1} 件小确幸${idx === 0 ? '' : '（选填）'}`}
                      placeholderTextColor={colors.text.muted}
                      style={styles.gratitudeInput}
                    />
                  ))}
                  <View style={styles.gratitudeActionRow}>
                    <Pressable
                      onPress={() => void handleSaveGoodThings()}
                      disabled={savingGood}
                      style={({ pressed }) => [
                        styles.gratitudeSaveBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.gratitudeSaveText}>
                        {savingGood ? '保存中…' : '保存今日好事'}
                      </Text>
                    </Pressable>
                    {activeGoodError ? (
                      <Text style={styles.gratitudeErrText}>
                        {activeGoodError}
                      </Text>
                    ) : goodSavedHint ? (
                      <Text style={styles.gratitudeOkText}>
                        {goodSavedHint}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ) : null}
            </PaperCard>

            {/* 2. 思维手账（4B 暖橙渐变柔光条 + 暖橙细边框 + 右箭头） */}
            <Pressable
              onPress={() => router.push('/thought' as Href)}
              accessibilityRole="button"
              accessibilityLabel="进入思维手账"
              style={({ pressed }) => [
                styles.thoughtBannerCard,
                Platform.OS === 'web'
                  ? ({
                      backgroundImage:
                        'linear-gradient(135deg, #FFF7EE 0%, #FFFDF9 100%)',
                    } as unknown as ViewStyle)
                  : null,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.thoughtBannerLeft}>
                <View style={styles.thoughtIconWrap}>
                  <SparkIcon size={16} color={WARM_ORANGE} />
                </View>
                <View style={styles.thoughtBannerCopy}>
                  <Text
                    {...DAWN_SERIF_WEB_ATTR}
                    style={styles.thoughtBannerTitle}
                  >
                    思维手账
                  </Text>
                  <Text style={styles.thoughtBannerSub} numberOfLines={1}>
                    写四句话，整理一次沟通
                  </Text>
                </View>
              </View>
              <ChevronIcon size={15} color={WARM_ORANGE} />
            </Pressable>

            {/* 3. 六维能力雷达（4B：上图下三指标） */}
            <RadarChart
              title="六维能力雷达"
              scores={radarScores}
              totalXp={totalXp}
              stats={[
                { value: `${streak.currentStreak} 天`, label: '连胜' },
                {
                  value: `${masteredCount}/${knowledgeItems.length}`,
                  label: '已内化',
                },
                { value: `${weeklySpeakingMinutes} 分`, label: '近 7 天通话' },
              ]}
            />

            {/* 4. 用心人物档案 */}
            <View style={styles.sectionHead}>
              <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>
                用心人物档案
              </Text>
              <GhostButton
                label="新建档案"
                icon={<PlusIcon size={14} color={INK_GREEN} />}
                onPress={() => setCreateOpen(true)}
              />
            </View>

            {careProfiles.length > 0 ? (
              <View
                style={[styles.peopleGrid, isWide && styles.peopleGridWide]}
              >
                {careProfiles.map((profile, idx) => {
                  const isEven = idx % 2 === 1;
                  const notesForProfile = careNotesByProfile[profile.id];
                  const notesCount = Array.isArray(notesForProfile)
                    ? notesForProfile.length
                    : undefined;
                  const nearReminder = reminderByProfile.get(profile.id);
                  const firstDate = profile.importantDates[0];

                  return (
                    <View
                      key={`${datasetEpoch}-${profile.id}`}
                      style={
                        isWide ? styles.peopleCellWide : styles.peopleCellFull
                      }
                    >
                      <PaperCard
                        onPress={() => router.push(`/care/${profile.id}` as Href)}
                        accessibilityLabel={`查看人际档案：${profile.nickname}`}
                        style={styles.profileCard}
                      >
                        <View
                          style={[
                            styles.avatarBox,
                            isEven && styles.avatarBoxSage,
                          ]}
                        >
                          <Text
                            style={[
                              styles.avatarText,
                              isEven && styles.avatarTextSage,
                            ]}
                          >
                            {profile.nickname.slice(0, 1)}
                          </Text>
                        </View>

                        <View style={styles.profileBody}>
                          <View style={styles.profileTopRow}>
                            <Text style={styles.profileName} numberOfLines={1}>
                              {profile.nickname}
                            </Text>
                            <Badge label={profile.relationship} tone="neutral" />
                          </View>

                          <Text style={styles.profileDesc} numberOfLines={2}>
                            {profile.recentEvents ||
                              profile.likes ||
                              profile.careDetails ||
                              '点击补充喜好、忌口或近期大事'}
                          </Text>

                          <View style={styles.profileTags}>
                            {notesCount !== undefined && notesCount > 0 ? (
                              <Badge label={`${notesCount} 条记录`} tone="sage" />
                            ) : (
                              <Badge
                                label={
                                  profile.importantDates.length > 0
                                    ? `${profile.importantDates.length} 个重要日期`
                                    : '用心档案'
                                }
                                tone="sage"
                              />
                            )}
                            {nearReminder ? (
                              <Badge
                                label={
                                  nearReminder.daysUntil === 0
                                    ? `${nearReminder.label} · 今天`
                                    : `${nearReminder.label} · ${nearReminder.daysUntil}天后`
                                }
                                tone="warm"
                              />
                            ) : firstDate ? (
                              <Badge
                                label={
                                  firstDate.kind === 'annual'
                                    ? `${firstDate.label} · ${firstDate.monthDay}`
                                    : `${firstDate.label} · ${firstDate.date}`
                                }
                                tone="warm"
                              />
                            ) : null}
                          </View>
                        </View>
                      </PaperCard>
                    </View>
                  );
                })}
              </View>
            ) : (
              <PaperCard style={styles.emptyCard}>
                <Text style={styles.emptyTitle}>还没有用心人物档案</Text>
                <Text style={styles.emptySub}>
                  记下重要之人的小喜好与忌口，让关心自然落在需要前半步。
                </Text>
                <PrimaryButton
                  label="新建第一份档案"
                  fullWidth={false}
                  style={styles.emptyBtn}
                  onPress={() => setCreateOpen(true)}
                />
              </PaperCard>
            )}

            {/* 5. 二级折叠：心情记录、7 天开口柱状图与每周成长摘要（保留全部功能，不打乱 4B 主节奏） */}
            <Pressable
              onPress={() => setMoreTrendsOpen((prev) => !prev)}
              accessibilityRole="button"
              accessibilityState={{ expanded: moreTrendsOpen }}
              style={({ pressed }) => [
                styles.growthToggleCard,
                { marginBottom: 0 },
                pressed && styles.tactilePressed,
              ]}
            >
              <View style={styles.growthToggleHead}>
                <Text style={styles.growthToggleMainLabel}>
                  心情日历 · 近 7 天通话趋势 · 每周成长摘要
                </Text>
                <Text style={styles.expandToggleText}>
                  {moreTrendsOpen ? '收起' : '展开'}
                </Text>
              </View>
            </Pressable>

            {moreTrendsOpen ? (
              <View style={styles.colStack}>
                <MoodPicker
                  streak={streak.currentStreak}
                  selectedMood={todayCheckin?.mood ?? null}
                  onSelectMood={(mood) => void setTodayMood(mood)}
                  referenceDate={referenceDate}
                />

                <PracticeBars
                  title="近 7 天通话时长"
                  dailyMinutes={speakingTrend.dailyMinutes}
                  totalMinutes={speakingTrend.totalMinutes}
                  avgWordsPerMin={speakingTrend.avgWordsPerMin}
                  avgRelaxationScore={speakingTrend.avgRelaxationScore}
                  thirdMetricValue={relaxationDeltaValue}
                  thirdMetricLabel={
                    relaxationDeltaValue ? '松弛感变化' : '平均松弛度'
                  }
                  actionLabel="去对话"
                  onActionPress={() => router.navigate('/(tabs)' as Href)}
                />

                {weeklyGrowthReport ? (
                  <PaperCard style={styles.weeklyCard}>
                    <View style={styles.panelHeader}>
                      <Text style={styles.panelTitle}>每周成长摘要</Text>
                      <Badge label="近 7 天" tone="warm" />
                    </View>
                    <View style={styles.weeklyStatsRow}>
                      <View style={styles.weeklyStatItem}>
                        <Text style={styles.weeklyStatVal}>
                          {weeklyGrowthReport.practiceCount}
                        </Text>
                        <Text style={styles.weeklyStatLbl}>有效练习(次)</Text>
                      </View>
                      <View style={styles.weeklyStatDivider} />
                      <View style={styles.weeklyStatItem}>
                        <Text style={styles.weeklyStatVal}>
                          {weeklyGrowthReport.speakingMinutes}
                        </Text>
                        <Text style={styles.weeklyStatLbl}>有效开口(分)</Text>
                      </View>
                      <View style={styles.weeklyStatDivider} />
                      <View style={styles.weeklyStatItem}>
                        <Text style={styles.weeklyStatVal}>
                          {weeklyGrowthReport.activeCheckinDays}
                        </Text>
                        <Text style={styles.weeklyStatLbl}>活跃天数</Text>
                      </View>
                    </View>
                    <View style={styles.weeklyActions}>
                      <GhostButton
                        label={`强化薄弱点 · ${weeklyGrowthReport.weakestDimension.label}`}
                        tone="warm"
                        onPress={handleStrengthenWeakQuiz}
                      />
                      <GhostButton
                        label="语音练弱项"
                        tone="sage"
                        icon={<MicIcon size={13} color={INK_GREEN} />}
                        onPress={handleStrengthenWeakVoice}
                      />
                    </View>
                  </PaperCard>
                ) : null}

                {primaryReminder ? (
                  <Pressable
                    onPress={() =>
                      router.push(`/care/${primaryReminder.profileId}` as Href)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`查看提醒：${primaryReminder.nickname}的${primaryReminder.label}`}
                    style={({ pressed }) => [
                      styles.reminderBar,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.reminderLeft}>
                      <View style={styles.reminderIconWrap}>
                        <CalendarIcon size={17} color={WARM_ORANGE} />
                      </View>
                      <View style={styles.reminderCopy}>
                        <Text style={styles.reminderTitle}>
                          <Text style={styles.reminderBold}>
                            {primaryReminder.nickname}的{primaryReminder.label}
                          </Text>
                          {primaryReminder.daysUntil === 0
                            ? ' 就在今天'
                            : ` 还有 ${primaryReminder.daysUntil} 天`}
                        </Text>
                        <Text style={styles.reminderSub}>
                          提前半步准备，自然又不匆忙
                        </Text>
                      </View>
                    </View>
                    <GhostButton
                      label="查看"
                      onPress={() =>
                        router.push(`/care/${primaryReminder.profileId}` as Href)
                      }
                    />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
        </ScreenShell>
      </Animated.View>

      {/* 新建用心人物档案抽屉 */}
      <SheetModal
        visible={createOpen}
        onClose={() => !creating && setCreateOpen(false)}
        title="新建人际细心档案"
        subtitle="只在本机记录。需要 AI 建议时，自行勾选要分享的内容。"
        footer={
          <View style={styles.modalFooterRow}>
            <SecondaryButton
              label="取消"
              fullWidth={false}
              style={styles.modalCancelBtn}
              disabled={creating}
              onPress={() => setCreateOpen(false)}
            />
            <PrimaryButton
              label="创建档案"
              fullWidth={false}
              style={styles.modalConfirmBtn}
              loading={creating}
              onPress={() => void handleCreateProfile()}
            />
          </View>
        }
      >
        <View style={styles.formField}>
          <Text style={styles.formLabel}>昵称或代号 *</Text>
          <TextInput
            accessibilityLabel="昵称或代号"
            maxLength={80}
            value={nickname}
            onChangeText={setNickname}
            placeholder="例如：林微 / 小陈 / 妈妈"
            placeholderTextColor={colors.text.muted}
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>关系标签 *</Text>
          <View style={styles.chipWrap}>
            {RELATION_PRESETS.map((rel) => {
              const active = relationship === rel;
              return (
                <Pressable
                  key={rel}
                  onPress={() => setRelationship(rel)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                  >
                    {rel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            accessibilityLabel="关系标签"
            maxLength={80}
            value={relationship}
            onChangeText={setRelationship}
            placeholder="或自定义关系标签"
            placeholderTextColor={colors.text.muted}
            style={[styles.textInput, styles.mt8]}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>兴趣爱好</Text>
          <TextInput
            accessibilityLabel="兴趣爱好"
            maxLength={1000}
            value={likes}
            onChangeText={setLikes}
            placeholder="例如：喜欢热乌龙茶、安静的独立书店"
            placeholderTextColor={colors.text.muted}
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>忌口与雷区</Text>
          <TextInput
            accessibilityLabel="避开的话题"
            maxLength={1000}
            value={dislikesTaboos}
            onChangeText={setDislikesTaboos}
            placeholder="例如：不吃香菜；不喜欢突然的语音轰炸"
            placeholderTextColor={colors.text.muted}
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>贴心细节</Text>
          <TextInput
            accessibilityLabel="相处细节"
            maxLength={1000}
            value={careDetails}
            onChangeText={setCareDetails}
            placeholder="例如：空调房容易手脚冰凉，喝咖啡偏爱温热少糖"
            placeholderTextColor={colors.text.muted}
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>近期大事</Text>
          <TextInput
            accessibilityLabel="近期大事"
            maxLength={1000}
            value={recentEvents}
            onChangeText={setRecentEvents}
            placeholder="例如：下周有重要提案，最近在赶进度"
            placeholderTextColor={colors.text.muted}
            style={styles.textInput}
          />
        </View>
      </SheetModal>
    </View>
  );
}

const SILK_GLASS_SHADOW: ViewStyle =
  Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(22px)',
        WebkitBackdropFilter: 'blur(22px)',
        boxShadow:
          '0 8px 26px rgba(24,36,30,0.045), 0 1px 2px rgba(24,36,30,0.02)',
      } as unknown as ViewStyle)
    : {
        shadowColor: '#18241E',
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 2,
      };

const SILK_PILL_SHADOW: ViewStyle =
  Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        boxShadow: '0 4px 12px rgba(24,36,30,0.038)',
      } as unknown as ViewStyle)
    : {
        shadowColor: '#18241E',
        shadowOpacity: 0.05,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 1,
      };

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: PAPER_CANVAS,
    position: 'relative',
    overflow: 'hidden',
  },
  surfaceDepthWrap: {
    flex: 1,
    minHeight: 0,
  },
  surfaceDepthWrapOpen: {
    borderRadius: 26,
    overflow: 'hidden',
  },
  shellBg: {
    backgroundColor: 'transparent',
  },
  shellContent: {
    paddingTop: 4,
    paddingBottom: 92,
  },
  pressed: {
    opacity: 0.8,
  },
  tactilePressed: {
    opacity: 0.9,
    transform: [{ scale: 0.96 }],
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 2,
    marginTop: 0,
    marginBottom: 10,
  },
  topBarWide: {
    marginTop: 6,
    marginBottom: 16,
  },
  pageTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 22,
    fontWeight: '700',
    color: DAWN_INK,
    letterSpacing: -0.2,
  },
  pageTitleWide: {
    fontSize: 26,
  },
  settingsGearBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...SILK_PILL_SHADOW,
  },

  interestCard: {
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    backgroundColor: PAPER_SURFACE,
    borderRadius: 22,
    padding: 14,
    marginBottom: 11,
    gap: 10,
    ...SILK_GLASS_SHADOW,
  },
  interestHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  interestHeadCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  interestTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    fontWeight: '700',
    color: DAWN_INK,
  },
  interestSub: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    lineHeight: 16,
  },
  interestChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  interestChip: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderWidth: 0.75,
    borderColor: 'rgba(25,74,59,0.10)',
  },
  interestChipActive: {
    backgroundColor: INK_GREEN,
    borderColor: INK_GREEN,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 3px 10px rgba(25,94,71,0.20)' } as unknown as ViewStyle)
      : {}),
  },
  interestChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: '#4A544F',
  },
  interestChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  pickByInterestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    gap: 3,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT,
  },
  pickByInterestText: { fontSize: 13, fontWeight: '600', color: INK_GREEN },

  // 成长工具开关卡片
  growthToggleCard: {
    backgroundColor: PAPER_SURFACE,
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 12,
    ...SILK_GLASS_SHADOW,
  },
  growthToggleHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  growthToggleCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  growthToggleMainLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: DAWN_INK,
  },
  growthToggleSub: {
    fontSize: 10.5,
    color: DAWN_SUBTLE,
    lineHeight: 15.5,
  },

  // 成长工具区
  growthSectionStack: {
    gap: 12,
    paddingBottom: 16,
  },
  colStack: {
    gap: 10,
  },
  thoughtBannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#FFF9F2',
    borderWidth: 0.75,
    borderColor: 'rgba(238,120,66,0.22)',
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  thoughtBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  thoughtIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FFF0E2',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  thoughtBannerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  thoughtBannerTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  thoughtBannerSub: {
    fontSize: 11,
    color: DAWN_SUBTLE,
    lineHeight: 16,
  },

  // 每日微行动打卡卡
  checkinCard: {
    backgroundColor: PAPER_SURFACE,
    borderColor: CARD_BORDER,
    borderRadius: 20,
    gap: 4,
    ...SILK_GLASS_SHADOW,
  },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 6,
  },
  panelTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    fontWeight: '700',
    color: DAWN_INK,
  },
  taskRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 9,
  },
  taskRowBorder: {
    borderTopWidth: 0.75,
    borderTopColor: 'rgba(25,40,34,0.055)',
  },
  taskCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  taskTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: DAWN_INK,
  },
  taskTitleDone: {
    textDecorationLine: 'line-through',
    color: '#8A928E',
  },
  taskMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  taskMeta: {
    fontSize: 11,
    color: DAWN_SUBTLE,
  },
  swapActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  swapActionText: {
    fontSize: 11,
    fontWeight: '600',
    color: WARM_ORANGE,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: 'rgba(25,74,59,0.28)',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleDone: {
    backgroundColor: INK_GREEN,
    borderColor: INK_GREEN,
  },
  expandToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  gratitudeBox: {
    marginTop: 6,
    gap: 7,
    backgroundColor: 'rgba(25,40,34,0.03)',
    borderRadius: 14,
    padding: 10,
  },
  gratitudeInput: {
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
    color: DAWN_INK,
  },
  gratitudeActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  gratitudeSaveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN,
  },
  gratitudeSaveText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  gratitudeErrText: {
    fontSize: 11.5,
    color: colors.status.danger,
  },
  gratitudeOkText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: INK_GREEN,
  },

  // 每周成长摘要
  weeklyCard: {
    backgroundColor: PAPER_SURFACE,
    borderColor: CARD_BORDER,
    borderRadius: 20,
    gap: 10,
    ...SILK_GLASS_SHADOW,
  },
  weeklyStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(25,40,34,0.03)',
    borderRadius: 14,
    paddingVertical: 9,
  },
  weeklyStatItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  weeklyStatDivider: {
    width: 1,
    height: 24,
    backgroundColor: CARD_BORDER,
  },
  weeklyStatVal: {
    fontFamily: DAWN_SERIF,
    fontSize: 17,
    fontWeight: '700',
    color: DAWN_INK,
  },
  weeklyStatLbl: {
    fontSize: 10.5,
    color: DAWN_SUBTLE,
  },
  weeklyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },

  // 提醒条与用心人物档案
  reminderBar: {
    backgroundColor: WARM_ORANGE_SOFT,
    borderWidth: 0.75,
    borderColor: 'rgba(238, 120, 66, 0.24)',
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  reminderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  reminderIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  reminderCopy: {
    flex: 1,
    minWidth: 0,
  },
  reminderTitle: {
    fontSize: 12.5,
    color: DAWN_INK,
    lineHeight: 18,
  },
  reminderBold: {
    fontWeight: '700',
  },
  reminderSub: {
    fontSize: 11,
    color: DAWN_MUTED,
    marginTop: 1,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    fontWeight: '700',
    color: DAWN_INK,
  },
  peopleGrid: {
    gap: 10,
  },
  peopleGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  peopleCellFull: {
    width: '100%',
  },
  peopleCellWide: {
    width: '48.8%',
  },
  profileCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    backgroundColor: PAPER_SURFACE,
    borderColor: CARD_BORDER,
    borderRadius: 18,
    ...SILK_GLASS_SHADOW,
  },
  avatarBox: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: WARM_ORANGE_SOFT,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarBoxSage: {
    backgroundColor: INK_GREEN_SOFT,
  },
  avatarText: {
    fontFamily: DAWN_SERIF,
    fontSize: 16,
    fontWeight: '700',
    color: WARM_ORANGE,
  },
  avatarTextSage: {
    color: INK_GREEN,
  },
  profileBody: {
    flex: 1,
    minWidth: 0,
  },
  profileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 3,
  },
  profileName: {
    fontFamily: DAWN_SERIF,
    fontSize: 14.5,
    fontWeight: '700',
    color: DAWN_INK,
    flexShrink: 1,
  },
  profileDesc: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 18,
  },
  profileTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 7,
  },
  emptyCard: {
    alignItems: 'center',
    backgroundColor: PAPER_SURFACE,
    borderColor: CARD_BORDER,
    borderRadius: 20,
    paddingVertical: 24,
    gap: 6,
    ...SILK_GLASS_SHADOW,
  },
  emptyTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    fontWeight: '700',
    color: DAWN_INK,
  },
  emptySub: {
    fontSize: 12,
    color: DAWN_MUTED,
    textAlign: 'center',
  },
  emptyBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
  },

  // 弹窗表单
  formField: {
    marginBottom: 12,
  },
  formLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: DAWN_MUTED,
    marginBottom: 5,
  },
  textInput: {
    borderWidth: 0.75,
    borderColor: 'rgba(25,74,59,0.12)',
    backgroundColor: PAPER_SURFACE_SOLID,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    color: DAWN_INK,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none' } as unknown as TextStyle)
      : {}),
  },
  mt8: {
    marginTop: 8,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 5.5,
    borderRadius: radius.pill,
    backgroundColor: '#FFFFFF',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
  },
  chipActive: {
    backgroundColor: INK_GREEN,
    borderColor: INK_GREEN,
  },
  chipText: {
    fontSize: 12,
    color: DAWN_MUTED,
    fontWeight: '500',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  modalFooterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modalCancelBtn: {
    flex: 1,
  },
  modalConfirmBtn: {
    flex: 1.4,
  },
});
