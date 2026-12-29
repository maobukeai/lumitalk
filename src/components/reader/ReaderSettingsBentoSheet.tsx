import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { FrostedGlassBackdrop } from '../FrostedGlassBackdrop';
import { useReduceMotion } from '../ScreenShell';
import type { ComicReadingDirection, ComicReadingMode } from './comicManifest';
import {
  FROSTED_GLASS_GRAIN_DATA_URI,
  getFloatingIslandGlassStyle,
  getFloatingIslandInnerChipBg,
  getFloatingIslandNativeBackdropProps,
  getFloatingIslandRimColor,
  type FrostedGlassTokens,
} from './frostedGlass';
import {
  COMIC_BENTO_MODES,
  COMIC_BENTO_WIDTH_PRESETS,
  resolveBentoModeKey,
  resolveBentoModePatch,
  resolveSchematicWidthPct,
  resolveWebtoonWidthIndex,
  type ComicBentoModeKey,
} from './readerSettingsBentoLogic';

export interface ReaderSettingsBentoSheetProps {
  visible: boolean;
  isWide: boolean;
  maxHeight: number;
  glass: FrostedGlassTokens;
  mode: ComicReadingMode;
  effectiveMode: ComicReadingMode;
  direction: ComicReadingDirection;
  webtoonMaxWidth: number;
  dataSaver: boolean;
  /** 当前漫画源是否原生支持高清 / 省流双档切换（仅 MangaDex / Pepper&Carrot 为 true） */
  supportsDataSaverQuality?: boolean;
  clarity: boolean;
  onToggleClarity: () => void;
  qualityOverride?: string;
  autoNextChapter: boolean;
  showCornerHud: boolean;
  bottomSafePad: number;
  desktopBottomOffset?: number;
  desktopRightOffset?: number;
  onSelectMode: (patch: { mode: ComicReadingMode; direction?: ComicReadingDirection }) => void;
  onSelectWebtoonWidth: (value: number) => void;
  onToggleDataSaver: () => void;
  onToggleAutoNextChapter: () => void;
  onToggleShowCornerHud: () => void;
  onSpreadNarrowHint?: () => void;
  onClose: () => void;
}

function ModeGlyph({ modeKey, color }: { modeKey: ComicBentoModeKey; color: string }): React.JSX.Element {
  switch (modeKey) {
    case 'webtoon':
      return (
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
          <Rect x={7} y={3} width={10} height={7} rx={1.8} stroke={color} strokeWidth={1.9} />
          <Rect x={7} y={14} width={10} height={7} rx={1.8} stroke={color} strokeWidth={1.9} />
        </Svg>
      );
    case 'rtl':
      return (
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
          <Rect x={4} y={4} width={16} height={16} rx={3} stroke={color} strokeWidth={1.9} />
          <Path d="M14.5 12H9M9 12L11.5 9.5M9 12L11.5 14.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'ltr':
      return (
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
          <Rect x={4} y={4} width={16} height={16} rx={3} stroke={color} strokeWidth={1.9} />
          <Path d="M9.5 12H15M15 12L12.5 9.5M15 12L12.5 14.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      );
    case 'spread':
      return (
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
          <Rect x={3} y={4} width={8} height={16} rx={1.8} stroke={color} strokeWidth={1.9} />
          <Rect x={13} y={4} width={8} height={16} rx={1.8} stroke={color} strokeWidth={1.9} />
        </Svg>
      );
  }
}

function HdGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={5} width={18} height={14} rx={3} stroke={color} strokeWidth={1.9} />
      <Path d="M8 9V15M11 9V15M8 12H11M14 9H15.6A2.4 2.4 0 0 1 15.6 15H14V9Z" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function BoltGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path d="M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function CornerBadgeGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Rect x={3} y={4} width={18} height={16} rx={3} stroke={color} strokeWidth={1.9} />
      <Rect x={12.5} y={13.5} width={5.5} height={3.5} rx={1.5} fill={color} />
    </Svg>
  );
}

function CloseGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
      <Path d="M6 6L18 18M18 6L6 18" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
    </Svg>
  );
}

