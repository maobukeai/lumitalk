import React, { useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { ClockIcon } from '../Icons';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { useVideoGlassTokens } from './videoFrostedTheme';

type SleepTimer = 'off' | 'end_of_episode' | '30m' | '60m';
type AspectMode = 'contain' | 'cover';

export interface VideoPlaybackOptionsProps {
  isLive: boolean;
  showEpisodeControls?: boolean;
  autoNext: boolean;
  onAutoNext: (enabled: boolean) => void;
  aspectMode: AspectMode;
  onAspectMode: (mode: AspectMode) => void;
  skipIntroSec: number;
  skipOutroSec: number;
  onSkipIntro: (sec: number) => void;
  onSkipOutro: (sec: number) => void;
  sleepTimer: SleepTimer;
  sleepRemainingMin: number | null;
  onSleepTimer: (timer: SleepTimer) => void;
  getTime: () => { currentSec: number; durationSec: number };
  onTogglePip?: () => void;
  pipActive?: boolean;
  autoPipOnBackground?: boolean;
  onAutoPipOnBackground?: (enabled: boolean) => void;
  /** 'popover' = 桌面底栏悬浮微窗；'cinema' = 深色视频侧栏；'sheet' = 移动端磨砂抽屉 */
  surfaceTone?: 'popover' | 'cinema' | 'sheet';
}

const INTRO_PRESETS = [0, 60, 90, 120] as const;
const OUTRO_PRESETS = [0, 90, 115, 150] as const;
const TIMER_OPTIONS: readonly { key: SleepTimer; label: string; short: string }[] = [
  { key: 'off', label: '关闭', short: '关闭' },
  { key: 'end_of_episode', label: '播完本集', short: '本集' },
  { key: '30m', label: '30 分钟', short: '30分' },
  { key: '60m', label: '60 分钟', short: '60分' },
];

const PIP_ICON = 'M8 19H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v2M11 12h11v8H11Z';

function skipDisplay(sec: number): string {
  return sec > 0 ? `${sec} 秒` : '关闭';
}

function isCustomSkipPreset(sec: number, presets: readonly number[]): boolean {
  return sec > 0 && !presets.includes(sec);
}

export function VideoPlaybackOptions({
  isLive,
  showEpisodeControls = true,
  autoNext,
  onAutoNext,
  aspectMode,
  onAspectMode,
  skipIntroSec,
  skipOutroSec,
  onSkipIntro,
  onSkipOutro,
  sleepTimer,
  sleepRemainingMin,
  onSleepTimer,
  getTime,
  onTogglePip,
  pipActive,
  autoPipOnBackground = false,
  onAutoPipOnBackground,
  surfaceTone = 'popover',
}: VideoPlaybackOptionsProps): React.JSX.Element {
  const glass = useVideoGlassTokens();
  const [introHint, setIntroHint] = useState('');
  const [outroHint, setOutroHint] = useState('');
  const series = !isLive && showEpisodeControls;
  const isSheet = surfaceTone === 'sheet';
  const isPopover = surfaceTone === 'popover';

  const palette = isSheet
    ? {
        ink: glass.ink,
        ink2: glass.ink2,
        muted: glass.muted,
        cardBg: glass.cardBg,
        recessedBg: glass.recessedBg,
        border: glass.border,
        segActiveBg: glass.segActiveBg,
        segActiveInk: glass.segActiveInk,
        segActiveShadow: glass.segActiveShadow,
        accent: glass.accent,
        accentBright: glass.accentBright,
        accentSoft: glass.accentSoft,
        accentBorder: glass.accentBorder,
        amber: glass.amber,
        amberSoft: glass.amberSoft,
        trackOff: glass.track,
      }
    : {
        ink: '#F2F7F5',
        ink2: '#D4E0DC',
        muted: '#9FB0AA',
        cardBg: 'rgba(255, 255, 255, 0.08)',
        recessedBg: 'rgba(0, 0, 0, 0.30)',
        border: 'rgba(255, 255, 255, 0.12)',
        segActiveBg: 'rgba(46, 164, 120, 0.90)',
        segActiveInk: '#FFFFFF',
        segActiveShadow: '0 2px 8px rgba(46, 164, 120, 0.30)',
        accent: '#2EA478',
        accentBright: '#6FF0BC',
        accentSoft: 'rgba(53, 211, 148, 0.22)',
        accentBorder: 'rgba(111, 240, 188, 0.54)',
        amber: '#F4C078',
        amberSoft: 'rgba(244, 192, 120, 0.20)',
        trackOff: 'rgba(255, 255, 255, 0.22)',
      };

  const handleUsePlayhead = (kind: 'intro' | 'outro') => {
    const { currentSec, durationSec } = getTime();
    const isIntro = kind === 'intro';
    const seconds = Math.floor(isIntro ? currentSec : durationSec - currentSec);
    if (!Number.isFinite(seconds) || seconds < 5 || seconds > 600 || (!isIntro && durationSec <= 90)) {
      const msg = isIntro
        ? '请先拖到片头结束处（5 秒至 10 分钟）'
        : '请先拖到片尾开始处（剩余 5 秒至 10 分钟）';
      if (isIntro) setIntroHint(msg);
      else setOutroHint(msg);
      return;
    }
    if (isIntro) {
      setIntroHint('');
      onSkipIntro(seconds);
    } else {
      setOutroHint('');
      onSkipOutro(seconds);
    }
  };

  const sleepSummary =
    sleepRemainingMin !== null
      ? `剩余 ${sleepRemainingMin} 分钟`
      : TIMER_OPTIONS.find((item) => item.key === sleepTimer)?.label ?? '关闭';

  if (isPopover) {
    const customIntro = isCustomSkipPreset(skipIntroSec, INTRO_PRESETS);
    const customOutro = isCustomSkipPreset(skipOutroSec, OUTRO_PRESETS);
    const dividerStyle = { backgroundColor: palette.border };
    return (
      <ScrollView
        testID="video-settings-popover-scroll"
        style={styles.scroll}
        contentContainerStyle={styles.popoverList}
        showsVerticalScrollIndicator={false}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
      >
        {/* 行 1：画面比例 + 自动连播 同行并排 */}
        <View style={styles.popCompactRow}>
          <View style={styles.popInlineGroup}>
            <Text style={[styles.popRowLabel, { color: palette.ink }]}>比例</Text>
            <View
              style={[
                styles.popAspectTrack,
                { backgroundColor: palette.recessedBg, borderColor: palette.border },
              ]}
            >
              {(
                [
                  { key: 'contain', label: '适应' },
                  { key: 'cover', label: '铺满' },
                ] as const
              ).map((item) => {
                const active = aspectMode === item.key;
                return (
                  <Pressable
                    key={item.key}
                    accessibilityRole="button"
                    accessibilityLabel={item.key === 'contain' ? '适应画面' : '铺满裁切'}
                    accessibilityState={{ selected: active }}
                    onPress={() => onAspectMode(item.key)}
                    style={({ pressed }) => [
                      styles.popAspectBtn,
                      active && {
                        backgroundColor: palette.segActiveBg,
                        ...(Platform.OS === 'web'
                          ? ({ boxShadow: palette.segActiveShadow } as object)
                          : null),
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.popChipText,
                        { color: active ? palette.segActiveInk : palette.muted },
                        active && styles.boldText,
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {series ? (
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="自动播放下一集"
              aria-checked={autoNext}
              hitSlop={resolveTouchHitSlop(28)}
              onPress={() => onAutoNext(!autoNext)}
              style={({ pressed }) => [styles.popInlineSwitch, pressed && styles.pressed]}
            >
              <Text numberOfLines={1} style={[styles.popRowLabel, { color: palette.ink }]}>
                自动连播
              </Text>
              <View
                style={[
                  styles.switchTrackCompact,
                  { backgroundColor: autoNext ? palette.accent : palette.trackOff },
                  autoNext && styles.switchTrackOn,
                ]}
              >
                <View style={styles.switchKnobCompact} />
              </View>
            </Pressable>
          ) : null}
        </View>

        {/* 行 2：跳过片头（单行直选 + 设当前） */}
        {!isLive ? (
          <>
            <View style={[styles.popDivider, dividerStyle]} />
            <View style={styles.popCompactBlock}>
              <View style={styles.popCompactRow}>
                <Text style={[styles.popRowLabelFixed, { color: palette.ink }]}>片头</Text>
                <View style={styles.popChipRow}>
                  {INTRO_PRESETS.map((sec) => {
                    const active = skipIntroSec === sec;
                    return (
                      <Pressable
                        key={sec}
                        accessibilityRole="button"
                        accessibilityLabel={`跳过片头 ${sec === 0 ? '关闭' : `${sec}秒`}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          setIntroHint('');
                          onSkipIntro(sec);
                        }}
                        style={({ pressed }) => [
                          styles.popChip,
                          {
                            backgroundColor: active ? palette.accentSoft : palette.recessedBg,
                            borderColor: active ? palette.accentBorder : 'transparent',
                          },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.popChipText,
                            { color: active ? palette.accentBright : palette.ink2 },
                            active && styles.boldText,
                          ]}
                        >
                          {sec === 0 ? '关' : `${sec}s`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable
                  hitSlop={resolveTouchHitSlop(26)}
                  accessibilityRole="button"
                  accessibilityLabel="用当前时间设为片头"
                  onPress={() => handleUsePlayhead('intro')}
                  style={({ pressed }) => [
                    styles.popClockChip,
                    {
                      backgroundColor: customIntro ? palette.accentSoft : 'rgba(111, 240, 188, 0.10)',
                      borderColor: customIntro ? palette.accentBorder : 'rgba(111, 240, 188, 0.24)',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <ClockIcon size={11} color={palette.accentBright} />
                  <Text
                    numberOfLines={1}
                    style={[styles.popClockText, { color: palette.accentBright }]}
                  >
                    {customIntro ? `${skipIntroSec}s` : '当前'}
                  </Text>
                </Pressable>
              </View>
              {introHint ? (
                <Text accessibilityRole="alert" style={[styles.popHintText, { color: palette.amber }]}>
                  {introHint}
                </Text>
              ) : null}
            </View>
          </>
        ) : null}

        {/* 行 3：跳过片尾（单行直选 + 设剩余） */}
        {series ? (
          <>
            <View style={[styles.popDivider, dividerStyle]} />
            <View style={styles.popCompactBlock}>
              <View style={styles.popCompactRow}>
                <Text style={[styles.popRowLabelFixed, { color: palette.ink }]}>片尾</Text>
                <View style={styles.popChipRow}>
                  {OUTRO_PRESETS.map((sec) => {
                    const active = skipOutroSec === sec;
                    return (
                      <Pressable
                        key={sec}
                        accessibilityRole="button"
                        accessibilityLabel={`跳过片尾 ${sec === 0 ? '关闭' : `${sec}秒`}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          setOutroHint('');
                          onSkipOutro(sec);
                        }}
                        style={({ pressed }) => [
                          styles.popChip,
                          {
                            backgroundColor: active ? palette.amberSoft : palette.recessedBg,
                            borderColor: active ? palette.amber : 'transparent',
                          },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.popChipText,
                            { color: active ? palette.amber : palette.ink2 },
                            active && styles.boldText,
                          ]}
                        >
                          {sec === 0 ? '关' : `${sec}s`}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <Pressable
                  hitSlop={resolveTouchHitSlop(26)}
                  accessibilityRole="button"
                  accessibilityLabel="用剩余时间设为片尾"
                  onPress={() => handleUsePlayhead('outro')}
                  style={({ pressed }) => [
                    styles.popClockChip,
                    {
                      backgroundColor: customOutro ? palette.amberSoft : 'rgba(244, 192, 120, 0.10)',
                      borderColor: customOutro ? palette.amber : 'rgba(244, 192, 120, 0.24)',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <ClockIcon size={11} color={palette.amber} />
                  <Text numberOfLines={1} style={[styles.popClockText, { color: palette.amber }]}>
                    {customOutro ? `${skipOutroSec}s` : '剩余'}
                  </Text>
                </Pressable>
              </View>
              {outroHint ? (
                <Text accessibilityRole="alert" style={[styles.popHintText, { color: palette.amber }]}>
                  {outroHint}
                </Text>
              ) : skipOutroSec > 0 && !autoNext ? (
                <Text style={[styles.popHintText, { color: palette.muted }]}>
                  开启自动连播后生效
                </Text>
              ) : null}
            </View>
          </>
        ) : null}

        {/* 行 4：定时关闭（单行直选） */}
        <View style={[styles.popDivider, dividerStyle]} />
        <View style={styles.popCompactRow}>
          <Text style={[styles.popRowLabelFixed, { color: palette.ink }]}>定时</Text>
          <View style={styles.popChipRow}>
            {TIMER_OPTIONS.map((opt) => {
              if (isLive && opt.key === 'end_of_episode') return null;
              const active = sleepTimer === opt.key;
              const label =
                active && sleepRemainingMin !== null ? `剩${sleepRemainingMin}分` : opt.short;
              return (
                <Pressable
                  key={opt.key}
                  accessibilityRole="button"
                  accessibilityLabel={`定时关闭 ${opt.label}`}
                  accessibilityState={{ selected: active }}
                  onPress={() => onSleepTimer(opt.key)}
                  style={({ pressed }) => [
                    styles.popChip,
                    {
                      backgroundColor: active ? palette.accentSoft : palette.recessedBg,
                      borderColor: active ? palette.accentBorder : 'transparent',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.popChipText,
                      { color: active ? palette.accentBright : palette.ink2 },
                      active && styles.boldText,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 行 5：切后台自动画中画（仅原生非直播展示） */}
        {onAutoPipOnBackground && !isLive && Platform.OS !== 'web' ? (
          <>
            <View style={[styles.popDivider, dividerStyle]} />
            <Pressable
              accessibilityRole="switch"
              accessibilityLabel="切后台自动开启画中画"
              aria-checked={autoPipOnBackground}
              onPress={() => onAutoPipOnBackground(!autoPipOnBackground)}
              style={({ pressed }) => [styles.popCompactRow, pressed && styles.pressed]}
            >
              <Text style={[styles.popRowLabel, { color: palette.ink }]}>切后台自动画中画</Text>
              <View
                style={[
                  styles.switchTrackCompact,
                  { backgroundColor: autoPipOnBackground ? palette.accent : palette.trackOff },
                  autoPipOnBackground && styles.switchTrackOn,
                ]}
              >
                <View style={styles.switchKnobCompact} />
              </View>
            </Pressable>
          </>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.content,
        isPopover && styles.contentPopover,
        isSheet && styles.contentSheet,
      ]}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      {/* 1. 画面比例（悬浮微窗里做成单行紧致样式，抽屉里更舒展） */}
      <View
        style={[
          styles.cardRow,
          isPopover && styles.cardRowCompact,
          { backgroundColor: palette.cardBg, borderColor: palette.border },
        ]}
      >
        <Text style={[styles.cardTitle, { color: palette.ink }]}>画面比例</Text>
        <View
          style={[
            styles.aspectInlineTrack,
            { backgroundColor: palette.recessedBg, borderColor: palette.border },
          ]}
        >
          {(
            [
              { key: 'contain', label: '适应' },
              { key: 'cover', label: '铺满' },
            ] as const
          ).map((item) => {
            const active = aspectMode === item.key;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={item.key === 'contain' ? '适应画面' : '铺满裁切'}
                accessibilityState={{ selected: active }}
                onPress={() => onAspectMode(item.key)}
                style={({ pressed }) => [
                  styles.aspectInlineBtn,
                  active && {
                    backgroundColor: palette.segActiveBg,
                    ...(Platform.OS === 'web'
                      ? ({ boxShadow: palette.segActiveShadow } as object)
                      : null),
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[
                    styles.segmentedText,
                    { color: active ? palette.segActiveInk : palette.muted },
                    active && styles.boldText,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 2. 自动连播下一集 */}
      {series ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="自动播放下一集"
          aria-checked={autoNext}
          onPress={() => onAutoNext(!autoNext)}
          style={({ pressed }) => [
            styles.cardRow,
            isPopover && styles.cardRowCompact,
            { backgroundColor: palette.cardBg, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.cardCopy}>
            <Text style={[styles.cardTitle, { color: palette.ink }]}>自动连播下一集</Text>
            {!isPopover ? (
              <Text style={[styles.cardSub, { color: palette.muted }]}>片尾倒计时自动衔接下一集</Text>
            ) : null}
          </View>
          <View
            style={[
              styles.switchTrack,
              { backgroundColor: autoNext ? palette.accent : palette.trackOff },
              autoNext && styles.switchTrackOn,
            ]}
          >
            <View style={styles.switchKnob} />
          </View>
        </Pressable>
      ) : null}

      {/* 3. 跳过片头 */}
      {!isLive ? (
        <View
          style={[
            styles.cardBlock,
            isPopover && styles.cardBlockCompact,
            { backgroundColor: palette.cardBg, borderColor: palette.border },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: palette.ink }]}>跳过片头</Text>
            <View style={styles.headerRightGroup}>
              <Text
                style={[
                  styles.valueBadge,
                  { color: skipIntroSec > 0 ? palette.accentBright : palette.muted },
                ]}
              >
                {skipDisplay(skipIntroSec)}
              </Text>
              <Pressable
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityLabel="用当前时间设为片头"
                onPress={() => handleUsePlayhead('intro')}
                style={({ pressed }) => [styles.inlineClockBtn, pressed && styles.pressed]}
              >
                <ClockIcon size={12} color={palette.accentBright} />
                <Text style={[styles.inlineClockText, { color: palette.accentBright }]}>取当前</Text>
              </Pressable>
            </View>
          </View>
          <View style={styles.chipRow}>
            {INTRO_PRESETS.map((sec) => {
              const active = skipIntroSec === sec;
              return (
                <Pressable
                  key={sec}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setIntroHint('');
                    onSkipIntro(sec);
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    isPopover && styles.chipCompact,
                    {
                      backgroundColor: active ? palette.accentSoft : palette.recessedBg,
                      borderColor: active ? palette.accentBorder : 'transparent',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: active ? palette.accentBright : palette.ink2 },
                      active && styles.boldText,
                    ]}
                  >
                    {sec === 0 ? '关' : `${sec}s`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {introHint ? (
            <Text accessibilityRole="alert" style={[styles.hintText, { color: palette.amber }]}>
              {introHint}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* 4. 跳过片尾 */}
      {series ? (
        <View
          style={[
            styles.cardBlock,
            isPopover && styles.cardBlockCompact,
            { backgroundColor: palette.cardBg, borderColor: palette.border },
          ]}
        >
          <View style={styles.cardHeaderRow}>
            <Text style={[styles.cardTitle, { color: palette.ink }]}>跳过片尾</Text>
            <View style={styles.headerRightGroup}>
              <Text
                style={[
                  styles.valueBadge,
                  { color: skipOutroSec > 0 ? palette.amber : palette.muted },
                ]}
              >
                {skipDisplay(skipOutroSec)}
              </Text>
              <Pressable
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityLabel="用剩余时间设为片尾"
                onPress={() => handleUsePlayhead('outro')}
                style={({ pressed }) => [styles.inlineClockBtn, pressed && styles.pressed]}
              >
                <ClockIcon size={12} color={palette.amber} />
                <Text style={[styles.inlineClockText, { color: palette.amber }]}>取剩余</Text>
              </Pressable>
            </View>
          </View>
          <View style={styles.chipRow}>
            {OUTRO_PRESETS.map((sec) => {
              const active = skipOutroSec === sec;
              return (
                <Pressable
                  key={sec}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setOutroHint('');
                    onSkipOutro(sec);
                  }}
                  style={({ pressed }) => [
                    styles.chip,
                    isPopover && styles.chipCompact,
                    {
                      backgroundColor: active ? palette.amberSoft : palette.recessedBg,
                      borderColor: active ? palette.amber : 'transparent',
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      { color: active ? palette.amber : palette.ink2 },
                      active && styles.boldText,
                    ]}
                  >
                    {sec === 0 ? '关' : `${sec}s`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {outroHint ? (
            <Text accessibilityRole="alert" style={[styles.hintText, { color: palette.amber }]}>
              {outroHint}
            </Text>
          ) : !autoNext ? (
            <Text style={[styles.hintText, { color: palette.muted }]}>开启自动连播后生效</Text>
          ) : null}
        </View>
      ) : null}

      {/* 5. 定时关闭 */}
      <View style={styles.section}>
        <View style={styles.cardHeaderRow}>
          <Text style={[styles.sectionLabel, { color: palette.muted }]}>定时关闭</Text>
          <Text
            style={[
              styles.valueBadge,
              { color: sleepTimer !== 'off' ? palette.accentBright : palette.muted },
            ]}
          >
            {sleepSummary}
          </Text>
        </View>
        <View style={styles.timerRow}>
          {TIMER_OPTIONS.map((opt) => {
            if (isLive && opt.key === 'end_of_episode') return null;
            const active = sleepTimer === opt.key;
            return (
              <Pressable
                key={opt.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => onSleepTimer(opt.key)}
                style={({ pressed }) => [
                  styles.timerBtn,
                  isPopover && styles.chipCompact,
                  {
                    backgroundColor: active ? palette.accentSoft : palette.cardBg,
                    borderColor: active ? palette.accentBorder : palette.border,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.chipText,
                    { color: active ? palette.accentBright : palette.ink2 },
                    active && styles.boldText,
                  ]}
                >
                  {isPopover ? opt.short : opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* 6. 画中画悬浮窗与切后台自动小窗（移动端抽屉/侧栏展示） */}
      {onTogglePip && !isPopover ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={pipActive ? '退出画中画' : '开启画中画'}
          onPress={onTogglePip}
          style={({ pressed }) => [
            styles.cardRow,
            { backgroundColor: palette.cardBg, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.pipLead}>
            <Svg width={17} height={17} viewBox="0 0 24 24" fill="none">
              <Path
                d={PIP_ICON}
                stroke={pipActive ? palette.accentBright : palette.muted}
                strokeWidth={1.85}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
            <Text style={[styles.cardTitle, { color: palette.ink }]}>画中画悬浮窗</Text>
          </View>
          <Text
            style={[
              styles.valueBadge,
              { color: pipActive ? palette.accentBright : palette.muted },
            ]}
          >
            {pipActive ? '退出' : '开启'}
          </Text>
        </Pressable>
      ) : null}

      {onAutoPipOnBackground && !isLive && Platform.OS !== 'web' ? (
        <Pressable
          accessibilityRole="switch"
          accessibilityLabel="切后台自动开启画中画"
          aria-checked={autoPipOnBackground}
          onPress={() => onAutoPipOnBackground(!autoPipOnBackground)}
          style={({ pressed }) => [
            styles.cardRow,
            isPopover && styles.cardRowCompact,
            { backgroundColor: palette.cardBg, borderColor: palette.border },
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.cardCopy}>
            <Text style={[styles.cardTitle, { color: palette.ink }]}>切后台自动画中画</Text>
            {!isPopover ? (
              <Text style={[styles.cardSub, { color: palette.muted }]}>返回桌面时自动缩成悬浮小窗继续播</Text>
            ) : null}
          </View>
          <View
            style={[
              styles.switchTrack,
              { backgroundColor: autoPipOnBackground ? palette.accent : palette.trackOff },
              autoPipOnBackground && styles.switchTrackOn,
            ]}
          >
            <View style={styles.switchKnob} />
          </View>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  popoverList: { gap: 7, paddingBottom: 1 },
  popDivider: { height: StyleSheet.hairlineWidth, width: '100%' },
  popCompactBlock: { gap: 4 },
  popCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    minHeight: 28,
  },
  popInlineGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  popInlineSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
  },
  popRowLabel: { fontSize: 12, fontWeight: '600' },
  popRowLabelFixed: { width: 28, fontSize: 12, fontWeight: '600' },
  popAspectTrack: {
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  popAspectBtn: {
    paddingHorizontal: 10,
    minHeight: 24,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  popChipRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: 4,
  },
  popChip: {
    flex: 1,
    minWidth: 0,
    height: 26,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  popChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  popClockChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 26,
    minWidth: 48,
    gap: 3,
    paddingHorizontal: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  popClockText: {
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  popHintText: {
    fontSize: 11,
    lineHeight: 14,
    paddingLeft: 34,
  },
  switchTrackCompact: {
    width: 32,
    height: 18,
    borderRadius: 999,
    padding: 2,
    justifyContent: 'center',
  },
  switchKnobCompact: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
  },
  content: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 12 },
  contentPopover: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 4, gap: 8 },
  contentSheet: { paddingHorizontal: 0, paddingTop: 4, paddingBottom: 8, gap: 12 },
  section: { gap: 8 },
  sectionLabel: { fontSize: 12, fontWeight: '600' },
  aspectInlineTrack: {
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  aspectInlineBtn: {
    paddingHorizontal: 12,
    minHeight: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentedText: { fontSize: 12, fontWeight: '600' },
  boldText: { fontWeight: '700' },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
  },
  cardRowCompact: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  cardCopy: { flex: 1, minWidth: 0, gap: 2 },
  cardTitle: { fontSize: 13, fontWeight: '600' },
  cardSub: { fontSize: 12 },
  cardBlock: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  cardBlockCompact: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    gap: 8,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerRightGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  inlineClockBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 28,
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  inlineClockText: { fontSize: 12, fontWeight: '600' },
  valueBadge: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  switchTrack: {
    width: 36,
    height: 20,
    borderRadius: 999,
    padding: 2,
    justifyContent: 'center',
  },
  switchTrackOn: { alignItems: 'flex-end' },
  switchKnob: {
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
  },
  chipRow: { flexDirection: 'row', gap: 6 },
  chip: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  chipCompact: { minHeight: 32, borderRadius: 8 },
  chipText: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  hintText: { fontSize: 12, lineHeight: 16, textAlign: 'center' },
  timerRow: { flexDirection: 'row', gap: 6 },
  timerBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  pipLead: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  pressed: { opacity: 0.72 },
});
