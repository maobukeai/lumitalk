import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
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
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useAppStore, type ReadingNoteItem } from '../state/useAppStore';
import { getAppPalette, resolveTouchHitSlop } from '../theme/tokens';
import { FrostedGlassBackdrop, useNativeGlassContainerBg } from './FrostedGlassBackdrop';
import { FROSTED_GLASS_THEMES, getFrostedSurfaceStyle } from './reader/frostedGlass';
import {
  HIGHLIGHT_COLORS,
  type HighlightColorKey,
  type HighlightStyleKey,
} from './reader/readerVisualPrefs';
import {
  MOBILE_WEB_FRAME_BREAKPOINT,
  useReduceMotion,
  useResponsiveLayout,
} from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { useModalViewport } from './useSoftKeyboardVisible';

type Props = { item: ReadingNoteItem; night?: boolean; confirmDelete?: boolean; onClose(): void };

const EXIT_DURATION_MS = 175;
const NOTE_EDITOR_WEB_STYLE_ID = 'lt-note-editor-plan-c-css';

const QUICK_CHIPS: readonly { id: string; label: string; token: string; desktopOnly?: boolean }[] = [
  { id: 'inspire', label: '+ 启发', token: '【核心启发】' },
  { id: 'practice', label: '+ 实战', token: '【下次这样说】' },
  { id: 'quote', label: '+ 金句', token: '【金句】' },
  { id: 'question', label: '+ 疑问', token: '【疑问】', desktopOnly: true },
];

const NOTE_EDITOR_WEB_CSS = `
@keyframes ltNoteScrimIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltNoteScrimOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltNoteIslandIn {
  0% { opacity: 0; transform: translate3d(0, 26px, 0) scale(0.945); }
  64% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.008); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltNoteIslandOut {
  0% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  100% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.965); }
}
@keyframes ltNoteStagger {
  from { opacity: 0; transform: translate3d(0, 8px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltNoteLiveDot {
  0%, 100% { transform: scale(1); opacity: 0.95; }
  50% { transform: scale(1.36); opacity: 0.52; }
}
@keyframes ltNoteDotJelly {
  0% { transform: scale(1); }
  30% { transform: scale(0.80); }
  65% { transform: scale(1.24); }
  85% { transform: scale(0.95); }
  100% { transform: scale(1); }
}
@keyframes ltNoteBarGlow {
  0% { transform: scaleY(0.86); filter: brightness(1.35); }
  55% { transform: scaleY(1.04); filter: brightness(1.18); }
  100% { transform: scaleY(1); filter: brightness(1); }
}
@keyframes ltNoteSaveBurst {
  0% { transform: scale(0.94); }
  55% { transform: scale(1.05); }
  100% { transform: scale(1); }
}
[data-lt-note="scrim-in"] {
  animation: ltNoteScrimIn 0.22s ease-out both;
}
[data-lt-note="scrim-out"] {
  animation: ltNoteScrimOut 0.16s ease-in forwards;
}
[data-lt-note="island-in"] {
  animation: ltNoteIslandIn 0.36s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-lt-note="island-out"] {
  animation: ltNoteIslandOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards;
}
[data-lt-note-stagger="1"] {
  animation: ltNoteStagger 0.28s cubic-bezier(0.22, 1, 0.36, 1) 0.02s both;
}
[data-lt-note-stagger="2"] {
  animation: ltNoteStagger 0.30s cubic-bezier(0.22, 1, 0.36, 1) 0.055s both;
}
[data-lt-note-stagger="3"] {
  animation: ltNoteStagger 0.32s cubic-bezier(0.22, 1, 0.36, 1) 0.09s both;
}
[data-lt-note-stagger="4"] {
  animation: ltNoteStagger 0.32s cubic-bezier(0.22, 1, 0.36, 1) 0.12s both;
}
[data-lt-note-dot="live"] {
  animation: ltNoteLiveDot 2.6s ease-in-out infinite;
  transition: background-color 0.22s ease, box-shadow 0.22s ease;
}
[data-lt-note-swatch="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.38, 0.36, 1);
}
[data-lt-note-swatch="1"]:hover {
  transform: scale(1.14);
}
[data-lt-note-swatch="1"]:active {
  transform: scale(0.88);
}
[data-lt-note-jelly="1"] {
  animation: ltNoteDotJelly 0.36s cubic-bezier(0.22, 1.36, 0.36, 1);
}
[data-lt-note-bar="glow"] {
  animation: ltNoteBarGlow 0.32s cubic-bezier(0.22, 1.24, 0.36, 1);
}
[data-lt-note-close="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.25, 0.36, 1), background-color 0.18s ease, opacity 0.18s ease;
}
[data-lt-note-close="1"]:hover {
  transform: rotate(90deg) scale(1.06);
}
[data-lt-note-shell="1"] {
  transition: border-color 0.22s ease, box-shadow 0.24s ease, background-color 0.22s ease;
}
[data-lt-note-chip="1"] {
  transition: transform 0.16s cubic-bezier(0.22, 1.36, 0.36, 1), background-color 0.16s ease, color 0.16s ease;
}
[data-lt-note-chip="1"]:hover {
  transform: translateY(-1px);
}
[data-lt-note-chip="1"]:active {
  transform: scale(0.93);
}
[data-lt-note-save="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.18s ease, box-shadow 0.22s ease, opacity 0.18s ease;
}
[data-lt-note-save="1"]:hover {
  filter: brightness(1.06);
  transform: translateY(-1px);
}
[data-lt-note-save="burst"] {
  animation: ltNoteSaveBurst 0.28s cubic-bezier(0.22, 1.35, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-lt-note],
  [data-lt-note-stagger],
  [data-lt-note-dot],
  [data-lt-note-jelly],
  [data-lt-note-bar],
  [data-lt-note-save="burst"] {
    animation: none !important;
  }
  [data-lt-note-swatch],
  [data-lt-note-close],
  [data-lt-note-shell],
  [data-lt-note-chip],
  [data-lt-note-save] {
    transition: none !important;
  }
}
`;