/** 迷你实时版面动画示意盒（随阅读模式与版面宽度即时变形演示） */
function LiveLayoutSchematic({
  modeKey,
  webtoonMaxWidth,
  glass,
  rimColor,
  reduceMotion,
}: {
  modeKey: ComicBentoModeKey;
  webtoonMaxWidth: number;
  glass: FrostedGlassTokens;
  rimColor: string;
  reduceMotion: boolean;
}): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const targetWidthPct = resolveSchematicWidthPct(webtoonMaxWidth);
  const stripWidthAnim = useRef(new Animated.Value(targetWidthPct)).current;
  const stagePopAnim = useRef(new Animated.Value(1)).current;
  const flowCueAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      stripWidthAnim.setValue(targetWidthPct);
      return;
    }
    const anim = Animated.spring(stripWidthAnim, {
      toValue: targetWidthPct,
      tension: 210,
      friction: 18,
      useNativeDriver: !isWeb,
    });
    anim.start();
    return () => anim.stop();
  }, [targetWidthPct, stripWidthAnim, reduceMotion, isWeb]);

  useEffect(() => {
    if (reduceMotion) {
      stagePopAnim.setValue(1);
      return;
    }
    stagePopAnim.setValue(0.86);
    const anim = Animated.spring(stagePopAnim, {
      toValue: 1,
      tension: 250,
      friction: 16,
      useNativeDriver: !isWeb,
    });
    anim.start();
    return () => anim.stop();
  }, [modeKey, stagePopAnim, reduceMotion, isWeb]);

  useEffect(() => {
    if (reduceMotion) {
      flowCueAnim.setValue(0);
      return;
    }
    flowCueAnim.setValue(0);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(flowCueAnim, {
          toValue: 1,
          duration: 1200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: !isWeb,
        }),
        Animated.timing(flowCueAnim, {
          toValue: 0,
          duration: 1200,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: !isWeb,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [modeKey, flowCueAnim, reduceMotion, isWeb]);

  const modeMeta = COMIC_BENTO_MODES.find((m) => m.key === modeKey) ?? COMIC_BENTO_MODES[0]!;
  const boxBg = glass.isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(22, 42, 34, 0.06)';
  const pageFill = glass.isDark ? 'rgba(92, 224, 174, 0.28)' : 'rgba(27, 118, 85, 0.18)';
  const accent = glass.isDark ? '#70ECC0' : glass.accentBright;

  const stripScaleX = stripWidthAnim.interpolate({
    inputRange: [54, 94],
    outputRange: [44 / 76, 1],
  });
  const webtoonGlideY = flowCueAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-2.5, 2.5],
  });
  const arrowDriftX = flowCueAnim.interpolate({
    inputRange: [0, 1],
    outputRange: modeKey === 'rtl' ? [2.5, -2.5] : [-2.5, 2.5],
  });

  return (
    <View
      testID="comic-bento-schematic"
      style={[
        styles.schematicBox,
        { backgroundColor: boxBg, borderColor: rimColor },
      ]}
    >
      <Animated.View
        style={[
          styles.schematicCanvas,
          { transform: [{ scale: stagePopAnim }] },
        ]}
      >
        {modeKey === 'webtoon' ? (
          <Animated.View
            style={[
              styles.schematicStripWrap,
              { transform: [{ translateY: webtoonGlideY }] },
            ]}
          >
            <Animated.View
              style={[
                styles.schematicStripPanel,
                {
                  width: 76,
                  backgroundColor: pageFill,
                  borderColor: accent,
                  transform: [{ scaleX: stripScaleX }],
                },
              ]}
            >
              <View style={[styles.schematicLine, { width: '64%', backgroundColor: accent }]} />
            </Animated.View>
            <Animated.View
              style={[
                styles.schematicStripPanel,
                {
                  width: 76,
                  backgroundColor: pageFill,
                  borderColor: accent,
                  opacity: 0.72,
                  transform: [{ scaleX: stripScaleX }],
                },
              ]}
            >
              <View style={[styles.schematicLine, { width: '48%', backgroundColor: accent }]} />
            </Animated.View>
          </Animated.View>
        ) : modeKey === 'spread' ? (
          <View style={styles.schematicSpreadRow}>
            <View
              style={[
                styles.schematicSpreadHalf,
                { backgroundColor: pageFill, borderColor: accent },
              ]}
            />
            <View
              style={[
                styles.schematicSpreadHalf,
                { backgroundColor: pageFill, borderColor: accent, opacity: 0.76 },
              ]}
            />
          </View>
        ) : (
          <View
            style={[
              styles.schematicSinglePage,
              { backgroundColor: pageFill, borderColor: accent },
            ]}
          >
            <Animated.Text
              style={[
                styles.schematicArrowText,
                { color: accent, transform: [{ translateX: arrowDriftX }] },
              ]}
            >
              {modeKey === 'rtl' ? '←' : '→'}
            </Animated.Text>
          </View>
        )}
      </Animated.View>
      <Text numberOfLines={1} style={[styles.schematicCaption, { color: accent }]}>
        {modeMeta.shortCaption}
      </Text>
    </View>
  );
}

