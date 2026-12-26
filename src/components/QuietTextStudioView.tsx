import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import type { RoleplayPreset } from '../content/coachPresets';
import { radius, resolveTouchHitSlop } from '../theme/tokens';
import {
  BookIcon,
  ChevronIcon,
  KeyboardIcon,
  MicIcon,
  SparkIcon,
} from './Icons';
import { useReduceMotion } from './ScreenShell';
import {
  buildPresetMetaHint,
  formatReadTogetherSubtitle,
  formatTextConnectionSubtitle,
  resolvePresetVisualTone,
  type PresetVisualTone,
} from './quietTextStudioLogic';
import { useAppTheme } from './useAppTheme';

export type QuietStudioTab = 'roleplay' | 'advisor';

export interface QuietStudioCareProfile {
  id: string;
  nickname: string;
  relationship: string;
}

export interface QuietTextStudioViewProps {
  isWide: boolean;
  isTextOnlineReady: boolean;
  endpointName?: string | null;
  quietTab: QuietStudioTab;
  onSelectTab: (tab: QuietStudioTab) => void;
  onBackToVoice: () => void;
  boundPassageBanner?: React.ReactNode;
  hasCurrentDoc: boolean;
  activeBookTitle?: string | null;
  activeChapterTitle?: string | null;
  currentDocTitle?: string | null;
  presets: readonly RoleplayPreset[];
  roleplayLoading: boolean;
  onStartReadTogether: () => void;
  onStartPresetChat: (presetId: string) => void;
  onSwitchPresetToVoice: (preset: RoleplayPreset) => void;
  advisorQuestion: string;
  onChangeAdvisorQuestion: (text: string) => void;
  advisorIntents: readonly string[];
  advisorIntent: string;
  onSelectAdvisorIntent: (intent: string) => void;
  careProfiles: readonly QuietStudioCareProfile[];
  advisorProfileId: string | null;
  onSelectAdvisorProfile: (profileId: string | null) => void;
  hasSelectedProfile: boolean;
  advisorLoading: boolean;
  onOpenAdvisorPreview: () => void;
  advisorResultSlot?: React.ReactNode;
}

const QUIET_STUDIO_CSS_ID = 'qingyu-quiet-text-studio-motion-css';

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

function ensureQuietStudioMotionCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(QUIET_STUDIO_CSS_ID)) return;
  const styleEl = document.createElement('style');
  styleEl.id = QUIET_STUDIO_CSS_ID;
  styleEl.textContent = `
@keyframes qtReveal {
  0% { opacity: 0; transform: translateY(10px) scale(0.99); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes qtTabPaneIn {
  0% { opacity: 0; transform: translateY(6px); }
  100% { opacity: 1; transform: translateY(0); }
}
@keyframes qtSheen {
  0%, 74% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  84% { opacity: 0.45; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-qt-reveal="1"] {
  animation: qtReveal 0.30s cubic-bezier(0.22, 1.16, 0.36, 1) both;
}
[data-qt-pane="1"] {
  animation: qtTabPaneIn 0.24s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-qt-card="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.26, 0.36, 1), border-color 0.2s ease, box-shadow 0.22s ease;
}
[data-qt-card="1"]:hover {
  transform: translateY(-2px);
}
[data-qt-hero="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.26, 0.36, 1), box-shadow 0.22s ease, border-color 0.2s ease;
  cursor: pointer;
}
[data-qt-hero="1"]:hover {
  transform: translateY(-1.5px);
}
[data-qt-hero="1"]:active {
  transform: scale(0.985);
}
[data-qt-pill="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), opacity 0.18s ease, box-shadow 0.2s ease, background-color 0.18s ease;
  cursor: pointer;
}
[data-qt-pill="1"]:hover {
  transform: translateY(-1px) scale(1.015);
}
[data-qt-pill="1"]:active {
  transform: scale(0.96);
}
[data-qt-voice-btn="day"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), background-color 0.18s ease, color 0.18s ease;
  cursor: pointer;
}
[data-qt-voice-btn="day"]:hover {
  background-color: rgba(25, 94, 71, 0.11);
  transform: scale(1.06);
}
[data-qt-voice-btn="dark"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.30, 0.36, 1), background-color 0.18s ease, color 0.18s ease;
  cursor: pointer;
}
[data-qt-voice-btn="dark"]:hover {
  background-color: rgba(71, 209, 158, 0.18);
  transform: scale(1.06);
}
[data-qt-voice-btn]:active {
  transform: scale(0.93);
}
[data-qt-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-qt-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.50), transparent);
  animation: qtSheen 4.4s ease-in-out infinite;
}
[data-qt-textarea="day"] {
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
}
[data-qt-textarea="day"]:focus-within {
  border-color: rgba(25, 94, 71, 0.34);
  background-color: rgba(255, 255, 255, 0.96);
  box-shadow: 0 0 0 3px rgba(25, 94, 71, 0.09);
}
[data-qt-textarea="dark"] {
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
}
[data-qt-textarea="dark"]:focus-within {
  border-color: rgba(71, 209, 158, 0.42);
  background-color: rgba(255, 255, 255, 0.09);
  box-shadow: 0 0 0 3px rgba(71, 209, 158, 0.14);
}
@media (prefers-reduced-motion: reduce) {
  [data-qt-reveal="1"],
  [data-qt-pane="1"],
  [data-qt-shimmer="1"]::after {
    animation: none !important;
  }
  [data-qt-card="1"],
  [data-qt-hero="1"],
  [data-qt-pill="1"],
  [data-qt-voice-btn],
  [data-qt-textarea] {
    transition: none !important;
  }
}
`;
  document.head.appendChild(styleEl);
}