function ensureNoteEditorWebStyles(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(NOTE_EDITOR_WEB_STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = NOTE_EDITOR_WEB_STYLE_ID;
  el.textContent = NOTE_EDITOR_WEB_CSS;
  document.head.appendChild(el);
}

function hexToRgbaAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return `rgba(25, 94, 71, ${alpha})`;
  const n = parseInt(clean, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function CloseGlyph({ color, size = 15 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M18 6L6 18M6 6l12 12"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function CheckGlyph({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M5 13l4.2 4.2L19 7.5"
        stroke={color}
        strokeWidth={2.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function TrashGlyph({ color, size = 14 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 7h16M9.5 7V5.2A1.2 1.2 0 0 1 10.7 4h2.6a1.2 1.2 0 0 1 1.2 1.2V7m-8 0l.8 11.4A1.6 1.6 0 0 0 8.9 20h6.2a1.6 1.6 0 0 0 1.6-1.6L17.5 7"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ReadingNoteEditor({ item, night, confirmDelete, onClose }: Props) {
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const reduceMotion = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { isWide, height } = useResponsiveLayout();
  const isWeb = Platform.OS === 'web';
  const useFramedWebMobile = isWeb && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const isDesktop = isWide && !useFramedWebMobile;
  const viewport = useModalViewport(height, useFramedWebMobile);
  const compact = viewport.visibleHeight < 480;
  const tight = viewport.visibleHeight < 240;

  const initialAppearance = useMemo(() => {
    const saved = item.highlight;
    return {
      color: (saved?.color ?? 'amber') as HighlightColorKey,
      style: (saved?.style ?? 'squiggly') as HighlightStyleKey,
    };
  }, [item.highlight]);

  const [draft, setDraft] = useState(item.note);
  const [hlColor, setHlColor] = useState<HighlightColorKey>(initialAppearance.color);
  const [dialog, setDialog] = useState<'directDelete' | 'delete' | 'discard' | null>(
    confirmDelete ? 'directDelete' : null
  );
  const directDelete = dialog === 'directDelete';
  const confirm = directDelete ? 'delete' : dialog;
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState(false);
  const [closing, setClosing] = useState(false);
  const [dotPulseKey, setDotPulseKey] = useState('');

  const working = useRef(false);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const textDirty = draft.trim() !== item.note;
  const colorDirty = hlColor !== initialAppearance.color;
  const dirty = textDirty || colorDirty;
  const trimmedLen = draft.trim().length;
  const canSave = dirty && trimmedLen > 0 && draft.length <= 4000;

  const glass = effectiveDark ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
  const nativeCardBg = useNativeGlassContainerBg(glass.glassDrawerFallback);
  const activeHlHex = HIGHLIGHT_COLORS[hlColor]?.hex ?? HIGHLIGHT_COLORS.amber.hex;
  const red = effectiveDark ? '#FF8E82' : '#AE3A24';
  const dangerBg = effectiveDark ? '#C94A3B' : '#B53D29';
  const saveBg = getAppPalette(effectiveDark ? 'obsidian' : 'dawn', globalPalette.preset).pine;
  const saveInk = effectiveDark ? '#091D15' : '#FFFFFF';
  const headerDotColor = confirm === 'delete' ? red : confirm === 'discard' ? '#E8963B' : activeHlHex;

  // Web CSS 注入
  useEffect(() => {
    ensureNoteEditorWebStyles();
  }, []);

  // 原生端弹性进场与退场动画
  const nativeBackdrop = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0)).current;
  const nativeIslandY = useRef(new Animated.Value(isWeb || reduceMotion ? 0 : 28)).current;
  const nativeIslandScale = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0.95)).current;

  useEffect(() => {
    if (isWeb || reduceMotion) return;
    Animated.parallel([
      Animated.timing(nativeBackdrop, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.spring(nativeIslandY, {
        toValue: 0,
        damping: 22,
        stiffness: 330,
        mass: 0.9,
        useNativeDriver: true,
      }),
      Animated.spring(nativeIslandScale, {
        toValue: 1,
        damping: 22,
        stiffness: 330,
        mass: 0.9,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isWeb, nativeBackdrop, nativeIslandScale, nativeIslandY, reduceMotion]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const performAnimatedClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    Keyboard.dismiss();
    if (reduceMotion) {
      onCloseRef.current();
      return;
    }
    setClosing(true);
    if (!isWeb) {
      Animated.parallel([
        Animated.timing(nativeBackdrop, {
          toValue: 0,
          duration: 155,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(nativeIslandY, {
          toValue: 18,
          duration: 165,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(nativeIslandScale, {
          toValue: 0.96,
          duration: 165,
          easing: Easing.in(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    }
    closeTimerRef.current = setTimeout(() => {
      onCloseRef.current();
    }, EXIT_DURATION_MS);
  }, [isWeb, nativeBackdrop, nativeIslandScale, nativeIslandY, reduceMotion]);

  const review = useCallback((kind: 'delete' | 'discard' | null) => {
    Keyboard.dismiss();
    setFailure('');
    setDialog(kind);
  }, []);

  const requestClose = useCallback(() => {
    if (working.current || closingRef.current) return;
    // 从书页直接发起删除时，取消应回到原文。从编辑页发起时则保留草稿。
    if (directDelete && !dirty) return performAnimatedClose();
    if (confirm) return review(null);
    if (dirty) return review('discard');
    performAnimatedClose();
  }, [confirm, directDelete, dirty, performAnimatedClose, review]);

  const commit = useCallback(async () => {
    if (working.current || closingRef.current) return;
    if (confirm === 'discard') {
      performAnimatedClose();
      return;
    }
    if (!confirm && !canSave) return;
    working.current = true;
    setBusy(true);
    setFailure('');
    Keyboard.dismiss();
    try {
      const state = useAppStore.getState();
      if (confirm === 'delete') {
        await state.deleteReadingNote(item.id, item.note);
        state.showToast('笔记已删除', 'success');
        performAnimatedClose();
        return;
      }
      await state.editReadingNote(item.id, draft, item.note,
        colorDirty ? { color: hlColor, style: initialAppearance.style } : undefined);
      setSavedFlash(true);
      state.showToast('笔记已更新', 'success');
      await new Promise<void>((resolve) => {
        setTimeout(resolve, reduceMotion ? 60 : 200);
      });
      performAnimatedClose();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : '未能写入本机，原笔记已保留。');
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, [
    canSave,
    colorDirty,
    confirm,
    draft,
    hlColor,
    initialAppearance.style,
    item.id,
    item.note,
    performAnimatedClose,
    reduceMotion,
  ]);

  // 网页统一在 keydown 处理。Modal 另会在 keyup 调用 onRequestClose，只给原生端绑定它。
  const keyStateRef = useRef({ requestClose, commit, canSave, confirm });
  keyStateRef.current = { requestClose, commit, canSave, confirm };

  useEffect(() => {
    if (!isWeb || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) keyStateRef.current.requestClose();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        // 保存快捷键不能触发删除或放弃修改，也不能透传给阅读器。
        if (e.repeat || keyStateRef.current.confirm || !keyStateRef.current.canSave) return;
        void keyStateRef.current.commit();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isWeb]);

  const handlePickColor = (nextColor: HighlightColorKey) => {
    setHlColor(nextColor);
    setDotPulseKey(`${nextColor}-${Date.now()}`);
    setFailure('');
  };

  const handleInsertChip = (token: string) => {
    setDraft((prev) => {
      const sep = prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : '';
      const next = `${prev}${sep}${token}`;
      return next.length <= 4000 ? next : prev;
    });
    setFailure('');
    inputRef.current?.focus();
  };

  const quickChips = isDesktop ? QUICK_CHIPS : QUICK_CHIPS.filter((c) => !c.desktopOnly);
  const canExpandPassage = Boolean(item.passage && (item.passage.length > 42 || item.passage.includes('\n')));

  const islandSurfaceWeb: ViewStyle = effectiveDark
    ? ({
        backgroundImage:
          'linear-gradient(180deg, rgba(35, 42, 39, 0.95) 0%, rgba(24, 30, 28, 0.98) 100%)',
        backdropFilter: 'blur(24px) saturate(148%)',
        WebkitBackdropFilter: 'blur(24px) saturate(148%)',
        borderColor: 'rgba(255, 255, 255, 0.14)',
        boxShadow: '0 22px 46px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
      } as unknown as ViewStyle)
    : ({
        backgroundImage:
          'linear-gradient(180deg, rgba(254, 252, 247, 0.94) 0%, rgba(247, 243, 233, 0.97) 100%)',
        backdropFilter: 'blur(24px) saturate(148%)',
        WebkitBackdropFilter: 'blur(24px) saturate(148%)',
        borderColor: 'rgba(25, 94, 71, 0.14)',
        boxShadow: '0 20px 44px rgba(24, 32, 26, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
      } as unknown as ViewStyle);

  const quoteBoxBg = effectiveDark
    ? 'rgba(255, 255, 255, 0.06)'
    : 'rgba(25, 94, 71, 0.052)';
  const quoteBoxBorder = effectiveDark
    ? 'rgba(255, 255, 255, 0.085)'
    : 'rgba(25, 94, 71, 0.095)';
  const inputBg = effectiveDark ? 'rgba(0, 0, 0, 0.24)' : 'rgba(255, 255, 255, 0.86)';
  const inputBorder = focused
    ? hexToRgbaAlpha(activeHlHex, effectiveDark ? 0.62 : 0.56)
    : effectiveDark
      ? 'rgba(255, 255, 255, 0.10)'
      : 'rgba(27, 38, 33, 0.10)';
  const innerDivider = effectiveDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.07)';
  const chipBg = effectiveDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(25, 94, 71, 0.075)';
  const chipColor = effectiveDark ? 'rgba(255, 255, 255, 0.82)' : '#2B4238';
  const cancelBg = effectiveDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.06)';
  const dangerPillBg = effectiveDark ? 'rgba(255, 118, 92, 0.13)' : 'rgba(174, 58, 36, 0.08)';
  const dangerPillBorder = effectiveDark ? 'rgba(255, 138, 112, 0.24)' : 'rgba(174, 58, 36, 0.18)';

  const webNoOutline: TextStyle | undefined = isWeb
    ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle)
    : undefined;

  const headingTitle =
    confirm === 'delete'
      ? '删除这条笔记？'
      : confirm === 'discard'
        ? '放弃这次修改？'
        : '编辑笔记';

  const sourceLabel = [item.bookTitle ? `《${item.bookTitle}》` : '', item.chapterTitle]
    .filter(Boolean)
    .join(' · ');

  const islandContent = (
    <Animated.View
      onLayout={viewport.onLayout}
      {...(isWeb
        ? ({ dataSet: { ltNote: closing ? 'scrim-out' : 'scrim-in' } } as object)
        : null)}
      style={[
        s.backdrop,
        !isWeb && { opacity: nativeBackdrop },
        isWeb
          ? ({
              backgroundColor: effectiveDark ? 'rgba(0, 0, 0, 0.38)' : 'rgba(28, 25, 18, 0.15)',
              backdropFilter: 'blur(3px)',
              WebkitBackdropFilter: 'blur(3px)',
            } as unknown as ViewStyle)
          : {
              backgroundColor: effectiveDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(28, 25, 18, 0.18)',
            },
      ]}
    >
      {/* 点外部轻柔收起 */}
      <Pressable
        testID="reading-note-editor-scrim"
        style={StyleSheet.absoluteFill}
        onPress={requestClose}
        accessibilityRole="button"
        accessibilityLabel="关闭编辑读书笔记"
      />

      <View
        pointerEvents="box-none"
        style={[
          s.host,
          compact
            ? { paddingTop: Math.max(4, insets.top), paddingBottom: Math.max(4, insets.bottom) }
            : isDesktop
            ? s.hostDesktop
            : {
                paddingBottom: Math.max(insets.bottom + 12, 14),
                paddingTop: Math.max(insets.top + 16, 24),
              },
        ]}
      >
        <Animated.View
          testID="reading-note-editor-island"
          {...(isWeb
            ? ({
                dataSet: {
                  ltNote: closing ? 'island-out' : 'island-in',
                  themeMode: effectiveDark ? 'dark' : 'light',
                },
              } as object)
            : null)}
          accessibilityRole="none"
          accessibilityLabel={headingTitle}
          style={[
            s.island,
            isDesktop && s.islandDesktop,
            compact && { maxHeight: '100%' },
            !isWeb && (getFrostedSurfaceStyle(glass, 'drawer', false) as ViewStyle),
            !isWeb && {
              backgroundColor: nativeCardBg,
              borderColor: effectiveDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(25, 94, 71, 0.14)',
              transform: [{ translateY: nativeIslandY }, { scale: nativeIslandScale }],
            },
            isWeb && islandSurfaceWeb,
          ]}
        >
          {!isWeb ? (
            <FrostedGlassBackdrop
              variant={glass.key}
              kind="drawer"
              borderRadius={22}
              webStyleHandled
            />
          ) : null}

          <View style={[s.inner, isDesktop && s.innerDesktop, compact && { paddingVertical: 6, gap: 4 }]}>
            {/* 1. 紧凑顶栏：呼吸色点 + 标题 | 四色标 + 关闭 */}
            <View
              {...(isWeb ? ({ dataSet: { ltNoteStagger: '1' } } as object) : null)}
              style={s.headerRow}
            >
              <View style={s.titleWrap}>
                <View
                  {...(isWeb ? ({ dataSet: { ltNoteDot: 'live' } } as object) : null)}
                  style={[
                    s.liveDot,
                    { backgroundColor: headerDotColor },
                    isWeb
                      ? ({
                          boxShadow: `0 0 8px ${hexToRgbaAlpha(headerDotColor, 0.56)}`,
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                />
                <Text style={[s.titleText, { color: glass.ink }]} numberOfLines={1}>
                  {headingTitle}
                </Text>
              </View>

              <View style={s.headerRight}>
                {!confirm
                  ? (Object.keys(HIGHLIGHT_COLORS) as HighlightColorKey[]).map((cKey) => {
                      const hex = HIGHLIGHT_COLORS[cKey].hex;
                      const selected = hlColor === cKey;
                      const pulsing = dotPulseKey.startsWith(`${cKey}-`);
                      return (
                        <Pressable
                          key={cKey}
                          testID={`note-editor-swatch-${cKey}`}
                          accessibilityRole="button"
                          accessibilityLabel={`批注色标：${HIGHLIGHT_COLORS[cKey].label}`}
                          accessibilityState={{ selected }}
                          hitSlop={resolveTouchHitSlop(32)}
                          onPress={() => handlePickColor(cKey)}
                          {...(isWeb ? ({ dataSet: { ltNoteSwatch: '1' } } as object) : null)}
                          style={s.swatchBtn}
                        >
                          <View
                            key={pulsing ? dotPulseKey : cKey}
                            {...(isWeb && pulsing ? ({ dataSet: { ltNoteJelly: '1' } } as object) : null)}
                            style={[
                              s.swatchCore,
                              { backgroundColor: hex },
                              selected &&
                                (isWeb
                                  ? ({
                                      boxShadow: effectiveDark
                                        ? '0 0 0 2px #1E2421, 0 0 0 4px rgba(255,255,255,0.86)'
                                        : `0 0 0 2px #FFFDF8, 0 0 0 4px ${hex}`,
                                    } as unknown as ViewStyle)
                                  : {
                                      borderWidth: 2,
                                      borderColor: effectiveDark ? '#FFFFFF' : '#FFFDF8',
                                    }),
                            ]}
                          />
                        </Pressable>
                      );
                    })
                  : null}
                <Pressable
                  testID="note-editor-close"
                  accessibilityRole="button"
                  accessibilityLabel="关闭编辑读书笔记"
                  hitSlop={resolveTouchHitSlop(34)}
                  onPress={requestClose}
                  {...(isWeb ? ({ dataSet: { ltNoteClose: '1' } } as object) : null)}
                  style={({ pressed }) => [s.closeBtn, pressed && s.pressed]}
                >
                  <CloseGlyph color={glass.muted} size={15} />
                </Pressable>
              </View>
            </View>

            {/* 书名与章节小出处 */}
            {sourceLabel && !tight ? (
              <Text
                {...(isWeb ? ({ dataSet: { ltNoteStagger: '1' } } as object) : null)}
                style={[s.sourceText, { color: saveBg }]}
                numberOfLines={1}
              >
                {sourceLabel}
              </Text>
            ) : null}

            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={s.bodyScroll}
              contentContainerStyle={[s.bodyScrollContent, compact && { gap: 6 }]}
            >
              {confirm ? (
                <View
                  {...(isWeb ? ({ dataSet: { ltNoteStagger: '2' } } as object) : null)}
                  style={s.confirmWrap}
                >
                  <View
                    style={[
                      s.quoteBox,
                      {
                        backgroundColor:
                          confirm === 'delete'
                            ? dangerPillBg
                            : quoteBoxBg,
                        borderColor:
                          confirm === 'delete'
                            ? dangerPillBorder
                            : quoteBoxBorder,
                      },
                    ]}
                  >
                    <View
                      style={[
                        s.quoteBar,
                        { backgroundColor: confirm === 'delete' ? red : '#E8963B' },
                      ]}
                    />
                    <Text
                      style={[s.quoteText, { color: glass.ink }]}
                      numberOfLines={4}
                    >
                      {confirm === 'delete' ? item.note : draft || item.note}
                    </Text>
                  </View>
                  <Text style={[s.confirmHint, { color: glass.muted }]}>
                    {confirm === 'delete'
                      ? '会移除这条笔记和它的摘录。书中原文与书签都会保留。'
                      : '当前修改不会保存，原笔记会保持不变。'}
                  </Text>
                </View>
              ) : (
                <>
                  {/* 2. 可展开柔和引文条 */}
                  {item.passage && !(tight && focused) ? (
                    <View
                      testID="note-editor-quote"
                      {...(isWeb ? ({ dataSet: { ltNoteStagger: '2' } } as object) : null)}
                      style={[
                        s.quoteBox,
                        { backgroundColor: quoteBoxBg, borderColor: quoteBoxBorder },
                      ]}
                    >
                      <View
                        key={dotPulseKey || hlColor}
                        {...(isWeb && dotPulseKey ? ({ dataSet: { ltNoteBar: 'glow' } } as object) : null)}
                        style={[s.quoteBar, { backgroundColor: activeHlHex }]}
                      />
                      <Text
                        selectable
                        numberOfLines={expanded ? undefined : 2}
                        style={[s.quoteText, { color: glass.muted }]}
                      >
                        {item.passage}
                      </Text>
                      {canExpandPassage ? (
                        <Pressable
                          testID="note-editor-quote-toggle"
                          accessibilityRole="button"
                          aria-expanded={expanded}
                          hitSlop={resolveTouchHitSlop(32)}
                          onPress={() => {
                            Keyboard.dismiss();
                            setExpanded((v) => !v);
                          }}
                          style={({ pressed }) => [s.quoteToggleBtn, pressed && s.pressed]}
                        >
                          <Text style={[s.quoteToggleText, { color: glass.muted }]}>
                            {expanded ? '收起' : '展开'}
                          </Text>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}

                  {/* 3. 内凹洁净写作舱 + 快捷标签 + 实时字数 */}
                  <View
                    {...(isWeb
                      ? ({ dataSet: { ltNoteStagger: '3', ltNoteShell: '1' } } as object)
                      : null)}
                    style={[
                      s.inputShell,
                      tight && { paddingTop: 5, paddingBottom: 4, gap: 3 },
                      { backgroundColor: inputBg, borderColor: inputBorder },
                      isWeb && focused
                        ? ({
                            boxShadow: `0 0 0 3px ${hexToRgbaAlpha(
                              activeHlHex,
                              effectiveDark ? 0.18 : 0.13
                            )}`,
                          } as unknown as ViewStyle)
                        : null,
                    ]}
                  >
                    <TextInput
                      ref={inputRef}
                      testID="note-editor-input"
                      value={draft}
                      editable={!busy}
                      multiline
                      maxLength={4000}
                      textAlignVertical="top"
                      onFocus={() => setFocused(true)}
                      onBlur={() => setFocused(false)}
                      onChangeText={(value) => {
                        setDraft(value);
                        setFailure('');
                      }}
                      selectionColor={activeHlHex}
                      accessibilityLabel="修改笔记内容"
                      placeholder="记下读到这里时的启发，或打算怎么用在下次沟通里…"
                      placeholderTextColor={
                        effectiveDark ? 'rgba(255, 255, 255, 0.36)' : 'rgba(27, 38, 33, 0.38)'
                      }
                      style={[s.textInput, compact && { minHeight: 48 }, { color: glass.ink }, webNoOutline]}
                    />

                    <View style={[s.innerBar, { borderTopColor: innerDivider }, tight && { paddingTop: 3 }]}>
                      <View style={s.chipRow}>
                        {quickChips.map((chip) => (
                          <Pressable
                            key={chip.id}
                            testID={`note-editor-chip-${chip.id}`}
                            accessibilityRole="button"
                            accessibilityLabel={`插入${chip.label}标签`}
                            disabled={busy}
                            onPress={() => handleInsertChip(chip.token)}
                            {...(isWeb ? ({ dataSet: { ltNoteChip: '1' } } as object) : null)}
                            style={({ pressed }) => [
                              s.chipPill,
                              { backgroundColor: chipBg },
                              pressed && s.pressed,
                            ]}
                          >
                            <Text style={[s.chipText, { color: chipColor }]}>{chip.label}</Text>
                          </Pressable>
                        ))}
                      </View>
                      <Text
                        testID="note-editor-count"
                        style={[
                          s.countText,
                          {
                            color: draft.length >= 3800 ? red : glass.muted,
                            opacity: draft.length > 0 ? 0.78 : 0.5,
                          },
                        ]}
                      >
                        {draft.length} / 4000
                      </Text>
                    </View>
                  </View>
                </>
              )}

              {failure ? (
                <Text accessibilityRole="alert" style={[s.errorText, { color: red }]}>
                  {failure}
                </Text>
              ) : null}
            </ScrollView>

            {/* 4. 底栏：左侧删除/返回 + 右侧取消与保存修改 */}
            <View
              {...(isWeb ? ({ dataSet: { ltNoteStagger: '4' } } as object) : null)}
              style={s.footerRow}
            >
              <Pressable
                testID="note-editor-secondary"
                accessibilityRole="button"
                accessibilityLabel={directDelete ? '编辑笔记' : confirm ? '继续编辑' : '删除笔记'}
                disabled={busy}
                onPress={() => review(confirm ? null : 'delete')}
                style={({ pressed }) => [
                  s.dangerBtn,
                  confirm
                    ? { backgroundColor: cancelBg, borderColor: 'transparent' }
                    : { backgroundColor: dangerPillBg, borderColor: dangerPillBorder },
                  pressed && s.pressed,
                ]}
              >
                {!confirm ? <TrashGlyph color={red} size={13.5} /> : null}
                <Text
                  style={[
                    s.dangerText,
                    { color: confirm ? glass.muted : red },
                  ]}
                >
                  {directDelete ? '编辑笔记' : confirm ? '继续编辑' : '删除'}
                </Text>
              </Pressable>

              <View style={s.footerRight}>
                {!confirm || directDelete ? (
                  <Pressable
                    testID="note-editor-cancel"
                    accessibilityRole="button"
                    accessibilityLabel="取消"
                    disabled={busy}
                    onPress={requestClose}
                    style={({ pressed }) => [
                      s.cancelBtn,
                      { backgroundColor: cancelBg },
                      pressed && s.pressed,
                    ]}
                  >
                    <Text style={[s.cancelText, { color: glass.muted }]}>取消</Text>
                  </Pressable>
                ) : null}

                <Pressable
                  testID="note-editor-save"
                  accessibilityRole="button"
                  disabled={busy || (!confirm && !canSave)}
                  onPress={() => void commit()}
                  {...(isWeb
                    ? ({ dataSet: { ltNoteSave: savedFlash ? 'burst' : '1' } } as object)
                    : null)}
                  style={({ pressed }) => [
                    s.saveBtn,
                    {
                      backgroundColor: confirm ? dangerBg : saveBg,
                    },
                    isWeb && (confirm || canSave)
                      ? ({
                          boxShadow: confirm
                            ? '0 8px 20px rgba(181, 61, 41, 0.28)'
                            : effectiveDark
                              ? '0 8px 20px rgba(53, 211, 148, 0.28)'
                              : '0 8px 20px rgba(25, 94, 71, 0.26)',
                        } as unknown as ViewStyle)
                      : null,
                    (busy || (!confirm && !canSave)) && !savedFlash && s.disabled,
                    pressed && s.pressed,
                  ]}
                >
                  {savedFlash ? (
                    <>
                      <CheckGlyph color={saveInk} size={14} />
                      <Text style={[s.saveText, { color: saveInk }]}>已更新</Text>
                    </>
                  ) : (
                    <Text style={[s.saveText, { color: confirm ? '#FFFFFF' : saveInk }]}>
                      {busy
                        ? '处理中…'
                        : confirm === 'delete'
                          ? '确认删除'
                          : confirm === 'discard'
                            ? '放弃修改'
                            : '保存修改'}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );

  return (
    <Modal
      visible
      animationType="none"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={isWeb ? undefined : requestClose}
    >
      <KeyboardAvoidingView behavior={isWeb ? undefined : 'padding'} style={[s.modalFlex, viewport.keyboardPadding]}>
        {useFramedWebMobile ? (
          <View style={s.webPhoneOuter}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={requestClose}
              accessible={false}
            />
            <View style={s.webPhoneClip}>{islandContent}</View>
          </View>
        ) : (
          islandContent
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  modalFlex: {
    flex: 1,
  },
  webPhoneOuter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
  },
  webPhoneClip: {
    width: '100%',
    maxWidth: 430,
    height: '100%',
    maxHeight: 900,
    borderRadius: 34,
    overflow: 'hidden',
  },
  backdrop: {
    flex: 1,
  },
  host: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 12,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  hostDesktop: {
    justifyContent: 'center',
    paddingVertical: 28,
    paddingHorizontal: 20,
  },
  island: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '86%',
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  islandDesktop: {
    maxWidth: 520,
  },
  inner: {
    flexShrink: 1,
    minHeight: 0,
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 10,
  },
  innerDesktop: {
    paddingHorizontal: 18,
    paddingVertical: 16,
    gap: 11,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    flexShrink: 0,
  },
  titleText: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  swatchBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchCore: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  closeBtn: {
    width: 34,
    height: 34,
    marginLeft: 2,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceText: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: -4,
    opacity: 0.88,
  },
  bodyScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
  },
  bodyScrollContent: {
    gap: 10,
  },
  confirmWrap: {
    gap: 10,
  },
  confirmHint: {
    fontSize: 12.5,
    lineHeight: 19,
  },
  quoteBox: {
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  quoteBar: {
    width: 3,
    alignSelf: 'stretch',
    borderRadius: 999,
    flexShrink: 0,
  },
  quoteText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    lineHeight: 20,
  },
  quoteToggleBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    flexShrink: 0,
  },
  quoteToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
    opacity: 0.8,
  },
  inputShell: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 6,
  },
  textInput: {
    minHeight: 88,
    maxHeight: 180,
    fontSize: 14,
    lineHeight: 23,
    padding: 0,
  },
  innerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 7,
    borderTopWidth: 1,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  chipPill: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  chipText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  countText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  footerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dangerBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  dangerText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  cancelBtn: {
    minHeight: 38,
    paddingHorizontal: 15,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  saveBtn: {
    minHeight: 38,
    paddingHorizontal: 18,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  saveText: {
    fontSize: 13,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.44,
  },
  pressed: {
    opacity: 0.72,
  },
});
