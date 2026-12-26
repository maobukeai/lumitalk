import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import {
  CheckIcon,
  ChevronIcon,
  CopyIcon,
  LockIcon,
  ScreenShell,
  SparkIcon,
  SubpageBar,
  useReduceMotion,
} from '../src/components';
import { useAppTheme } from '../src/components/useAppTheme';
import { copyTextToClipboard } from '../src/platform/clipboard';
import {
  THOUGHT_FIELD_MAX_LENGTH,
  useAppStore,
  validateThoughtRecordInput,
  type ThoughtFieldKey,
} from '../src/state/useAppStore';
import { colors, radius, resolveTouchHitSlop, typography, type AppSurfacePalette } from '../src/theme/tokens';

const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;
const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

const THOUGHT_WEB_CSS_ID = 'lumitalk-thought-plan-a-css';

function ensureThoughtWebCss(): void {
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
  if (doc.getElementById(THOUGHT_WEB_CSS_ID)) return;
  const el = doc.createElement('style');
  el.id = THOUGHT_WEB_CSS_ID;
  el.textContent = `
@keyframes ltThoughtSheetIn {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.98); }
  68% { opacity: 1; transform: translate3d(0, -1.5px, 0) scale(1.003); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltThoughtViewSwap {
  0% { opacity: 0; transform: translate3d(0, 9px, 0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltThoughtDotPulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.28); }
}
@keyframes ltThoughtDotDone {
  0% { transform: scale(0.7); }
  58% { transform: scale(1.26); }
  100% { transform: scale(1); }
}
@keyframes ltThoughtSegPop {
  0% { transform: scaleX(0.65); opacity: 0.45; }
  65% { transform: scaleX(1.03); opacity: 1; }
  100% { transform: scaleX(1); opacity: 1; }
}
@keyframes ltThoughtChipPop {
  0% { transform: scale(0.90); }
  58% { transform: scale(1.07); }
  100% { transform: scale(1); }
}
@keyframes ltThoughtSaveSheen {
  0%, 66% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  78% { opacity: 0.42; }
  100% { transform: translateX(230%) skewX(-18deg); opacity: 0; }
}
@keyframes ltThoughtJustSaved {
  0% { transform: scale(0.975); filter: brightness(1.08); }
  50% { transform: scale(1.012); filter: brightness(1.04); }
  100% { transform: scale(1); filter: brightness(1); }
}
[data-thought-sheet="1"] {
  animation: ltThoughtSheetIn 0.36s cubic-bezier(0.22, 1.15, 0.36, 1) both;
}
[data-thought-view="1"] {
  animation: ltThoughtViewSwap 0.26s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-thought-dot="focus"] {
  animation: ltThoughtDotPulse 1.8s ease-in-out infinite;
}
[data-thought-dot="done"] {
  animation: ltThoughtDotDone 0.28s cubic-bezier(0.22, 1.38, 0.36, 1);
}
[data-thought-seg="filled"] {
  animation: ltThoughtSegPop 0.30s cubic-bezier(0.22, 1.28, 0.36, 1);
}
[data-thought-chip="1"] {
  transition: transform 0.17s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}
[data-thought-chip="1"]:hover {
  transform: translateY(-1px);
}
[data-thought-chip="1"]:active {
  transform: scale(0.95);
}
[data-thought-chip-state="active"] {
  animation: ltThoughtChipPop 0.24s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-thought-input-shell="1"] {
  transition: border-color 0.2s ease, background-color 0.2s ease, box-shadow 0.22s ease;
}
[data-thought-save-btn="1"] {
  position: relative;
  overflow: hidden;
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.18s ease, box-shadow 0.22s ease;
}
[data-thought-save-btn="1"]:hover {
  transform: translateY(-1px);
  filter: brightness(1.04);
}
[data-thought-save-btn="1"]:active {
  transform: scale(0.97);
}
[data-thought-save-ready="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 42%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.42), transparent);
  animation: ltThoughtSaveSheen 4.2s ease-in-out infinite;
}
[data-thought-hist-card="1"] {
  animation: ltThoughtSheetIn 0.34s cubic-bezier(0.22, 1.15, 0.36, 1) both;
  transition: transform 0.22s cubic-bezier(0.22, 1.24, 0.36, 1), box-shadow 0.22s ease;
}
[data-thought-hist-card="1"]:hover {
  transform: translateY(-2px);
}
[data-thought-just-saved="1"] {
  animation: ltThoughtJustSaved 0.6s cubic-bezier(0.22, 1.3, 0.36, 1) !important;
}
[data-thought-copy="1"] {
  transition: transform 0.16s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease;
}
[data-thought-copy="1"]:hover {
  transform: translateY(-1px);
}
[data-thought-copy="1"]:active {
  transform: scale(0.95);
}
@media (prefers-reduced-motion: reduce) {
  [data-thought-sheet="1"],
  [data-thought-view="1"],
  [data-thought-dot="focus"],
  [data-thought-dot="done"],
  [data-thought-seg="filled"],
  [data-thought-chip-state="active"],
  [data-thought-save-ready="1"]::after,
  [data-thought-hist-card="1"],
  [data-thought-just-saved="1"] {
    animation: none !important;
  }
  [data-thought-chip="1"],
  [data-thought-input-shell="1"],
  [data-thought-save-btn="1"],
  [data-thought-hist-card="1"],
  [data-thought-copy="1"] {
    transition: none !important;
  }
}
`;
  doc.head.appendChild(el);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(25, 94, 71, ${alpha})`;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function formatRecordTimestamp(date: string, createdAt?: string): string {
  if (createdAt) {
    const d = new Date(createdAt);
    if (!Number.isNaN(d.getTime())) {
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${m}/${day} ${hh}:${mm}`;
    }
  }
  return date;
}

