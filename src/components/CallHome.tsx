import React from 'react';
import { spokenExercises, type SpokenExercise } from '../content/spokenExercises';
import type { VoiceBookScope } from '../domain/voiceSessionEngine';
import type { VoiceOrbStyle } from '../domain/types';
import {
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import Svg, { Path } from 'react-native-svg';
import { BookIcon, KeyboardIcon, LockIcon, PhoneOffIcon, ShuffleIcon, SparkIcon } from './Icons';
import { VoiceOrb } from './VoiceOrb';
import { useReduceMotion, useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { resolveTouchHitSlop } from '../theme/tokens';

export const VOICE_SCOPE_SEGMENTS: readonly {
  readonly scope: VoiceBookScope;
  readonly label: string;
  readonly fullLabel: string;
  readonly desc: string;
}[] = [
  {
    scope: 'section_only',
    label: '仅本节',
    fullLabel: '仅用本节',
    desc: '严格限定当前小节与选段，未提及会如实告知',
  },
  {
    scope: 'book_only',
    label: '仅本书',
    fullLabel: '仅用本书',
    desc: '可关联当前这本书的其他章节，不串到别的书',
  },
  {
    scope: 'all',
    label: '允许跨书',
    fullLabel: '允许跨书',
    desc: '可参考你书架与知识库中全部公开内容',
  },
];

export interface ScopeSegmentedBarProps {
  value: VoiceBookScope;
  onChange: (scope: VoiceBookScope) => void;
  disabled?: boolean;
  showDescription?: boolean;
}

export function ScopeSegmentedBar({
  value,
  onChange,
  disabled = false,
  showDescription = false,
}: ScopeSegmentedBarProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const [trackWidth, setTrackWidth] = React.useState(0);
  const activeIndex = Math.max(
    0,
    VOICE_SCOPE_SEGMENTS.findIndex((item) => item.scope === value)
  );
  const activeMeta = VOICE_SCOPE_SEGMENTS[activeIndex] ?? VOICE_SCOPE_SEGMENTS[0]!;
  const slotWidth = trackWidth > 0 ? trackWidth / VOICE_SCOPE_SEGMENTS.length : 0;
  const thumbX = React.useRef(new Animated.Value(0)).current;
  const hasMeasuredRef = React.useRef(false);
  const useNativeDriver = Platform.OS !== 'web';

  React.useEffect(() => {
    if (slotWidth <= 0) return;
    const target = activeIndex * slotWidth;
    thumbX.stopAnimation();
    if (!hasMeasuredRef.current || reduceMotion) {
      hasMeasuredRef.current = true;
      thumbX.setValue(target);
      return;
    }
    const anim = Animated.spring(thumbX, {
      toValue: target,
      damping: 20,
      stiffness: 260,
      mass: 0.78,
      useNativeDriver,
    });
    anim.start();
    return () => anim.stop();
  }, [activeIndex, slotWidth, thumbX, reduceMotion, useNativeDriver]);

  const handleTrackLayout = (e: LayoutChangeEvent) => {
    const nextWidth = e.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - trackWidth) > 0.5) {
      setTrackWidth(nextWidth);
    }
  };

  return (
    <View style={s.scopeWrap}>
      <View
        style={[
          s.scopeTrack,
          {
            backgroundColor: palette.surfaceSubtle,
            borderColor: palette.hairline,
            ...(Platform.OS === 'web'
              ? ({
                  backdropFilter: 'blur(14px) saturate(140%)',
                  WebkitBackdropFilter: 'blur(14px) saturate(140%)',
                } as object)
              : {}),
          },
          disabled && s.scopeTrackDisabled,
        ]}
        accessibilityRole="radiogroup"
        accessibilityLabel="依据范围"
      >
        <View style={s.scopeInner} onLayout={handleTrackLayout}>
          {slotWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                s.scopeThumb,
                {
                  width: slotWidth,
                  backgroundColor: isDark ? 'rgba(62, 207, 158, 0.16)' : '#FFFFFF',
                  borderWidth: 1,
                  borderColor: isDark ? 'rgba(62, 207, 158, 0.28)' : palette.specularRim,
                  transform: [{ translateX: thumbX }],
                },
              ]}
            />
          ) : null}
          {VOICE_SCOPE_SEGMENTS.map((item) => {
            const selected = item.scope === value;
            return (
              <Pressable
                key={item.scope}
                disabled={disabled}
                onPress={() => onChange(item.scope)}
                hitSlop={resolveTouchHitSlop(34)}
                accessibilityRole="radio"
                accessibilityState={{ selected, checked: selected, disabled }}
                accessibilityLabel={item.fullLabel}
                style={({ pressed }) => [
                  s.scopeBtn,
                  selected &&
                    slotWidth <= 0 && {
                      backgroundColor: isDark ? 'rgba(62, 207, 158, 0.16)' : '#FFFFFF',
                    },
                  pressed && !disabled && { opacity: 0.76 },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    s.scopeBtnText,
                    { color: palette.muted },
                    selected && { color: palette.pine, fontWeight: '700' },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {showDescription ? (
        <Text style={[s.scopeDescText, { color: palette.muted }]}>{activeMeta.desc}</Text>
      ) : null}
    </View>
  );
}

export function KeepCallAwake() {
  const instance = React.useId();
  React.useEffect(() => {
    let ended = false;
    let active = false;
    const tag = 'qingyu-foreground-call-' + instance;
    const release = () => { void deactivateKeepAwake(tag).catch(() => {}); };
    void activateKeepAwakeAsync(tag).then(() => {
      if (ended) release();
      else active = true;
    }).catch(() => {});
    return () => { ended = true; if (active) release(); };
  }, [instance]);
  return null;
}

export function PhoneGlyph({ size = 22, color = '#FFFFFF' }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path fill={color} d="M7.1 2.7c.8-.3 1.5.1 1.9.9l1.6 3.9c.3.6.1 1.4-.4 1.8l-1.6 1.4a14 14 0 0 0 4.7 4.7l1.4-1.6c.5-.5 1.2-.7 1.8-.4l3.9 1.6c.8.4 1.2 1.1.9 1.9l-.8 3.1c-.2.8-1 1.4-1.8 1.4A16.1 16.1 0 0 1 2.6 5.3c0-.8.6-1.6 1.4-1.8Z" />
    </Svg>
  );
}

interface Props {
  orbStyle: VoiceOrbStyle;
  book: React.ReactNode;
  notices: React.ReactNode;
  scenarioRole: string;
  exercise: SpokenExercise;
  onExercise: (exercise: SpokenExercise) => void;
  quote: string;
  caption: string;
  scope: string;
  bookScope: VoiceBookScope;
  onSelectScope: (scope: VoiceBookScope) => void;
  connected: boolean;
  privateSection: boolean;
  busy: boolean;
  retry: boolean;
  reduceMotion: boolean;
  compact: boolean;
  onBookScope: () => void;
  onShuffle: () => void;
  isCustomScenario?: boolean;
  generatingScenarios?: boolean;
  onGenerateScenarios?: () => void;
  onKeyboard: () => void;
  onDial: () => void;
  onCancel: () => void;
  onPressIn: () => void;
  onPressOut: () => void;
  scale: Animated.Value;
  fade: Animated.Value;
  offset: Animated.Value;
  sceneScale: Animated.Value;
}

export type DockProps = Pick<Props, 'busy' | 'privateSection' | 'connected' | 'retry' |
  'onBookScope' | 'scope' | 'bookScope' | 'onSelectScope' | 'onKeyboard' | 'onDial' | 'onCancel'>;

export function CallDock(p: DockProps) {
  const { palette, isDark } = useAppTheme();
  const { width, height } = useResponsiveLayout();
  const label = p.busy ? '取消呼叫' : p.privateSection ? '设置本节权限' :
    !p.connected ? '连接语音 AI' : p.retry ? '重新拨打' : '开始语音对话';
  const hint = p.busy ? '正在连接，接通后会开启麦克风' :
    p.privateSection ? '本节仅限本机，尚未授权在线使用' :
    p.retry ? '准备好后，点下方重新拨打' :
    p.connected ? '直接开口就好，想插话时随时说' : '首次连接需要配置语音 AI（支持 Google / OpenAI）';
  const dialBg = p.busy ? (isDark ? '#D65244' : '#BD4233') : palette.pine;
  const dialFg = p.busy ? '#FFFFFF' : isDark ? '#0B1311' : '#FFFFFF';
  const toolGlassStyle: object = {
    backgroundColor: palette.surfaceTranslucent,
    borderColor: palette.specularRim,
    ...(Platform.OS === 'web'
      ? {
          backdropFilter: 'blur(18px) saturate(145%)',
          WebkitBackdropFilter: 'blur(18px) saturate(145%)',
          boxShadow: isDark
            ? '0 8px 22px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
            : '0 4px 16px rgba(25, 74, 59, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
        }
      : {}),
  };
  const dialGlassStyle: object = {
    backgroundColor: dialBg,
    borderWidth: 1,
    borderColor: p.busy
      ? 'rgba(255, 255, 255, 0.22)'
      : isDark
        ? 'rgba(255, 255, 255, 0.28)'
        : 'rgba(255, 255, 255, 0.2)',
    ...(Platform.OS === 'web'
      ? {
          boxShadow: p.busy
            ? '0 10px 24px rgba(189, 66, 51, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.24)'
            : isDark
              ? '0 12px 30px rgba(62, 207, 158, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.36)'
              : '0 10px 24px rgba(18, 99, 79, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
        }
      : {}),
  };
  const webCardLiftProps = Platform.OS === 'web' ? ({ dataSet: { cardLift: '1' } } as object) : {};

  return (
    <View style={s.dock}>
      {height >= 690 && <Text style={[s.guide, { color: palette.muted }]} numberOfLines={2}>{hint}</Text>}
      <ScopeSegmentedBar
        value={p.bookScope}
        onChange={p.onSelectScope}
        disabled={p.busy}
      />
      <View style={s.controls}>
        <Pressable
          {...webCardLiftProps}
          onPress={p.onBookScope}
          disabled={p.busy}
          accessibilityRole="button"
          accessibilityLabel={`查看原文与依据，当前范围：${p.scope}`}
          style={({ pressed }) => [s.tool, toolGlassStyle, pressed && s.pressed]}
        >
          <BookIcon size={19} color={palette.pine} strokeWidth={1.95} />
          <Text style={[s.toolText, { color: palette.pine }]} numberOfLines={1}>原文</Text>
        </Pressable>
        <Pressable
          {...webCardLiftProps}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={p.connected ? '通话接通后直接说话，可以随时打断或静音' : undefined}
          onPress={p.busy ? p.onCancel : p.onDial}
          style={({ pressed }) => [s.dial, dialGlassStyle, pressed && s.pressed]}
        >
          {p.busy ? (
            <PhoneOffIcon size={19} color={dialFg} />
          ) : p.privateSection ? (
            <LockIcon size={18} color={dialFg} />
          ) : (
            <PhoneGlyph size={21} color={dialFg} />
          )}
          <Text style={[s.dialText, { color: dialFg }, width < 350 && { fontSize: 15 }]}>{label}</Text>
        </Pressable>
        <Pressable
          {...webCardLiftProps}
          disabled={p.busy}
          onPress={p.onKeyboard}
          accessibilityLabel="切换到打字练习"
          accessibilityRole="button"
          style={({ pressed }) => [s.tool, toolGlassStyle, pressed && s.pressed]}
        >
          <KeyboardIcon size={20} color={palette.pine} />
          <Text style={[s.toolText, { color: palette.pine }]}>打字</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function CallHome(p: Props) {
  const { palette, isDark } = useAppTheme();
  const { width, height, isWide } = useResponsiveLayout();
  const sysReduceMotion = useReduceMotion();
  const reduceMotion = p.reduceMotion || sysReduceMotion;
  const tiny = height < 715 || width < 350;
  const rawQuote = p.quote.trim();
  const displayQuote = React.useMemo(() => {
    if (p.exercise !== 'recite') return rawQuote;
    const lines = rawQuote
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (lines.length <= 1) return rawQuote;
    const first = lines[0]!;
    // 首段本身已是完整句子（>=16 字）时只展示首段，避免拼入第二段后在句中被省略号截断
    return first.length >= 16 ? first : lines.slice(0, 2).join(' ');
  }, [p.exercise, rawQuote]);
  const isLongQuoteNarrow = width <= 375 && (displayQuote.length > 26 || p.exercise === 'recite');
  const condensed = height < 800 || p.compact || isLongQuoteNarrow;
  // Reserve the prompt and dial controls first. Visible sphere + ring + shadow
  // span ~1.04x diameter while the outer canvas glow (1.32x) safely overflows
  // with overflow:'visible', preventing the orb from shrinking tiny on 360x791dp.
  const orbCanvasHeightRatio = 1.32;
  const orbFitRatio = 1.04;
  const [space, setSpace] = React.useState(0);
  const desired = Math.floor(
    Math.min(
      width * 0.44,
      tiny ? 114 : height < 810 ? 138 : condensed ? 152 : height > 890 ? 193 : 178
    )
  );
  const size = isWide
    ? 212
    : Math.min(desired, space > 0 ? Math.max(56, Math.floor((space - 4) / orbFitRatio)) : desired);
  const state = p.busy ? 'connecting' : 'idle';
  const hasAiSceneAction = p.exercise === 'scene' && Boolean(p.onGenerateScenarios);

  // 模式切换弹性滑动指示条 + 移动端全屏跟手左右滑动切页（含防误触拨号保护）
  const EXERCISE_MARKER_WIDTH = 24;
  const activeExerciseIndex = Math.max(
    0,
    spokenExercises.findIndex((item) => item.id === p.exercise)
  );
  const [practiceTrackWidth, setPracticeTrackWidth] = React.useState(0);
  const [webTabRects, setWebTabRects] = React.useState<
    Partial<Record<SpokenExercise, { x: number; width: number }>>
  >({});
  const tabNodeRefs = React.useRef<Partial<Record<SpokenExercise, unknown>>>({});
  const swipeStageNodeRef = React.useRef<unknown>(null);
  const [indicatorReadyAnimate, setIndicatorReadyAnimate] = React.useState(false);
  const [liveIndicatorOffsetX, setLiveIndicatorOffsetX] = React.useState(0);
  const [isDraggingExercise, setIsDraggingExercise] = React.useState(false);
  const indicatorInitializedRef = React.useRef(false);
  const suppressClickUntilRef = React.useRef(0);
  const exerciseIndicatorX = React.useRef(new Animated.Value(0)).current;
  const promptSlideX = React.useRef(new Animated.Value(0)).current;
  const promptSlideOpacity = React.useRef(new Animated.Value(1)).current;
  const prevExerciseIndexRef = React.useRef(activeExerciseIndex);
  const exerciseStateRef = React.useRef({
    activeIndex: activeExerciseIndex,
    busy: p.busy,
    onExercise: p.onExercise,
    reduceMotion,
    stageWidth: Math.max(260, width),
    slotWidth: practiceTrackWidth > 0 ? practiceTrackWidth / spokenExercises.length : 84,
  });
  exerciseStateRef.current = {
    activeIndex: activeExerciseIndex,
    busy: p.busy,
    onExercise: p.onExercise,
    reduceMotion,
    stageWidth: Math.max(260, width),
    slotWidth: practiceTrackWidth > 0 ? practiceTrackWidth / spokenExercises.length : 84,
  };

  const computeDampedSwipeOffset = React.useCallback((rawDx: number, activeIdx: number) => {
    const atLeftEdge = activeIdx === 0 && rawDx > 0;
    const atRightEdge = activeIdx === spokenExercises.length - 1 && rawDx < 0;
    if (atLeftEdge || atRightEdge) {
      return Math.max(-34, Math.min(34, rawDx * 0.25));
    }
    return Math.max(-110, Math.min(110, rawDx * 0.72));
  }, []);

  const applyLiveSwipeMove = React.useCallback(
    (rawDx: number) => {
      const { activeIndex, reduceMotion: reduced, stageWidth, slotWidth } = exerciseStateRef.current;
      const dampedDx = computeDampedSwipeOffset(rawDx, activeIndex);
      if (!reduced) {
        promptSlideX.stopAnimation();
        promptSlideOpacity.stopAnimation();
        promptSlideX.setValue(dampedDx);
        promptSlideOpacity.setValue(Math.max(0.62, 1 - Math.abs(dampedDx) / 260));
        const indicatorShift = (-dampedDx / Math.max(240, stageWidth)) * slotWidth;
        if (Platform.OS === 'web') {
          setIsDraggingExercise(true);
          setLiveIndicatorOffsetX(indicatorShift);
        }
      }
    },
    [computeDampedSwipeOffset, promptSlideX, promptSlideOpacity]
  );

  const settleSwipeGesture = React.useCallback(
    (rawDx: number, velocityX: number, didDrag: boolean) => {
      const { activeIndex, busy, onExercise, reduceMotion: reduced } = exerciseStateRef.current;
      if (Platform.OS === 'web') {
        setIsDraggingExercise(false);
        setLiveIndicatorOffsetX(0);
      }
      if (didDrag) {
        suppressClickUntilRef.current = Date.now() + 360;
      }

      const goNext =
        !busy &&
        activeIndex < spokenExercises.length - 1 &&
        (rawDx <= -36 || (velocityX <= -0.3 && rawDx <= -16));
      const goPrev =
        !busy &&
        activeIndex > 0 &&
        (rawDx >= 36 || (velocityX >= 0.3 && rawDx >= 16));

      if (goNext) {
        onExercise(spokenExercises[activeIndex + 1]!.id);
        return;
      }
      if (goPrev) {
        onExercise(spokenExercises[activeIndex - 1]!.id);
        return;
      }

      if (didDrag) {
        if (reduced) {
          promptSlideX.setValue(0);
          promptSlideOpacity.setValue(1);
          return;
        }
        const useNative = Platform.OS !== 'web';
        Animated.parallel([
          Animated.spring(promptSlideX, {
            toValue: 0,
            damping: 22,
            stiffness: 300,
            mass: 0.72,
            useNativeDriver: useNative,
          }),
          Animated.timing(promptSlideOpacity, {
            toValue: 1,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: useNative,
          }),
        ]).start();
      }
    },
    [promptSlideX, promptSlideOpacity]
  );

  // Web 端（含真机手机浏览器）直接挂载原生 touchstart/touchmove/touchend + mouse 监听：
  // 哪怕手指按在中央语音球上左右滑动也能 100% 跟手切页，并精准拦截滑动后的误触点击。
  React.useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    const node = swipeStageNodeRef.current as HTMLElement | null | undefined;
    if (!node || typeof node.addEventListener !== 'function') return undefined;

    let active = false;
    let axis: 'x' | 'y' | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let startTime = 0;
    let lastTime = 0;
    let isTouchSource = false;

    const begin = (x: number, y: number, fromTouch: boolean) => {
      if (exerciseStateRef.current.busy) return;
      active = true;
      axis = null;
      startX = x;
      startY = y;
      lastX = x;
      startTime = Date.now();
      lastTime = startTime;
      isTouchSource = fromTouch;
    };

    const move = (x: number, y: number, ev?: Event) => {
      if (!active) return;
      const dx = x - startX;
      const dy = y - startY;
      if (!axis) {
        if (Math.abs(dx) < 9 && Math.abs(dy) < 9) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          axis = 'x';
        } else {
          axis = 'y';
          active = false;
          return;
        }
      }
      if (axis === 'x') {
        if (ev && ev.cancelable) ev.preventDefault();
        lastX = x;
        lastTime = Date.now();
        applyLiveSwipeMove(dx);
      }
    };

    const finish = (cancelled = false) => {
      if (!active && axis !== 'x') return;
      const didDrag = axis === 'x';
      const dx = cancelled ? 0 : lastX - startX;
      const dt = Math.max(16, lastTime - startTime);
      const vx = cancelled ? 0 : dx / dt;
      active = false;
      axis = null;
      isTouchSource = false;
      settleSwipeGesture(dx, vx, didDrag);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0]!;
      begin(t.clientX, t.clientY, true);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!isTouchSource || e.touches.length !== 1) return;
      const t = e.touches[0]!;
      move(t.clientX, t.clientY, e);
    };
    const onTouchEnd = () => {
      if (!isTouchSource) return;
      finish(false);
    };
    const onTouchCancel = () => {
      if (!isTouchSource) return;
      finish(true);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || isTouchSource) return;
      begin(e.clientX, e.clientY, false);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!active || isTouchSource) return;
      if ((e.buttons & 1) === 0) {
        finish(false);
        return;
      }
      move(e.clientX, e.clientY, e);
    };
    const onMouseUp = () => {
      if (!active || isTouchSource) return;
      finish(false);
    };
    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntilRef.current) {
        e.stopPropagation();
        e.preventDefault();
      }
    };

    node.addEventListener('touchstart', onTouchStart, { passive: true });
    node.addEventListener('touchmove', onTouchMove, { passive: false });
    node.addEventListener('touchend', onTouchEnd, { passive: true });
    node.addEventListener('touchcancel', onTouchCancel, { passive: true });
    node.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    node.addEventListener('click', onClickCapture, true);

    return () => {
      node.removeEventListener('touchstart', onTouchStart);
      node.removeEventListener('touchmove', onTouchMove);
      node.removeEventListener('touchend', onTouchEnd);
      node.removeEventListener('touchcancel', onTouchCancel);
      node.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      node.removeEventListener('click', onClickCapture, true);
    };
  }, [isWide, applyLiveSwipeMove, settleSwipeGesture]);

  const measureWebExerciseTabs = React.useCallback(() => {
    if (Platform.OS !== 'web') return;
    const next: Partial<Record<SpokenExercise, { x: number; width: number }>> = {};
    let changed = false;
    for (const item of spokenExercises) {
      const node = tabNodeRefs.current[item.id] as
        | { offsetLeft?: number; offsetWidth?: number }
        | null
        | undefined;
      if (
        node &&
        typeof node.offsetLeft === 'number' &&
        typeof node.offsetWidth === 'number' &&
        node.offsetWidth > 0
      ) {
        next[item.id] = { x: node.offsetLeft, width: node.offsetWidth };
      }
    }
    if (Object.keys(next).length === 0) return;
    setWebTabRects((prev) => {
      for (const item of spokenExercises) {
        const a = prev[item.id];
        const b = next[item.id];
        if (!a || !b || Math.abs(a.x - b.x) >= 0.5 || Math.abs(a.width - b.width) >= 0.5) {
          changed = true;
          break;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  React.useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    measureWebExerciseTabs();
    const raf = requestAnimationFrame(measureWebExerciseTabs);
    return () => cancelAnimationFrame(raf);
  }, [width, isWide, tiny, measureWebExerciseTabs]);

  const activeIndicatorX = React.useMemo(() => {
    const webRect = Platform.OS === 'web' ? webTabRects[p.exercise] : undefined;
    if (webRect && webRect.width > 0) {
      return webRect.x + Math.max(0, (webRect.width - EXERCISE_MARKER_WIDTH) / 2);
    }
    if (practiceTrackWidth <= 0) return null;
    const slotW = practiceTrackWidth / spokenExercises.length;
    return activeExerciseIndex * slotW + Math.max(0, (slotW - EXERCISE_MARKER_WIDTH) / 2);
  }, [p.exercise, webTabRects, practiceTrackWidth, activeExerciseIndex]);

  React.useEffect(() => {
    if (activeIndicatorX === null) return undefined;
    if (!indicatorInitializedRef.current) {
      indicatorInitializedRef.current = true;
      exerciseIndicatorX.setValue(activeIndicatorX);
      if (Platform.OS === 'web') {
        const raf = requestAnimationFrame(() => setIndicatorReadyAnimate(true));
        return () => cancelAnimationFrame(raf);
      }
      return undefined;
    }
    if (Platform.OS === 'web') return undefined;
    if (reduceMotion) {
      exerciseIndicatorX.setValue(activeIndicatorX);
      return undefined;
    }
    const anim = Animated.spring(exerciseIndicatorX, {
      toValue: activeIndicatorX,
      damping: 18,
      stiffness: 260,
      mass: 0.72,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [activeIndicatorX, reduceMotion, exerciseIndicatorX]);

  // 切换模式时，话题区顺着切换方向弹性滑入
  React.useEffect(() => {
    const prevIdx = prevExerciseIndexRef.current;
    if (prevIdx === activeExerciseIndex) return undefined;
    prevExerciseIndexRef.current = activeExerciseIndex;
    if (reduceMotion) {
      promptSlideX.setValue(0);
      promptSlideOpacity.setValue(1);
      return undefined;
    }
    const direction = activeExerciseIndex > prevIdx ? 1 : -1;
    const useNative = Platform.OS !== 'web';
    promptSlideX.stopAnimation();
    promptSlideOpacity.stopAnimation();
    promptSlideX.setValue(direction * 30);
    promptSlideOpacity.setValue(0.32);
    const anim = Animated.parallel([
      Animated.spring(promptSlideX, {
        toValue: 0,
        damping: 22,
        stiffness: 280,
        mass: 0.75,
        useNativeDriver: useNative,
      }),
      Animated.timing(promptSlideOpacity, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [activeExerciseIndex, reduceMotion, promptSlideX, promptSlideOpacity]);

  // 原生 Android / iOS 全屏跟手左右滑动切换相邻模式（Web 端由上方原生 DOM 触控监听器接管）
  const exerciseSwipeResponder = React.useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gestureState) =>
          Platform.OS !== 'web' &&
          !exerciseStateRef.current.busy &&
          Math.abs(gestureState.dx) > 10 &&
          Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.25,
        onPanResponderMove: (_evt, gestureState) => {
          applyLiveSwipeMove(gestureState.dx);
        },
        onPanResponderRelease: (_evt, gestureState) => {
          settleSwipeGesture(gestureState.dx, gestureState.vx, true);
        },
        onPanResponderTerminate: () => {
          settleSwipeGesture(0, 0, true);
        },
      }),
    [applyLiveSwipeMove, settleSwipeGesture]
  );

  const warmGlow = isDark ? 'rgba(255, 166, 94, 0.45)' : 'rgba(224, 114, 56, 0.36)';
  const controls = <CallDock {...p} />;
  const practice = (
    <View
      testID="callhome-exercise-tabs"
      accessibilityRole="tablist"
      onLayout={(e: LayoutChangeEvent) => {
        const w = e.nativeEvent.layout.width;
        if (w > 0) setPracticeTrackWidth((prev) => (Math.abs(prev - w) < 0.5 ? prev : w));
        measureWebExerciseTabs();
      }}
      style={[s.practice, condensed && { paddingBottom: 5 }, isWide && { alignSelf: 'flex-start' }]}
    >
      {spokenExercises.map(item => {
        const selected = item.id === p.exercise;
        return (
          <Pressable
            key={item.id}
            ref={(node) => {
              tabNodeRefs.current[item.id] = node;
            }}
            testID={`callhome-exercise-tab-${item.id}`}
            onPress={() => {
              if (Date.now() < suppressClickUntilRef.current) return;
              p.onExercise(item.id);
            }}
            disabled={p.busy}
            accessibilityRole="tab"
            accessibilityState={{ selected, disabled: p.busy }}
            accessibilityLabel={item.label}
            style={({ pressed }) => [
              s.tab,
              condensed && { minHeight: 36, paddingTop: 4, paddingBottom: 3 },
              Platform.OS === 'web'
                ? ({ outlineStyle: 'none', cursor: p.busy ? 'default' : 'pointer' } as unknown as ViewStyle)
                : null,
              pressed && s.pressed,
            ]}
          >
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[
                s.tabLabel,
                { color: palette.muted },
                tiny && { fontSize: 13 },
                selected && { fontWeight: '700', color: palette.ink },
                Platform.OS === 'web' && !reduceMotion
                  ? ({ transition: 'color 200ms ease, transform 220ms cubic-bezier(0.22, 1.24, 0.36, 1)' } as unknown as ViewStyle)
                  : null,
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}

      {activeIndicatorX !== null ? (
        Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            testID="callhome-exercise-indicator"
            style={[
              s.slidingMarker,
              {
                width: EXERCISE_MARKER_WIDTH,
                backgroundColor: palette.warm,
                transform: [{ translateX: activeIndicatorX + liveIndicatorOffsetX }],
                boxShadow: `0 2px 10px ${warmGlow}`,
              } as unknown as ViewStyle,
              indicatorReadyAnimate && !reduceMotion && !isDraggingExercise
                ? ({
                    transition:
                      'transform 320ms cubic-bezier(0.22, 1.26, 0.36, 1), background-color 200ms ease',
                    willChange: 'transform',
                  } as unknown as ViewStyle)
                : null,
            ]}
          />
        ) : (
          <Animated.View
            pointerEvents="none"
            testID="callhome-exercise-indicator"
            style={[
              s.slidingMarker,
              {
                width: EXERCISE_MARKER_WIDTH,
                backgroundColor: palette.warm,
                transform: [{ translateX: exerciseIndicatorX }],
              },
            ]}
          />
        )
      ) : null}
    </View>
  );
  const prompt = (
    <Animated.View
      testID="callhome-prompt-stage"
      style={[
        s.prompt,
        condensed && !tiny && { paddingTop: 2, gap: 5 },
        tiny && { paddingTop: 0, gap: 4 },
        isWide && s.widePrompt,
        {
          opacity: Animated.multiply(p.fade, promptSlideOpacity),
          transform: [
            { translateX: promptSlideX },
            { translateY: p.offset },
            { scale: p.sceneScale },
          ],
        },
      ]}
    >
      <View
        style={[
          s.roleRow,
          hasAiSceneAction && !isWide && s.roleRowStacked,
          isWide && { justifyContent: 'flex-start' },
        ]}
      >
        <View
          style={[
            s.roleMetaGroup,
            isWide && { justifyContent: 'flex-start' },
          ]}
        >
          <Text style={[s.role, { color: palette.pine }]} numberOfLines={1}>
            {p.scenarioRole || '今日话题'}
          </Text>
          {p.exercise === 'scene' && p.isCustomScenario ? (
            <View
              style={[
                s.customTag,
                {
                  backgroundColor: palette.pineSoft,
                  borderColor: isDark ? 'rgba(62, 207, 158, 0.26)' : 'rgba(17, 105, 84, 0.18)',
                },
              ]}
            >
              <Text style={[s.customTagText, { color: palette.pine }]}>本章定制</Text>
            </View>
          ) : null}
        </View>
        {hasAiSceneAction ? (
          <View
            style={[
              s.scenarioActionsGroup,
              isWide && { justifyContent: 'flex-start' },
            ]}
          >
            <Pressable
              disabled={p.busy || p.generatingScenarios}
              onPress={p.onShuffle}
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityLabel="换个场景，保持当前书籍不变"
              style={({ pressed }) => [
                s.change,
                s.scenePillBtn,
                {
                  backgroundColor: palette.surfaceTranslucent,
                  borderColor: palette.hairline,
                },
                (p.busy || p.generatingScenarios) && { opacity: 0.55 },
                pressed && s.pressed,
              ]}
            >
              <ShuffleIcon size={13} color={palette.muted} strokeWidth={2} />
              <Text style={[s.changeLabel, s.scenePillLabel, { color: palette.muted }]}>
                换场景
              </Text>
            </Pressable>
            <Pressable
              disabled={p.busy || p.generatingScenarios}
              onPress={p.onGenerateScenarios}
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityLabel={p.isCustomScenario ? '按本章正文重新生成场景' : '按当前章节正文用 AI 编场景'}
              style={({ pressed }) => [
                s.change,
                s.aiSceneBtn,
                {
                  backgroundColor: palette.pineSoft,
                  borderColor: isDark ? 'rgba(62, 207, 158, 0.24)' : 'rgba(17, 105, 84, 0.14)',
                },
                (p.busy || p.generatingScenarios) && { opacity: 0.55 },
                pressed && s.pressed,
              ]}
            >
              <SparkIcon size={13} color={palette.pine} strokeWidth={2} />
              <Text style={[s.aiSceneLabel, { color: palette.pine }]}>
                {p.generatingScenarios ? '生成中…' : p.isCustomScenario ? '重编场景' : 'AI 编场景'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={s.singleActionGroup}>
            <Pressable
              disabled={p.busy || p.generatingScenarios}
              onPress={p.onShuffle}
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityLabel={p.exercise === 'scene' ? '换个场景，保持当前书籍不变' : '换个练习角度，保持当前书籍不变'}
              style={({ pressed }) => [
                s.change,
                s.scenePillBtn,
                {
                  backgroundColor: palette.surfaceTranslucent,
                  borderColor: palette.hairline,
                },
                (p.busy || p.generatingScenarios) && { opacity: 0.55 },
                pressed && s.pressed,
              ]}
            >
              <ShuffleIcon size={13} color={palette.muted} strokeWidth={2} />
              <Text style={[s.changeLabel, s.scenePillLabel, { color: palette.muted }]}>
                {p.exercise === 'scene' ? '换场景' : p.exercise === 'recite' ? '换重点' : '换角度'}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
      <Text
        textBreakStrategy="balanced"
        style={[
          s.quote,
          { color: palette.ink },
          condensed && { fontSize: 19, lineHeight: 28 },
          isLongQuoteNarrow && { fontSize: 18, lineHeight: 26, letterSpacing: 0.15 },
          tiny && { fontSize: 17, lineHeight: 24 },
          isWide && s.wideQuote,
        ]}
        numberOfLines={isWide ? 5 : 3}
      >
        {p.exercise === 'scene' ? `“${displayQuote}”` : displayQuote}
      </Text>
    </Animated.View>
  );
  const sphere = (
    <View style={[s.center, { minHeight: isWide ? 350 : tiny ? 82 : 124 }]}
      onLayout={isWide ? undefined : e => setSpace(Math.floor(e.nativeEvent.layout.height))}>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, s.orb]}>
        <Pressable
          onPress={() => {
            if (Date.now() < suppressClickUntilRef.current) return;
            p.onDial();
          }}
          disabled={p.busy}
          onPressIn={p.onPressIn}
          onPressOut={p.onPressOut}
          accessibilityRole="button"
          accessibilityLabel={p.busy ? '正在连接语音服务' : '开始对话'}
          accessibilityHint={p.privateSection ? '设置本节权限' : p.connected ? '开始语音对话' : '连接语音 AI'}
          style={[s.orb, { height: size * orbCanvasHeightRatio, width: size * 1.9, overflow: 'visible' }]}
        >
          <Animated.View pointerEvents="none" style={{ transform: [{ scale: p.scale }], overflow: 'visible' }}>
            <VoiceOrb orbStyle={p.orbStyle} state={state} diameter={size} reduceMotion={p.reduceMotion} />
          </Animated.View>
        </Pressable>
      </View>
    </View>
  );
  const caption = p.caption && !p.busy ? (
    <Animated.View
      style={[
        s.goal,
        isWide && { alignSelf: 'flex-start' },
        {
          opacity: promptSlideOpacity,
          transform: [{ translateX: promptSlideX }],
        },
      ]}
    >
      <Text
        textBreakStrategy="balanced"
        style={[
          s.caption,
          { color: palette.muted },
          tiny && { fontSize: 13, lineHeight: 19 },
          isWide && { textAlign: 'left' },
        ]}
        numberOfLines={3}
      >
        {p.caption}
      </Text>
    </Animated.View>
  ) : null;
  if (isWide) return (
    <View style={s.desktop}>
      <View
        ref={(node) => {
          swipeStageNodeRef.current = node;
        }}
        style={[
          s.left,
          Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as unknown as ViewStyle) : null,
        ]}
      >
        {p.book}{practice}{p.notices}{prompt}{caption}
      </View>
      <View style={s.right}>{sphere}{controls}</View>
    </View>
  );
  return (
    <View
      testID="callhome-mobile-stage"
      ref={(node) => {
        swipeStageNodeRef.current = node;
      }}
      style={[
        s.wrap,
        condensed && !tiny && { gap: 5 },
        tiny && { gap: 4 },
        Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as unknown as ViewStyle) : null,
      ]}
      {...(Platform.OS !== 'web' ? exerciseSwipeResponder.panHandlers : {})}
    >
      {p.book}
      {practice}
      {p.notices}
      {prompt}
      {caption}
      {sphere}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: 'stretch', gap: 8, paddingBottom: 0 },
  desktop: { flexGrow: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', gap: 48, paddingBottom: 64 },
  left: { flex: 1, maxWidth: 512, gap: 20 },
  right: { flex: 1, maxWidth: 456, gap: 32 },
  practice: { position: 'relative', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', width: '100%', maxWidth: 368, paddingBottom: 7 },
  tab: { flex: 1, minHeight: 40, alignItems: 'center', justifyContent: 'center', paddingTop: 6, paddingBottom: 4 },
  tabLabel: { color: '#60726A', fontSize: 14, fontWeight: '500' },
  slidingMarker: { position: 'absolute', left: 0, bottom: 2, height: 3, width: 24, borderRadius: 999 },
  prompt: { paddingTop: 4, paddingHorizontal: 10, alignItems: 'center', gap: 6 },
  widePrompt: { paddingTop: 12, alignItems: 'flex-start', paddingHorizontal: 0, gap: 12 },
  roleRow: { flexDirection: 'row', flexWrap: 'nowrap', alignItems: 'center', justifyContent: 'center', columnGap: 10, rowGap: 6, width: '100%' },
  roleRowStacked: { flexDirection: 'column', alignItems: 'center', gap: 4 },
  roleMetaGroup: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, maxWidth: '100%', flexShrink: 1, minWidth: 0 },
  scenarioActionsGroup: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, flexShrink: 0 },
  singleActionGroup: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 },
  role: { color: '#116954', fontSize: 14, fontWeight: '700', flexShrink: 1, minWidth: 0, lineHeight: 20 },
  customTag: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: '#E5F3EC', borderWidth: 1, borderColor: 'rgba(17,105,84,0.18)', flexShrink: 0 },
  customTagText: { color: '#116954', fontSize: 12, fontWeight: '700', lineHeight: 16 },
  separator: { height: 14, width: 1, backgroundColor: '#BACCC1', flexShrink: 0 },
  change: { flexDirection: 'row', gap: 4, alignItems: 'center', minHeight: 32, flexShrink: 0 },
  changeLabel: { color: '#4A675F', fontWeight: '500', fontSize: 13 },
  scenePillBtn: { minHeight: 30, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1 },
  scenePillLabel: { fontSize: 12.5, fontWeight: '600' },
  aiSceneBtn: { minHeight: 30, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1, backgroundColor: 'rgba(17,105,84,0.08)' },
  aiSceneLabel: { color: '#116954', fontWeight: '600', fontSize: 12.5 },
  quote: {
    color: '#202F29',
    textAlign: 'center',
    fontSize: 21,
    fontWeight: '700',
    lineHeight: 32,
    letterSpacing: 0.3,
    maxWidth: 460,
    ...(Platform.OS === 'web'
      ? ({
          fontFamily:
            '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
          textWrap: 'balance',
        } as object)
      : {}),
  },
  wideQuote: { fontSize: 32, lineHeight: 48, textAlign: 'left' },
  goal: { alignSelf: 'center', maxWidth: '96%', paddingHorizontal: 10 },
  caption: {
    color: '#586963',
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    ...(Platform.OS === 'web'
      ? ({
          fontFamily:
            '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
          textWrap: 'balance',
        } as object)
      : {}),
  },
  center: { flexGrow: 1, width: '100%' },
  dock: { width: '100%', gap: 6 },
  orb: { alignItems: 'center', justifyContent: 'center' },
  orbit: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
  guide: { paddingTop: 2, fontSize: 13, lineHeight: 19, color: '#586963', textAlign: 'center' },
  controls: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, width: '100%', maxWidth: 444, paddingHorizontal: 2, paddingVertical: 4 },
  dial: { borderRadius: 32, backgroundColor: '#12634F', minHeight: 60, paddingHorizontal: 12, flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  dialText: { color: 'white', fontSize: 17, lineHeight: 24, fontWeight: '700', letterSpacing: 0.4, textAlign: 'center' },
  tool: { width: 60, minHeight: 60, borderRadius: 22, gap: 3, paddingVertical: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFFD9', borderWidth: 1, borderColor: '#E1E9E2' },
  toolText: { color: '#315D51', fontSize: 12, lineHeight: 16, fontWeight: '600' },
  pressed: { opacity: 0.76, transform: [{ scale: 0.96 }] },
  scopeWrap: {
    width: '100%',
    maxWidth: 344,
    alignSelf: 'center',
    gap: 8,
    paddingTop: 2,
    paddingBottom: 2,
  },
  scopeTrack: {
    width: '100%',
    borderRadius: 999,
    backgroundColor: '#EDEAE2',
    borderWidth: 1,
    borderColor: 'rgba(25,74,59,0.09)',
    padding: 3,
  },
  scopeTrackDisabled: {
    opacity: 0.6,
  },
  scopeInner: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  scopeThumb: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(24,36,30,0.09)' } as object)
      : {
          shadowColor: '#18241E',
          shadowOpacity: 0.08,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 2 },
          elevation: 2,
        }),
  },
  scopeBtn: {
    flex: 1,
    minHeight: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
    zIndex: 1,
  },
  scopeBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#5A6B64',
  },
  scopeDescText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: '#5B6D65',
    textAlign: 'center',
    paddingHorizontal: 8,
  },
});