/** 带独立按压弹跳 + 状态点微光反馈的 Bento 开关磁贴 */
function BentoToggleTile({
  testID,
  active,
  disabled = false,
  title,
  sub,
  icon,
  glass,
  chipBg,
  rimColor,
  reduceMotion,
  accessibilityLabel,
  onPress,
}: {
  testID: string;
  active: boolean;
  disabled?: boolean;
  title: string;
  sub: string;
  icon: React.ReactNode;
  glass: FrostedGlassTokens;
  chipBg: string;
  rimColor: string;
  reduceMotion: boolean;
  accessibilityLabel: string;
  onPress: () => void;
}): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const popScale = useRef(new Animated.Value(1)).current;
  const accent = glass.isDark ? '#70ECC0' : glass.accentBright;

  const handlePress = () => {
    if (disabled) return;
    if (!reduceMotion) {
      popScale.setValue(0.91);
      Animated.spring(popScale, {
        toValue: 1,
        tension: 290,
        friction: 14,
        useNativeDriver: !isWeb,
      }).start();
    }
    onPress();
  };

  return (
    <Animated.View style={[styles.bentoTileWrap, { transform: [{ scale: popScale }] }]}>
      <Pressable
        {...(isWeb ? ({ dataSet: { dockTab: '1' } } as object) : {})}
        testID={testID}
        disabled={disabled}
        onPress={handlePress}
        accessibilityRole="switch"
        aria-checked={active}
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [
          styles.bentoTile,
          disabled
            ? {
                backgroundColor: chipBg,
                borderColor: rimColor,
                borderWidth: 1,
                opacity: 0.6,
              }
            : active
              ? {
                  backgroundColor: glass.accentSoft,
                  borderColor: glass.accentBorder,
                  borderWidth: 1.5,
                }
              : {
                  backgroundColor: chipBg,
                  borderColor: rimColor,
                  borderWidth: 1,
                },
          !disabled && pressed && styles.pressed,
        ]}
      >
        <View style={styles.bentoTileTopRow}>
          {icon}
          <View
            style={[
              styles.bentoBeacon,
              {
                backgroundColor: !disabled && active ? accent : glass.muted,
                opacity: disabled ? 0.24 : active ? 1 : 0.36,
              },
            ]}
          />
        </View>
        <Text
          numberOfLines={1}
          style={[
            styles.bentoTileTitle,
            { color: disabled ? glass.muted : active ? accent : glass.ink },
          ]}
        >
          {title}
        </Text>
        <Text numberOfLines={1} style={[styles.bentoTileSub, { color: glass.muted }]}>
          {sub}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function ReaderSettingsBentoSheet({
  visible,
  isWide,
  maxHeight,
  glass,
  mode,
  effectiveMode,
  direction,
  webtoonMaxWidth,
  dataSaver,
  supportsDataSaverQuality = true,
  clarity,
  onToggleClarity,
  qualityOverride,
  autoNextChapter,
  showCornerHud,
  bottomSafePad,
  desktopBottomOffset = 142,
  desktopRightOffset = 18,
  onSelectMode,
  onSelectWebtoonWidth,
  onToggleDataSaver,
  onToggleAutoNextChapter,
  onToggleShowCornerHud,
  onSpreadNarrowHint,
  onClose,
}: ReaderSettingsBentoSheetProps): React.JSX.Element | null {
  const isWeb = Platform.OS === 'web';
  const reduceMotion = useReduceMotion();
  const [mounted, setMounted] = useState(visible);
  const [segTrackWidth, setSegTrackWidth] = useState(210);

  const sheetAnim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const row1Anim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const row2Anim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const row3Anim = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const sheenAnim = useRef(new Animated.Value(0)).current;

  const activeModeKey = resolveBentoModeKey(mode, direction);
  const activeWidthIdx = Math.max(0, resolveWebtoonWidthIndex(webtoonMaxWidth));
  const widthThumbAnim = useRef(new Animated.Value(activeWidthIdx)).current;

  useEffect(() => {
    if (reduceMotion) {
      widthThumbAnim.setValue(activeWidthIdx);
      return;
    }
    const anim = Animated.spring(widthThumbAnim, {
      toValue: activeWidthIdx,
      tension: 235,
      friction: 20,
      useNativeDriver: !isWeb,
    });
    anim.start();
    return () => anim.stop();
  }, [activeWidthIdx, widthThumbAnim, reduceMotion, isWeb]);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      if (reduceMotion) {
        sheetAnim.setValue(1);
        row1Anim.setValue(1);
        row2Anim.setValue(1);
        row3Anim.setValue(1);
        sheenAnim.setValue(0);
        return;
      }
      sheetAnim.setValue(0);
      row1Anim.setValue(0);
      row2Anim.setValue(0);
      row3Anim.setValue(0);
      sheenAnim.setValue(0);

      const enter = Animated.parallel([
        Animated.spring(sheetAnim, {
          toValue: 1,
          tension: 215,
          friction: 20,
          useNativeDriver: !isWeb,
        }),
        Animated.stagger(44, [
          Animated.spring(row1Anim, {
            toValue: 1,
            tension: 215,
            friction: 19,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(row2Anim, {
            toValue: 1,
            tension: 215,
            friction: 19,
            useNativeDriver: !isWeb,
          }),
          Animated.spring(row3Anim, {
            toValue: 1,
            tension: 215,
            friction: 19,
            useNativeDriver: !isWeb,
          }),
        ]),
        Animated.sequence([
          Animated.delay(130),
          Animated.timing(sheenAnim, {
            toValue: 1,
            duration: 580,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: !isWeb,
          }),
        ]),
      ]);
      enter.start();
      return () => enter.stop();
    }

    if (!mounted) return;
    const exit = Animated.timing(sheetAnim, {
      toValue: 0,
      duration: reduceMotion ? 90 : 185,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: !isWeb,
    });
    exit.start(({ finished }) => {
      if (finished) setMounted(false);
    });
    return () => exit.stop();
  }, [visible, mounted, reduceMotion, sheetAnim, row1Anim, row2Anim, row3Anim, sheenAnim, isWeb]);

  if (!mounted) return null;

  const compact = maxHeight < 332;
  const islandRim = getFloatingIslandRimColor(glass);
  const chipBg = getFloatingIslandInnerChipBg(glass);
  const dockGlassStyle = getFloatingIslandGlassStyle(glass, 'dock', isWeb);
  const dockBackdropProps = getFloatingIslandNativeBackdropProps(glass, 'dock');
  const accent = glass.isDark ? '#70ECC0' : glass.accentBright;
  const trackBg = glass.isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(22, 42, 34, 0.08)';
  const thumbBg = glass.isDark ? 'rgba(255, 255, 255, 0.24)' : 'rgba(255, 255, 255, 0.92)';

  const sheetTranslateY = sheetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 32, 0],
  });
  const sheetScale = sheetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 1 : 0.93, 1],
  });
  const row1Y = row1Anim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 12, 0],
  });
  const row2Y = row2Anim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 12, 0],
  });
  const row3Y = row3Anim.interpolate({
    inputRange: [0, 1],
    outputRange: [reduceMotion ? 0 : 12, 0],
  });
  const sheenTranslateX = sheenAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-180, 420],
  });
  const sheenOpacity = sheenAnim.interpolate({
    inputRange: [0, 0.2, 0.8, 1],
    outputRange: [0, 0.42, 0.26, 0],
  });

  const innerSegW = Math.max(90, segTrackWidth - 6);
  const segItemW = innerSegW / 3;
  const widthThumbTranslateX = widthThumbAnim.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [0, segItemW, segItemW * 2],
  });

  const activeModeMeta =
    COMIC_BENTO_MODES.find((m) => m.key === activeModeKey) ?? COMIC_BENTO_MODES[0]!;
  const webIslandProps = isWeb ? ({ dataSet: { liquidIsland: '1' } } as object) : {};
  const webBtnProps = isWeb ? ({ dataSet: { dockTab: '1' } } as object) : {};

  return (
    <View style={styles.backdropWrap} pointerEvents="box-none">
      {/* 极轻外部关闭层（几乎无黑幕，方便即时观察版面变化） */}
      <Animated.View
        pointerEvents={visible ? 'auto' : 'none'}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: glass.isDark ? 'rgba(0, 0, 0, 0.16)' : 'rgba(15, 28, 22, 0.08)',
            opacity: sheetAnim,
          },
        ]}
      >
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="收起阅读设置"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      {/* 方案 A · 控制中心 Bento 冰透悬浮岛 */}
      <Animated.View
        {...webIslandProps}
        testID="comic-settings-bento-sheet"
        accessibilityViewIsModal
        style={[
          styles.floatingIsland,
          compact && { paddingVertical: 8 },
          isWide ? styles.floatingIslandWide : styles.floatingIslandMobile,
          dockGlassStyle as object,
          {
            maxHeight,
            borderColor: islandRim,
            bottom: isWide ? desktopBottomOffset : bottomSafePad + 12,
            ...(isWide ? { right: desktopRightOffset } : null),
            opacity: sheetAnim,
            transform: [{ translateY: sheetTranslateY }, { scale: sheetScale }],
          },
        ]}
      >
        <FrostedGlassBackdrop
          variant={glass.key}
          kind="bottom"
          borderRadius={28}
          webStyleHandled
          {...dockBackdropProps}
          tintColor={glass.islandBase ?? dockBackdropProps.tintColor}
        />

        {isWeb ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: 0.04,
                backgroundImage: FROSTED_GLASS_GRAIN_DATA_URI,
              } as object,
            ]}
          />
        ) : null}

        {/* 进场冰晶扫光 */}
        {!reduceMotion ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sheenBeam,
              {
                opacity: sheenOpacity,
                backgroundColor: glass.isDark
                  ? 'rgba(255, 255, 255, 0.18)'
                  : 'rgba(255, 255, 255, 0.65)',
                transform: [{ translateX: sheenTranslateX }, { rotate: '18deg' }],
              },
            ]}
          />
        ) : null}

        <View style={[styles.contentStack, compact && { gap: 6 }]}>
          {/* 顶行：紧凑标题 + 关闭按钮 */}
          <View style={styles.headerRow}>
            <View style={styles.headerCopy}>
              <Text numberOfLines={1} style={[styles.headerTitle, { color: glass.ink }]}>
                阅读控制
              </Text>
              <Text numberOfLines={1} style={[styles.headerSub, { color: glass.muted }]}>
                {qualityOverride ? '本页显示' + qualityOverride : '切换排版与偏好'}
              </Text>
            </View>
            <Pressable
              {...webBtnProps}
              testID="comic-clarity-switch"
              accessibilityRole="switch"
              accessibilityLabel="清晰增强"
              accessibilityState={{ checked: clarity }}
              onPress={onToggleClarity}
              hitSlop={5}
              style={({ pressed }) => [
                styles.claritySwitch,
                { backgroundColor: clarity ? glass.accentSoft : chipBg, borderColor: islandRim },
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.bentoTileTitle, { color: clarity ? glass.accentBright : glass.muted }]}>
                清晰增强 · {clarity ? '开' : '关'}
              </Text>
            </Pressable>
            <Pressable
              {...webBtnProps}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="关闭设置"
              hitSlop={6}
              style={({ pressed }) => [
                styles.closeBtn,
                { backgroundColor: chipBg, borderColor: islandRim },
                pressed && styles.pressed,
              ]}
            >
              <CloseGlyph color={glass.ink} />
            </Pressable>
          </View>

          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ gap: compact ? 6 : 10 }}
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {/* 第一层：左侧动态版面示意 + 右侧 2×2 模式格 */}
            <Animated.View
              style={[
                styles.topBentoRow,
                { opacity: row1Anim, transform: [{ translateY: row1Y }] },
              ]}
            >
              <LiveLayoutSchematic
                modeKey={activeModeKey}
                webtoonMaxWidth={webtoonMaxWidth}
                glass={glass}
                rimColor={islandRim}
                reduceMotion={reduceMotion}
              />

              <View style={styles.modeGrid2x2}>
                {COMIC_BENTO_MODES.map((opt) => {
                  const active = activeModeKey === opt.key;
                  const fg = active ? accent : glass.ink;
                  return (
                    <Pressable
                      key={opt.key}
                      {...webBtnProps}
                      testID={`comic-bento-mode-${opt.key}`}
                      onPress={() => {
                        if (opt.key === 'spread' && !isWide) {
                          onSpreadNarrowHint?.();
                        }
                        onSelectMode(resolveBentoModePatch(opt.key));
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.modeTile,
                        active
                          ? {
                              backgroundColor: glass.accentSoft,
                              borderColor: glass.accentBorder,
                              borderWidth: 1.5,
                            }
                          : {
                              backgroundColor: chipBg,
                              borderColor: islandRim,
                              borderWidth: 1,
                            },
                        pressed && styles.pressed,
                      ]}
                    >
                      <ModeGlyph modeKey={opt.key} color={fg} />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.modeTileLabel,
                          { color: fg, fontWeight: active ? '700' : '600' },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Animated.View>

            {/* 第二层：条漫下为弹性滑动幅宽槽；翻页/双页下为优雅手势速览提示条（防高度跳变） */}
            <Animated.View
              style={{ opacity: row2Anim, transform: [{ translateY: row2Y }] }}
            >
              {effectiveMode === 'webtoon' ? (
                <View style={styles.widthBarRow}>
                  <Text style={[styles.widthLabel, { color: glass.muted }]}>版面宽度</Text>
                  <View
                    onLayout={(ev: LayoutChangeEvent) => {
                      const w = ev.nativeEvent.layout.width;
                      if (w > 60 && Math.abs(w - segTrackWidth) > 1) {
                        setSegTrackWidth(w);
                      }
                    }}
                    style={[
                      styles.widthTrack,
                      { backgroundColor: trackBg, borderColor: islandRim },
                    ]}
                  >
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.widthThumb,
                        {
                          width: segItemW,
                          backgroundColor: thumbBg,
                          borderWidth: glass.isDark ? 1 : 0,
                          borderColor: glass.isDark ? 'rgba(255, 255, 255, 0.18)' : 'transparent',
                          transform: [{ translateX: widthThumbTranslateX }],
                        },
                        isWeb
                          ? ({
                              boxShadow: glass.isDark
                                ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                                : '0 2px 8px rgba(18, 34, 27, 0.12)',
                            } as object)
                          : null,
                      ]}
                    />
                    {COMIC_BENTO_WIDTH_PRESETS.map((preset, idx) => {
                      const active = idx === activeWidthIdx;
                      return (
                        <Pressable
                          key={preset.key}
                          testID={`comic-bento-width-${preset.key}`}
                          onPress={() => onSelectWebtoonWidth(preset.value)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          style={styles.widthSegBtn}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.widthSegText,
                              {
                                color: active ? accent : glass.muted,
                                fontWeight: active ? '700' : '600',
                              },
                            ]}
                          >
                            {preset.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : (
                <View
                  testID="comic-bento-gesture-hint"
                  style={[
                    styles.gestureHintPill,
                    { backgroundColor: chipBg, borderColor: islandRim },
                  ]}
                >
                  <View style={[styles.gestureHintDot, { backgroundColor: accent }]} />
                  <Text numberOfLines={1} style={[styles.gestureHintText, { color: glass.ink2 }]}>
                    {activeModeMeta.gestureHint}
                  </Text>
                </View>
              )}
            </Animated.View>

            {/* 第三层：3 枚 Bento 开关磁贴（高清原图/省流 · 自动预热 · 显示微标） */}
            <Animated.View
              style={[
                styles.bentoGrid3,
                { opacity: row3Anim, transform: [{ translateY: row3Y }] },
              ]}
            >
              <BentoToggleTile
                testID="comic-bento-tile-quality"
                active={supportsDataSaverQuality ? !dataSaver : false}
                disabled={!supportsDataSaverQuality}
                title={supportsDataSaverQuality ? (dataSaver ? '省流优先' : '高清优先') : '源图显示'}
                sub={supportsDataSaverQuality ? '取图偏好' : '单档图片'}
                icon={
                  <HdGlyph
                    color={
                      supportsDataSaverQuality
                        ? !dataSaver
                          ? accent
                          : glass.ink
                        : glass.muted
                    }
                  />
                }
                glass={glass}
                chipBg={chipBg}
                rimColor={islandRim}
                reduceMotion={reduceMotion}
                accessibilityLabel={
                  supportsDataSaverQuality
                    ? dataSaver
                      ? '当前省流优先，点击切换高清优先'
                      : '当前高清优先，点击切换省流优先'
                    : '当前图片不支持切换来源画质'
                }
                onPress={onToggleDataSaver}
              />
              <BentoToggleTile
                testID="comic-bento-tile-preload"
                active={autoNextChapter}
                title={autoNextChapter ? '自动下一话' : '手动换话'}
                sub="滑到底连看"
                icon={<BoltGlyph color={autoNextChapter ? accent : glass.ink} />}
                glass={glass}
                chipBg={chipBg}
                rimColor={islandRim}
                reduceMotion={reduceMotion}
                accessibilityLabel="滑到底部自动跳转下一话"
                onPress={onToggleAutoNextChapter}
              />
              <BentoToggleTile
                testID="comic-bento-tile-badge"
                active={showCornerHud}
                title={showCornerHud ? '显示微标' : '已隐藏'}
                sub="沉浸浮标"
                icon={<CornerBadgeGlyph color={showCornerHud ? accent : glass.ink} />}
                glass={glass}
                chipBg={chipBg}
                rimColor={islandRim}
                reduceMotion={reduceMotion}
                accessibilityLabel="沉浸态显示右下角微标"
                onPress={onToggleShowCornerHud}
              />
            </Animated.View>
          </ScrollView>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdropWrap: {
    ...StyleSheet.absoluteFill,
    zIndex: 42,
  },
  floatingIsland: {
    position: 'absolute',
    borderRadius: 28,
    borderWidth: 1,
    padding: 14,
    overflow: 'hidden',
    zIndex: 2,
  },
  floatingIslandMobile: {
    left: 10,
    right: 10,
  },
  floatingIslandWide: {
    right: 18,
    width: 378,
  },
  sheenBeam: {
    position: 'absolute',
    top: -40,
    bottom: -40,
    width: 72,
    zIndex: 1,
  },
  contentStack: {
    flexShrink: 1,
    minHeight: 0,
    gap: 10,
    zIndex: 2,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerCopy: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  headerTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  headerSub: {
    fontSize: 12,
    flexShrink: 1,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topBentoRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 9,
  },
  schematicBox: {
    width: 96,
    borderRadius: 18,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 7,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexShrink: 0,
  },
  schematicCanvas: {
    width: '100%',
    height: 76,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  schematicStripWrap: {
    width: '100%',
    alignItems: 'center',
    gap: 5,
  },
  schematicStripPanel: {
    height: 30,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  schematicLine: {
    height: 3,
    borderRadius: 999,
    opacity: 0.55,
  },
  schematicSpreadRow: {
    width: 74,
    height: 62,
    flexDirection: 'row',
    gap: 4,
  },
  schematicSpreadHalf: {
    flex: 1,
    height: '100%',
    borderRadius: 6,
    borderWidth: 1.5,
  },
  schematicSinglePage: {
    width: 52,
    height: 64,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  schematicArrowText: {
    fontSize: 18,
    fontWeight: '800',
  },
  schematicCaption: {
    fontSize: 12,
    fontWeight: '700',
  },
  modeGrid2x2: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  modeTile: {
    flexBasis: '45%',
    flexGrow: 1,
    minHeight: 50,
    borderRadius: 15,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  modeTileLabel: {
    fontSize: 12.5,
  },
  widthBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  widthLabel: {
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 0,
  },
  widthTrack: {
    position: 'relative',
    flex: 1,
    height: 36,
    borderRadius: 13,
    borderWidth: 1,
    padding: 3,
    flexDirection: 'row',
    alignItems: 'center',
  },
  widthThumb: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    borderRadius: 10,
  },
  widthSegBtn: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  widthSegText: {
    fontSize: 12,
  },
  gestureHintPill: {
    height: 36,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  gestureHintDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  gestureHintText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  bentoGrid3: {
    flexDirection: 'row',
    gap: 7,
  },
  claritySwitch: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
    borderWidth: 1,
  },
  bentoTileWrap: {
    flex: 1,
    minWidth: 0,
  },
  bentoTile: {
    borderRadius: 16,
    paddingVertical: 9,
    paddingHorizontal: 9,
    gap: 4,
  },
  bentoTileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 1,
  },
  bentoBeacon: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  bentoTileTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  bentoTileSub: {
    fontSize: 12,
    lineHeight: 15,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.94 }],
  },
});
