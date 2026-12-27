import { ProfileOverview } from '../../src/components/ProfileOverview';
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
  useWindowDimensions,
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
  DownloadIcon,
  ExternalLinkIcon,
  GhostButton,
  GitHubIcon,
  MicIcon,
  MoodPicker,
  MoonStarsIcon,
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
  SunIcon,
  useReduceMotion,
  useResponsiveLayout,
  useTabContentInset,
} from '../../src/components';
import {
  DIMENSIONS,
  DIMENSION_META,
  isCustomCheckinTaskDueOnDate,
  type CustomCheckinSchedule,
  type CustomCheckinTask,
  type Dimension,
} from '../../src/domain';
import { appVersion } from '../../src/components/ContentReport';
import {
  APP_AUTHOR,
  GITHUB_REPO_URL,
  openExternalGitHubUrl,
} from '../../src/platform/appUpdater';
import {
  CUSTOM_CHECKIN_TITLE_MAX_LENGTH,
  GOOD_THING_MAX_LENGTH,
  MAX_CUSTOM_CHECKIN_TASKS,
  USER_INTEREST_OPTIONS,
  useAppStore,
  validateGoodThingsInput,
} from '../../src/state/useAppStore';
import { colors, pageGlow, radius, resolveTouchHitSlop, typography, type AppSurfacePalette } from '../../src/theme/tokens';
import { AppearanceButton } from '../../src/components/AppearanceButton';
import { tint } from '../../src/theme/presets';
import { useAppTheme } from '../../src/components/useAppTheme';
import { DownloadShortcut } from '../../src/components/downloads/DownloadShortcut';
import { SwitchControl } from '../../src/components/SwitchIndicator';
import { useIndicatorTrack, useSlidingIndicator } from '../../src/components/useSlidingIndicator';

// 4B 晴窗个人馆（Personal Atelier）字体与兼容引用
const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;

const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

const DAWN_CARE_CSS_ID = 'lumitalk-dawn-care-plan-a-css';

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
  if (!doc.getElementById(DAWN_CARE_CSS_ID)) {
    const careStyle = doc.createElement('style');
    careStyle.id = DAWN_CARE_CSS_ID;
    careStyle.textContent = `
@keyframes ltCareStagger {
  0% { opacity: 0; transform: translate3d(0, 12px, 0) scale(0.978); }
  68% { opacity: 1; transform: translate3d(0, -1px, 0) scale(1.003); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltCareSheen {
  0% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  16% { opacity: 0.45; }
  38% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
@keyframes ltCareSunFloat {
  0%, 100% { transform: translateY(0) scale(1); }
  50% { transform: translateY(-2px) scale(1.03); }
}
@keyframes ltCareTabSwap {
  0% { opacity: 0; transform: translate3d(0, 8px, 0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltCareCheckPop {
  0% { transform: scale(0.74); }
  55% { transform: scale(1.24); }
  82% { transform: scale(0.94); }
  100% { transform: scale(1); }
}
@keyframes ltCareThemeSpin {
  0% { transform: rotate(-28deg) scale(0.84); }
  62% { transform: rotate(10deg) scale(1.08); }
  100% { transform: rotate(0deg) scale(1); }
}
[data-care-stagger="1"] {
  animation: ltCareStagger 0.36s cubic-bezier(0.22, 1.15, 0.36, 1) both;
}
[data-care-hero="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1.2, 0.36, 1), box-shadow 0.24s ease;
}
[data-care-hero="1"]:hover {
  transform: translateY(-2px);
}
[data-care-sheen="1"] {
  animation: ltCareSheen 6.8s ease-in-out infinite;
}
[data-care-sun="1"] {
  animation: ltCareSunFloat 3.6s ease-in-out infinite;
}
[data-care-cta="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.16s ease, box-shadow 0.2s ease;
}
[data-care-cta="1"]:hover {
  transform: translateY(-1px) scale(1.02);
  filter: brightness(1.05);
}
[data-care-cta="1"]:active {
  transform: scale(0.95);
}
[data-care-stat="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.18s ease;
}
[data-care-stat="1"]:hover {
  transform: translateY(-1px);
}
[data-care-quick="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.3, 0.36, 1);
}
[data-care-quick="1"]:hover [data-care-quick-icon="1"] {
  transform: translateY(-2.5px) scale(1.08);
}
[data-care-quick-icon="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-care-theme-btn="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.35, 0.36, 1), border-color 0.18s ease;
}
[data-care-theme-btn="1"]:hover {
  transform: translateY(-1px) scale(1.05);
}
[data-care-theme-spin="1"] {
  animation: ltCareThemeSpin 0.34s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-care-gear="1"] {
  transition: transform 0.26s cubic-bezier(0.22, 1.25, 0.36, 1);
}
[data-care-gear="1"]:hover {
  transform: rotate(32deg) scale(1.04);
}
[data-care-pane="1"] {
  animation: ltCareTabSwap 0.26s cubic-bezier(0.22, 1.15, 0.36, 1) both;
}
[data-care-task="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.25, 0.36, 1), background-color 0.18s ease;
}
[data-care-task="1"]:hover {
  transform: translateX(2px);
}
[data-care-check="done"] {
  animation: ltCareCheckPop 0.30s cubic-bezier(0.22, 1.4, 0.36, 1);
}
[data-care-row-btn="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.25, 0.36, 1), box-shadow 0.2s ease, border-color 0.2s ease;
}
[data-care-row-btn="1"]:hover {
  transform: translateY(-1.5px);
}
[data-care-row-btn="1"]:hover [data-care-arrow="1"] {
  transform: translateX(3px);
}
[data-care-arrow="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-care-chip="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease, border-color 0.18s ease;
}
[data-care-chip="1"]:hover {
  transform: translateY(-1px);
}
[data-care-chip="1"]:active {
  transform: scale(0.95);
}
@media (prefers-reduced-motion: reduce) {
  [data-care-stagger="1"],
  [data-care-sheen="1"],
  [data-care-sun="1"],
  [data-care-theme-spin="1"],
  [data-care-pane="1"],
  [data-care-check="done"] {
    animation: none !important;
  }
  [data-care-hero="1"],
  [data-care-cta="1"],
  [data-care-stat="1"],
  [data-care-quick="1"],
  [data-care-quick-icon="1"],
  [data-care-theme-btn="1"],
  [data-care-gear="1"],
  [data-care-task="1"],
  [data-care-row-btn="1"],
  [data-care-arrow="1"],
  [data-care-chip="1"] {
    transition: none !important;
  }
}
`;
    doc.head.appendChild(careStyle);
  }
}

const RELATION_PRESETS = ['心动对象', '挚友', '家人', '同事', '合作伙伴'] as const;

const CUSTOM_CHECKIN_SCHEDULE_OPTIONS: readonly {
  key: CustomCheckinSchedule;
  label: string;
  shortLabel: string;
}[] = [
  { key: 'daily', label: '每天', shortLabel: '每天' },
  { key: 'weekdays', label: '工作日（周一至五）', shortLabel: '工作日' },
  { key: 'once', label: '仅今天', shortLabel: '仅今天' },
];

const CUSTOM_CHECKIN_SUGGESTIONS: readonly {
  title: string;
  dimension: Dimension;
}[] = [
  { title: '大声朗读 5 分钟', dimension: 'expression' },
  { title: '读完一节并口头复述', dimension: 'cognition' },
  { title: '汇报前先列 3 点提纲', dimension: 'expression' },
  { title: '给重要的人发一句问候', dimension: 'care' },
];

