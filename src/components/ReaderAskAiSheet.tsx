import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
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
import { sanitizeTextForExternal } from '../application/voiceUseCases';
import { getAppPalette, resolveTouchHitSlop } from '../theme/tokens';
import { ContentReport } from './ContentReport';
import { FrostedGlassBackdrop, useNativeGlassContainerBg } from './FrostedGlassBackdrop';
import { BookIcon, BookmarkIcon, CheckIcon, ChevronIcon, LockIcon, MicIcon, SparkIcon } from './Icons';
import { FROSTED_GLASS_THEMES, getFrostedSurfaceStyle } from './reader/frostedGlass';
import {
  MOBILE_WEB_FRAME_BREAKPOINT,
  useReduceMotion,
  useResponsiveLayout,
} from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { useModalViewport } from './useSoftKeyboardVisible';

export type ReaderAskAction = 'explain' | 'example' | 'discuss' | 'compare';

export interface CrossBookViewpointItem {
  cardId: string;
  bookId: string | null;
  bookTitle: string;
  chapterTitle: string;
  title: string;
  excerpt: string;
}

export interface ReaderAskAiSheetProps {
  visible: boolean;
  onClose: () => void;
  passage: string;
  bookTitle: string;
  chapterTitle: string;
  nightMode?: boolean;
  localOnly?: boolean;
  loading: boolean;
  activeAction: ReaderAskAction;
  answer: string | null;
  usedOnlineModel?: boolean;
  crossBookMatches: CrossBookViewpointItem[];
  errorMessage?: string | null;
  destination: { baseUrl: string; model: string } | null;
  onSelectAction: (action: ReaderAskAction, customQuestion?: string) => void;
  onSaveHighlight: (passage: string, note: string) => Promise<boolean>;
  onPracticePassage: (passage: string) => void;
  onOpenCrossBook: (bookId: string, cardId: string) => void;
  onSetup: () => void;
  onPermission: () => void;
}

const OPTIONS = [
  ['explain', '讲明白'],
  ['example', '举个例子'],
  ['discuss', '深入聊聊'],
  ['compare', '跨书对比'],
] as const;

const EXIT_DURATION_MS = 175;
const ASK_AI_WEB_STYLE_ID = 'lt-ask-ai-plan-a-css';

const ASK_AI_WEB_CSS = `
@keyframes ltAskScrimIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltAskScrimOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltAskIslandIn {
  0% { opacity: 0; transform: translate3d(0, 26px, 0) scale(0.945); }
  64% { opacity: 1; transform: translate3d(0, -3px, 0) scale(1.008); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltAskIslandOut {
  0% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  100% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.965); }
}
@keyframes ltAskStagger {
  from { opacity: 0; transform: translate3d(0, 8px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltAskSparkDot {
  0%, 100% { transform: scale(1); opacity: 0.95; }
  50% { transform: scale(1.36); opacity: 0.50; }
}
@keyframes ltAskChipPop {
  0% { transform: scale(0.93); }
  58% { transform: scale(1.05); }
  100% { transform: scale(1); }
}
@keyframes ltAskPanelSwap {
  from { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.985); }
  to { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltAskShimmer {
  0% { background-position: -180% 0; }
  100% { background-position: 180% 0; }
}
@keyframes ltAskCheckPop {
  0% { transform: scale(0.6); opacity: 0.4; }
  60% { transform: scale(1.14); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}
[data-lt-ask="scrim-in"] {
  animation: ltAskScrimIn 0.22s ease-out both;
}
[data-lt-ask="scrim-out"] {
  animation: ltAskScrimOut 0.16s ease-in forwards;
}
[data-lt-ask="island-in"] {
  animation: ltAskIslandIn 0.36s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-lt-ask="island-out"] {
  animation: ltAskIslandOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards;
}
[data-lt-ask-stagger="1"] {
  animation: ltAskStagger 0.28s cubic-bezier(0.22, 1, 0.36, 1) 0.02s both;
}
[data-lt-ask-stagger="2"] {
  animation: ltAskStagger 0.30s cubic-bezier(0.22, 1, 0.36, 1) 0.055s both;
}
[data-lt-ask-stagger="3"] {
  animation: ltAskStagger 0.32s cubic-bezier(0.22, 1, 0.36, 1) 0.09s both;
}
[data-lt-ask-stagger="4"] {
  animation: ltAskStagger 0.32s cubic-bezier(0.22, 1, 0.36, 1) 0.12s both;
}
[data-lt-ask-dot="live"] {
  animation: ltAskSparkDot 2.6s ease-in-out infinite;
  transition: background-color 0.22s ease, box-shadow 0.22s ease;
}
[data-lt-ask-close="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.25, 0.36, 1), background-color 0.18s ease, opacity 0.18s ease;
}
[data-lt-ask-close="1"]:hover {
  transform: rotate(90deg) scale(1.06);
}
[data-lt-ask-swap="1"] {
  animation: ltAskPanelSwap 0.26s cubic-bezier(0.22, 1.12, 0.36, 1) both;
}
[data-lt-ask-shell="1"] {
  transition: border-color 0.22s ease, box-shadow 0.24s ease, background-color 0.22s ease;
}
[data-lt-ask-chip="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}
[data-lt-ask-chip="1"]:hover {
  transform: translateY(-1px);
}
[data-lt-ask-chip="1"]:active {
  transform: scale(0.94);
}
[data-lt-ask-chip="active"] {
  animation: ltAskChipPop 0.26s cubic-bezier(0.22, 1.34, 0.36, 1);
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.16s ease;
}
[data-lt-ask-cta="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.18s ease, box-shadow 0.22s ease, background-color 0.18s ease;
}
[data-lt-ask-cta="1"]:hover {
  filter: brightness(1.05);
  transform: translateY(-1px);
}
[data-lt-ask-cta="1"]:active {
  transform: scale(0.96);
}
[data-lt-ask-perm="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.3, 0.36, 1), background-color 0.18s ease, box-shadow 0.2s ease;
}
[data-lt-ask-perm="1"]:hover {
  transform: translateY(-1px);
}
[data-lt-ask-perm="1"]:active {
  transform: scale(0.97);
}
[data-lt-ask-card="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.25, 0.36, 1), border-color 0.18s ease, box-shadow 0.2s ease;
}
[data-lt-ask-card="1"]:hover {
  transform: translateY(-1.5px);
}
[data-lt-ask-shimmer="1"] {
  background-image: linear-gradient(90deg, rgba(25,94,71,0.06) 0%, rgba(25,94,71,0.16) 50%, rgba(25,94,71,0.06) 100%);
  background-size: 200% 100%;
  animation: ltAskShimmer 1.45s ease-in-out infinite;
}
[data-lt-ask-shimmer="dark"] {
  background-image: linear-gradient(90deg, rgba(255,255,255,0.05) 0%, rgba(53,211,148,0.18) 50%, rgba(255,255,255,0.05) 100%);
  background-size: 200% 100%;
  animation: ltAskShimmer 1.45s ease-in-out infinite;
}
[data-lt-ask-check="1"] {
  animation: ltAskCheckPop 0.28s cubic-bezier(0.22, 1.35, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-lt-ask],
  [data-lt-ask-stagger],
  [data-lt-ask-dot],
  [data-lt-ask-swap],
  [data-lt-ask-chip="active"],
  [data-lt-ask-shimmer],
  [data-lt-ask-check] {
    animation: none !important;
  }
  [data-lt-ask-close],
  [data-lt-ask-shell],
  [data-lt-ask-chip],
  [data-lt-ask-cta],
  [data-lt-ask-perm],
  [data-lt-ask-card] {
    transition: none !important;
  }
}
`;

