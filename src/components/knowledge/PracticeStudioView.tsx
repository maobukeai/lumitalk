import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { Scenario } from '../../content/scenarios';
import {
  DIMENSION_META,
  type KnowledgeItem,
} from '../../domain/types';
import { radius, resolveTouchHitSlop } from '../../theme/tokens';
import {
  BookIcon,
  CheckIcon,
  ChevronIcon,
  MicIcon,
  RefreshIcon,
} from '../Icons';
import {
  PrimaryButton,
  SecondaryButton,
  useReduceMotion,
  useResponsiveLayout,
} from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import {
  buildCleanPracticeSummary,
  computeScenarioProgressSummary,
  filterMeaningfulPracticeCards,
  formatCompactBookTitle,
  groupPracticeQuizCardsByBook,
  isLowValuePracticeSection,
  type PracticeQuizCardMeta,
} from './practiceStudioLogic';

export type PracticeStudioSubTab = 'quiz' | 'scenarios';

export interface PracticeStudioViewProps {
  subTab: PracticeStudioSubTab;
  onChangeSubTab: (next: PracticeStudioSubTab) => void;
  primaryCard: KnowledgeItem | null;
  quizCards: readonly KnowledgeItem[];
  resolveQuizMeta: (item: KnowledgeItem) => PracticeQuizCardMeta;
  shuffling: boolean;
  onShuffleTopic: () => void;
  onVoicePractice: (item: KnowledgeItem) => void;
  onTextQuiz: (item: KnowledgeItem) => void;
  onOpenImport: () => void;
  onOpenStore: () => void;
  scenarios: readonly Scenario[];
  scenarioProgressMap: ReadonlyMap<string, { attempts: number; completed: boolean }>;
  onOpenScenario: (scenario: Scenario) => void;
}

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