function getToneColors(tone: PresetVisualTone, isDark: boolean) {
  if (isDark) {
    switch (tone) {
      case 'warm':
        return { bg: 'rgba(251, 191, 36, 0.15)', fg: '#FBBF24' };
      case 'sky':
        return { bg: 'rgba(96, 165, 250, 0.16)', fg: '#60A5FA' };
      case 'rose':
        return { bg: 'rgba(251, 113, 133, 0.16)', fg: '#FB7185' };
      case 'pine':
      default:
        return { bg: 'rgba(71, 209, 158, 0.15)', fg: '#47D19E' };
    }
  }
  switch (tone) {
    case 'warm':
      return { bg: 'rgba(194, 103, 40, 0.11)', fg: '#B85D1F' };
    case 'sky':
      return { bg: 'rgba(37, 99, 235, 0.09)', fg: '#2358C7' };
    case 'rose':
      return { bg: 'rgba(190, 75, 101, 0.10)', fg: '#B33D58' };
    case 'pine':
    default:
      return { bg: 'rgba(25, 94, 71, 0.10)', fg: '#195E47' };
  }
}

/**
 * 方案 A · 朝霞冰透写作台：
 * - 紧凑 2 合 1 顶栏 + 无框发光滑动下划线双 Tab（文字情景对练 / 帮我想一句）；
 * - 柔光冰玻「围绕本节打字聊」书桌卡（自动去重书名章节，带流光开聊主按钮）；
 * - 情景卡片主次归位：松绿「开始打字聊」主按钮 + 右上轻量圆形「🎤」快捷语音切钮；
 * - 桌面宽屏自动对齐为双列等宽等高网格，日夜双主题全适配。
 */