function getCustomScheduleLabel(task: CustomCheckinTask): string {
  if (task.schedule === 'daily') return '每天';
  if (task.schedule === 'weekdays') return '工作日';
  return task.targetDate ? `仅 ${task.targetDate}` : '仅今天';
}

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
  const { isWide, width } = useResponsiveLayout();
  const { fontScale } = useWindowDimensions();
  const tabInset = useTabContentInset(isWide);
  const { theme: uiTheme, isDark: isObsidianTheme, palette: activePalette, setTheme: setUiTheme, toggleTheme } = useAppTheme();
  const styles = useMemo(() => createStyles(activePalette, isObsidianTheme), [activePalette, isObsidianTheme]);
  const swapActionColor = isObsidianTheme ? activePalette.warm : '#B54A18';

  // 方案 A · 成长分段舱动效态
  type GrowthTabKey = 'checkin' | 'radar' | 'people';
  const [growthTab, setGrowthTab] = useState<GrowthTabKey>('checkin');
  const growthBodyAnim = useRef(new Animated.Value(1)).current;
  const [themeSpinTick, setThemeSpinTick] = useState(0);

  const growthTabIndex = growthTab === 'checkin' ? 0 : growthTab === 'radar' ? 1 : 2;
  const { slotWidth: growthSegItemWidth, trackProps: growthTrackProps } = useIndicatorTrack(3, 4);
  const growthSegTranslateX = useSlidingIndicator(growthTabIndex, growthSegItemWidth, reduceMotion);

  useEffect(() => {
    if (reduceMotion) {
      growthBodyAnim.setValue(1);
      return;
    }
    growthBodyAnim.setValue(0);
    const reveal = Animated.timing(growthBodyAnim, {
      toValue: 1,
      duration: 230,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    reveal.start();
    return () => reveal.stop();
  }, [growthTabIndex, reduceMotion, growthBodyAnim]);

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
  const uncompleteCheckinSlot = useAppStore((s) => s.uncompleteCheckinSlot);
  const customCheckinTasks = useAppStore((s) => s.customCheckinTasks);
  const addCustomCheckinTask = useAppStore((s) => s.addCustomCheckinTask);
  const updateCustomCheckinTask = useAppStore((s) => s.updateCustomCheckinTask);
  const deleteCustomCheckinTask = useAppStore((s) => s.deleteCustomCheckinTask);
  const toggleCustomCheckinTask = useAppStore((s) => s.toggleCustomCheckinTask);
  const swapDailyMicroAction = useAppStore((s) => s.swapDailyMicroAction);
  const saveGoodThings = useAppStore((s) => s.saveGoodThings);
  const clearGoodThingsError = useAppStore((s) => s.clearGoodThingsError);
  const createCareProfile = useAppStore((s) => s.createCareProfile);
  const selectKnowledge = useAppStore((s) => s.selectKnowledge);
  const showToast = useAppStore((s) => s.showToast);
  const appRuntimeVersion = useAppStore((s) => s.appRuntimeVersion);
  const updateCheckStatus = useAppStore((s) => s.updateCheckStatus);
  const updateRelease = useAppStore((s) => s.updateRelease);
  const checkForAppUpdate = useAppStore((s) => s.checkForAppUpdate);
  const openUpdatePrompt = useAppStore((s) => s.openUpdatePrompt);
  const hasNewAppUpdate =
    updateCheckStatus === 'available' && updateRelease !== null;
  const isCheckingAppUpdate = updateCheckStatus === 'checking';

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

  // 自定义打卡抽屉态（新建 / 编辑 / 全部管理）
  const [customEditorOpen, setCustomEditorOpen] = useState(false);
  const [customManagerOpen, setCustomManagerOpen] = useState(false);
  const [editingCustomTaskId, setEditingCustomTaskId] = useState<string | null>(null);
  const [customTitleDraft, setCustomTitleDraft] = useState('');
  const [customDimDraft, setCustomDimDraft] = useState<Dimension>('expression');
  const [customScheduleDraft, setCustomScheduleDraft] =
    useState<CustomCheckinSchedule>('daily');
  const [savingCustomTask, setSavingCustomTask] = useState(false);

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
  const customCompletions = todayCheckin?.tasks.customCompletions;
  const dueCustomTasks = useMemo(
    () =>
      customCheckinTasks.filter((task) => {
        try {
          return isCustomCheckinTaskDueOnDate(task, todayDate);
        } catch {
          return task.schedule === 'daily';
        }
      }),
    [customCheckinTasks, todayDate]
  );
  const customDueCompletedCount = dueCustomTasks.filter((task) =>
    Boolean(customCompletions?.[task.id]?.completed)
  ).length;
  const restCustomCount = Math.max(0, customCheckinTasks.length - dueCustomTasks.length);
  const checkinTotalCount = 3 + dueCustomTasks.length;
  const checkinCompletedCount =
    (energyDone ? 1 : 0) +
    (actionDone ? 1 : 0) +
    (gratitudeDone ? 1 : 0) +
    customDueCompletedCount;

  const openNewCustomCheckinEditor = () => {
    setEditingCustomTaskId(null);
    setCustomTitleDraft('');
    setCustomDimDraft('expression');
    setCustomScheduleDraft('daily');
    setCustomEditorOpen(true);
  };

  const openEditCustomCheckinEditor = (task: CustomCheckinTask) => {
    setEditingCustomTaskId(task.id);
    setCustomTitleDraft(task.title);
    setCustomDimDraft(task.dimension);
    setCustomScheduleDraft(task.schedule);
    setCustomEditorOpen(true);
  };

  const handleSaveCustomCheckinTask = async () => {
    if (savingCustomTask) return;
    setSavingCustomTask(true);
    try {
      const saved = editingCustomTaskId
        ? await updateCustomCheckinTask(editingCustomTaskId, {
            title: customTitleDraft,
            dimension: customDimDraft,
            schedule: customScheduleDraft,
          })
        : await addCustomCheckinTask({
            title: customTitleDraft,
            dimension: customDimDraft,
            schedule: customScheduleDraft,
          });
      if (saved) {
        setCustomEditorOpen(false);
        setEditingCustomTaskId(null);
      }
    } finally {
      setSavingCustomTask(false);
    }
  };

  const handleDeleteCustomCheckinTask = async (id: string) => {
    if (savingCustomTask) return;
    setSavingCustomTask(true);
    try {
      const deleted = await deleteCustomCheckinTask(id);
      if (deleted && editingCustomTaskId === id) {
        setCustomEditorOpen(false);
        setEditingCustomTaskId(null);
      }
    } finally {
      setSavingCustomTask(false);
    }
  };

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

  const weeklySpeakingMinutes =
    weeklyGrowthReport?.speakingMinutes ?? speakingTrend.totalMinutes ?? 0;

  return (
    <View style={[styles.root, { backgroundColor: activePalette.canvas }]}>
      {/* 4B 朝霞微光 / 暗夜琉璃氛围层 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: activePalette.preset !== 'classic' ? pageGlow(activePalette) : isObsidianTheme
                  ? 'radial-gradient(ellipse 84% 42% at 50% 8%, rgba(76,224,168,0.14) 0%, transparent 66%), radial-gradient(ellipse 74% 46% at 88% 72%, rgba(90,152,255,0.10) 0%, transparent 68%)'
                  : 'radial-gradient(ellipse 88% 44% at 50% 48%, rgba(255,176,120,0.11) 0%, transparent 68%), radial-gradient(ellipse 94% 50% at 10% 4%, rgba(25,94,71,0.11) 0%, transparent 66%)',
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

      <View style={styles.surfaceDepthWrap}>
        <ScreenShell
          maxWidthVariant="reading"
          safeEdges={isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={styles.shellBg}
          contentContainerStyle={[styles.shellContent, { paddingBottom: tabInset }]}
        >
          {/* 顶部栏：「我的」+ 连胜微标 + 快捷日夜切与设置圆钮 */}
          <View style={[styles.topBar, isWide && styles.topBarWide]}>
            <View style={styles.topTitleRow}>
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                style={[styles.pageTitle, isWide && styles.pageTitleWide]}
                accessibilityRole="header"
              >
                我的
              </Text>
              {streak.currentStreak > 0 ? (
                <View style={styles.streakPill}>
                  <Text style={styles.streakPillText}>连胜 {streak.currentStreak} 天</Text>
                </View>
              ) : null}
            </View>

            {!isWide ? (
              <View style={styles.topActionRow}>
                {(width >= 418 || !streak.currentStreak) && <AppearanceButton compact />}
                <Pressable
                  testID="care-top-theme-toggle"
                  onPress={() => {
                    setThemeSpinTick((n) => n + 1);
                    void toggleTheme();
                  }}
                  hitSlop={resolveTouchHitSlop(38)}
                  accessibilityRole="button"
                  accessibilityLabel={isObsidianTheme ? '切换到浅色模式' : '切换到深色模式'}
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { careThemeBtn: '1' } } as Record<string, unknown>)
                    : {})}
                  style={({ pressed }) => [
                    styles.topCircleBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <View
                    key={`theme-spin-${themeSpinTick}`}
                    {...(Platform.OS === 'web' && themeSpinTick > 0 && !reduceMotion
                      ? ({ dataSet: { careThemeSpin: '1' } } as Record<string, unknown>)
                      : {})}
                  >
                    {isObsidianTheme ? (
                      <SunIcon size={17} color={activePalette.warm} />
                    ) : (
                      <MoonStarsIcon size={17} color={activePalette.pine} />
                    )}
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => router.push('/settings' as Href)}
                  hitSlop={resolveTouchHitSlop(38)}
                  accessibilityRole="button"
                  accessibilityLabel={hasNewAppUpdate ? '打开设置，有新版本可更新' : '打开设置'}
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { careGear: '1' } } as Record<string, unknown>)
                    : {})}
                  style={({ pressed }) => [
                    styles.topCircleBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <SettingsIcon size={18} color={activePalette.ink} />
                  {hasNewAppUpdate ? <View style={styles.settingsUpdateDot} /> : null}
                </Pressable>
              </View>
            ) : null}
          </View>

          <ProfileOverview
            minutes={speakingTrend.totalMinutes}
            calls={speakingTrend.sessionCount}
            read={readingOverview.totalReadSections}
            notes={readingOverview.notesCount}
            bookmarks={readingOverview.bookmarksCount}
          />

          {/* 方案 A · 成长分段舱（横向 3 段弹簧滑块，一屏收拢打卡 / 雷达手账 / 人物档案，绝不无限拉长） */}
          {showGrowthWidgets ? (
            <View
              testID="care-growth-capsule"
              style={[
                styles.growthCapsuleCard,
                Platform.OS === 'web' && !reduceMotion
                  ? ({ animationDelay: '105ms' } as unknown as ViewStyle)
                  : undefined,
              ]}
              {...(Platform.OS === 'web' && !reduceMotion
                ? ({ dataSet: { careStagger: '1' } } as Record<string, unknown>)
                : {})}
            >
              <View
                style={styles.growthSegTrack}
                accessibilityRole="tablist"
                {...growthTrackProps}
              >
                {growthSegItemWidth > 0 ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.growthSegThumb,
                      {
                        width: growthSegItemWidth,
                        transform: [{ translateX: growthSegTranslateX }],
                      },
                    ]}
                  />
                ) : null}

                {(
                  [
                    ['checkin', `微行动 ${checkinCompletedCount}/${checkinTotalCount}`],
                    ['radar', '雷达与手账'],
                    ['people', careProfiles.length > 0 ? `人物档案 ${careProfiles.length}` : '人物档案'],
                  ] as const
                ).map(([key, label]) => {
                  const active = growthTab === key;
                  const splitCount = growthSegItemWidth > 0 && growthSegItemWidth < 76 * fontScale + 8;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setGrowthTab(key)}
                      accessibilityRole="tab"
                      aria-selected={active}
                      accessibilityLabel={label}
                      hitSlop={resolveTouchHitSlop(36)}
                      style={styles.growthSegBtn}
                    >
                      <Text
                        numberOfLines={2}
                        adjustsFontSizeToFit
                        style={[
                          styles.growthSegLabel,
                          active && styles.growthSegLabelActive,
                        ]}
                      >
                        {splitCount ? (key === 'radar' ? '雷达手账' : label.replace(' ', '\n')) : label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Animated.View
                key={`care-pane-${growthTab}`}
                style={[
                  styles.growthPaneBody,
                  Platform.OS !== 'web' && !reduceMotion
                    ? {
                        opacity: growthBodyAnim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.35, 1],
                        }),
                        transform: [
                          {
                            translateY: growthBodyAnim.interpolate({
                              inputRange: [0, 1],
                              outputRange: [8, 0],
                            }),
                          },
                        ],
                      }
                    : undefined,
                ]}
                {...(Platform.OS === 'web' && !reduceMotion
                  ? ({ dataSet: { carePane: '1' } } as Record<string, unknown>)
                  : {})}
              >
                {growthTab === 'checkin' ? (
                  <View style={styles.checkinListWrap}>
                    {/* 槽位 1：阳光精力 */}
                    <Pressable
                      onPress={() => {
                        if (energyDone) {
                          void uncompleteCheckinSlot('energy');
                        } else {
                          void completeCheckinSlot('energy');
                        }
                      }}
                      accessibilityRole="checkbox"
                      aria-checked={energyDone}
                      accessibilityLabel={
                        energyDone
                          ? '撤销快走或晒太阳 15 分钟打卡'
                          : '完成快走或晒太阳 15 分钟'
                      }
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { careTask: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.capsuleTaskRow,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.taskCopy}>
                        <Text
                          style={[styles.taskTitle, energyDone && styles.taskTitleDone]}
                          numberOfLines={1}
                        >
                          快走或晒太阳 15 分钟
                        </Text>
                        <Text style={styles.taskMeta}>
                          {energyDone ? '阳光心态 · 已完成（点按撤销）' : '阳光心态 · +5 XP'}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.checkCircle,
                          energyDone && styles.checkCircleDone,
                        ]}
                        {...(Platform.OS === 'web' && energyDone && !reduceMotion
                          ? ({ dataSet: { careCheck: 'done' } } as Record<string, unknown>)
                          : {})}
                      >
                        {energyDone ? (
                          <CheckIcon
                            size={12}
                            color={isObsidianTheme ? '#081C14' : '#FFFFFF'}
                            strokeWidth={2.7}
                          />
                        ) : null}
                      </View>
                    </Pressable>

                    {/* 槽位 2：弱项微行动 */}
                    <View
                      style={styles.capsuleTaskRow}
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { careTask: '1' } } as Record<string, unknown>)
                        : {})}
                    >
                      <View style={styles.taskCopy}>
                        <Pressable
                          onPress={() => {
                            if (actionDone) {
                              void uncompleteCheckinSlot('action');
                            } else {
                              void completeCheckinSlot('action', recommendedAction?.id);
                            }
                          }}
                          style={({ pressed }) => [pressed && styles.pressed]}
                        >
                          <Text
                            style={[styles.taskTitle, actionDone && styles.taskTitleDone]}
                            textBreakStrategy="balanced"
                          >
                            {actionTitle}
                          </Text>
                        </Pressable>
                        <View style={styles.taskMetaRow}>
                          <Text style={styles.taskMeta}>
                            {actionDone
                              ? `${actionDimLabel} · 已完成（点按撤销）`
                              : `${actionDimLabel} · +5 XP`}
                          </Text>
                          {!actionDone ? (
                            <Pressable
                              onPress={() => void swapDailyMicroAction()}
                              hitSlop={resolveTouchHitSlop(28)}
                              style={styles.swapActionBtn}
                            >
                              <RefreshIcon size={11.5} color={swapActionColor} />
                              <Text style={[styles.swapActionText, { color: swapActionColor }]}>
                                换一条
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                      <Pressable
                        hitSlop={10}
                        onPress={() => {
                          if (actionDone) {
                            void uncompleteCheckinSlot('action');
                          } else {
                            void completeCheckinSlot('action', recommendedAction?.id);
                          }
                        }}
                        accessibilityRole="checkbox"
                        aria-checked={actionDone}
                        accessibilityLabel={
                          actionDone
                            ? `撤销微行动：${actionTitle}`
                            : `完成微行动：${actionTitle}`
                        }
                        style={[
                          styles.checkCircle,
                          actionDone && styles.checkCircleDone,
                        ]}
                        {...(Platform.OS === 'web' && actionDone && !reduceMotion
                          ? ({ dataSet: { careCheck: 'done' } } as Record<string, unknown>)
                          : {})}
                      >
                        {actionDone ? (
                          <CheckIcon
                            size={12}
                            color={isObsidianTheme ? '#081C14' : '#FFFFFF'}
                            strokeWidth={2.7}
                          />
                        ) : null}
                      </Pressable>
                    </View>

                    {/* 槽位 3：睡前三件好事 */}
                    <Pressable
                      onPress={() => setGratitudeOpen((prev) => !prev)}
                      accessibilityRole="button"
                      aria-expanded={gratitudeOpen}
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { careTask: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.capsuleTaskRow,
                        pressed && styles.pressed,
                      ]}
                    >
                      <View style={styles.taskCopy}>
                        <Text
                          style={[styles.taskTitle, gratitudeDone && styles.taskTitleDone]}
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
                        {...(Platform.OS === 'web' && gratitudeDone && !reduceMotion
                          ? ({ dataSet: { careCheck: 'done' } } as Record<string, unknown>)
                          : {})}
                      >
                        {gratitudeDone ? (
                          <CheckIcon
                            size={12}
                            color={isObsidianTheme ? '#081C14' : '#FFFFFF'}
                            strokeWidth={2.7}
                          />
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
                            placeholderTextColor={activePalette.subtle}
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
                            <Text style={styles.gratitudeErrText}>{activeGoodError}</Text>
                          ) : goodSavedHint ? (
                            <Text style={styles.gratitudeOkText}>{goodSavedHint}</Text>
                          ) : null}
                        </View>
                      </View>
                    ) : null}

                    {/* 用户自定义打卡项（今日生效） */}
                    {dueCustomTasks.map((task) => {
                      const done = Boolean(customCompletions?.[task.id]?.completed);
                      const dimLabel = DIMENSION_META[task.dimension].label;
                      const scheduleLabel = getCustomScheduleLabel(task);
                      return (
                        <View
                          key={task.id}
                          style={styles.capsuleTaskRow}
                          {...(Platform.OS === 'web'
                            ? ({ dataSet: { careTask: '1' } } as Record<string, unknown>)
                            : {})}
                        >
                          <View style={styles.taskCopy}>
                            <Pressable
                              onPress={() => void toggleCustomCheckinTask(task.id)}
                              style={({ pressed }) => [pressed && styles.pressed]}
                            >
                              <Text
                                style={[styles.taskTitle, done && styles.taskTitleDone]}
                              >
                                {task.title}
                              </Text>
                            </Pressable>
                            <View style={styles.taskMetaRow}>
                              <Text style={styles.taskMeta}>
                                {done
                                  ? `${dimLabel} · ${scheduleLabel} · 已完成`
                                  : `${dimLabel} · +5 XP · ${scheduleLabel}`}
                              </Text>
                              <Pressable
                                onPress={() => openEditCustomCheckinEditor(task)}
                                accessibilityRole="button"
                                accessibilityLabel={`编辑自定义打卡：${task.title}`}
                                style={({ pressed }) => [
                                  styles.customEditLink,
                                  pressed && styles.pressed,
                                ]}
                              >
                                <Text style={styles.customEditLinkText}>编辑</Text>
                              </Pressable>
                            </View>
                          </View>
                          <Pressable
                            hitSlop={10}
                            onPress={() => void toggleCustomCheckinTask(task.id)}
                            accessibilityRole="checkbox"
                            aria-checked={done}
                            accessibilityLabel={
                              done
                                ? `撤销自定义打卡：${task.title}`
                                : `完成自定义打卡：${task.title}`
                            }
                            style={[
                              styles.checkCircle,
                              done && styles.checkCircleDone,
                            ]}
                            {...(Platform.OS === 'web' && done && !reduceMotion
                              ? ({ dataSet: { careCheck: 'done' } } as Record<string, unknown>)
                              : {})}
                          >
                            {done ? (
                              <CheckIcon
                                size={12}
                                color={isObsidianTheme ? '#081C14' : '#FFFFFF'}
                                strokeWidth={2.7}
                              />
                            ) : null}
                          </Pressable>
                        </View>
                      );
                    })}

                    {/* 微行动底部工具行 */}
                    <View style={styles.capsuleFooterRow}>
                      {customCheckinTasks.length > 0 ? (
                        <Pressable
                          onPress={() => setCustomManagerOpen(true)}
                          accessibilityRole="button"
                          accessibilityLabel={`管理全部自定义打卡，共 ${customCheckinTasks.length} 项`}
                          style={({ pressed }) => [
                            styles.capsuleFooterLink,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={styles.capsuleFooterLinkText} numberOfLines={1}>
                            管理自定义（{customCheckinTasks.length}
                            {restCustomCount > 0 ? ` · ${restCustomCount}休` : ''}）
                          </Text>
                          <ChevronIcon size={12} color={activePalette.pine} />
                        </Pressable>
                      ) : (
                        <Text style={styles.capsuleFooterHint}>每日微行动 · 坚持即复利</Text>
                      )}
                      <Pressable
                        onPress={openNewCustomCheckinEditor}
                        hitSlop={resolveTouchHitSlop(34)}
                        accessibilityRole="button"
                        accessibilityLabel="新建自定义打卡"
                        {...(Platform.OS === 'web'
                          ? ({ dataSet: { careChip: '1' } } as Record<string, unknown>)
                          : {})}
                        style={({ pressed }) => [
                          styles.customAddPill,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <PlusIcon size={12} color={activePalette.pine} strokeWidth={2.4} />
                        <Text style={styles.customAddPillText}>自定义</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : growthTab === 'radar' ? (
                  <View style={styles.radarPaneStack}>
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

                    {/* 思维手账暖琥珀入口 */}
                    <Pressable
                      onPress={() => router.push('/thought' as Href)}
                      accessibilityRole="button"
                      accessibilityLabel="进入思维手账"
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { careRowBtn: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.thoughtBannerCard,
                        Platform.OS === 'web'
                          ? ({
                              backgroundImage: isObsidianTheme
                                ? 'linear-gradient(135deg, rgba(255, 138, 76, 0.16) 0%, rgba(24, 30, 27, 0.88) 100%)'
                                : 'linear-gradient(135deg, #FFF7EE 0%, #FFFDF9 100%)',
                            } as unknown as ViewStyle)
                          : null,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <View style={styles.thoughtBannerLeft}>
                        <View style={styles.thoughtIconWrap}>
                          <SparkIcon size={15} color={activePalette.warm} />
                        </View>
                        <View style={styles.thoughtBannerCopy}>
                          <Text {...DAWN_SERIF_WEB_ATTR} style={styles.thoughtBannerTitle}>
                            思维手账
                          </Text>
                          <Text style={styles.thoughtBannerSub} numberOfLines={1}>
                            写四句话，整理一次沟通
                          </Text>
                        </View>
                      </View>
                      <View
                        {...(Platform.OS === 'web'
                          ? ({ dataSet: { careArrow: '1' } } as Record<string, unknown>)
                          : {})}
                      >
                        <ChevronIcon size={15} color={activePalette.warm} />
                      </View>
                    </Pressable>

                    {/* 心情日历 · 7 天趋势 · 周报二级折叠 */}
                    <Pressable
                      onPress={() => setMoreTrendsOpen((prev) => !prev)}
                      accessibilityRole="button"
                      aria-expanded={moreTrendsOpen}
                      style={({ pressed }) => [
                        styles.moreTrendsCompactRow,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={styles.moreTrendsCompactLabel}>
                        心情日历 · 通话趋势 · 成长周报
                      </Text>
                      <Text style={styles.expandToggleText}>
                        {moreTrendsOpen ? '收起' : '展开'}
                      </Text>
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
                                <Text style={styles.weeklyStatLbl}>语音练习(分)</Text>
                              </View>
                              <View style={styles.weeklyStatDivider} />
                              <View style={styles.weeklyStatItem}>
                                <Text style={styles.weeklyStatVal}>
                                  {weeklyGrowthReport.activeCheckinDays}
                                </Text>
                                <Text style={styles.weeklyStatLbl}>活跃天数</Text>
                              </View>
                            </View>
                            <Text style={styles.weeklyStatLbl}>
                              语音练习按你有发言的整场通话计时，纯文字对话不计入。
                            </Text>
                            <View style={styles.weeklyActions}>
                              <GhostButton
                                label={`强化薄弱点 · ${weeklyGrowthReport.weakestDimension.label}`}
                                tone="warm"
                                onPress={handleStrengthenWeakQuiz}
                              />
                              <GhostButton
                                label="语音练弱项"
                                tone="sage"
                                icon={<MicIcon size={13} color={activePalette.pine} />}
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
                                <CalendarIcon size={17} color={activePalette.warm} />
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
                ) : (
                  <View style={styles.peoplePaneStack}>
                    {careProfiles.length > 0 ? (
                      <View style={styles.peopleCompactList}>
                        {careProfiles.map((profile, idx) => {
                          const isEven = idx % 2 === 1;
                          const notesForProfile = careNotesByProfile[profile.id];
                          const notesCount = Array.isArray(notesForProfile)
                            ? notesForProfile.length
                            : undefined;
                          const nearReminder = reminderByProfile.get(profile.id);
                          const firstDate = profile.importantDates[0];

                          return (
                            <Pressable
                              key={`${datasetEpoch}-${profile.id}`}
                              onPress={() => router.push(`/care/${profile.id}` as Href)}
                              accessibilityRole="button"
                              accessibilityLabel={`查看人际档案：${profile.nickname}`}
                              {...(Platform.OS === 'web'
                                ? ({ dataSet: { careTask: '1' } } as Record<string, unknown>)
                                : {})}
                              style={({ pressed }) => [
                                styles.peopleCompactRow,
                                pressed && styles.pressed,
                              ]}
                            >
                              <View
                                style={[
                                  styles.avatarBoxCompact,
                                  isEven && styles.avatarBoxSage,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.avatarTextCompact,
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
                                <Text style={styles.profileDesc} numberOfLines={1}>
                                  {profile.recentEvents ||
                                    profile.likes ||
                                    profile.careDetails ||
                                    '点击补充喜好、忌口或近期大事'}
                                </Text>
                              </View>

                              <View style={styles.profileRightBadge}>
                                {nearReminder ? (
                                  <Badge
                                    label={
                                      nearReminder.daysUntil === 0
                                        ? '今天'
                                        : `${nearReminder.daysUntil}天后`
                                    }
                                    tone="warm"
                                  />
                                ) : firstDate ? (
                                  <Badge
                                    label={
                                      firstDate.kind === 'annual'
                                        ? firstDate.monthDay
                                        : firstDate.date
                                    }
                                    tone="warm"
                                  />
                                ) : notesCount && notesCount > 0 ? (
                                  <Badge label={`${notesCount} 条`} tone="sage" />
                                ) : (
                                  <ChevronIcon size={14} color={activePalette.muted} />
                                )}
                              </View>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : (
                      <View style={styles.peopleCompactEmpty}>
                        <Text style={styles.peopleCompactEmptyTitle}>还没有用心人物档案</Text>
                        <Text style={styles.peopleCompactEmptySub}>
                          记下重要之人的喜好、忌口与生日提醒，让关心自然落在前半步。
                        </Text>
                      </View>
                    )}

                    <Pressable
                      onPress={() => setCreateOpen(true)}
                      accessibilityRole="button"
                      accessibilityLabel="新建用心人物档案"
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { careChip: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.addProfileDashedBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <PlusIcon
                        size={14}
                        color={activePalette.pine}
                      />
                      <Text style={styles.addProfileDashedText}>新建用心人物档案</Text>
                    </Pressable>
                  </View>
                )}
              </Animated.View>
            </View>
          ) : null}

          {/* 方案 A · 外置紧凑版「话题与外观偏好」一体冰玻卡（直达操作，零弹窗层级） */}
          <View
            testID="care-prefs-card"
            style={[
              styles.prefsInlineCard,
              Platform.OS === 'web' && !reduceMotion
                ? ({ animationDelay: '155ms' } as unknown as ViewStyle)
                : undefined,
            ]}
            {...(Platform.OS === 'web' && !reduceMotion
              ? ({ dataSet: { careStagger: '1' } } as Record<string, unknown>)
              : {})}
          >
            {/* 1. 想练习的话题（单行横滑微胶囊） */}
            <View style={styles.prefsInlineTopicBlock}>
              <View style={styles.prefsInlineHeadRow}>
                <View style={styles.prefsInlineTitleGroup}>
                  <Text style={styles.prefsInlineTitle} numberOfLines={1}>
                    练习话题
                  </Text>
                  <Text style={styles.prefsInlineHint} numberOfLines={1}>
                    推荐书和场景
                  </Text>
                </View>
                <Pressable
                  onPress={() => router.navigate('/(tabs)/store' as Href)}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="button"
                  accessibilityLabel="按兴趣去书城挑书"
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { careRowBtn: '1' } } as Record<string, unknown>)
                    : {})}
                  style={({ pressed }) => [
                    styles.prefsInlinePickBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text style={styles.prefsInlinePickText}>去挑书</Text>
                  <View
                    {...(Platform.OS === 'web'
                      ? ({ dataSet: { careArrow: '1' } } as Record<string, unknown>)
                      : {})}
                  >
                    <ChevronIcon
                      size={11.5}
                      color={activePalette.pine}
                    />
                  </View>
                </Pressable>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={[
                  { marginHorizontal: -14 },
                  Platform.OS === 'web'
                    ? ({
                        maskImage:
                          'linear-gradient(90deg, #000 0%, #000 88%, transparent 100%)',
                        WebkitMaskImage:
                          'linear-gradient(90deg, #000 0%, #000 88%, transparent 100%)',
                      } as unknown as ViewStyle)
                    : null,
                ]}
                contentContainerStyle={[
                  styles.prefsInlineTopicRail,
                  { paddingLeft: 14, paddingRight: 28 },
                ]}
              >
                {USER_INTEREST_OPTIONS.map((opt) => {
                  const selected = userInterestSet.has(opt.id);
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => void toggleUserInterest(opt.id)}
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      accessibilityLabel={`${opt.label}，${selected ? '已选择' : '未选择'}`}
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { careChip: '1' } } as Record<string, unknown>)
                        : {})}
                      style={({ pressed }) => [
                        styles.prefsInlineChip,
                        selected && styles.prefsInlineChipActive,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.prefsInlineChipText,
                          selected && styles.prefsInlineChipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>

            <View style={styles.prefsInlineDivider} />

            {(isWide || (width < 418 && streak.currentStreak > 0)) && <>
              <AppearanceButton />
              <View style={styles.prefsInlineDivider} />
            </>}
            <View style={styles.prefsInlineThemeRow}>
              <View style={styles.prefsInlineTitleGroup}>
                <Text style={styles.prefsInlineTitle}>本机内容</Text>
                <Text style={styles.prefsInlineHint}>漫画与影视</Text>
              </View>
              <DownloadShortcut />
            </View>
            <View style={styles.prefsInlineDivider} />
            <View style={styles.prefsInlineThemeRow}>
              <View style={styles.prefsInlineTitleGroup}>
                <Text style={styles.prefsInlineTitle} numberOfLines={1}>
                  明暗模式
                </Text>
                <Text style={styles.prefsInlineHint} numberOfLines={1}>
                  {isObsidianTheme ? '深色' : '浅色'}
                </Text>
              </View>
              <View accessibilityRole="radiogroup" accessibilityLabel="外观" style={styles.prefsInlineSegTrack}>
                <Pressable
                  testID="care-theme-dawn"
                  onPress={() => void setUiTheme('dawn')}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="radio"
                  aria-checked={uiTheme === 'dawn'}
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { careChip: '1' } } as Record<string, unknown>)
                    : {})}
                  style={[
                    styles.prefsInlineSegBtn,
                    uiTheme === 'dawn' && styles.prefsInlineSegBtnActive,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.prefsInlineSegText,
                      uiTheme === 'dawn' && styles.prefsInlineSegTextActive,
                    ]}
                  >
                    浅色
                  </Text>
                </Pressable>
                <Pressable
                  testID="care-theme-obsidian"
                  onPress={() => void setUiTheme('obsidian')}
                  hitSlop={resolveTouchHitSlop(32)}
                  accessibilityRole="radio"
                  aria-checked={uiTheme === 'obsidian'}
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { careChip: '1' } } as Record<string, unknown>)
                    : {})}
                  style={[
                    styles.prefsInlineSegBtn,
                    uiTheme === 'obsidian' && styles.prefsInlineSegBtnActive,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.prefsInlineSegText,
                      uiTheme === 'obsidian' && styles.prefsInlineSegTextActive,
                    ]}
                  >
                    深色
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.prefsInlineDivider} />

            {/* 3. 单行紧凑成长分段舱开关 */}
            <View style={styles.prefsInlineSwitchRow}>
              <View style={styles.prefsInlineTitleGroup}>
                <Text style={styles.prefsInlineTitle} numberOfLines={1}>
                  成长分段舱
                </Text>
                <Text style={styles.prefsInlineHint} numberOfLines={1}>
                  打卡 · 雷达 · 人物档案
                </Text>
              </View>
              <SwitchControl
                testID="care-growth-switch"
                value={showGrowthWidgets}
                onValueChange={(next) => void setShowGrowthWidgets(next)}
                accessibilityLabel="展开或收起成长分段舱"
                trackColor={{
                  false: isObsidianTheme ? 'rgba(255,255,255,0.16)' : 'rgba(25,40,34,0.16)',
                  true: activePalette.primarySolid,
                }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          {/* 精简版「关于与更新」单行冰玻底条 */}
          <View
            style={[
              styles.aboutCompactCard,
              Platform.OS === 'web' && !reduceMotion
                ? ({ animationDelay: '200ms' } as unknown as ViewStyle)
                : undefined,
            ]}
            {...(Platform.OS === 'web' && !reduceMotion
              ? ({ dataSet: { careStagger: '1' } } as Record<string, unknown>)
              : {})}
          >
            {hasNewAppUpdate ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`发现新版本 v${updateRelease.version}，点击下载`}
                onPress={openUpdatePrompt}
                style={({ pressed }) => [
                  styles.aboutUpdateBanner,
                  pressed && styles.pressed,
                ]}
              >
                <DownloadIcon size={14} color={swapActionColor} strokeWidth={2} />
                <Text style={styles.aboutUpdateBannerText} numberOfLines={1}>
                  发现新版本 v{updateRelease.version}，点击查看更新
                </Text>
                <ChevronIcon size={13} color={swapActionColor} />
              </Pressable>
            ) : null}
            <View style={styles.aboutCompactRow}>
              <View style={styles.aboutCompactMeta}>
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.aboutCompactTitle} numberOfLines={1}>
                  晴语 {(appRuntimeVersion || appVersion) ? `v${appRuntimeVersion || appVersion}` : ''}
                </Text>
                <Text style={styles.aboutCompactAuthor} numberOfLines={1}>
                  {APP_AUTHOR}
                </Text>
              </View>
              <View style={styles.aboutCompactBtns}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={hasNewAppUpdate ? '查看新版本更新' : '检查更新'}
                  hitSlop={resolveTouchHitSlop(32)}
                  onPress={() => {
                    if (hasNewAppUpdate) {
                      openUpdatePrompt();
                    } else if (!isCheckingAppUpdate) {
                      void checkForAppUpdate({ manual: true });
                    }
                  }}
                  style={({ pressed }) => [
                    styles.aboutCompactBtn,
                    styles.aboutBtnPrimary,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {hasNewAppUpdate ? (
                    <DownloadIcon size={13} color={activePalette.pine} strokeWidth={2.1} />
                  ) : (
                    <RefreshIcon size={13} color={activePalette.pine} />
                  )}
                  <Text style={styles.aboutCompactBtnText}>
                    {isCheckingAppUpdate ? '检查中' : hasNewAppUpdate ? '更新' : '检查更新'}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel="前往 GitHub 仓库主页"
                  hitSlop={resolveTouchHitSlop(32)}
                  onPress={() => {
                    void openExternalGitHubUrl(GITHUB_REPO_URL).catch(() =>
                      showToast('浏览器暂时不可用，请手动访问 GitHub。', 'warning')
                    );
                  }}
                  style={({ pressed }) => [
                    styles.aboutCompactBtn,
                    styles.aboutBtnNeutral,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <GitHubIcon size={14} color={activePalette.ink} />
                  <ExternalLinkIcon size={12} color={activePalette.muted} />
                </Pressable>
              </View>
            </View>
          </View>
        </ScreenShell>
      </View>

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
            placeholderTextColor={activePalette.subtle}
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
            placeholderTextColor={activePalette.subtle}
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
            placeholderTextColor={activePalette.subtle}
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
            placeholderTextColor={activePalette.subtle}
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
            placeholderTextColor={activePalette.subtle}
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
            placeholderTextColor={activePalette.subtle}
            style={styles.textInput}
          />
        </View>
      </SheetModal>

      {/* 新建 / 编辑自定义打卡抽屉 */}
      <SheetModal
        visible={customEditorOpen}
        onClose={() => !savingCustomTask && setCustomEditorOpen(false)}
        title={editingCustomTaskId ? '编辑自定义打卡' : '新建自定义打卡'}
        subtitle="完成即可获得 +5 XP，计入对应六维成长雷达。"
        footer={
          <View style={styles.modalFooterRow}>
            {editingCustomTaskId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="删除该自定义打卡"
                disabled={savingCustomTask}
                onPress={() =>
                  void handleDeleteCustomCheckinTask(editingCustomTaskId)
                }
                style={({ pressed }) => [
                  styles.customDeleteBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.customDeleteBtnText}>删除</Text>
              </Pressable>
            ) : (
              <SecondaryButton
                label="取消"
                fullWidth={false}
                style={styles.modalCancelBtn}
                disabled={savingCustomTask}
                onPress={() => setCustomEditorOpen(false)}
              />
            )}
            <PrimaryButton
              label={editingCustomTaskId ? '保存修改' : '保存打卡'}
              fullWidth={false}
              style={styles.modalConfirmBtn}
              disabled={!customTitleDraft.trim() || savingCustomTask}
              loading={savingCustomTask}
              onPress={() => void handleSaveCustomCheckinTask()}
            />
          </View>
        }
      >
        <View style={styles.formField}>
          <Text style={styles.formLabel}>
            打卡内容（{customTitleDraft.trim().length}/{CUSTOM_CHECKIN_TITLE_MAX_LENGTH}）
          </Text>
          <TextInput
            accessibilityLabel="自定义打卡内容"
            maxLength={CUSTOM_CHECKIN_TITLE_MAX_LENGTH}
            value={customTitleDraft}
            onChangeText={setCustomTitleDraft}
            placeholder="例如：每天大声朗读 5 分钟"
            placeholderTextColor={activePalette.subtle}
            returnKeyType="done"
            onSubmitEditing={() => void handleSaveCustomCheckinTask()}
            style={styles.textInput}
          />
          {!editingCustomTaskId ? (
            <View style={styles.suggestionWrap}>
              {CUSTOM_CHECKIN_SUGGESTIONS.map((item) => (
                <Pressable
                  key={item.title}
                  onPress={() => {
                    setCustomTitleDraft(item.title);
                    setCustomDimDraft(item.dimension);
                  }}
                  style={({ pressed }) => [
                    styles.suggestionChip,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.suggestionChipText}>{item.title}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>关联成长维度</Text>
          <View style={styles.chipWrap}>
            {DIMENSIONS.map((dim) => {
              const active = customDimDraft === dim;
              return (
                <Pressable
                  key={dim}
                  onPress={() => setCustomDimDraft(dim)}
                  accessibilityRole="radio"
                  aria-checked={active}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                  >
                    {DIMENSION_META[dim].label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>重复周期</Text>
          <View style={styles.chipWrap}>
            {CUSTOM_CHECKIN_SCHEDULE_OPTIONS.map((opt) => {
              const active = customScheduleDraft === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setCustomScheduleDraft(opt.key)}
                  accessibilityRole="radio"
                  aria-checked={active}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </SheetModal>

      {/* 管理全部自定义打卡抽屉 */}
      <SheetModal
        visible={customManagerOpen}
        onClose={() => setCustomManagerOpen(false)}
        title={`全部自定义打卡（${customCheckinTasks.length}/${MAX_CUSTOM_CHECKIN_TASKS}）`}
        subtitle="每日自动重置待打卡状态；历史完成记录与成长经验均会保留。"
        footer={
          <PrimaryButton
            label="新建自定义打卡"
            disabled={customCheckinTasks.length >= MAX_CUSTOM_CHECKIN_TASKS}
            onPress={() => {
              setCustomManagerOpen(false);
              openNewCustomCheckinEditor();
            }}
          />
        }
      >
        {customCheckinTasks.length === 0 ? (
          <Text style={styles.managerEmptyText}>还没有自定义打卡，点击下方按钮添加一个吧。</Text>
        ) : (
          <View style={styles.managerList}>
            {customCheckinTasks.map((task) => {
              let dueToday = true;
              try {
                dueToday = isCustomCheckinTaskDueOnDate(task, todayDate);
              } catch {
                dueToday = task.schedule === 'daily';
              }
              return (
                <View key={task.id} style={styles.managerItem}>
                  <View style={styles.managerItemCopy}>
                    <Text style={styles.taskTitle} numberOfLines={1}>
                      {task.title}
                    </Text>
                    <Text style={styles.taskMeta}>
                      {DIMENSION_META[task.dimension].label} · {getCustomScheduleLabel(task)}
                      {!dueToday ? ' · 今日休' : ''}
                    </Text>
                  </View>
                  <View style={styles.managerItemActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`编辑 ${task.title}`}
                      onPress={() => {
                        setCustomManagerOpen(false);
                        openEditCustomCheckinEditor(task);
                      }}
                      style={({ pressed }) => [
                        styles.managerActionBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.managerActionText}>编辑</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`删除 ${task.title}`}
                      onPress={() => void handleDeleteCustomCheckinTask(task.id)}
                      style={({ pressed }) => [
                        styles.managerActionBtn,
                        styles.managerDeleteBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.managerDeleteText}>删除</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </SheetModal>
    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const cardSurface = isDark
    ? palette.surfaceTranslucent
    : Platform.OS === 'android'
      ? palette.surfaceAndroid
      : palette.surfaceTranslucent;
  const glassShadow: ViewStyle =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          boxShadow: isDark
            ? '0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
            : '0 8px 26px rgba(24,36,30,0.045), 0 1px 2px rgba(24,36,30,0.02)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        };
  const pillShadow: ViewStyle =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(18px) saturate(150%)',
          WebkitBackdropFilter: 'blur(18px) saturate(150%)',
          boxShadow: isDark
            ? '0 6px 18px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
            : '0 4px 12px rgba(24,36,30,0.038)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: isDark ? 0.24 : 0.05,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
          elevation: 1,
        };
  const pineSolid = palette.primarySolid;
  const warmText = isDark ? palette.warm : palette.warmDeep;
  const dangerColor = isDark ? '#FF7B66' : colors.status.danger;

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.canvas,
      position: 'relative',
      overflow: 'hidden',
    },
    surfaceDepthWrap: {
      flex: 1,
      minHeight: 0,
    },
    shellBg: {
      backgroundColor: 'transparent',
    },
    shellContent: {
      paddingTop: 4,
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
      paddingHorizontal: 0,
      marginTop: 0,
      marginBottom: 10,
    },
    topBarWide: {
      marginTop: 4,
      marginBottom: 14,
    },
    topTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    streakPill: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: radius.pill,
      backgroundColor: isDark ? tint(palette.pine, 0.14) : tint(palette.pine, 0.08),
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? tint(palette.pine, 0.24) : 'transparent',
    },
    streakPillText: {
      fontSize: 11,
      fontWeight: '700',
      color: palette.pine,
    },
    topActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    topCircleBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.90)' : 'rgba(255, 253, 249, 0.92)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : tint(palette.pine, 0.11),
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      ...pillShadow,
    },
    pageTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 22,
      fontWeight: '700',
      color: palette.ink,
      letterSpacing: -0.2,
    },
    pageTitleWide: {
      fontSize: 26,
    },
    settingsUpdateDot: {
      position: 'absolute',
      top: 6,
      right: 6,
      width: 7.5,
      height: 7.5,
      borderRadius: 4,
      backgroundColor: palette.warm,
      borderWidth: 1.5,
      borderColor: palette.surface,
    },

    // 方案 A · 成长分段舱
    growthCapsuleCard: {
      borderRadius: 22,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : tint(palette.pine, 0.11),
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.94)',
      padding: 13,
      gap: 12,
      marginBottom: 12,
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: palette.preset !== 'classic' ? 'none' : isDark
              ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
              : 'linear-gradient(180deg, rgba(255, 253, 249, 0.95) 0%, rgba(249, 246, 238, 0.98) 100%)',
            backdropFilter: 'blur(22px) saturate(155%)',
            WebkitBackdropFilter: 'blur(22px) saturate(155%)',
            boxShadow: isDark
              ? '0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
              : '0 8px 24px rgba(24, 36, 28, 0.055), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
          } as unknown as ViewStyle)
        : glassShadow),
    },
    growthSegTrack: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 15,
      padding: 3,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : tint(palette.pine, 0.065),
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : tint(palette.pine, 0.08),
    },
    growthSegThumb: {
      position: 'absolute',
      top: 3,
      bottom: 3,
      left: 3,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.13)' : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'transparent',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 4px 12px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.16)'
              : '0 2px 8px rgba(24,36,30,0.07), 0 1px 2px rgba(24,36,30,0.03)',
          } as unknown as ViewStyle)
        : {
            shadowColor: '#18241E',
            shadowOpacity: isDark ? 0.28 : 0.08,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }),
    },
    growthSegBtn: {
      flex: 1,
      minHeight: 40,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 3,
      paddingVertical: 3,
      borderRadius: 12,
      zIndex: 1,
    },
    growthSegLabel: {
      fontSize: 12,
      fontWeight: '600',
      textAlign: 'center',
      color: palette.muted,
    },
    growthSegLabelActive: {
      color: palette.pine,
      fontWeight: '700',
    },
    growthPaneBody: {
      minHeight: 120,
    },
    checkinListWrap: {
      gap: 7,
    },
    capsuleTaskRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 15,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : tint(palette.pine, 0.04),
    },
    capsuleFooterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingTop: 5,
      paddingHorizontal: 2,
    },
    capsuleFooterHint: {
      fontSize: 11,
      color: palette.muted,
    },
    capsuleFooterLink: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      minWidth: 0,
    },
    capsuleFooterLinkText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.pine,
    },
    radarPaneStack: {
      gap: 10,
    },
    moreTrendsCompactRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : tint(palette.pine, 0.045),
    },
    moreTrendsCompactLabel: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    peoplePaneStack: {
      gap: 10,
    },
    peopleCompactList: {
      gap: 7,
    },
    peopleCompactRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 11,
      paddingVertical: 10,
      borderRadius: 15,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : tint(palette.pine, 0.04),
    },
    avatarBoxCompact: {
      width: 36,
      height: 36,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.18)' : '#FBECE0',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    avatarTextCompact: {
      fontSize: 14,
      fontWeight: '700',
      color: isDark ? '#F4C078' : '#B54A18',
    },
    profileRightBadge: {
      flexShrink: 0,
      alignItems: 'flex-end',
    },
    peopleCompactEmpty: {
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 12,
      gap: 4,
    },
    peopleCompactEmptyTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    peopleCompactEmptySub: {
      fontSize: 12,
      color: palette.muted,
      textAlign: 'center',
      lineHeight: 18,
    },
    addProfileDashedBtn: {
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      borderRadius: 14,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: isDark ? tint(palette.pine, 0.30) : tint(palette.pine, 0.24),
      backgroundColor: isDark ? tint(palette.pine, 0.06) : tint(palette.pine, 0.03),
    },
    addProfileDashedText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.pine,
    },

    // 方案 A · 外置紧凑版「话题与外观偏好」一体冰玻卡
    prefsInlineCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : tint(palette.pine, 0.11),
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.94)',
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
      marginBottom: 12,
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: palette.preset !== 'classic' ? 'none' : isDark
              ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
              : 'linear-gradient(180deg, rgba(255, 253, 249, 0.95) 0%, rgba(249, 246, 238, 0.98) 100%)',
            backdropFilter: 'blur(20px) saturate(150%)',
            WebkitBackdropFilter: 'blur(20px) saturate(150%)',
            boxShadow: isDark
              ? '0 10px 24px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
              : '0 6px 18px rgba(24, 36, 28, 0.048), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
          } as unknown as ViewStyle)
        : glassShadow),
    },
    prefsInlineTopicBlock: {
      gap: 7,
    },
    prefsInlineHeadRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    prefsInlineTitleGroup: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 6,
      minWidth: 0,
    },
    prefsInlineTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    prefsInlineHint: {
      fontSize: 11,
      color: palette.muted,
      flexShrink: 1,
    },
    prefsInlinePickBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 40,
      gap: 2,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? tint(palette.pine, 0.13) : tint(palette.pine, 0.075),
      flexShrink: 0,
    },
    prefsInlinePickText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: palette.pine,
    },
    prefsInlineTopicRail: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 1,
      paddingRight: 2,
    },
    prefsInlineChip: {
      minHeight: 30,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : tint(palette.pine, 0.045),
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.09)' : tint(palette.pine, 0.09),
      justifyContent: 'center',
    },
    prefsInlineChipActive: {
      backgroundColor: isDark ? palette.pine : pineSolid,
      borderColor: isDark ? palette.pine : pineSolid,
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 3px 10px rgba(53, 211, 148, 0.25)'
              : '0 3px 10px rgba(25, 94, 71, 0.20)',
          } as unknown as ViewStyle)
        : {}),
    },
    prefsInlineChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    prefsInlineChipTextActive: {
      color: isDark ? palette.canvas : '#FFFFFF',
      fontWeight: '700',
    },
    prefsInlineDivider: {
      height: 1,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.065)',
    },
    prefsInlineThemeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      minHeight: 34,
    },
    prefsInlineSegTrack: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 3,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : tint(palette.pine, 0.06),
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.08)' : tint(palette.pine, 0.08),
      gap: 3,
      flexShrink: 0,
    },
    prefsInlineSegBtn: {
      minWidth: 54,
      minHeight: 28,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
    },
    prefsInlineSegBtnActive: {
      backgroundColor: isDark ? palette.pine : pineSolid,
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 2px 8px rgba(53, 211, 148, 0.26)'
              : '0 2px 8px rgba(25, 94, 71, 0.20)',
          } as unknown as ViewStyle)
        : {}),
    },
    prefsInlineSegText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    prefsInlineSegTextActive: {
      color: isDark ? palette.canvas : '#FFFFFF',
      fontWeight: '700',
    },
    prefsInlineSwitchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      minHeight: 28,
    },

    // 精简单行关于底条
    aboutCompactCard: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : tint(palette.pine, 0.10),
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.86)' : 'rgba(255, 253, 249, 0.88)',
      paddingHorizontal: 14,
      paddingVertical: 11,
      gap: 10,
      marginBottom: 8,
      ...glassShadow,
    },
    aboutCompactRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    aboutCompactMeta: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    aboutCompactTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    aboutCompactAuthor: {
      fontSize: 11,
      color: palette.muted,
    },
    aboutCompactBtns: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      flexShrink: 0,
    },
    aboutCompactBtn: {
      minHeight: 32,
      borderRadius: radius.pill,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      paddingHorizontal: 11,
    },
    aboutCompactBtnText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: palette.pine,
    },
    aboutUpdateBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      borderRadius: 12,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    aboutUpdateBannerText: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: '700',
      color: warmText,
    },
    aboutTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    aboutMeta: {
      flex: 1,
      gap: 4,
    },
    aboutTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
    },
    aboutAuthor: {
      fontSize: 12.5,
      color: palette.muted,
    },
    aboutActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    aboutBtn: {
      flex: 1,
      minHeight: 44,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
    },
    aboutBtnPrimary: {
      backgroundColor: palette.pineSoft,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
    },
    aboutBtnPrimaryText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.pine,
    },
    aboutBtnNeutral: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.hairline,
    },
    aboutBtnNeutralText: {
      fontSize: 13,
      fontWeight: '600',
      color: palette.ink,
    },

    interestCard: {
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: cardSurface,
      borderRadius: 20,
      paddingVertical: 14,
      paddingHorizontal: 16,
      marginBottom: 12,
      gap: 10,
      minWidth: 0,
      ...glassShadow,
    },
    interestHead: {
      flexDirection: 'row',
      alignItems: 'center',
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
      color: palette.ink,
    },
    interestSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 17,
    },
    interestChipsScroll: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 4,
      paddingRight: 4,
    },
    interestChip: {
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: radius.pill,
      backgroundColor: isDark ? palette.surfaceSubtle : 'rgba(255,255,255,0.9)',
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    interestChipActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
      ...(Platform.OS === 'web'
        ? ({ boxShadow: isDark ? '0 4px 12px rgba(76, 224, 168, 0.24)' : '0 3px 10px rgba(25,94,71,0.20)' } as unknown as ViewStyle)
        : {}),
    },
    interestChipText: {
      fontSize: 13,
      fontWeight: '500',
      color: palette.ink,
    },
    interestChipTextActive: {
      color: '#FFFFFF',
      fontWeight: '600',
    },
    pickByInterestBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 40,
      gap: 4,
      paddingHorizontal: 14,
      borderRadius: radius.pill,
      backgroundColor: palette.pineSoft,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
    },
    pickByInterestText: { fontSize: 12.5, fontWeight: '600', color: palette.pine },

    appearanceCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: cardSurface,
      padding: 16,
      gap: 12,
      marginBottom: 12,
      ...glassShadow,
    },
    appearanceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      flexWrap: 'nowrap',
    },
    appearanceCopy: {
      flex: 1,
      minWidth: 0,
      flexShrink: 1,
      gap: 2,
    },
    appearanceLabel: {
      fontSize: 14,
      fontWeight: '700',
    },
    appearanceHint: {
      fontSize: 12,
      lineHeight: 17,
    },
    appearanceDivider: {
      height: 1,
      width: '100%',
    },
    appearanceSegTrack: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 0,
      borderRadius: radius.pill,
      borderWidth: 1,
      padding: 4,
      gap: 4,
    },
    appearanceSegBtn: {
      minHeight: 40,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    appearanceSegText: {
      fontSize: 12.5,
      fontWeight: '700',
    },

    growthToggleCard: {
      backgroundColor: 'transparent',
      paddingHorizontal: 6,
      paddingVertical: 6,
      marginTop: 4,
      marginBottom: 8,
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
      fontSize: 14,
      fontWeight: '700',
      color: palette.ink,
    },
    growthToggleSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 17,
    },
    moreTrendsCard: {
      backgroundColor: cardSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 18,
      paddingHorizontal: 16,
      paddingVertical: 14,
      minHeight: 48,
      justifyContent: 'center',
      ...glassShadow,
    },

    growthSectionStack: {
      gap: 12,
      paddingBottom: 16,
    },
    colStack: {
      gap: 12,
    },
    thoughtBannerCard: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: isDark ? palette.warmSoft : '#FFF9F2',
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 56,
    },
    thoughtBannerLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minWidth: 0,
    },
    thoughtIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: isDark ? 'rgba(255, 138, 76, 0.22)' : '#FFF0E2',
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
      fontSize: 14.5,
      fontWeight: '700',
      color: palette.ink,
    },
    thoughtBannerSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 17,
    },

    checkinCard: {
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 20,
      gap: 4,
      ...glassShadow,
    },
    panelHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      marginBottom: 8,
    },
    panelTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 15.5,
      fontWeight: '700',
      color: palette.ink,
    },
    taskRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      minHeight: 48,
    },
    taskRowBorder: {
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    taskCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    taskTitle: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: '600',
      color: palette.ink,
    },
    taskTitleDone: {
      textDecorationLine: 'line-through',
      color: palette.subtle,
    },
    taskMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flexWrap: 'wrap',
    },
    taskMeta: {
      fontSize: 12,
      color: palette.muted,
    },
    swapActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 28,
      paddingHorizontal: 6,
      borderRadius: radius.pill,
    },
    swapActionText: {
      fontSize: 12,
      fontWeight: '600',
      color: warmText,
    },
    checkCircle: {
      width: 26,
      height: 26,
      borderRadius: 13,
      borderWidth: 1.75,
      borderColor: isDark ? 'rgba(182, 214, 198, 0.48)' : tint(palette.pine, 0.36),
      backgroundColor: isDark ? palette.surfaceSubtle : '#FFFFFF',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    checkCircleDone: {
      backgroundColor: pineSolid,
      borderColor: pineSolid,
    },
    expandToggleText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.pine,
      flexShrink: 0,
    },
    gratitudeBox: {
      marginTop: 8,
      gap: 8,
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 14,
      padding: 12,
    },
    gratitudeInput: {
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: isDark ? palette.surface : '#FFFFFF',
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13,
      color: palette.ink,
    },
    gratitudeActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 10,
    },
    gratitudeSaveBtn: {
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: radius.pill,
      backgroundColor: pineSolid,
    },
    gratitudeSaveText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: '#FFFFFF',
    },
    gratitudeErrText: {
      fontSize: 12,
      color: dangerColor,
    },
    gratitudeOkText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },

    weeklyCard: {
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 20,
      gap: 10,
      ...glassShadow,
    },
    weeklyStatsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: palette.surfaceSubtle,
      borderRadius: 14,
      paddingVertical: 10,
    },
    weeklyStatItem: {
      flex: 1,
      alignItems: 'center',
      gap: 4,
    },
    weeklyStatDivider: {
      width: 1,
      height: 24,
      backgroundColor: palette.hairline,
    },
    weeklyStatVal: {
      fontFamily: DAWN_SERIF,
      fontSize: 17,
      fontWeight: '700',
      color: palette.ink,
    },
    weeklyStatLbl: {
      fontSize: 12,
      color: palette.muted,
    },
    weeklyActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },

    reminderBar: {
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 12,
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
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: isDark ? 'rgba(255, 138, 76, 0.22)' : 'rgba(255,255,255,0.82)',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    reminderCopy: {
      flex: 1,
      minWidth: 0,
    },
    reminderTitle: {
      fontSize: 13,
      color: palette.ink,
      lineHeight: 19,
    },
    reminderBold: {
      fontWeight: '700',
    },
    reminderSub: {
      fontSize: 12,
      color: palette.muted,
      marginTop: 2,
    },
    sectionHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 2,
    },
    sectionTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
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
      gap: 12,
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 18,
      ...glassShadow,
    },
    avatarBox: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: palette.warmSoft,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    avatarBoxSage: {
      backgroundColor: palette.pineSoft,
    },
    avatarText: {
      fontFamily: DAWN_SERIF,
      fontSize: 16,
      fontWeight: '700',
      color: warmText,
    },
    avatarTextSage: {
      color: palette.pine,
    },
    profileBody: {
      flex: 1,
      minWidth: 0,
    },
    profileTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-start',
      gap: 8,
      marginBottom: 4,
    },
    profileName: {
      fontFamily: DAWN_SERIF,
      fontSize: 15,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    profileDesc: {
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 19,
    },
    profileTags: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      marginTop: 8,
    },
    emptyCard: {
      alignItems: 'center',
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 20,
      paddingVertical: 24,
      gap: 6,
      ...glassShadow,
    },
    emptyTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 15,
      fontWeight: '700',
      color: palette.ink,
    },
    emptySub: {
      fontSize: 12.5,
      color: palette.muted,
      textAlign: 'center',
    },
    emptyBtn: {
      marginTop: 8,
      paddingHorizontal: 20,
    },

    formField: {
      marginBottom: 12,
    },
    formLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
      marginBottom: 6,
    },
    textInput: {
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: isDark ? palette.surfaceSubtle : palette.surface,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
      color: palette.ink,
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
      gap: 8,
    },
    chip: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: isDark ? palette.surfaceSubtle : '#FFFFFF',
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    chipActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    chipText: {
      fontSize: 12.5,
      color: palette.muted,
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
    checkinHeaderRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    customAddPill: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 36,
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
    },
    customAddPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    customEditLink: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: palette.surfaceSubtle,
    },
    customEditLinkText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    customFooterBtn: {
      marginTop: 8,
      paddingTop: 12,
      paddingBottom: 4,
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: 40,
    },
    customFooterText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.pine,
    },
    customDeleteBtn: {
      flex: 0.9,
      minHeight: 46,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 123, 102, 0.35)' : '#EBC8BE',
      backgroundColor: isDark ? 'rgba(255, 123, 102, 0.14)' : '#FDF2EE',
      alignItems: 'center',
      justifyContent: 'center',
    },
    customDeleteBtnText: {
      fontSize: 14.5,
      fontWeight: '700',
      color: dangerColor,
    },
    suggestionWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 8,
    },
    suggestionChip: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    suggestionChipText: {
      fontSize: 12,
      color: palette.ink,
      fontWeight: '500',
    },
    managerEmptyText: {
      fontSize: 13.5,
      color: palette.muted,
      textAlign: 'center',
      paddingVertical: 20,
    },
    managerList: {
      gap: 10,
    },
    managerItem: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      padding: 12,
      borderRadius: 14,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    managerItemCopy: {
      flex: 1,
      gap: 4,
    },
    managerItemActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    managerActionBtn: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: palette.pineSoft,
    },
    managerActionText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    managerDeleteBtn: {
      backgroundColor: isDark ? 'rgba(255, 123, 102, 0.14)' : '#FDF0EC',
    },
    managerDeleteText: {
      fontSize: 12,
      fontWeight: '700',
      color: dangerColor,
    },
  });
}