const STEP_COLORS: Record<ThoughtFieldKey, string> = {
  fact: '#E8963B',
  feeling: '#DE6981',
  assumption: '#4B8BE0',
  actionableStep: '#2E9B6E',
};

const FEELING_CHIPS = [
  '有点焦虑',
  '委屈',
  '被冷落',
  '有点烦躁',
  '纠结',
  '失落',
] as const;

type ThoughtViewTab = 'write' | 'history';

export default function ThoughtScreen(): React.JSX.Element {
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);

  const recentThoughts = useAppStore((s) => s.recentThoughts);
  const submitThoughtRecord = useAppStore((s) => s.submitThoughtRecord);
  const showToast = useAppStore((s) => s.showToast);

  const [activeTab, setActiveTab] = useState<ThoughtViewTab>('write');
  const [segTrackWidth, setSegTrackWidth] = useState(0);
  const segAnim = useRef(new Animated.Value(0)).current;
  const viewFadeAnim = useRef(new Animated.Value(1)).current;

  const [fact, setFact] = useState('');
  const [feeling, setFeeling] = useState('');
  const [assumption, setAssumption] = useState('');
  const [actionableStep, setActionableStep] = useState('');
  const [focusedField, setFocusedField] = useState<ThoughtFieldKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<ThoughtFieldKey, string>>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [justSavedId, setJustSavedId] = useState<string | null>(null);
  const justSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    ensureThoughtWebCss();
    return () => {
      if (justSavedTimerRef.current) clearTimeout(justSavedTimerRef.current);
    };
  }, []);

  const segIndex = activeTab === 'write' ? 0 : 1;
  const segItemWidth = segTrackWidth > 8 ? (segTrackWidth - 6) / 2 : 0;

  useEffect(() => {
    if (reduceMotion) {
      segAnim.setValue(segIndex);
      viewFadeAnim.setValue(1);
      return;
    }
    Animated.spring(segAnim, {
      toValue: segIndex,
      damping: 20,
      stiffness: 250,
      mass: 0.78,
      useNativeDriver: Platform.OS !== 'web',
    }).start();

    viewFadeAnim.setValue(0);
    Animated.timing(viewFadeAnim, {
      toValue: 1,
      duration: 230,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [segIndex, reduceMotion, segAnim, viewFadeAnim]);

  const segTranslateX = segAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, segItemWidth],
  });

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/care' as Href);
    }
  };

  const clearFieldError = (field: ThoughtFieldKey) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleToggleFeelingChip = (chip: string) => {
    setFeeling((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return chip;
      const parts = trimmed.split(/[、，,]/).map((p) => p.trim()).filter(Boolean);
      if (parts.includes(chip)) {
        return parts.filter((p) => p !== chip).join('、');
      }
      return `${trimmed}、${chip}`;
    });
    clearFieldError('feeling');
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const validation = validateThoughtRecordInput({
      fact,
      feeling,
      assumption,
      actionableStep,
    });

    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      showToast(validation.message, 'warning');
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const saved = await submitThoughtRecord(validation.cleaned);
      // 仅在 Store 与数据库明确保存成功后才清空 4 个草稿输入框；失败时原样保留全部草稿
      if (saved) {
        setFact('');
        setFeeling('');
        setAssumption('');
        setActionableStep('');
        setFieldErrors({});
        setFocusedField(null);
        const latestTopId = useAppStore.getState().recentThoughts[0]?.id ?? null;
        setActiveTab('history');
        if (latestTopId) {
          setJustSavedId(latestTopId);
          if (justSavedTimerRef.current) clearTimeout(justSavedTimerRef.current);
          justSavedTimerRef.current = setTimeout(() => setJustSavedId(null), 1100);
        }
      }
    } catch {
      // 异常时同样保留全部 4 个草稿，错误提示已由 Store 统一呈现
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecord = async (record: (typeof recentThoughts)[number]) => {
    const text = [
      `【思维手账 · ${formatRecordTimestamp(record.date, record.createdAt)}】`,
      `事实：${record.fact}`,
      `感受：${record.feeling}`,
      `猜测：${record.assumption}`,
      `行动：${record.actionableStep}`,
    ].join('\n');
    const ok = await copyTextToClipboard(text);
    if (ok) {
      showToast('已复制这篇手账', 'success');
    } else {
      showToast('复制失败，请手动长按选取', 'warning');
    }
  };

  const values: Record<ThoughtFieldKey, string> = {
    fact,
    feeling,
    assumption,
    actionableStep,
  };
  const setters: Record<ThoughtFieldKey, (v: string) => void> = {
    fact: setFact,
    feeling: setFeeling,
    assumption: setAssumption,
    actionableStep: setActionableStep,
  };

  const lengths: Record<ThoughtFieldKey, number> = {
    fact: fact.trim().length,
    feeling: feeling.trim().length,
    assumption: assumption.trim().length,
    actionableStep: actionableStep.trim().length,
  };

  const fieldMeta: ReadonlyArray<{
    key: ThoughtFieldKey;
    title: string;
    hint: string;
    placeholder: string;
    multiline: boolean;
    color: string;
  }> = [
    {
      key: 'fact',
      title: '客观事实',
      hint: '你们说了什么、做了什么',
      placeholder: '例如：发出的消息两小时还没收到回复',
      multiline: true,
      color: STEP_COLORS.fact,
    },
    {
      key: 'feeling',
      title: '此刻感受',
      hint: '点选或写下真实情绪',
      placeholder: '例如：有点焦虑、隐约觉得被冷落',
      multiline: false,
      color: STEP_COLORS.feeling,
    },
    {
      key: 'assumption',
      title: '我的猜测',
      hint: '还有什么其他解释',
      placeholder: '例如：我猜是不是刚才哪句话说得不太好',
      multiline: false,
      color: STEP_COLORS.assumption,
    },
    {
      key: 'actionableStep',
      title: '可控下一步',
      hint: '想为自己做点什么或怎么说',
      placeholder: '例如：先放下手机去洗个澡，不追发消息',
      multiline: false,
      color: STEP_COLORS.actionableStep,
    },
  ];

  const validFilledCount = fieldMeta.filter(
    (m) => lengths[m.key] > 0 && lengths[m.key] <= THOUGHT_FIELD_MAX_LENGTH
  ).length;
  const allReady = validFilledCount === 4;

  const resolveErrorText = (key: ThoughtFieldKey, title: string): string | null => {
    if (fieldErrors[key]) return fieldErrors[key] ?? null;
    if (lengths[key] > THOUGHT_FIELD_MAX_LENGTH) {
      return `「${title}」最多 ${THOUGHT_FIELD_MAX_LENGTH} 字，当前 ${lengths[key]} 字，请精简后再保存`;
    }
    return null;
  };

  const accent = isDark ? '#35D394' : palette.pine;
  const accentInk = isDark ? '#081C14' : '#FFFFFF';

  const nativeViewStyle =
    Platform.OS !== 'web' && !reduceMotion
      ? {
          opacity: viewFadeAnim.interpolate({
            inputRange: [0, 1],
            outputRange: [0.35, 1],
          }),
          transform: [
            {
              translateY: viewFadeAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [10, 0],
              }),
            },
          ],
        }
      : undefined;

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      {/* 朝霞宣纸 / 暗夜琉璃氛围微光层 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: isDark
                  ? 'radial-gradient(ellipse 84% 42% at 22% 0%, rgba(53,211,148,0.13) 0%, transparent 65%), radial-gradient(ellipse 75% 42% at 86% 36%, rgba(90,152,255,0.09) 0%, transparent 66%)'
                  : 'radial-gradient(ellipse 88% 42% at 15% 0%, rgba(25,94,71,0.08) 0%, transparent 65%), radial-gradient(ellipse 80% 42% at 88% 34%, rgba(232,150,59,0.085) 0%, transparent 66%)',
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
              opacity: 0.2,
              backgroundImage: isDark
                ? 'radial-gradient(rgba(255,255,255,0.08) 0.55px, transparent 0.55px)'
                : 'radial-gradient(rgba(25,40,34,0.07) 0.55px, transparent 0.55px)',
              backgroundSize: '16px 16px',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <ScreenShell
        maxWidthVariant="reading"
        style={styles.shellBg}
        contentContainerStyle={styles.shellContent}
      >
        <SubpageBar
          title="思维手账"
          onBack={handleBack}
          backLabel="返回"
          right={
            <View style={styles.privacyPill}>
              <LockIcon size={11.5} color={isDark ? '#6FF0BC' : palette.pine} />
              <Text style={styles.privacyPillText}>本机私密</Text>
            </View>
          }
        />

        {/* 方案 A · 顶部 2 段弹簧滑块（写一篇 / 历史手账） */}
        <View
          testID="thought-segment-bar"
          style={styles.segmentTrack}
          accessibilityRole="tablist"
          onLayout={(e) => setSegTrackWidth(e.nativeEvent.layout.width)}
        >
          {segItemWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.segmentThumb,
                {
                  width: segItemWidth,
                  transform: [{ translateX: segTranslateX }],
                },
              ]}
            />
          ) : null}

          {(
            [
              ['write', '写一篇'],
              ['history', recentThoughts.length > 0 ? `历史手账 ${recentThoughts.length}` : '历史手账'],
            ] as const
          ).map(([key, label]) => {
            const selected = activeTab === key;
            return (
              <Pressable
                key={key}
                testID={`thought-tab-${key}`}
                onPress={() => setActiveTab(key)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={label}
                hitSlop={resolveTouchHitSlop(36)}
                style={styles.segmentBtn}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.segmentLabel, selected && styles.segmentLabelActive]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Animated.View
          key={`thought-pane-${activeTab}`}
          style={[styles.paneWrap, nativeViewStyle]}
          {...(Platform.OS === 'web' && !reduceMotion
            ? ({ dataSet: { thoughtView: '1' } } as Record<string, unknown>)
            : {})}
        >
          {activeTab === 'write' ? (
            <View style={styles.writeStack}>
              {/* 方案 A · 一张清透冰玻手账纸（左侧四色柔光脉络串联四段，告别问卷双框） */}
              <View
                testID="thought-journal-sheet"
                style={styles.journalGlassSheet}
                {...(Platform.OS === 'web' && !reduceMotion
                  ? ({ dataSet: { thoughtSheet: '1' } } as Record<string, unknown>)
                  : {})}
              >
                {/* 手账页眉：温柔导语 + 四色动态进度条 */}
                <View style={styles.sheetHeader}>
                  <View style={styles.sheetHeaderTop}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sheetLeadTitle}>
                      如果再聊一次，你想怎么说？
                    </Text>
                    <View
                      style={[
                        styles.progressCountBadge,
                        allReady && styles.progressCountBadgeDone,
                      ]}
                    >
                      <Text
                        style={[
                          styles.progressCountText,
                          allReady && styles.progressCountTextDone,
                        ]}
                      >
                        {allReady ? '4 / 4 齐备' : `${validFilledCount} / 4 已记`}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.progressRibbon}>
                    {fieldMeta.map((m) => {
                      const filled =
                        lengths[m.key] > 0 && lengths[m.key] <= THOUGHT_FIELD_MAX_LENGTH;
                      return (
                        <View
                          key={m.key}
                          style={[
                            styles.progressRibbonSeg,
                            {
                              backgroundColor: filled
                                ? m.color
                                : hexToRgba(m.color, isDark ? 0.2 : 0.18),
                            },
                          ]}
                          {...(Platform.OS === 'web' && filled && !reduceMotion
                            ? ({ dataSet: { thoughtSeg: 'filled' } } as Record<string, unknown>)
                            : {})}
                        />
                      );
                    })}
                  </View>
                </View>

                {/* 左侧四色时间线 + 4 步柔和书写槽 */}
                <View style={styles.threadContainer}>
                  <View pointerEvents="none" style={styles.threadLine} />

                  {fieldMeta.map((m) => {
                    const val = values[m.key];
                    const len = lengths[m.key];
                    const isFocused = focusedField === m.key;
                    const isFilled = len > 0 && len <= THOUGHT_FIELD_MAX_LENGTH;
                    const isOver = len > THOUGHT_FIELD_MAX_LENGTH;
                    const errText = resolveErrorText(m.key, m.title);
                    const showCounter = isFocused || len >= 600 || isOver;

                    return (
                      <View key={m.key} style={styles.threadStep}>
                        {/* 左侧柔光状态点 */}
                        <View
                          style={[
                            styles.threadDot,
                            {
                              backgroundColor:
                                isFilled || isFocused
                                  ? m.color
                                  : hexToRgba(m.color, isDark ? 0.42 : 0.36),
                              ...(Platform.OS === 'web' && (isFilled || isFocused)
                                ? ({
                                    boxShadow: `0 0 ${isFocused ? 11 : 7}px ${hexToRgba(
                                      m.color,
                                      isFocused ? 0.72 : 0.5
                                    )}`,
                                  } as unknown as ViewStyle)
                                : {}),
                            },
                          ]}
                          {...(Platform.OS === 'web' && !reduceMotion
                            ? ({
                                dataSet: {
                                  thoughtDot: isFocused
                                    ? 'focus'
                                    : isFilled
                                      ? 'done'
                                      : 'idle',
                                },
                              } as Record<string, unknown>)
                            : {})}
                        >
                          {isFilled && !isFocused ? (
                            <CheckIcon size={8} color="#FFFFFF" strokeWidth={3} />
                          ) : null}
                        </View>

                        <View style={styles.stepContentCol}>
                          <View style={styles.stepTitleRow}>
                            <Text style={styles.stepTitle}>{m.title}</Text>
                            {showCounter ? (
                              <Text
                                style={[
                                  styles.stepCounter,
                                  isOver && styles.stepCounterOver,
                                ]}
                              >
                                {len} / {THOUGHT_FIELD_MAX_LENGTH}
                              </Text>
                            ) : (
                              <Text style={styles.stepSubtitle} numberOfLines={1}>
                                {m.hint}
                              </Text>
                            )}
                          </View>

                          {/* 第 2 步「此刻感受」专属：轻点即填情绪微胶囊 */}
                          {m.key === 'feeling' ? (
                            <ScrollView
                              horizontal
                              showsHorizontalScrollIndicator={false}
                              style={
                                Platform.OS === 'web'
                                  ? ({
                                      maskImage:
                                        'linear-gradient(90deg, #000 0%, #000 88%, transparent 100%)',
                                      WebkitMaskImage:
                                        'linear-gradient(90deg, #000 0%, #000 88%, transparent 100%)',
                                    } as unknown as ViewStyle)
                                  : undefined
                              }
                              contentContainerStyle={[styles.emotionRail, { paddingRight: 20 }]}
                            >
                              {FEELING_CHIPS.map((chip) => {
                                const picked = feeling.includes(chip);
                                return (
                                  <Pressable
                                    key={chip}
                                    onPress={() => handleToggleFeelingChip(chip)}
                                    accessibilityRole="button"
                                    accessibilityState={{ selected: picked }}
                                    accessibilityLabel={`情绪词：${chip}`}
                                    hitSlop={resolveTouchHitSlop(28)}
                                    {...(Platform.OS === 'web'
                                      ? ({
                                          dataSet: {
                                            thoughtChip: '1',
                                            ...(picked && !reduceMotion
                                              ? { thoughtChipState: 'active' }
                                              : {}),
                                          },
                                        } as Record<string, unknown>)
                                      : {})}
                                    style={({ pressed }) => [
                                      styles.emotionChip,
                                      picked && {
                                        backgroundColor: hexToRgba(
                                          m.color,
                                          isDark ? 0.24 : 0.14
                                        ),
                                        borderColor: hexToRgba(
                                          m.color,
                                          isDark ? 0.5 : 0.36
                                        ),
                                      },
                                      pressed && styles.tactilePressed,
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.emotionChipText,
                                        picked && {
                                          color: isDark ? '#FF9EB2' : '#B73854',
                                          fontWeight: '700',
                                        },
                                      ]}
                                    >
                                      {chip}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </ScrollView>
                          ) : null}

                          {/* 无双层套娃边框的柔和书写槽 */}
                          <View
                            style={[
                              styles.inputWell,
                              isFocused && {
                                borderColor: hexToRgba(m.color, isDark ? 0.58 : 0.45),
                                backgroundColor: isDark
                                  ? 'rgba(255, 255, 255, 0.065)'
                                  : 'rgba(255, 255, 255, 0.88)',
                                ...(Platform.OS === 'web'
                                  ? ({
                                      boxShadow: `0 0 0 3px ${hexToRgba(
                                        m.color,
                                        isDark ? 0.14 : 0.1
                                      )}`,
                                    } as unknown as ViewStyle)
                                  : {}),
                              },
                              !isFocused &&
                                isFilled && {
                                  borderColor: hexToRgba(
                                    m.color,
                                    isDark ? 0.26 : 0.22
                                  ),
                                },
                              Boolean(errText) && styles.inputWellError,
                            ]}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { thoughtInputShell: '1' } } as Record<string, unknown>)
                              : {})}
                          >
                            <TextInput
                              accessibilityLabel={m.title}
                              editable={!submitting}
                              value={val}
                              onFocus={() => setFocusedField(m.key)}
                              onBlur={() =>
                                setFocusedField((cur) => (cur === m.key ? null : cur))
                              }
                              onChangeText={(text) => {
                                setters[m.key](text);
                                clearFieldError(m.key);
                              }}
                              placeholder={m.placeholder}
                              placeholderTextColor={palette.subtle}
                              multiline={m.multiline}
                              textAlignVertical={m.multiline ? 'top' : 'center'}
                              style={[
                                styles.inputField,
                                m.multiline && styles.inputFieldMulti,
                                Platform.OS === 'web'
                                  ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
                                  : null,
                              ]}
                            />
                          </View>

                          {errText ? (
                            <Text
                              style={styles.fieldErrorText}
                              accessibilityRole="alert"
                            >
                              {errText}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              </View>

              {/* 底部松绿流光保存胶囊 */}
              <Pressable
                testID="thought-save-btn"
                onPress={() => void handleSubmit()}
                disabled={submitting}
                accessibilityRole="button"
                accessibilityLabel="保存这篇手账"
                {...(Platform.OS === 'web'
                  ? ({
                      dataSet: {
                        thoughtSaveBtn: '1',
                        ...(allReady && !reduceMotion ? { thoughtSaveReady: '1' } : {}),
                      },
                    } as Record<string, unknown>)
                  : {})}
                style={({ pressed }) => [
                  styles.saveBtn,
                  { backgroundColor: accent },
                  allReady && styles.saveBtnReady,
                  (submitting || pressed) && styles.tactilePressed,
                ]}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={accentInk} />
                ) : (
                  <Text style={[styles.saveBtnText, { color: accentInk }]}>
                    {allReady ? '保存这篇手账 ✓' : '保存这篇手账'}
                  </Text>
                )}
              </Pressable>
            </View>
          ) : (
            <View style={styles.historyStack}>
              {recentThoughts.length === 0 ? (
                <View
                  style={styles.historyEmptyCard}
                  {...(Platform.OS === 'web' && !reduceMotion
                    ? ({ dataSet: { thoughtSheet: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <View style={styles.emptyMedallion}>
                    <SparkIcon size={18} color={isDark ? '#6FF0BC' : palette.pine} />
                  </View>
                  <Text {...DAWN_SERIF_WEB_ATTR} style={styles.emptyTitle}>
                    还没有保存过思维手账
                  </Text>
                  <Text style={styles.emptySub}>
                    用四句话把情绪和事实分开，保存后随时可以在这里回看当时的自己。
                  </Text>
                  <Pressable
                    onPress={() => setActiveTab('write')}
                    accessibilityRole="button"
                    accessibilityLabel="去写第一篇思维手账"
                    style={({ pressed }) => [
                      styles.emptyActionBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={styles.emptyActionText}>去写第一篇</Text>
                    <ChevronIcon size={13} color={isDark ? '#6FF0BC' : palette.pine} />
                  </Pressable>
                </View>
              ) : (
                recentThoughts.map((record, idx) => {
                  const isJustSaved = justSavedId === record.id;
                  return (
                    <View
                      key={record.id}
                      style={[
                        styles.historyGlassCard,
                        isJustSaved && styles.historyCardHighlight,
                        Platform.OS === 'web' && !reduceMotion
                          ? ({
                              animationDelay: `${Math.min(idx, 6) * 55}ms`,
                            } as unknown as ViewStyle)
                          : undefined,
                      ]}
                      {...(Platform.OS === 'web'
                        ? ({
                            dataSet: {
                              thoughtHistCard: '1',
                              ...(isJustSaved && !reduceMotion
                                ? { thoughtJustSaved: '1' }
                                : {}),
                            },
                          } as Record<string, unknown>)
                        : {})}
                    >
                      <View style={styles.historyCardHead}>
                        <View style={styles.historyBadge}>
                          <Text style={styles.historyBadgeText}>
                            {isJustSaved ? '刚刚保存' : '思维手账'}
                          </Text>
                        </View>
                        <Text style={styles.historyDateText}>
                          {formatRecordTimestamp(record.date, record.createdAt)}
                        </Text>
                      </View>

                      <View style={styles.historyRows}>
                        {(
                          [
                            ['事实', STEP_COLORS.fact, record.fact, false],
                            ['感受', STEP_COLORS.feeling, record.feeling, false],
                            ['猜测', STEP_COLORS.assumption, record.assumption, false],
                            ['行动', STEP_COLORS.actionableStep, record.actionableStep, true],
                          ] as const
                        ).map(([lbl, col, text, isAction]) => (
                          <View
                            key={lbl}
                            style={[
                              styles.historyRow,
                              isAction && styles.historyActionBox,
                            ]}
                          >
                            <View
                              style={[styles.historyDot, { backgroundColor: col }]}
                            />
                            <Text style={styles.historyKey}>{lbl}</Text>
                            <Text
                              style={[
                                styles.historyValue,
                                isAction && styles.historyActionValue,
                              ]}
                            >
                              {text}
                            </Text>
                          </View>
                        ))}
                      </View>

                      <View style={styles.historyCardFooter}>
                        <Pressable
                          onPress={() => void handleCopyRecord(record)}
                          accessibilityRole="button"
                          accessibilityLabel="复制这篇思维手账"
                          hitSlop={resolveTouchHitSlop(32)}
                          {...(Platform.OS === 'web'
                            ? ({ dataSet: { thoughtCopy: '1' } } as Record<string, unknown>)
                            : {})}
                          style={({ pressed }) => [
                            styles.historyCopyBtn,
                            pressed && styles.tactilePressed,
                          ]}
                        >
                          <CopyIcon
                            size={12.5}
                            color={isDark ? '#6FF0BC' : palette.pine}
                          />
                          <Text style={styles.historyCopyText}>复制复盘</Text>
                        </Pressable>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          )}
        </Animated.View>
      </ScreenShell>
    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const dangerColor = isDark ? '#FF7B66' : colors.status.danger;
  const dividerColor = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.07)';
  const glassCardBase: ViewStyle = {
    backgroundColor: isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.95)',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(25, 94, 71, 0.11)',
    ...(Platform.OS === 'web'
      ? ({
          backgroundImage: isDark
            ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
            : 'linear-gradient(180deg, rgba(255, 253, 249, 0.96) 0%, rgba(249, 246, 238, 0.98) 100%)',
          backdropFilter: 'blur(22px) saturate(155%)',
          WebkitBackdropFilter: 'blur(22px) saturate(155%)',
          boxShadow: isDark
            ? '0 14px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
            : '0 8px 26px rgba(24, 36, 28, 0.055), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        }),
  };

  return StyleSheet.create({
    root: {
      flex: 1,
      position: 'relative',
      overflow: 'hidden',
    },
    shellBg: {
      backgroundColor: 'transparent',
    },
    shellContent: {
      paddingTop: 4,
      paddingBottom: 48,
    },
    tactilePressed: {
      opacity: 0.88,
      transform: [{ scale: 0.965 }],
    },
    privacyPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.13)' : 'rgba(25, 94, 71, 0.08)',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? 'rgba(53, 211, 148, 0.22)' : 'transparent',
    },
    privacyPillText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#6FF0BC' : palette.pine,
    },

    // 顶部 2 段弹簧滑块
    segmentTrack: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 94, 71, 0.06)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(25, 94, 71, 0.10)',
      borderRadius: 16,
      padding: 3,
      marginBottom: 14,
    },
    segmentThumb: {
      position: 'absolute',
      top: 3,
      bottom: 3,
      left: 3,
      borderRadius: 13,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.14)' : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'transparent',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 4px 12px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.16)'
              : '0 3px 10px rgba(24,36,30,0.07), 0 1px 2px rgba(24,36,30,0.04)',
          } as unknown as ViewStyle)
        : {
            shadowColor: '#18241E',
            shadowOpacity: isDark ? 0.28 : 0.08,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }),
    },
    segmentBtn: {
      flex: 1,
      minHeight: 35,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 13,
      zIndex: 1,
    },
    segmentLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    segmentLabelActive: {
      color: isDark ? '#6FF0BC' : palette.pine,
      fontWeight: '700',
    },

    paneWrap: {
      flex: 1,
    },
    writeStack: {
      gap: 14,
    },

    // 一张清透冰玻手账纸
    journalGlassSheet: {
      ...glassCardBase,
      borderRadius: 22,
      paddingHorizontal: 16,
      paddingVertical: 16,
      gap: 14,
    },
    sheetHeader: {
      gap: 10,
      paddingBottom: 12,
      borderBottomWidth: 1,
      borderBottomColor: dividerColor,
    },
    sheetHeaderTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    sheetLeadTitle: {
      flex: 1,
      fontFamily: DAWN_SERIF,
      fontSize: 16.5,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 23,
    },
    progressCountBadge: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(25, 94, 71, 0.07)',
      flexShrink: 0,
    },
    progressCountBadgeDone: {
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.18)' : 'rgba(25, 94, 71, 0.13)',
    },
    progressCountText: {
      fontSize: 11,
      fontWeight: '700',
      color: palette.muted,
      fontVariant: ['tabular-nums'],
    },
    progressCountTextDone: {
      color: isDark ? '#6FF0BC' : palette.pine,
    },
    progressRibbon: {
      flexDirection: 'row',
      gap: 6,
    },
    progressRibbonSeg: {
      flex: 1,
      height: 4,
      borderRadius: 2,
    },

    // 左侧四色脉络 + 四段书写槽
    threadContainer: {
      position: 'relative',
      gap: 16,
    },
    threadLine: {
      position: 'absolute',
      left: 6.5,
      top: 12,
      bottom: 12,
      width: 1.5,
      backgroundColor: dividerColor,
    },
    threadStep: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 12,
    },
    threadDot: {
      width: 14,
      height: 14,
      borderRadius: 7,
      marginTop: 4,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      zIndex: 1,
    },
    stepContentCol: {
      flex: 1,
      minWidth: 0,
      gap: 7,
    },
    stepTitleRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 8,
    },
    stepTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    stepSubtitle: {
      flex: 1,
      textAlign: 'right',
      fontSize: 11.5,
      color: palette.muted,
    },
    stepCounter: {
      fontSize: 11,
      color: palette.subtle,
      fontVariant: ['tabular-nums'],
    },
    stepCounterOver: {
      color: dangerColor,
      fontWeight: '700',
    },
    emotionRail: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 1,
    },
    emotionChip: {
      minHeight: 28,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 94, 71, 0.05)',
      borderWidth: 1,
      borderColor: 'transparent',
      justifyContent: 'center',
    },
    emotionChipText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.muted,
    },
    inputWell: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: 'transparent',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(25, 94, 71, 0.038)',
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    inputWellError: {
      borderColor: dangerColor,
      backgroundColor: isDark ? 'rgba(255, 123, 102, 0.10)' : '#FFF7F5',
    },
    inputField: {
      minHeight: 26,
      fontSize: 13.5,
      lineHeight: 21,
      color: palette.ink,
      padding: 0,
    },
    inputFieldMulti: {
      minHeight: 56,
    },
    fieldErrorText: {
      fontSize: 11.5,
      lineHeight: 17,
      color: dangerColor,
    },

    // 底部流光保存按钮
    saveBtn: {
      minHeight: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 20,
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 8px 22px rgba(53, 211, 148, 0.28)'
              : '0 8px 22px rgba(25, 94, 71, 0.22)',
          } as unknown as ViewStyle)
        : {
            shadowColor: '#195E47',
            shadowOpacity: 0.22,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 3,
          }),
    },
    saveBtnReady: {
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 10px 28px rgba(53, 211, 148, 0.38)'
              : '0 10px 26px rgba(25, 94, 71, 0.30)',
          } as unknown as ViewStyle)
        : {}),
    },
    saveBtnText: {
      fontSize: 14.5,
      fontWeight: '700',
      letterSpacing: 0.2,
    },

    // 历史手账视图
    historyStack: {
      gap: 12,
    },
    historyEmptyCard: {
      ...glassCardBase,
      borderRadius: 22,
      paddingHorizontal: 20,
      paddingVertical: 28,
      alignItems: 'center',
      gap: 8,
    },
    emptyMedallion: {
      width: 44,
      height: 44,
      borderRadius: 15,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.08)',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 4,
    },
    emptyTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
    },
    emptySub: {
      fontSize: 12.5,
      lineHeight: 19,
      color: palette.muted,
      textAlign: 'center',
      maxWidth: 280,
    },
    emptyActionBtn: {
      marginTop: 8,
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 16,
      paddingVertical: 7,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.08)',
    },
    emptyActionText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#6FF0BC' : palette.pine,
    },
    historyGlassCard: {
      ...glassCardBase,
      borderRadius: 20,
      paddingHorizontal: 15,
      paddingVertical: 14,
      gap: 11,
    },
    historyCardHighlight: {
      borderColor: isDark ? 'rgba(53, 211, 148, 0.52)' : 'rgba(25, 94, 71, 0.42)',
    },
    historyCardHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    historyBadge: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.14)' : 'rgba(25, 94, 71, 0.08)',
    },
    historyBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: isDark ? '#6FF0BC' : palette.pine,
    },
    historyDateText: {
      fontSize: 11.5,
      color: palette.subtle,
      fontVariant: ['tabular-nums'],
    },
    historyRows: {
      gap: 8,
    },
    historyRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    historyActionBox: {
      marginTop: 2,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 12,
      backgroundColor: isDark ? 'rgba(46, 155, 110, 0.13)' : 'rgba(46, 155, 110, 0.075)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(46, 155, 110, 0.24)' : 'rgba(46, 155, 110, 0.16)',
    },
    historyDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
      marginTop: 7,
      flexShrink: 0,
    },
    historyKey: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.muted,
      lineHeight: 20,
      flexShrink: 0,
    },
    historyValue: {
      flex: 1,
      fontSize: 13.5,
      lineHeight: 20,
      color: palette.ink,
    },
    historyActionValue: {
      fontWeight: '600',
      color: isDark ? '#6FF0BC' : '#165842',
    },
    historyCardFooter: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: dividerColor,
    },
    historyCopyBtn: {
      minHeight: 30,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(53, 211, 148, 0.13)' : 'rgba(25, 94, 71, 0.075)',
    },
    historyCopyText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: isDark ? '#6FF0BC' : palette.pine,
    },
  });
}