function ensureAskAiWebStyles(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(ASK_AI_WEB_STYLE_ID)) return;
  const el = document.createElement('style');
  el.id = ASK_AI_WEB_STYLE_ID;
  el.textContent = ASK_AI_WEB_CSS;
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

function SendArrowGlyph({ color, size = 13 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 19V5M12 5l-5.5 5.5M12 5l5.5 5.5"
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function ReaderAskAiSheet(p: ReaderAskAiSheetProps) {
  const { isDark: globalDark, palette: globalPalette } = useAppTheme();
  const dark = p.nightMode ?? globalDark;
  const reduceMotion = useReduceMotion();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const { width, isWide, height } = useResponsiveLayout();
  const isWeb = Platform.OS === 'web';
  const useFramedWebMobile = isWeb && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const isDesktop = isWide && !useFramedWebMobile;
  const viewport = useModalViewport(height, useFramedWebMobile);
  const compact = viewport.visibleHeight < 480;
  const tight = viewport.visibleHeight < 240;
  const tiny = width < 380;

  const [expanded, setExpanded] = useState(false);
  const [action, setAction] = useState<ReaderAskAction>('explain');
  const [question, setQuestion] = useState('');
  const [sent, setSent] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [focused, setFocused] = useState(false);
  const [closing, setClosing] = useState(false);
  const [actionPopNonce, setActionPopNonce] = useState(0);

  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const answerOffset = useRef(0);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(p.onClose);
  onCloseRef.current = p.onClose;

  const { passage, localOnly, loading, answer, destination } = p;
  const canSend = !!destination && !localOnly;
  const blocked = saving || loading;

  const glass = dark ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
  const nativeCardBg = useNativeGlassContainerBg(glass.glassDrawerFallback);
  const accent = getAppPalette(dark ? 'obsidian' : 'dawn', globalPalette.preset).pine;
  const accentInk = dark ? '#091D15' : '#FFFFFF';
  const amberHex = '#E8963B';
  const amberInk = dark ? '#F4C078' : '#A65D14';
  const amberBg = dark ? 'rgba(232, 150, 59, 0.13)' : 'rgba(232, 150, 59, 0.095)';
  const amberBorder = dark ? 'rgba(232, 150, 59, 0.28)' : 'rgba(217, 130, 43, 0.22)';
  const red = dark ? '#FF8E82' : '#AE3A24';

  const text = canSend ? sanitizeTextForExternal(passage.slice(0, 1800)) : passage;
  const displayQuote = note === null ? text : passage.slice(0, 4000);
  const displayLen = note !== null ? Math.min(4000, passage.length) : text.length;
  const canExpand = passage.length > (isDesktop ? 68 : 42) || passage.includes('\n');

  let host = '';
  if (destination) {
    try {
      host = new URL(destination.baseUrl).host;
    } catch {
      host = '所选文字服务';
    }
  }

  useEffect(() => {
    ensureAskAiWebStyles();
  }, []);

  // 原生端弹簧入场/退场动画
  const nativeBackdrop = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0)).current;
  const nativeIslandY = useRef(new Animated.Value(isWeb || reduceMotion ? 0 : 28)).current;
  const nativeIslandScale = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0.95)).current;

  useEffect(() => {
    if (!p.visible) return;
    closingRef.current = false;
    setClosing(false);
    if (isWeb || reduceMotion) return;
    nativeBackdrop.setValue(0);
    nativeIslandY.setValue(28);
    nativeIslandScale.setValue(0.95);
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
  }, [p.visible, isWeb, nativeBackdrop, nativeIslandScale, nativeIslandY, reduceMotion]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const handleAnimatedClose = useCallback(() => {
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

  const submit = useCallback(() => {
    if (!canSend || blocked) return;
    Keyboard.dismiss();
    const value = question.trim();
    setSent(value);
    p.onSelectAction(action, value || undefined);
  }, [action, blocked, canSend, p, question]);

  const save = useCallback(async () => {
    if (saving || saved || note === null) return;
    setSaving(true);
    const ok = await p.onSaveHighlight(passage.slice(0, 4000), note.trim()).catch(() => false);
    setSaving(false);
    setSaveError(!ok);
    if (ok) {
      setSaved(true);
      setNote(null);
      Keyboard.dismiss();
    }
  }, [note, p, passage, saved, saving]);

  useEffect(() => {
    if (!answer && !p.errorMessage) return;
    const task = requestAnimationFrame(() =>
      scroll.current?.scrollTo({
        y: Math.max(0, answerOffset.current - 8),
        animated: !reduceMotion,
      })
    );
    return () => cancelAnimationFrame(task);
  }, [answer, p.errorMessage, reduceMotion]);

  // Web 快捷键：Esc 收起（若在笔记模式先退出笔记模式），Cmd/Ctrl+Enter 提交提问或确认保存
  const kbRef = useRef({ note, canSend, blocked, submit, save, handleAnimatedClose });
  kbRef.current = { note, canSend, blocked, submit, save, handleAnimatedClose };

  useEffect(() => {
    if (!isWeb || !p.visible || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (kbRef.current.note !== null) {
          setNote(null);
          setSaveError(false);
        } else {
          kbRef.current.handleAnimatedClose();
        }
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (kbRef.current.note !== null) {
          e.preventDefault();
          e.stopPropagation();
          void kbRef.current.save();
        } else if (kbRef.current.canSend && !kbRef.current.blocked) {
          e.preventDefault();
          e.stopPropagation();
          kbRef.current.submit();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isWeb, p.visible]);

  if (!p.visible) return null;

  const islandSurfaceWeb: ViewStyle = dark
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

  const softBg = dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 94, 71, 0.052)';
  const softBorder = dark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(25, 94, 71, 0.10)';
  const inputBg = dark ? 'rgba(0, 0, 0, 0.24)' : 'rgba(255, 255, 255, 0.86)';
  const inputBorder = focused
    ? hexToRgbaAlpha(accent, dark ? 0.62 : 0.56)
    : dark
      ? 'rgba(255, 255, 255, 0.10)'
      : 'rgba(27, 38, 33, 0.10)';
  const innerDivider = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.07)';
  const secondaryBg = dark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.06)';
  const statusDotColor = localOnly && note === null ? amberHex : accent;

  const statusPillText =
    note !== null
      ? '写批注'
      : saved
        ? '已存笔记'
        : localOnly
          ? '本机保护'
          : !destination
            ? '未连 AI'
            : `${displayLen} 字选段`;
  const isLockedPill = localOnly && note === null && !saved;
  const statusPillBg = isLockedPill
    ? amberBg
    : saved && note === null
      ? softBg
      : dark
        ? 'rgba(255, 255, 255, 0.08)'
        : 'rgba(25, 94, 71, 0.08)';
  const statusPillColor = isLockedPill
    ? amberInk
    : saved && note === null
      ? accent
      : dark
        ? 'rgba(255, 255, 255, 0.76)'
        : '#2B463B';

  const webNoOutline: TextStyle | undefined = isWeb
    ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle)
    : undefined;

  const sourceLine = [p.bookTitle ? `《${p.bookTitle}》` : '', p.chapterTitle]
    .filter(Boolean)
    .join(' · ');

  const islandContent = (
    <Animated.View
      onLayout={viewport.onLayout}
      {...(isWeb
        ? ({ dataSet: { ltAsk: closing ? 'scrim-out' : 'scrim-in' } } as object)
        : null)}
      style={[
        s.backdrop,
        !isWeb && { opacity: nativeBackdrop },
        isWeb
          ? ({
              backgroundColor: dark ? 'rgba(0, 0, 0, 0.38)' : 'rgba(28, 25, 18, 0.15)',
              backdropFilter: 'blur(3px)',
              WebkitBackdropFilter: 'blur(3px)',
            } as unknown as ViewStyle)
          : {
              backgroundColor: dark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(28, 25, 18, 0.18)',
            },
      ]}
    >
      <Pressable
        testID="ask-ai-scrim"
        style={StyleSheet.absoluteFill}
        onPress={handleAnimatedClose}
        accessibilityRole="button"
        accessibilityLabel="关闭问这一段"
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
          testID="ask-ai-island"
          {...(isWeb
            ? ({
                dataSet: {
                  ltAsk: closing ? 'island-out' : 'island-in',
                  themeMode: dark ? 'dark' : 'light',
                },
              } as object)
            : null)}
          accessibilityRole="none"
          accessibilityLabel={note === null ? '问这一段' : '记下这一段'}
          style={[
            s.island,
            isDesktop && s.islandDesktop,
            compact && { maxHeight: '100%' },
            !isWeb && (getFrostedSurfaceStyle(glass, 'drawer', false) as ViewStyle),
            !isWeb && {
              backgroundColor: nativeCardBg,
              borderColor: dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(25, 94, 71, 0.14)',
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
            {/* 1. 紧凑顶栏：呼吸色点 + 标题 + 状态微胶囊 | 关闭 */}
            <View
              {...(isWeb ? ({ dataSet: { ltAskStagger: '1' } } as object) : null)}
              style={s.headerRow}
            >
              <View style={s.titleWrap}>
                <View
                  {...(isWeb ? ({ dataSet: { ltAskDot: 'live' } } as object) : null)}
                  style={[
                    s.liveDot,
                    { backgroundColor: statusDotColor },
                    isWeb
                      ? ({
                          boxShadow: `0 0 8px ${hexToRgbaAlpha(statusDotColor, 0.56)}`,
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                />
                <Text style={[s.titleText, { color: glass.ink }]} numberOfLines={1}>
                  {note === null ? '问这一段' : '记下这一段'}
                </Text>
                <View style={[s.statusPill, { backgroundColor: statusPillBg }]}>
                  <Text style={[s.statusPillText, { color: statusPillColor }]} numberOfLines={1}>
                    {statusPillText}
                  </Text>
                </View>
              </View>

              <Pressable
                testID="ask-ai-close"
                accessibilityRole="button"
                accessibilityLabel="关闭问这一段"
                hitSlop={resolveTouchHitSlop(34)}
                onPress={handleAnimatedClose}
                {...(isWeb ? ({ dataSet: { ltAskClose: '1' } } as object) : null)}
                style={({ pressed }) => [s.closeBtn, pressed && s.pressed]}
              >
                <CloseGlyph color={glass.muted} size={15} />
              </Pressable>
            </View>

            <ScrollView
              ref={scroll}
              bounces={false}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              style={s.bodyScroll}
              contentContainerStyle={s.bodyScrollContent}
            >
              {/* 2. 轻柔透底选段条（左侧联动色条 + 单行展开） */}
              <View
                testID="ask-ai-quote"
                {...(isWeb ? ({ dataSet: { ltAskStagger: '2' } } as object) : null)}
                style={[
                  s.quoteBox,
                  { backgroundColor: softBg, borderColor: softBorder },
                  tight && focused && { display: 'none' },
                ]}
              >
                <View style={[s.quoteBar, { backgroundColor: accent }]} />
                <View style={s.quoteBody}>
                  {sourceLine ? (
                    <View style={s.sourceRow}>
                      <BookIcon size={12.5} color={accent} />
                      <Text
                        style={[s.sourceText, { color: accent }]}
                        numberOfLines={1}
                      >
                        {sourceLine}
                      </Text>
                    </View>
                  ) : null}
                  <Text
                    selectable
                    numberOfLines={expanded ? undefined : isDesktop ? 3 : 2}
                    style={[s.quoteText, { color: glass.ink }]}
                  >
                    {displayQuote}
                  </Text>
                </View>
                {canExpand ? (
                  <Pressable
                    testID="ask-ai-quote-toggle"
                    accessibilityRole="button"
                    aria-expanded={expanded}
                    hitSlop={resolveTouchHitSlop(32)}
                    onPress={() => setExpanded((v) => !v)}
                    style={({ pressed }) => [s.quoteToggleBtn, pressed && s.pressed]}
                  >
                    <Text style={[s.quoteToggleText, { color: glass.muted }]}>
                      {expanded ? '收起' : '展开'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {/* 3. 统一中间工作舱：写笔记 / 本机保护或未连 AI / 在线提问 + 回答 */}
              <View
                key={note !== null ? 'mode-note' : !canSend ? 'mode-blocked' : 'mode-ask'}
                {...(isWeb ? ({ dataSet: { ltAskStagger: '3', ltAskSwap: '1' } } as object) : null)}
                style={s.workspaceStack}
              >
                {note !== null ? (
                  <>
                    <View
                      {...(isWeb ? ({ dataSet: { ltAskShell: '1' } } as object) : null)}
                      style={[
                        s.inputShell,
                        tight && { paddingTop: 5, paddingBottom: 4, gap: 3 },
                        { backgroundColor: inputBg, borderColor: inputBorder },
                        isWeb && focused
                          ? ({
                              boxShadow: `0 0 0 3px ${hexToRgbaAlpha(
                                accent,
                                dark ? 0.18 : 0.13
                              )}`,
                            } as unknown as ViewStyle)
                          : null,
                      ]}
                    >
                      <TextInput
                        testID="ask-ai-note-input"
                        multiline
                        autoFocus
                        maxLength={4000}
                        textAlignVertical="top"
                        accessibilityLabel="读书笔记批注内容"
                        onFocus={() => setFocused(true)}
                        onBlur={() => setFocused(false)}
                        placeholderTextColor={
                          dark ? 'rgba(255, 255, 255, 0.36)' : 'rgba(27, 38, 33, 0.38)'
                        }
                        placeholder="写下想到的话，也可以直接只收藏这一段原句…"
                        value={note}
                        editable={!saving}
                        onChangeText={(val) => {
                          setNote(val);
                          setSaveError(false);
                        }}
                        selectionColor={accent}
                        style={[s.noteInput, compact && { minHeight: 48 }, { color: glass.ink }, webNoOutline]}
                      />
                      <View style={[s.innerBar, { borderTopColor: innerDivider }, tight && { paddingTop: 3 }]}>
                        {answer ? (
                          <Pressable
                            testID="ask-ai-fill-answer"
                            accessibilityRole="button"
                            hitSlop={resolveTouchHitSlop(24)}
                            onPress={() => setNote(answer.slice(0, 4000))}
                            {...(isWeb ? ({ dataSet: { ltAskChip: '1' } } as object) : null)}
                            style={({ pressed }) => [
                              s.inlineChip,
                              { backgroundColor: softBg },
                              pressed && s.pressed,
                            ]}
                          >
                            <Text style={[s.inlineChipText, { color: accent }]}>
                              + 填入 AI 回答
                            </Text>
                          </Pressable>
                        ) : (
                          <Text style={[s.metaHint, { color: glass.muted }]} numberOfLines={1}>
                            存至「书架 → 笔记」
                            {passage.length > 4000 ? ' · 前 4000 字' : ''}
                          </Text>
                        )}
                        <Text style={[s.countText, { color: glass.muted }]}>
                          {note.length} / 4000
                        </Text>
                      </View>
                    </View>
                    {saveError ? (
                      <Text accessibilityRole="alert" style={[s.errorText, { color: red }]}>
                        保存失败，内容已保留，请再试一次。
                      </Text>
                    ) : null}
                  </>
                ) : !canSend ? (
                  <View
                    testID="ask-ai-gate-card"
                    style={[
                      s.gateCard,
                      localOnly
                        ? { backgroundColor: amberBg, borderColor: amberBorder }
                        : { backgroundColor: softBg, borderColor: softBorder },
                    ]}
                  >
                    <View style={s.gateTopRow}>
                      <View
                        style={[
                          s.gateIconTile,
                          {
                            backgroundColor: localOnly
                              ? dark
                                ? 'rgba(232, 150, 59, 0.20)'
                                : 'rgba(255, 255, 255, 0.80)'
                              : dark
                                ? 'rgba(53, 211, 148, 0.16)'
                                : 'rgba(255, 255, 255, 0.82)',
                          },
                        ]}
                      >
                        {localOnly ? (
                          <LockIcon size={16} color={amberInk} />
                        ) : (
                          <SparkIcon size={17} color={accent} />
                        )}
                      </View>
                      <View style={s.gateCopy}>
                        <Text style={[s.gateTitle, { color: glass.ink }]}>
                          {localOnly ? '这一节仅限本机' : '还没有连接文字 AI'}
                        </Text>
                        <Text style={[s.gateDesc, { color: glass.muted }]}>
                          {localOnly
                            ? '可直接存笔记；想问 AI 或语音讨论，先允许本节在线使用。'
                            : '连接后可请 AI 讲透选段、举生活例子或跨书对照观点。语音使用独立连接。'}
                        </Text>
                      </View>
                    </View>
                    <Pressable
                      testID="ask-ai-gate-action"
                      accessibilityRole="button"
                      onPress={localOnly ? p.onPermission : p.onSetup}
                      {...(isWeb ? ({ dataSet: { ltAskPerm: '1' } } as object) : null)}
                      style={({ pressed }) => [
                        s.gateBtn,
                        {
                          backgroundColor: dark
                            ? 'rgba(255, 255, 255, 0.10)'
                            : 'rgba(255, 255, 255, 0.90)',
                          borderColor: localOnly ? amberBorder : softBorder,
                        },
                        pressed && s.pressed,
                      ]}
                    >
                      <Text style={[s.gateBtnText, { color: accent }]}>
                        {localOnly ? '设置本节权限' : '连接文字 AI'}
                      </Text>
                      <ChevronIcon size={15} color={accent} />
                    </Pressable>
                  </View>
                ) : (
                  <>
                    {/* 四意图分段胶囊 */}
                    <View style={s.intentGrid} testID="ask-ai-intent-bar">
                      {OPTIONS.map(([key, label]) => {
                        const selected = key === action;
                        return (
                          <Pressable
                            key={selected ? `${key}-${actionPopNonce}` : key}
                            testID={`ask-ai-intent-${key}`}
                            accessibilityRole="button"
                            accessibilityState={{ selected }}
                            disabled={blocked}
                            onPress={() => {
                              setAction(key);
                              setActionPopNonce((n) => n + 1);
                            }}
                            {...(isWeb
                              ? ({ dataSet: { ltAskChip: selected ? 'active' : '1' } } as object)
                              : null)}
                            style={({ pressed }) => [
                              s.intentPill,
                              tiny && s.intentPillTiny,
                              {
                                backgroundColor: selected ? accent : softBg,
                                borderColor: selected ? accent : softBorder,
                              },
                              (blocked || pressed) && s.pressed,
                            ]}
                          >
                            <Text
                              style={[
                                s.intentLabel,
                                { color: selected ? accentInk : glass.ink },
                              ]}
                              numberOfLines={1}
                            >
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {/* 合一追问输入舱（含模型标签 + 内嵌「问 AI ↑」发送钮） */}
                    <View
                      {...(isWeb ? ({ dataSet: { ltAskShell: '1' } } as object) : null)}
                      style={[
                        s.inputShell,
                        tight && { paddingTop: 5, paddingBottom: 4, gap: 3 },
                        { backgroundColor: inputBg, borderColor: inputBorder },
                        isWeb && focused
                          ? ({
                              boxShadow: `0 0 0 3px ${hexToRgbaAlpha(
                                accent,
                                dark ? 0.18 : 0.13
                              )}`,
                            } as unknown as ViewStyle)
                          : null,
                      ]}
                    >
                      <TextInput
                        testID="ask-ai-question-input"
                        value={question}
                        onChangeText={setQuestion}
                        maxLength={400}
                        multiline
                        editable={!loading}
                        textAlignVertical="top"
                        onFocus={() => setFocused(true)}
                        onBlur={() => setFocused(false)}
                        accessibilityLabel="输入自定义问题"
                        placeholderTextColor={
                          dark ? 'rgba(255, 255, 255, 0.36)' : 'rgba(27, 38, 33, 0.38)'
                        }
                        placeholder="也可以直接追问，例如：开会或沟通时怎么用这段话？"
                        selectionColor={accent}
                        style={[s.questionInput, { color: glass.ink }, webNoOutline]}
                      />
                      <View style={[s.innerBar, { borderTopColor: innerDivider }, tight && { paddingTop: 3 }]}>
                        <Text
                          style={[s.metaHint, { color: glass.muted }]}
                          numberOfLines={1}
                        >
                          仅发选段{passage.length > 1800 ? '(前1800字)' : ''} ·{' '}
                          {destination?.model || host}
                        </Text>
                        <Pressable
                          testID="ask-ai-send"
                          accessibilityRole="button"
                          accessibilityLabel={
                            loading ? '正在回答' : p.errorMessage ? '重新提问' : '发送给文字 AI'
                          }
                          disabled={blocked}
                          onPress={submit}
                          {...(isWeb ? ({ dataSet: { ltAskCta: '1' } } as object) : null)}
                          style={({ pressed }) => [
                            s.sendPill,
                            { backgroundColor: accent },
                            (blocked || pressed) && s.dim,
                          ]}
                        >
                          {loading ? (
                            <ActivityIndicator size="small" color={accentInk} />
                          ) : (
                            <>
                              <Text style={[s.sendPillText, { color: accentInk }]}>
                                {p.errorMessage ? '重试' : '问 AI'}
                              </Text>
                              <SendArrowGlyph color={accentInk} size={12.5} />
                            </>
                          )}
                        </Pressable>
                      </View>
                    </View>

                    {/* 思考流光骨架态 / 错误 / AI 回答 */}
                    <View
                      onLayout={(e) => {
                        answerOffset.current = e.nativeEvent.layout.y;
                      }}
                      style={s.answerAnchor}
                    >
                      {loading ? (
                        <View
                          testID="ask-ai-loading-skeleton"
                          {...(isWeb ? ({ dataSet: { ltAskSwap: '1' } } as object) : null)}
                          style={[
                            s.answerCard,
                            { backgroundColor: inputBg, borderColor: softBorder },
                          ]}
                        >
                          <View style={s.answerHead}>
                            <View style={s.answerHeadLeft}>
                              <SparkIcon size={14} color={accent} />
                              <Text style={[s.answerTitle, { color: accent }]}>
                                正在梳理这段话…
                              </Text>
                            </View>
                          </View>
                          <View style={s.shimmerStack}>
                            <View
                              {...(isWeb
                                ? ({ dataSet: { ltAskShimmer: dark ? 'dark' : '1' } } as object)
                                : null)}
                              style={[s.shimmerLine, { width: '92%', backgroundColor: softBg }]}
                            />
                            <View
                              {...(isWeb
                                ? ({ dataSet: { ltAskShimmer: dark ? 'dark' : '1' } } as object)
                                : null)}
                              style={[s.shimmerLine, { width: '78%', backgroundColor: softBg }]}
                            />
                            <View
                              {...(isWeb
                                ? ({ dataSet: { ltAskShimmer: dark ? 'dark' : '1' } } as object)
                                : null)}
                              style={[s.shimmerLine, { width: '58%', backgroundColor: softBg }]}
                            />
                          </View>
                        </View>
                      ) : null}

                      {p.errorMessage ? (
                        <Text
                          accessibilityRole="alert"
                          style={[s.errorText, { color: red }]}
                        >
                          {p.errorMessage}
                        </Text>
                      ) : null}

                      {!loading && p.usedOnlineModel && answer ? (
                        <View
                          testID="ask-ai-answer-card"
                          {...(isWeb ? ({ dataSet: { ltAskSwap: '1' } } as object) : null)}
                          style={[
                            s.answerCard,
                            { backgroundColor: inputBg, borderColor: softBorder },
                          ]}
                        >
                          <View style={s.answerHead}>
                            <View style={s.answerHeadLeft}>
                              <SparkIcon size={14} color={accent} />
                              <Text style={[s.answerTitle, { color: accent }]}>
                                {OPTIONS.find(([id]) => id === p.activeAction)?.[1]} · AI 回答
                              </Text>
                            </View>
                            {!saved ? (
                              <Pressable
                                accessibilityRole="button"
                                hitSlop={resolveTouchHitSlop(24)}
                                onPress={() => {
                                  setSaveError(false);
                                  setNote(answer.slice(0, 4000));
                                }}
                                style={({ pressed }) => [
                                  s.inlineChip,
                                  { backgroundColor: softBg },
                                  pressed && s.pressed,
                                ]}
                              >
                                <Text style={[s.inlineChipText, { color: accent }]}>
                                  填入笔记
                                </Text>
                              </Pressable>
                            ) : null}
                          </View>
                          {sent ? (
                            <Text style={[s.sentQuestion, { color: glass.muted }]}>
                              问：{sent}
                            </Text>
                          ) : null}
                          <Text
                            selectable
                            accessibilityLiveRegion="polite"
                            style={[s.answerBody, { color: glass.ink }]}
                          >
                            {answer}
                          </Text>
                          <ContentReport area="book" tint={glass.muted} />
                        </View>
                      ) : null}
                    </View>

                    {/* 跨书观点对照卡片 */}
                    {p.crossBookMatches.map((m) => (
                      <Pressable
                        key={m.cardId}
                        disabled={!m.bookId}
                        accessibilityRole="button"
                        accessibilityLabel={`打开《${m.bookTitle}》对比阅读`}
                        onPress={() => m.bookId && p.onOpenCrossBook(m.bookId, m.cardId)}
                        {...(isWeb ? ({ dataSet: { ltAskCard: '1' } } as object) : null)}
                        style={({ pressed }) => [
                          s.crossCard,
                          { backgroundColor: softBg, borderColor: softBorder },
                          pressed && s.pressed,
                        ]}
                      >
                        <View style={s.crossHead}>
                          <Text
                            style={[s.crossMeta, { color: accent }]}
                            numberOfLines={1}
                          >
                            跨书对照 · 《{m.bookTitle}》· {m.chapterTitle}
                          </Text>
                          <ChevronIcon color={accent} size={14} />
                        </View>
                        <Text style={[s.crossTitle, { color: glass.ink }]} numberOfLines={1}>
                          {m.title}
                        </Text>
                        <Text
                          style={[s.crossExcerpt, { color: glass.muted }]}
                          numberOfLines={2}
                        >
                          {m.excerpt}
                        </Text>
                      </Pressable>
                    ))}
                  </>
                )}
              </View>
            </ScrollView>

            {/* 4. 底栏：左侧存笔记/取消 + 右侧主语音讨论或确认保存 */}
            <View
              {...(isWeb ? ({ dataSet: { ltAskStagger: '4' } } as object) : null)}
              style={s.footerRow}
            >
              <Pressable
                testID="ask-ai-note-btn"
                accessibilityRole="button"
                disabled={blocked || saved}
                accessibilityLabel={
                  saved ? '已存笔记' : note === null ? '存为读书笔记' : '取消写批注'
                }
                onPress={() => {
                  setSaveError(false);
                  setNote(note === null ? '' : null);
                }}
                {...(isWeb ? ({ dataSet: { ltAskCta: '1' } } as object) : null)}
                style={({ pressed }) => [
                  s.secondaryBtn,
                  {
                    backgroundColor: saved ? softBg : secondaryBg,
                    borderColor: saved ? softBorder : 'transparent',
                  },
                  (blocked || pressed) && s.dim,
                ]}
              >
                {saved ? (
                  <View {...(isWeb ? ({ dataSet: { ltAskCheck: '1' } } as object) : null)}>
                    <CheckIcon size={15} color={accent} />
                  </View>
                ) : (
                  <BookmarkIcon size={15} color={note === null ? glass.ink : glass.muted} />
                )}
                <Text
                  style={[
                    s.secondaryText,
                    { color: saved ? accent : note === null ? glass.ink : glass.muted },
                  ]}
                >
                  {saved ? '已存笔记' : note === null ? '存笔记' : '取消'}
                </Text>
              </Pressable>

              {note !== null ? (
                <Pressable
                  testID="ask-ai-confirm-save"
                  accessibilityRole="button"
                  accessibilityLabel="确认存为读书笔记"
                  disabled={saving}
                  onPress={() => void save()}
                  {...(isWeb ? ({ dataSet: { ltAskCta: '1' } } as object) : null)}
                  style={({ pressed }) => [
                    s.primaryBtn,
                    { backgroundColor: accent },
                    isWeb
                      ? ({
                          boxShadow: dark
                            ? '0 8px 20px rgba(53, 211, 148, 0.28)'
                            : '0 8px 20px rgba(25, 94, 71, 0.26)',
                        } as unknown as ViewStyle)
                      : null,
                    (saving || pressed) && s.dim,
                  ]}
                >
                  <Text style={[s.primaryText, { color: accentInk }]}>
                    {saving ? '保存中…' : '确认保存笔记'}
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  testID="ask-ai-voice-btn"
                  accessibilityRole="button"
                  accessibilityLabel="用选段发起语音练习"
                  disabled={saving}
                  onPress={() => p.onPracticePassage(passage)}
                  {...(isWeb ? ({ dataSet: { ltAskCta: '1' } } as object) : null)}
                  style={({ pressed }) => [
                    s.primaryBtn,
                    { backgroundColor: accent },
                    isWeb
                      ? ({
                          boxShadow: dark
                            ? '0 8px 20px rgba(53, 211, 148, 0.28)'
                            : '0 8px 20px rgba(25, 94, 71, 0.26)',
                        } as unknown as ViewStyle)
                      : null,
                    pressed && s.dim,
                  ]}
                >
                  <MicIcon size={17} color={accentInk} />
                  <Text style={[s.primaryText, { color: accentInk }]}>用这段语音聊</Text>
                </Pressable>
              )}
            </View>
          </View>
        </Animated.View>
      </View>
    </Animated.View>
  );

  return (
    <Modal
      visible={p.visible}
      animationType="none"
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={handleAnimatedClose}
    >
      <KeyboardAvoidingView behavior={isWeb ? undefined : 'padding'} style={[s.modalFlex, viewport.keyboardPadding]}>
        {useFramedWebMobile ? (
          <View style={s.webPhoneOuter}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={handleAnimatedClose}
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
    maxHeight: '88%',
    borderRadius: 22,
    borderWidth: 1,
    overflow: 'hidden',
  },
  islandDesktop: {
    maxWidth: 540,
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
    flex: 1,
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
    flexShrink: 0,
  },
  statusPill: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    flexShrink: 1,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bodyScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
  },
  bodyScrollContent: {
    gap: 10,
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
  quoteBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sourceText: {
    fontSize: 11.5,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
    opacity: 0.88,
  },
  quoteText: {
    fontSize: 12.5,
    lineHeight: 20,
    opacity: 0.88,
  },
  quoteToggleBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    flexShrink: 0,
  },
  quoteToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
    opacity: 0.78,
  },
  workspaceStack: {
    gap: 10,
  },
  gateCard: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 13,
    gap: 11,
  },
  gateTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  gateIconTile: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 1,
  },
  gateCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  gateTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  gateDesc: {
    fontSize: 12,
    lineHeight: 19,
  },
  gateBtn: {
    minHeight: 38,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 14,
  },
  gateBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  intentGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  intentPill: {
    flexGrow: 1,
    flexBasis: '22%',
    minHeight: 34,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  intentPillTiny: {
    flexBasis: '46%',
  },
  intentLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputShell: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    gap: 6,
  },
  questionInput: {
    minHeight: 54,
    maxHeight: 124,
    fontSize: 13.5,
    lineHeight: 21,
    padding: 0,
  },
  noteInput: {
    minHeight: 96,
    maxHeight: 180,
    fontSize: 14,
    lineHeight: 22,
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
  metaHint: {
    flex: 1,
    minWidth: 0,
    fontSize: 11,
    opacity: 0.72,
  },
  countText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    opacity: 0.65,
    flexShrink: 0,
  },
  sendPill: {
    minHeight: 30,
    paddingHorizontal: 12,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  sendPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inlineChip: {
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  inlineChipText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  answerAnchor: {
    gap: 8,
  },
  answerCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  answerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  answerHeadLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  answerTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  sentQuestion: {
    fontSize: 12,
    lineHeight: 18,
    opacity: 0.78,
  },
  answerBody: {
    fontSize: 13.5,
    lineHeight: 22,
  },
  shimmerStack: {
    gap: 8,
    paddingVertical: 2,
  },
  shimmerLine: {
    height: 11,
    borderRadius: 6,
  },
  crossCard: {
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  crossHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  crossMeta: {
    fontSize: 11.5,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  crossTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  crossExcerpt: {
    fontSize: 12,
    lineHeight: 18,
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 2,
  },
  secondaryBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
  },
  secondaryText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryText: {
    fontSize: 13,
    fontWeight: '700',
  },
  dim: {
    opacity: 0.5,
  },
  pressed: {
    opacity: 0.72,
  },
});