export function QuietTextStudioView({
  isWide,
  isTextOnlineReady,
  endpointName,
  quietTab,
  onSelectTab,
  onBackToVoice,
  boundPassageBanner,
  hasCurrentDoc,
  activeBookTitle,
  activeChapterTitle,
  currentDocTitle,
  presets,
  roleplayLoading,
  onStartReadTogether,
  onStartPresetChat,
  onSwitchPresetToVoice,
  advisorQuestion,
  onChangeAdvisorQuestion,
  advisorIntents,
  advisorIntent,
  onSelectAdvisorIntent,
  careProfiles,
  advisorProfileId,
  onSelectAdvisorProfile,
  hasSelectedProfile,
  advisorLoading,
  onOpenAdvisorPreview,
  advisorResultSlot,
}: QuietTextStudioViewProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [tabBarWidth, setTabBarWidth] = useState(0);
  const nativeUnderlineX = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    ensureQuietStudioMotionCss();
  }, []);

  const activeIndex = quietTab === 'roleplay' ? 0 : 1;

  useEffect(() => {
    if (Platform.OS === 'web' || tabBarWidth <= 0) return;
    const targetX = activeIndex * (tabBarWidth / 2);
    if (reduceMotion) {
      nativeUnderlineX.setValue(targetX);
      return;
    }
    Animated.spring(nativeUnderlineX, {
      toValue: targetX,
      tension: 280,
      friction: 24,
      useNativeDriver: true,
    }).start();
  }, [activeIndex, tabBarWidth, reduceMotion, nativeUnderlineX]);

  const connectionSubtitle = useMemo(
    () => formatTextConnectionSubtitle(isTextOnlineReady, endpointName),
    [isTextOnlineReady, endpointName]
  );

  const readTogetherSubtitle = useMemo(
    () => formatReadTogetherSubtitle(activeBookTitle, activeChapterTitle, currentDocTitle),
    [activeBookTitle, activeChapterTitle, currentDocTitle]
  );

  const pine = palette.pine;
  const pineBtnText = isDark ? '#071611' : '#FFFFFF';
  const pineSoft = isDark ? 'rgba(71, 209, 158, 0.16)' : 'rgba(25, 94, 71, 0.10)';
  const pineGlow = isDark ? 'rgba(71, 209, 158, 0.30)' : 'rgba(25, 94, 71, 0.24)';
  const glassBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(255, 255, 255, 0.82)';
  const glassBorder = isDark ? 'rgba(255, 255, 255, 0.095)' : 'rgba(25, 45, 36, 0.08)';
  const slotBg = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(25, 45, 36, 0.052)';
  const hairline = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(25, 45, 36, 0.085)';

  const glassWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(155%)',
          WebkitBackdropFilter: 'blur(20px) saturate(155%)',
          boxShadow: isDark
            ? `0 8px 24px rgba(0, 0, 0, 0.30), inset 0 1px 0 ${palette.specularRim}`
            : '0 4px 16px rgba(24, 38, 32, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
        } as unknown as ViewStyle)
      : null;

  const heroWebStyle: ViewStyle | null =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(165%)',
          WebkitBackdropFilter: 'blur(22px) saturate(165%)',
          backgroundImage: isDark
            ? 'radial-gradient(circle at 92% 16%, rgba(71, 209, 158, 0.22) 0%, transparent 56%), linear-gradient(135deg, rgba(24, 42, 35, 0.90) 0%, rgba(18, 30, 26, 0.94) 100%)'
            : 'radial-gradient(circle at 92% 16%, rgba(25, 94, 71, 0.13) 0%, transparent 56%), linear-gradient(135deg, rgba(255, 255, 255, 0.92) 0%, rgba(238, 247, 242, 0.88) 100%)',
          boxShadow: isDark
            ? '0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(71, 209, 158, 0.18)'
            : '0 8px 22px rgba(25, 94, 71, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.98)',
        } as unknown as ViewStyle)
      : null;

  const webGridStyle: ViewStyle | null =
    Platform.OS === 'web' && isWide
      ? ({
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 14,
        } as unknown as ViewStyle)
      : null;

  const webRevealAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { qtReveal: '1' } } as Record<string, unknown>)
      : {};
  const webPaneAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { qtPane: '1' } } as Record<string, unknown>)
      : {};
  const webCardAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { qtCard: '1', ...(reduceMotion ? {} : { qtReveal: '1' }) } } as Record<string, unknown>)
      : {};
  const webHeroAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { qtHero: '1', ...(reduceMotion ? {} : { qtReveal: '1' }) } } as Record<string, unknown>)
      : {};
  const webPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { qtPill: '1' } } as Record<string, unknown>)
      : {};
  const webShimmerPillAttr =
    Platform.OS === 'web' && !reduceMotion
      ? ({ dataSet: { qtPill: '1', qtShimmer: '1' } } as Record<string, unknown>)
      : webPillAttr;
  const webVoiceBtnAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { qtVoiceBtn: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};
  const webTextareaAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { qtTextarea: isDark ? 'dark' : 'day' } } as Record<string, unknown>)
      : {};

  return (
    <View testID="quiet-text-studio-root" style={s.root}>
      {/* 1. Compact 2-in-1 Studio Header (桌面端大标题已在顶栏展示，这里收敛为轻副标题 + 切回语音条避免重标题) */}
      <View testID="quiet-text-header" {...webRevealAttr} style={[s.headerRow, isWide && s.headerRowWide]}>
        <View style={s.headerCopy}>
          {!isWide ? (
            <Text style={[s.headerTitle, { color: palette.ink }]}>打字练习</Text>
          ) : null}
          <Text
            style={[
              s.headerSub,
              isWide && s.headerSubWide,
              { color: palette.muted },
            ]}
            numberOfLines={1}
          >
            {connectionSubtitle}
          </Text>
        </View>
        <Pressable
          testID="quiet-text-back-to-voice"
          onPress={onBackToVoice}
          accessibilityRole="button"
          accessibilityLabel="回到语音对话"
          hitSlop={resolveTouchHitSlop(36)}
          {...webPillAttr}
          style={({ pressed }) => [
            s.backToVoicePill,
            {
              backgroundColor: glassBg,
              borderColor: isDark ? 'rgba(71, 209, 158, 0.28)' : 'rgba(25, 94, 71, 0.16)',
            },
            glassWebStyle,
            WEB_NO_OUTLINE_STYLE,
            pressed && s.pressed,
          ]}
        >
          <MicIcon size={14} color={pine} />
          <Text style={[s.backToVoiceText, { color: pine }, WEB_NOWRAP_STYLE]}>
            切回语音
          </Text>
        </Pressable>
      </View>

      {boundPassageBanner}

      {/* 2. Borderless Gliding Glow-Underline Sub-Tab Bar */}
      <View
        testID="quiet-text-tab-bar"
        accessibilityRole="tablist"
        onLayout={(e) => setTabBarWidth(e.nativeEvent.layout.width)}
        style={[s.tabBar, { borderBottomColor: hairline }]}
      >
        <Pressable
          testID="quiet-text-tab-roleplay"
          accessibilityRole="tab"
          aria-selected={quietTab === 'roleplay'}
          onPress={() => onSelectTab('roleplay')}
          style={[s.tabBtn, WEB_NO_OUTLINE_STYLE]}
        >
          <Text
            style={[
              s.tabLabel,
              {
                color: quietTab === 'roleplay' ? palette.ink : palette.muted,
                fontWeight: quietTab === 'roleplay' ? '700' : '600',
              },
              WEB_NOWRAP_STYLE,
            ]}
          >
            文字情景对练
          </Text>
        </Pressable>

        <Pressable
          testID="quiet-text-tab-advisor"
          accessibilityRole="tab"
          aria-selected={quietTab === 'advisor'}
          onPress={() => onSelectTab('advisor')}
          style={[s.tabBtn, WEB_NO_OUTLINE_STYLE]}
        >
          <Text
            style={[
              s.tabLabel,
              {
                color: quietTab === 'advisor' ? palette.ink : palette.muted,
                fontWeight: quietTab === 'advisor' ? '700' : '600',
              },
              WEB_NOWRAP_STYLE,
            ]}
          >
            帮我想一句
          </Text>
        </Pressable>

        {/* Full-half glider holding centered glowing indicator bar */}
        {Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            style={[
              s.gliderSlot,
              {
                width: '50%',
                transform: `translateX(${activeIndex * 100}%)`,
                transition: reduceMotion
                  ? 'none'
                  : 'transform 280ms cubic-bezier(0.22, 1.18, 0.36, 1)',
              } as unknown as ViewStyle,
            ]}
          >
            <View
              testID="quiet-text-tab-indicator"
              style={[
                s.gliderBar,
                {
                  backgroundColor: pine,
                  ...(Platform.OS === 'web'
                    ? ({ boxShadow: `0 0 10px ${pineGlow}` } as unknown as ViewStyle)
                    : {}),
                },
              ]}
            />
          </View>
        ) : tabBarWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              s.gliderSlot,
              {
                width: tabBarWidth / 2,
                transform: [{ translateX: nativeUnderlineX }],
              },
            ]}
          >
            <View
              testID="quiet-text-tab-indicator"
              style={[s.gliderBar, { backgroundColor: pine }]}
            />
          </Animated.View>
        ) : null}
      </View>

      {/* 3. Tab Pane Content */}
      {quietTab === 'roleplay' ? (
        <View key="pane-roleplay" {...webPaneAttr} style={s.paneStack}>
          {/* Frosted Current-Book Desk Hero Card (Deduplicated Title) */}
          {hasCurrentDoc ? (
            <Pressable
              testID="quiet-text-book-hero"
              accessibilityRole="button"
              accessibilityLabel={isTextOnlineReady ? '围绕本节打字聊' : '连接文字 AI 后围绕本节打字聊'}
              disabled={roleplayLoading}
              onPress={onStartReadTogether}
              {...webHeroAttr}
              style={({ pressed }) => [
                s.bookHeroCard,
                {
                  backgroundColor: isDark ? 'rgba(24, 42, 35, 0.90)' : 'rgba(242, 249, 245, 0.92)',
                  borderColor: isDark ? 'rgba(71, 209, 158, 0.28)' : 'rgba(25, 94, 71, 0.18)',
                },
                heroWebStyle,
                WEB_NO_OUTLINE_STYLE,
                pressed && s.pressed,
              ]}
            >
              <View style={[s.bookHeroIconBox, !isWide && s.bookHeroIconBoxCompact, { backgroundColor: pineSoft }]}>
                <BookIcon size={isWide ? 19 : 16} color={pine} />
              </View>

              <View style={s.bookHeroCopy}>
                <View style={s.bookHeroTitleRow}>
                  <Text style={[s.bookHeroTitle, { color: palette.ink }]} numberOfLines={1}>
                    围绕本节打字聊
                  </Text>
                  {isWide ? (
                    <View style={[s.bookHeroPill, { backgroundColor: pineSoft }]}>
                      <Text style={[s.bookHeroPillText, { color: pine }, WEB_NOWRAP_STYLE]}>
                        当前在读
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[s.bookHeroSub, { color: palette.muted }]} numberOfLines={2}>
                  {readTogetherSubtitle}
                </Text>
              </View>

              <View
                {...webShimmerPillAttr}
                style={[
                  s.bookHeroCta,
                  {
                    backgroundColor: pine,
                    ...(Platform.OS === 'web'
                      ? ({ boxShadow: `0 4px 12px ${pineGlow}` } as unknown as ViewStyle)
                      : {}),
                  },
                ]}
              >
                <Text style={[s.bookHeroCtaText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                  {roleplayLoading ? '连接中' : isTextOnlineReady ? '开聊' : '去连接'}
                </Text>
                <ChevronIcon size={12} color={pineBtnText} />
              </View>
            </Pressable>
          ) : null}

          {/* Scenario Cards: Typing Primary CTA + Lightweight Top-Right Voice Circle */}
          <View
            testID="quiet-text-preset-grid"
            style={[
              s.presetList,
              isWide && Platform.OS !== 'web' && s.presetGridNativeWide,
              webGridStyle,
            ]}
          >
            {presets.map((preset, idx) => {
              const tone = getToneColors(resolvePresetVisualTone(preset.dimension), isDark);
              const metaHint = buildPresetMetaHint(isTextOnlineReady);
              return (
                <View
                  key={preset.id}
                  testID={`quiet-text-preset-${preset.id}`}
                  {...webCardAttr}
                  style={[
                    s.presetCard,
                    isWide && Platform.OS !== 'web' && s.presetCardNativeWide,
                    {
                      backgroundColor: glassBg,
                      borderColor: glassBorder,
                    },
                    glassWebStyle,
                    Platform.OS === 'web'
                      ? ({
                          animationDelay: `${Math.min(idx, 5) * 45}ms`,
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  <View style={s.presetBody}>
                    <View style={s.presetTopRow}>
                      <View style={s.presetHeadCopy}>
                        <View style={[s.tagPill, { backgroundColor: tone.bg }]}>
                          <Text style={[s.tagPillText, { color: tone.fg }, WEB_NOWRAP_STYLE]}>
                            {preset.tag}
                          </Text>
                        </View>
                        <Text style={[s.presetTitle, { color: palette.ink }]} numberOfLines={2}>
                          {preset.title}
                        </Text>
                      </View>

                      <Pressable
                        testID={`quiet-text-preset-voice-${preset.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`语音练习：${preset.title}`}
                        hitSlop={resolveTouchHitSlop(34)}
                        onPress={() => onSwitchPresetToVoice(preset)}
                        {...webVoiceBtnAttr}
                        style={({ pressed }) => [
                          s.voiceCircleBtn,
                          { backgroundColor: slotBg },
                          WEB_NO_OUTLINE_STYLE,
                          pressed && s.pressed,
                        ]}
                      >
                        <MicIcon size={15} color={palette.muted} />
                      </Pressable>
                    </View>

                    <Text style={[s.presetDesc, { color: palette.muted }]} numberOfLines={2}>
                      {preset.desc}
                    </Text>
                  </View>

                  <View style={s.presetFooterRow}>
                    <Text style={[s.presetMetaHint, { color: palette.subtle }]} numberOfLines={2}>
                      {metaHint}
                    </Text>
                    <Pressable
                      testID={`quiet-text-preset-chat-${preset.id}`}
                      disabled={roleplayLoading}
                      accessibilityRole="button"
                      accessibilityLabel={`${isTextOnlineReady ? '开始' : '连接文字 AI 后开始'}文字情景对练：${preset.title}`}
                      onPress={() => onStartPresetChat(preset.id)}
                      {...webPillAttr}
                      style={({ pressed }) => [
                        s.chatPrimaryPill,
                        {
                          backgroundColor: pine,
                          ...(Platform.OS === 'web'
                            ? ({ boxShadow: `0 4px 12px ${pineGlow}` } as unknown as ViewStyle)
                            : {}),
                        },
                        WEB_NO_OUTLINE_STYLE,
                        roleplayLoading && { opacity: 0.72 },
                        pressed && s.pressed,
                      ]}
                    >
                      <KeyboardIcon size={14} color={pineBtnText} />
                      <Text style={[s.chatPrimaryText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                        {roleplayLoading ? '连接中…' : isTextOnlineReady ? '开始打字聊' : '连接后开聊'}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : (
        <View key="pane-advisor" testID="quiet-text-advisor-pane" {...webPaneAttr} style={s.paneStack}>
          {/* Frosted Advisor Writing Desk */}
          <View
            style={[
              s.advisorCard,
              !isWide && s.advisorCardCompact,
              {
                backgroundColor: glassBg,
                borderColor: glassBorder,
              },
              glassWebStyle,
            ]}
          >
            <View style={s.advisorSection}>
              <Text style={[s.advisorLabel, { color: palette.ink }]}>
                粘贴对方的话，或描述你遇到的沟通场景
              </Text>
              <View
                {...webTextareaAttr}
                style={[
                  s.textAreaWrap,
                  {
                    backgroundColor: slotBg,
                    borderColor: hairline,
                  },
                ]}
              >
                <TextInput
                  testID="quiet-text-advisor-input"
                  value={advisorQuestion}
                  onChangeText={onChangeAdvisorQuestion}
                  placeholder="例如：同事临时推来新需求，怎么温和又坚定地对齐优先级…"
                  placeholderTextColor={palette.subtle}
                  multiline
                  textAlignVertical="top"
                  style={[
                    s.textAreaInput,
                    !isWide && s.textAreaInputCompact,
                    { color: palette.ink },
                    WEB_NO_OUTLINE_STYLE,
                  ]}
                />
              </View>
            </View>

            <View style={s.advisorSection}>
              <Text style={[s.advisorSubLabel, { color: palette.muted }]}>
                你的目标意图
              </Text>
              <View style={s.chipWrap}>
                {advisorIntents.map((intent) => {
                  const active = advisorIntent === intent;
                  const useTwoColGrid = !isWide && advisorIntents.length === 4;
                  return (
                    <Pressable
                      key={intent}
                      testID={`quiet-text-intent-${intent}`}
                      accessibilityRole="radio"
                      aria-checked={active}
                      onPress={() => onSelectAdvisorIntent(intent)}
                      {...webPillAttr}
                      style={[
                        s.intentChip,
                        useTwoColGrid && s.intentChipTwoCol,
                        {
                          backgroundColor: active ? pine : slotBg,
                          borderColor: active ? pine : 'transparent',
                        },
                        WEB_NO_OUTLINE_STYLE,
                      ]}
                    >
                      <Text
                        style={[
                          s.intentChipText,
                          {
                            color: active ? pineBtnText : palette.muted,
                            fontWeight: active ? '700' : '600',
                          },
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {intent}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {careProfiles.length > 0 ? (
              <View style={s.advisorSection}>
                <Text style={[s.advisorSubLabel, { color: palette.muted }]}>
                  关联人物档案（默认不附带任何隐私字段）
                </Text>
                <View style={s.chipWrap}>
                  <Pressable
                    accessibilityRole="radio"
                    aria-checked={!advisorProfileId}
                    onPress={() => onSelectAdvisorProfile(null)}
                    {...webPillAttr}
                    style={[
                      s.intentChip,
                      {
                        backgroundColor: !advisorProfileId ? pine : slotBg,
                        borderColor: !advisorProfileId ? pine : 'transparent',
                      },
                      WEB_NO_OUTLINE_STYLE,
                    ]}
                  >
                    <Text
                      style={[
                        s.intentChipText,
                        {
                          color: !advisorProfileId ? pineBtnText : palette.muted,
                          fontWeight: !advisorProfileId ? '700' : '600',
                        },
                        WEB_NOWRAP_STYLE,
                      ]}
                    >
                      不关联
                    </Text>
                  </Pressable>
                  {careProfiles.map((profile) => {
                    const active = advisorProfileId === profile.id;
                    return (
                      <Pressable
                        key={profile.id}
                        accessibilityRole="radio"
                        aria-checked={active}
                        onPress={() => onSelectAdvisorProfile(profile.id)}
                        {...webPillAttr}
                        style={[
                          s.intentChip,
                          {
                            backgroundColor: active ? pine : slotBg,
                            borderColor: active ? pine : 'transparent',
                          },
                          WEB_NO_OUTLINE_STYLE,
                        ]}
                      >
                        <Text
                          style={[
                            s.intentChipText,
                            {
                              color: active ? pineBtnText : palette.muted,
                              fontWeight: active ? '700' : '600',
                            },
                            WEB_NOWRAP_STYLE,
                          ]}
                        >
                          {profile.nickname} · {profile.relationship}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <Pressable
              testID="quiet-text-advisor-submit"
              disabled={advisorLoading}
              accessibilityRole="button"
              onPress={onOpenAdvisorPreview}
              {...webShimmerPillAttr}
              style={({ pressed }) => [
                s.advisorPrimaryBtn,
                {
                  backgroundColor: pine,
                  ...(Platform.OS === 'web'
                    ? ({ boxShadow: `0 6px 18px ${pineGlow}` } as unknown as ViewStyle)
                    : {}),
                },
                WEB_NO_OUTLINE_STYLE,
                advisorLoading && { opacity: 0.78 },
                pressed && s.pressed,
              ]}
            >
              {advisorLoading ? (
                <ActivityIndicator size="small" color={pineBtnText} />
              ) : (
                <SparkIcon size={15} color={pineBtnText} />
              )}
              <Text style={[s.advisorPrimaryBtnText, { color: pineBtnText }, WEB_NOWRAP_STYLE]}>
                {hasSelectedProfile ? '预览摘要并生成建议' : '预览并生成 3 档回复建议'}
              </Text>
            </Pressable>
          </View>

          {advisorResultSlot ? (
            advisorResultSlot
          ) : (
            <View
              style={[
                s.advisorHintCard,
                {
                  backgroundColor: glassBg,
                  borderColor: glassBorder,
                },
                glassWebStyle,
              ]}
            >
              <Text style={[s.advisorHintTitle, { color: pine }]}>
                将一次生成三种风格参考
              </Text>
              <Text style={[s.advisorHintDesc, { color: palette.muted }]}>
                稳妥回应 · 轻松缓和 · 清晰守边界，并附对方潜台词拆解，支持一键复制或收藏再练。
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: {
    gap: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingTop: 2,
  },
  headerRowWide: {
    paddingTop: 0,
    marginTop: -6,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  headerTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 21,
    lineHeight: 28,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  headerSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  headerSubWide: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  backToVoicePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexShrink: 0,
  },
  backToVoiceText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  tabBar: {
    position: 'relative',
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabBtn: {
    flex: 1,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabLabel: {
    fontSize: 14,
    lineHeight: 19,
  },
  gliderSlot: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gliderBar: {
    width: '48%',
    maxWidth: 92,
    height: 2.5,
    borderRadius: radius.pill,
  },
  paneStack: {
    gap: 14,
  },
  bookHeroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 20,
    borderWidth: 1,
  },
  bookHeroIconBox: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bookHeroIconBoxCompact: {
    width: 34,
    height: 34,
    borderRadius: 11,
  },
  bookHeroCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  bookHeroTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  bookHeroTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    flexShrink: 1,
  },
  bookHeroPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  bookHeroPillText: {
    fontSize: 10.5,
    lineHeight: 13,
    fontWeight: '700',
  },
  bookHeroSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  bookHeroCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: 34,
    paddingLeft: 13,
    paddingRight: 10,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  bookHeroCtaText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  presetList: {
    gap: 12,
  },
  presetGridNativeWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  presetCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 15,
    gap: 11,
    justifyContent: 'space-between',
  },
  presetCardNativeWide: {
    width: '48.5%',
  },
  presetBody: {
    gap: 8,
  },
  presetTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  presetHeadCopy: {
    flex: 1,
    minWidth: 0,
    gap: 6,
    alignItems: 'flex-start',
  },
  tagPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
  },
  tagPillText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
  },
  presetTitle: {
    fontSize: 15.5,
    lineHeight: 22,
    fontWeight: '800',
  },
  voiceCircleBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  presetDesc: {
    fontSize: 13,
    lineHeight: 20,
  },
  presetFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 2,
  },
  presetMetaHint: {
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
    minWidth: 0,
  },
  chatPrimaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 15,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  chatPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  advisorCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 15,
  },
  advisorCardCompact: {
    padding: 13,
    gap: 11,
  },
  advisorSection: {
    gap: 8,
  },
  advisorLabel: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
  },
  advisorSubLabel: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
  },
  textAreaWrap: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  textAreaInput: {
    minHeight: 92,
    fontSize: 14,
    lineHeight: 22,
  },
  textAreaInputCompact: {
    minHeight: 66,
    lineHeight: 20,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  intentChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  intentChipTwoCol: {
    flexBasis: '47%',
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  intentChipText: {
    fontSize: 12.5,
    lineHeight: 16,
  },
  advisorPrimaryBtn: {
    height: 46,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
    marginTop: 2,
  },
  advisorPrimaryBtnText: {
    fontSize: 14,
    fontWeight: '800',
  },
  advisorHintCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 14,
    gap: 5,
  },
  advisorHintTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
  advisorHintDesc: {
    fontSize: 12.5,
    lineHeight: 19,
  },
  pressed: {
    opacity: 0.78,
  },
});