function EditNoteGlyph({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 20h9"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

/**
 * 方案 A · 朝霞冰透练习馆（书架 → 练习页）：
 * - 轻量无框下标子切换 + 发光弹性滑条，彻底消除双重胶囊打架；
 * - 「今日开口」暖雾冰玻舞台卡，支持呼吸光点、换题旋转与丝滑切题弹入；
 * - 自动过滤第 1 页/目录等非正文杂项，按书籍归组呈现独立冰玻浮卡 + 4 字清爽题型丸；
 * - 情景闯关页顶部呈现动态通关进度卡 + 独立冰玻场景卡（桌面端自动 2 列舒展）。
 */
export function PracticeStudioView({
  subTab,
  onChangeSubTab,
  primaryCard,
  quizCards,
  resolveQuizMeta,
  shuffling,
  onShuffleTopic,
  onVoicePractice,
  onTextQuiz,
  onOpenImport,
  onOpenStore,
  scenarios,
  scenarioProgressMap,
  onOpenScenario,
}: PracticeStudioViewProps): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const { width } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const isWide = width >= 900;

  // 过滤封面/目录/第1页等非正文杂项并按书归组
  const cleanQuizCards = useMemo(
    () => filterMeaningfulPracticeCards(quizCards),
    [quizCards]
  );

  const effectivePrimaryCard = useMemo(() => {
    if (!primaryCard) return cleanQuizCards[0] ?? null;
    if (isLowValuePracticeSection(primaryCard) && cleanQuizCards.length > 0) {
      return cleanQuizCards[0]!;
    }
    return primaryCard;
  }, [primaryCard, cleanQuizCards]);

  const quizBookGroups = useMemo(
    () =>
      groupPracticeQuizCardsByBook(
        cleanQuizCards,
        resolveQuizMeta,
        (dim) => DIMENSION_META[dim].label
      ),
    [cleanQuizCards, resolveQuizMeta]
  );

  const scenarioSummary = useMemo(
    () =>
      computeScenarioProgressSummary(
        scenarios.map((s) => s.id),
        scenarioProgressMap
      ),
    [scenarios, scenarioProgressMap]
  );

  // 配色体系（完全贴合朝霞宣纸白天 & 暗夜黑曜石）
  const pine = palette.pine;
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.16)' : 'rgba(25, 94, 71, 0.10)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.34)' : 'rgba(25, 94, 71, 0.28)';
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const warm = isDark ? '#FBBF24' : '#C26728';
  const warmSoft = isDark ? 'rgba(251, 191, 36, 0.16)' : 'rgba(194, 103, 40, 0.11)';
  const neutralPillBg = isDark ? 'rgba(255, 255, 255, 0.075)' : 'rgba(22, 36, 30, 0.055)';

  // 子页签下标滑条测量与弹簧动效
  const tabNodeRefs = useRef<Partial<Record<PracticeStudioSubTab, unknown>>>({});
  const [tabLayouts, setTabLayouts] = useState<
    Partial<Record<PracticeStudioSubTab, { x: number; width: number }>>
  >({});
  const [thumbAnimate, setThumbAnimate] = useState(false);
  const thumbInitializedRef = useRef(false);
  const thumbX = useRef(new Animated.Value(0)).current;
  const thumbW = useRef(new Animated.Value(62)).current;

  // 呼吸光点、换题旋转与通关进度条动效
  const dotPulse = useRef(new Animated.Value(1)).current;
  const shuffleSpin = useRef(new Animated.Value(0)).current;
  const progressBarAnim = useRef(
    new Animated.Value(reduceMotion ? scenarioSummary.percent / 100 : 0)
  ).current;
  const progressTrackWRef = useRef(260);
  const [progressTrackW, setProgressTrackW] = useState(260);

  const measureWebTab = useCallback((key: PracticeStudioSubTab) => {
    if (Platform.OS !== 'web') return;
    const node = tabNodeRefs.current[key] as
      | { offsetLeft?: number; offsetWidth?: number }
      | null
      | undefined;
    if (
      !node ||
      typeof node.offsetLeft !== 'number' ||
      typeof node.offsetWidth !== 'number' ||
      node.offsetWidth <= 0
    ) {
      return;
    }
    const nextX = node.offsetLeft;
    const nextW = node.offsetWidth;
    setTabLayouts((prev) => {
      const cur = prev[key];
      if (cur && Math.abs(cur.x - nextX) < 0.5 && Math.abs(cur.width - nextW) < 0.5) {
        return prev;
      }
      return { ...prev, [key]: { x: nextX, width: nextW } };
    });
  }, []);

  const handleTabLayout = useCallback(
    (key: PracticeStudioSubTab, ev: LayoutChangeEvent) => {
      if (Platform.OS === 'web') {
        measureWebTab(key);
        return;
      }
      const { x, width: w } = ev.nativeEvent.layout;
      if (w <= 0) return;
      setTabLayouts((prev) => {
        const cur = prev[key];
        if (cur && Math.abs(cur.x - x) < 0.5 && Math.abs(cur.width - w) < 0.5) {
          return prev;
        }
        return { ...prev, [key]: { x, width: w } };
      });
    },
    [measureWebTab]
  );

  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    measureWebTab('quiz');
    measureWebTab('scenarios');
    const raf = requestAnimationFrame(() => {
      measureWebTab('quiz');
      measureWebTab('scenarios');
    });
    return () => cancelAnimationFrame(raf);
  }, [subTab, scenarios.length, measureWebTab]);

  const activeTabRect = tabLayouts[subTab];

  useEffect(() => {
    if (!activeTabRect || activeTabRect.width <= 0) return undefined;
    if (!thumbInitializedRef.current) {
      thumbInitializedRef.current = true;
      thumbX.setValue(activeTabRect.x + activeTabRect.width / 2);
      thumbW.setValue(Math.max(0.1, activeTabRect.width / 100));
      if (Platform.OS === 'web') {
        const raf = requestAnimationFrame(() => setThumbAnimate(true));
        return () => cancelAnimationFrame(raf);
      }
      return undefined;
    }
    if (Platform.OS === 'web') return undefined;
    if (reduceMotion) {
      thumbX.setValue(activeTabRect.x + activeTabRect.width / 2);
      thumbW.setValue(Math.max(0.1, activeTabRect.width / 100));
      return undefined;
    }
    const anim = Animated.parallel([
      Animated.spring(thumbX, {
        toValue: activeTabRect.x + activeTabRect.width / 2,
        tension: 240,
        friction: 22,
        useNativeDriver: true,
      }),
      Animated.spring(thumbW, {
        toValue: Math.max(0.1, activeTabRect.width / 100),
        tension: 240,
        friction: 22,
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [activeTabRect, reduceMotion, thumbX, thumbW]);

  useEffect(() => {
    if (reduceMotion) {
      dotPulse.setValue(1);
      return undefined;
    }
    const useNative = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(dotPulse, {
          toValue: 0.42,
          duration: 1150,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(dotPulse, {
          toValue: 1,
          duration: 1150,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [dotPulse, reduceMotion]);

  useEffect(() => {
    if (!shuffling || reduceMotion) {
      shuffleSpin.setValue(0);
      return undefined;
    }
    const useNative = Platform.OS !== 'web';
    shuffleSpin.setValue(0);
    const loop = Animated.loop(
      Animated.timing(shuffleSpin, {
        toValue: 1,
        duration: 680,
        easing: Easing.linear,
        useNativeDriver: useNative,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [shuffling, reduceMotion, shuffleSpin]);

  useEffect(() => {
    if (subTab !== 'scenarios') return undefined;
    const targetRatio = Math.max(0, Math.min(1, scenarioSummary.percent / 100));
    if (reduceMotion) {
      progressBarAnim.setValue(targetRatio);
      return undefined;
    }
    progressBarAnim.setValue(0);
    const anim = Animated.timing(progressBarAnim, {
      toValue: targetRatio,
      duration: 560,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    anim.start();
    return () => anim.stop();
  }, [subTab, scenarioSummary.percent, reduceMotion, progressBarAnim]);

  const shuffleRotate = shuffleSpin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });
  const progressBarTranslateX = progressBarAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-progressTrackW / 2, 0],
  });

  // 冰透玻璃材质样式
  const warmGlassWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(165%)',
          WebkitBackdropFilter: 'blur(22px) saturate(165%)',
          backgroundImage: isDark
            ? 'linear-gradient(140deg, rgba(255, 168, 92, 0.12) 0%, rgba(255, 255, 255, 0.055) 60%, rgba(71, 209, 158, 0.09) 100%)'
            : 'linear-gradient(140deg, rgba(255, 250, 242, 0.94) 0%, rgba(255, 253, 249, 0.84) 65%, rgba(238, 247, 242, 0.80) 100%)',
          boxShadow: isDark
            ? `0 14px 32px rgba(0, 0, 0, 0.38), inset 0 1px 0 ${palette.specularRim}`
            : '0 10px 28px rgba(140, 88, 36, 0.075), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const cardGlassWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
            : '0 6px 20px rgba(24, 38, 32, 0.048), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
        } as unknown as ViewStyle)
      : null;

  const webCardAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { practiceCard: '1' } } as Record<string, unknown>)
      : {};
  const webCardEnterAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { practiceCardEnter: '1' } } as Record<string, unknown>)
      : {};
  const webHeroSwapAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { practiceHeroSwap: '1' } } as Record<string, unknown>)
      : {};
  const webCtaAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { practiceCta: '1' } } as Record<string, unknown>)
      : {};
  const webPrimaryShimmerAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { practiceCta: '1', practiceShimmer: '1' } } as Record<string, unknown>)
      : webCtaAttr;

  const heroBookLabel = effectivePrimaryCard
    ? formatCompactBookTitle(
        effectivePrimaryCard.bookTitle,
        DIMENSION_META[effectivePrimaryCard.dimension].label,
        12
      )
    : '';
  const heroSummary = effectivePrimaryCard
    ? buildCleanPracticeSummary(
        effectivePrimaryCard,
        '结合你最近读过的内容，试着用自己的话讲讲核心观点。'
      )
    : '';

  return (
    <View style={styles.root} testID="practice-studio-root">
      {/* 1. 轻量无框下标子切换栏（彻底告别双重厚胶囊打架） */}
      <View style={styles.subTabBar} testID="practice-subtab-bar">
        <View style={styles.subTabTrack} accessibilityRole="tablist">
          <Pressable
            ref={(node) => {
              tabNodeRefs.current.quiz = node;
            }}
            onLayout={(e) => handleTabLayout('quiz', e)}
            onPress={() => onChangeSubTab('quiz')}
            hitSlop={resolveTouchHitSlop(34)}
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'quiz' }}
            testID="practice-subtab-quiz"
            style={[styles.subTabBtn, WEB_NO_OUTLINE_STYLE]}
          >
            <Text
              style={[
                styles.subTabLabel,
                {
                  color: subTab === 'quiz' ? palette.ink : palette.subtle,
                  fontWeight: subTab === 'quiz' ? '800' : '600',
                },
                WEB_NOWRAP_STYLE,
              ]}
            >
              读书问答
            </Text>
          </Pressable>

          <Pressable
            ref={(node) => {
              tabNodeRefs.current.scenarios = node;
            }}
            onLayout={(e) => handleTabLayout('scenarios', e)}
            onPress={() => onChangeSubTab('scenarios')}
            hitSlop={resolveTouchHitSlop(34)}
            accessibilityRole="tab"
            accessibilityState={{ selected: subTab === 'scenarios' }}
            testID="practice-subtab-scenarios"
            style={[styles.subTabBtn, WEB_NO_OUTLINE_STYLE]}
          >
            <Text
              style={[
                styles.subTabLabel,
                {
                  color: subTab === 'scenarios' ? palette.ink : palette.subtle,
                  fontWeight: subTab === 'scenarios' ? '800' : '600',
                },
                WEB_NOWRAP_STYLE,
              ]}
            >
              情景闯关
            </Text>
            <View
              style={[
                styles.subTabCountPill,
                { backgroundColor: subTab === 'scenarios' ? pineSoft : neutralPillBg },
              ]}
            >
              <Text
                style={[
                  styles.subTabCountText,
                  { color: subTab === 'scenarios' ? pine : palette.subtle },
                ]}
              >
                {scenarios.length}
              </Text>
            </View>
          </Pressable>

          {activeTabRect && activeTabRect.width > 0 ? (
            Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                testID="practice-subtab-indicator"
                style={[
                  styles.subTabIndicator,
                  {
                    width: activeTabRect.width,
                    backgroundColor: pine,
                    transform: [{ translateX: activeTabRect.x }],
                    boxShadow: `0 2px 10px ${pineGlow}`,
                  } as unknown as ViewStyle,
                  thumbAnimate && !reduceMotion
                    ? ({
                        transition:
                          'transform 280ms cubic-bezier(0.22, 1.24, 0.36, 1), width 260ms cubic-bezier(0.22, 1.15, 0.36, 1)',
                        willChange: 'transform, width',
                      } as unknown as ViewStyle)
                    : null,
                ]}
              />
            ) : (
              <Animated.View
                pointerEvents="none"
                testID="practice-subtab-indicator"
                style={[
                  styles.subTabIndicator,
                  {
                    width: 100,
                    backgroundColor: pine,
                    transform: [
                      { translateX: Animated.subtract(thumbX, 50) },
                      { scaleX: thumbW },
                    ],
                  },
                ]}
              />
            )
          ) : null}
        </View>

        <Text style={[styles.subTabMeta, { color: palette.subtle }, WEB_NOWRAP_STYLE]}>
          {subTab === 'quiz'
            ? cleanQuizCards.length > 0
              ? `共 ${cleanQuizCards.length} 题可练`
              : '导入书即可出题'
            : `已通关 ${scenarioSummary.completedCount}/${scenarioSummary.totalCount}`}
        </Text>
      </View>

      {/* 2. 主体内容：读书问答 / 情景闯关 */}
      {subTab === 'quiz' ? (
        <View style={styles.bodyStack} testID="practice-quiz-panel">
          {/* 2A. 今日开口 · 暖雾冰玻舞台卡 */}
          {effectivePrimaryCard ? (
            <View
              testID="practice-hero-stage"
              style={[
                styles.heroCard,
                isWide && styles.heroCardWide,
                {
                  backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.055)'
                    : 'rgba(255, 251, 245, 0.88)',
                  borderColor: isDark
                    ? 'rgba(255, 184, 120, 0.22)'
                    : 'rgba(194, 103, 40, 0.18)',
                },
                warmGlassWebStyle,
              ]}
            >
              <View style={styles.heroHead}>
                <View style={[styles.heroKickerPill, { backgroundColor: warmSoft }]}>
                  <Animated.View
                    style={[
                      styles.heroBreathDot,
                      { backgroundColor: warm, opacity: dotPulse },
                    ]}
                  />
                  <Text
                    style={[styles.heroKickerText, { color: warm }]}
                    numberOfLines={1}
                  >
                    今日开口 · 《{heroBookLabel}》
                  </Text>
                </View>

                <Pressable
                  testID="practice-shuffle-btn"
                  onPress={onShuffleTopic}
                  disabled={shuffling}
                  hitSlop={resolveTouchHitSlop(34)}
                  accessibilityRole="button"
                  accessibilityLabel="换一道推荐抽查题"
                  {...webCtaAttr}
                  style={({ pressed }) => [
                    styles.shuffleBtn,
                    {
                      backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(255, 255, 255, 0.86)',
                      borderColor: isDark
                        ? 'rgba(255, 184, 120, 0.24)'
                        : 'rgba(194, 103, 40, 0.20)',
                    },
                    WEB_NO_OUTLINE_STYLE,
                    pressed && styles.pressed,
                  ]}
                >
                  <Animated.View style={{ transform: [{ rotate: shuffleRotate }] }}>
                    <RefreshIcon size={12} color={warm} strokeWidth={2.1} />
                  </Animated.View>
                  <Text style={[styles.shuffleBtnText, { color: warm }, WEB_NOWRAP_STYLE]}>
                    {shuffling ? '切换中' : '换一题'}
                  </Text>
                </Pressable>
              </View>

              <View
                key={effectivePrimaryCard.id}
                {...webHeroSwapAttr}
                style={styles.heroCopyBlock}
              >
                <Text
                  style={[styles.heroTitle, isWide && styles.heroTitleWide, { color: palette.ink }]}
                  numberOfLines={2}
                >
                  {effectivePrimaryCard.title}
                </Text>
                <Text
                  style={[styles.heroSummary, { color: palette.muted }]}
                  numberOfLines={2}
                >
                  {heroSummary}
                </Text>
              </View>

              <View style={[styles.heroActions, isWide && styles.heroActionsWide]}>
                <Pressable
                  testID="practice-hero-voice-btn"
                  onPress={() => onVoicePractice(effectivePrimaryCard)}
                  hitSlop={resolveTouchHitSlop(38)}
                  accessibilityRole="button"
                  accessibilityLabel={`语音问答：${effectivePrimaryCard.title}`}
                  {...webPrimaryShimmerAttr}
                  style={({ pressed }) => [
                    styles.heroPrimaryBtn,
                    isWide && styles.heroBtnWide,
                    {
                      backgroundColor: pine,
                      ...(Platform.OS === 'web'
                        ? ({ boxShadow: `0 5px 14px ${pineGlow}` } as unknown as ViewStyle)
                        : {}),
                    },
                    WEB_NO_OUTLINE_STYLE,
                    pressed && styles.pressed,
                  ]}
                >
                  <MicIcon size={15} color={pineBtnText} />
                  <Text style={[styles.heroPrimaryText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                    语音问答
                  </Text>
                </Pressable>

                <Pressable
                  testID="practice-hero-text-btn"
                  onPress={() => onTextQuiz(effectivePrimaryCard)}
                  hitSlop={resolveTouchHitSlop(38)}
                  accessibilityRole="button"
                  accessibilityLabel={`文字自测：${effectivePrimaryCard.title}`}
                  {...webCtaAttr}
                  style={({ pressed }) => [
                    styles.heroSecondaryBtn,
                    isWide && styles.heroBtnWide,
                    {
                      backgroundColor: isDark
                        ? 'rgba(255, 255, 255, 0.08)'
                        : 'rgba(255, 255, 255, 0.88)',
                      borderColor: isDark
                        ? 'rgba(255, 255, 255, 0.13)'
                        : 'rgba(25, 45, 36, 0.10)',
                    },
                    WEB_NO_OUTLINE_STYLE,
                    pressed && styles.pressed,
                  ]}
                >
                  <EditNoteGlyph color={palette.ink} size={14} />
                  <Text style={[styles.heroSecondaryText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
                    文字自测
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* 2B. 按书归组独立冰玻浮卡题单 */}
          {quizBookGroups.length > 0 ? (
            <View style={styles.groupsStack} testID="practice-quiz-list">
              {quizBookGroups.map((group) => (
                <View key={group.key} style={styles.bookGroupBlock}>
                  <View style={styles.bookGroupHead}>
                    <View style={styles.bookGroupTitleWrap}>
                      <BookIcon size={13} color={pine} />
                      <Text
                        style={[styles.bookGroupTitle, { color: palette.muted }]}
                        numberOfLines={1}
                      >
                        {group.shortBookTitle} · 章节抽查
                      </Text>
                    </View>
                    <Text style={[styles.bookGroupCount, { color: palette.subtle }, WEB_NOWRAP_STYLE]}>
                      {group.entries.length} 节
                    </Text>
                  </View>

                  <View style={[styles.cardsList, isWide && styles.cardsGridWide]}>
                    {group.entries.map((entry, idx) => {
                      const isChoice = entry.quizType === 'choice';
                      const badgeBg = isChoice ? warmSoft : pineSoft;
                      const badgeFg = isChoice ? warm : pine;

                      return (
                        <View
                          key={entry.item.id}
                          {...webCardEnterAttr}
                          style={[
                            isWide && styles.cardGridCell,
                            Platform.OS === 'web'
                              ? ({
                                  animationDelay: `${Math.min(idx, 6) * 45}ms`,
                                } as unknown as ViewStyle)
                              : null,
                          ]}
                        >
                          <Pressable
                            testID={`practice-quiz-card-${entry.item.id}`}
                            onPress={() => onTextQuiz(entry.item)}
                            accessibilityRole="button"
                            accessibilityLabel={`开始抽查：${entry.item.title}`}
                            {...webCardAttr}
                            style={({ pressed }) => [
                              styles.floatingCard,
                              {
                                backgroundColor: isDark
                                  ? 'rgba(255, 255, 255, 0.055)'
                                  : 'rgba(255, 253, 249, 0.82)',
                                borderColor: isDark
                                  ? 'rgba(255, 255, 255, 0.105)'
                                  : 'rgba(25, 45, 36, 0.075)',
                              },
                              cardGlassWebStyle,
                              WEB_NO_OUTLINE_STYLE,
                              pressed && styles.cardPressed,
                            ]}
                          >
                            <View style={[styles.numSquircle, { backgroundColor: badgeBg }]}>
                              <Text style={[styles.numText, { color: badgeFg }]}>
                                {String(entry.globalIndex).padStart(2, '0')}
                              </Text>
                            </View>

                            <View style={styles.cardCopy}>
                              <View style={styles.cardTopLine}>
                                <Text
                                  style={[styles.cardTitle, { color: palette.ink }]}
                                  numberOfLines={1}
                                >
                                  {entry.item.title}
                                </Text>
                                <View style={[styles.typeBadge, { backgroundColor: badgeBg }]}>
                                  <Text
                                    style={[styles.typeBadgeText, { color: badgeFg }, WEB_NOWRAP_STYLE]}
                                    numberOfLines={1}
                                  >
                                    {entry.compactTag}
                                  </Text>
                                </View>
                              </View>
                              <Text
                                style={[styles.cardSummary, { color: palette.muted }]}
                                numberOfLines={1}
                              >
                                {entry.cleanSummary}
                              </Text>
                            </View>

                            <View
                              {...(Platform.OS === 'web'
                                ? ({ dataSet: { practiceChevron: '1' } } as Record<string, unknown>)
                                : {})}
                            >
                              <ChevronIcon size={15} color={palette.subtle} />
                            </View>
                          </Pressable>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <View
              testID="practice-quiz-empty"
              style={[
                styles.emptyGlassCard,
                {
                  backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.055)'
                    : 'rgba(255, 253, 249, 0.82)',
                  borderColor: isDark
                    ? 'rgba(255, 255, 255, 0.105)'
                    : 'rgba(25, 45, 36, 0.08)',
                },
                cardGlassWebStyle,
              ]}
            >
              <View style={[styles.emptyIconCircle, { backgroundColor: pineSoft }]}>
                <BookIcon size={22} color={pine} />
              </View>
              <Text style={[styles.emptyTitle, { color: palette.ink }]}>
                还没有可用于出题的书籍
              </Text>
              <Text style={[styles.emptySub, { color: palette.muted }]}>
                导入本地电子书或到书城下载图书后，这里会自动按章节为你生成读书问答。
              </Text>
              <View style={styles.emptyActionsRow}>
                <PrimaryButton
                  label="导入本地图书"
                  fullWidth={false}
                  style={styles.emptyActionBtn}
                  onPress={onOpenImport}
                />
                <SecondaryButton
                  label="去书城"
                  fullWidth={false}
                  style={styles.emptyActionBtn}
                  onPress={onOpenStore}
                />
              </View>
            </View>
          )}
        </View>
      ) : (
        <View style={styles.bodyStack} testID="practice-scenarios-list">
          {/* 3A. 情景实战通关进度冰玻汇总卡 */}
          <View
            testID="practice-scenario-progress"
            {...webHeroSwapAttr}
            style={[
              styles.progressCard,
              {
                backgroundColor: isDark
                  ? 'rgba(255, 255, 255, 0.055)'
                  : 'rgba(255, 253, 249, 0.84)',
                borderColor: isDark
                  ? 'rgba(255, 255, 255, 0.105)'
                  : 'rgba(25, 45, 36, 0.075)',
              },
              cardGlassWebStyle,
            ]}
          >
            <View style={styles.progressHead}>
              <Text style={[styles.progressTitle, { color: palette.ink }]}>
                情景实战通关进度
              </Text>
              <Text style={[styles.progressCount, { color: pine }]}>
                {scenarioSummary.completedCount} / {scenarioSummary.totalCount} 关
              </Text>
            </View>
            <View
              onLayout={(e) => {
                const w = e.nativeEvent.layout.width;
                if (w > 0 && Math.abs(w - progressTrackWRef.current) > 1) {
                  progressTrackWRef.current = w;
                  setProgressTrackW(w);
                }
              }}
              style={[
                styles.progressTrack,
                {
                  backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.08)'
                    : 'rgba(25, 94, 71, 0.10)',
                },
              ]}
            >
              <Animated.View
                style={[
                  styles.progressFill,
                  {
                    backgroundColor: pine,
                    width: '100%',
                    transform: [
                      { translateX: progressBarTranslateX },
                      { scaleX: progressBarAnim },
                    ],
                  },
                ]}
              />
            </View>
          </View>

          {/* 3B. 独立场景冰玻浮卡列表（桌面双列，手机单列） */}
          <View style={[styles.cardsList, isWide && styles.cardsGridWide]}>
            {scenarios.map((sc, idx) => {
              const prog = scenarioProgressMap.get(sc.id);
              const attempts = prog?.attempts ?? 0;
              const completed = prog?.completed ?? false;

              return (
                <View
                  key={sc.id}
                  {...webCardEnterAttr}
                  style={[
                    isWide && styles.cardGridCell,
                    Platform.OS === 'web'
                      ? ({
                          animationDelay: `${Math.min(idx, 6) * 45}ms`,
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  <Pressable
                    testID={`practice-scenario-card-${sc.id}`}
                    onPress={() => onOpenScenario(sc)}
                    accessibilityRole="button"
                    accessibilityLabel={`进入情景闯关：${sc.title}`}
                    {...webCardAttr}
                    style={({ pressed }) => [
                      styles.floatingCard,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255, 255, 255, 0.055)'
                          : 'rgba(255, 253, 249, 0.82)',
                        borderColor: isDark
                          ? 'rgba(255, 255, 255, 0.105)'
                          : 'rgba(25, 45, 36, 0.075)',
                      },
                      cardGlassWebStyle,
                      WEB_NO_OUTLINE_STYLE,
                      pressed && styles.cardPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.scenarioSquircle,
                        { backgroundColor: completed ? pineSoft : neutralPillBg },
                      ]}
                    >
                      {completed ? (
                        <CheckIcon size={15} color={pine} />
                      ) : (
                        <Text style={[styles.numText, { color: palette.subtle }]}>
                          {String(idx + 1).padStart(2, '0')}
                        </Text>
                      )}
                    </View>

                    <View style={styles.cardCopy}>
                      <View style={styles.scenarioMetaRow}>
                        <Text
                          style={[styles.scenarioDimText, { color: pine }]}
                          numberOfLines={1}
                        >
                          {DIMENSION_META[sc.dimension].label}
                        </Text>
                        <Text
                          style={[
                            styles.scenarioTimeText,
                            { color: completed ? pine : palette.subtle },
                            WEB_NOWRAP_STYLE,
                          ]}
                        >
                          约 {sc.estimatedMinutes} 分钟 ·{' '}
                          {completed ? `通关 ${attempts} 次` : '待挑战'}
                        </Text>
                      </View>
                      <Text
                        style={[styles.cardTitle, { color: palette.ink }]}
                        numberOfLines={1}
                      >
                        {sc.title}
                      </Text>
                      <Text
                        style={[styles.cardSummary, { color: palette.muted }]}
                        numberOfLines={1}
                      >
                        {sc.subtitle}
                      </Text>
                    </View>

                    <View
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { practiceChevron: '1' } } as Record<string, unknown>)
                        : {})}
                    >
                      <ChevronIcon size={15} color={palette.subtle} />
                    </View>
                  </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 14,
  },
  subTabBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 2,
    paddingTop: 2,
  },
  subTabTrack: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
    paddingBottom: 7,
  },
  subTabBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  subTabLabel: {
    fontSize: 15,
    letterSpacing: -0.15,
  },
  subTabCountPill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
  },
  subTabCountText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  subTabIndicator: {
    position: 'absolute',
    left: 0,
    bottom: 0,
    height: 2.5,
    borderRadius: radius.pill,
  },
  subTabMeta: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  bodyStack: {
    gap: 16,
  },
  heroCard: {
    borderRadius: 22,
    borderWidth: 1,
    padding: 16,
    gap: 12,
    overflow: 'hidden',
  },
  heroCardWide: {
    padding: 20,
    gap: 14,
  },
  heroHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroKickerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    flexShrink: 1,
  },
  heroBreathDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  heroKickerText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
  },
  shuffleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexShrink: 0,
  },
  shuffleBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  heroCopyBlock: {
    gap: 5,
  },
  heroTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '800',
  },
  heroTitleWide: {
    fontSize: 18.5,
    lineHeight: 26,
  },
  heroSummary: {
    fontSize: 12.5,
    lineHeight: 19,
  },
  heroActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
  heroActionsWide: {
    justifyContent: 'flex-start',
  },
  heroPrimaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    overflow: 'hidden',
  },
  heroSecondaryBtn: {
    flex: 1,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
  },
  heroBtnWide: {
    flex: 0,
    minWidth: 148,
  },
  heroPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  heroSecondaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  groupsStack: {
    gap: 16,
  },
  bookGroupBlock: {
    gap: 9,
  },
  bookGroupHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 4,
  },
  bookGroupTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  bookGroupTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  bookGroupCount: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  cardsList: {
    gap: 9,
  },
  cardsGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  cardGridCell: {
    width: '49%',
    ...(Platform.OS === 'web'
      ? ({ width: 'calc(50% - 6px)' } as unknown as ViewStyle)
      : {}),
  },
  floatingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    paddingHorizontal: 13,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  cardPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.985 }],
  },
  numSquircle: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scenarioSquircle: {
    width: 36,
    height: 36,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  numText: {
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  cardCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  cardTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    minWidth: 0,
    fontFamily: DAWN_SERIF,
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 20,
  },
  typeBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  typeBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    lineHeight: 13,
  },
  cardSummary: {
    fontSize: 12,
    lineHeight: 17,
  },
  scenarioMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  scenarioDimText: {
    fontSize: 11.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  scenarioTimeText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  progressCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
  },
  progressHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  progressCount: {
    fontSize: 12.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  progressTrack: {
    height: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  emptyGlassCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 20,
    paddingVertical: 26,
    alignItems: 'center',
    gap: 10,
  },
  emptyIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 320,
  },
  emptyActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 6,
  },
  emptyActionBtn: {
    paddingHorizontal: 16,
  },
  pressed: {
    opacity: 0.78,
  },
});
