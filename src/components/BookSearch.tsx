import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { matchingParagraphs, sectionReadingContent, type ParagraphHit } from '../domain/readingText';
import type { KnowledgeItem } from '../domain/types';
import { getNativePrefsStorage } from '../infrastructure/storage/nativePrefsStorage';
import { resolveTouchHitSlop } from '../theme/tokens';
import { FrostedGlassBackdrop, useNativeGlassContainerBg } from './FrostedGlassBackdrop';
import { ClockIcon, LockIcon, SearchIcon } from './Icons';
import { FROSTED_GLASS_THEMES, getFrostedSurfaceStyle } from './reader/frostedGlass';
import {
  MOBILE_WEB_FRAME_BREAKPOINT,
  useReduceMotion,
  useResponsiveLayout,
} from './ScreenShell';
import { useAppTheme } from './useAppTheme';
import { useModalViewport } from './useSoftKeyboardVisible';

export type BookSearchScope = 'book' | 'section';

export interface BookSearchHitRef {
  cardId: string;
  index: number;
  section: number;
  title: string;
}

type Section = {
  card: KnowledgeItem;
  chapter: { chapterTitle: string; chapterIndex: number };
  globalIndex: number;
};

type Hit = ParagraphHit & BookSearchHitRef;

type Props<T extends Section> = {
  bookTitle: string;
  sections: readonly T[];
  currentCardId?: string | null;
  heading(chapter: T['chapter']): string;
  initialQuery: string;
  initialScope?: BookSearchScope;
  night: boolean;
  onClose(): void;
  onLocate(
    cardId: string,
    index: number,
    query: string,
    meta: {
      hits: readonly BookSearchHitRef[];
      hitIndex: number;
      scope: BookSearchScope;
    }
  ): void;
};

const BATCH_SIZE = 20;
const HISTORY_STORAGE_KEY = 'lumitalk.reader.search_history.v1';
const MAX_HISTORY = 6;
const EXIT_DURATION_MS = 175;
const BOOK_SEARCH_WEB_STYLE_ID = 'lt-book-search-spotlight-css';

let memorySearchHistory: string[] = [];

const BOOK_SEARCH_WEB_CSS = `
@keyframes ltSearchBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes ltSearchBackdropOut {
  from { opacity: 1; }
  to { opacity: 0; }
}
@keyframes ltSearchIslandIn {
  0% { opacity: 0; transform: translate3d(0, -22px, 0) scale(0.94); }
  66% { opacity: 1; transform: translate3d(0, 3px, 0) scale(1.008); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltSearchIslandOut {
  from { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  to { opacity: 0; transform: translate3d(0, -14px, 0) scale(0.95); }
}
@keyframes ltSearchCardIn {
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.985); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltSearchPopIn {
  0% { opacity: 0; transform: scale(0.68); }
  65% { opacity: 1; transform: scale(1.08); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes ltSearchValPop {
  0% { transform: scale(1); }
  45% { transform: scale(1.12); }
  100% { transform: scale(1); }
}
@keyframes ltSearchDotPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.35; transform: scale(0.76); }
}
@keyframes ltSearchShimmer {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(220%); }
}
[data-lt-search="backdrop-in"] {
  animation: ltSearchBackdropIn 0.22s ease-out forwards;
}
[data-lt-search="backdrop-out"] {
  animation: ltSearchBackdropOut 0.17s ease-in forwards;
}
[data-lt-search="island-in"] {
  animation: ltSearchIslandIn 0.34s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}
[data-lt-search="island-out"] {
  animation: ltSearchIslandOut 0.17s cubic-bezier(0.4, 0, 1, 1) forwards;
}
[data-lt-search="field"] {
  transition: border-color 0.2s ease, box-shadow 0.22s ease, background-color 0.2s ease;
}
[data-lt-search="search-icon"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.3, 0.36, 1);
}
[data-lt-search="scope-thumb"] {
  transition: transform 0.28s cubic-bezier(0.32, 1.18, 0.36, 1);
}
[data-lt-search="clear-btn"] {
  animation: ltSearchPopIn 0.2s cubic-bezier(0.22, 1.3, 0.36, 1) backwards;
  transition: transform 0.16s cubic-bezier(0.22, 1.3, 0.36, 1), opacity 0.16s ease;
}
[data-lt-search="clear-btn"]:active {
  transform: scale(0.86);
}
[data-lt-search="close-btn"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.32, 0.36, 1), background-color 0.16s ease;
}
[data-lt-search="close-btn"] svg {
  transition: transform 0.24s cubic-bezier(0.22, 1.25, 0.36, 1);
}
[data-lt-search="close-btn"]:hover svg {
  transform: rotate(90deg);
}
[data-lt-search="close-btn"]:active {
  transform: scale(0.88);
}
[data-lt-search="status-pop"] {
  animation: ltSearchValPop 0.24s cubic-bezier(0.22, 1.3, 0.36, 1);
}
[data-lt-search="pulse-dot"] {
  animation: ltSearchDotPulse 1.1s ease-in-out infinite;
}
[data-lt-search="chip"] {
  animation: ltSearchCardIn 0.24s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  transition: transform 0.16s cubic-bezier(0.22, 1.3, 0.36, 1), background-color 0.16s ease, border-color 0.16s ease;
}
[data-lt-search="chip"]:hover {
  transform: translateY(-1px);
}
[data-lt-search="chip"]:active {
  transform: scale(0.94);
}
[data-lt-search="hit-card"] {
  animation: ltSearchCardIn 0.26s cubic-bezier(0.22, 1, 0.36, 1) backwards;
  transition: transform 0.18s cubic-bezier(0.22, 1.28, 0.36, 1), background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.18s ease;
}
[data-lt-search="hit-card"]:hover {
  transform: translateY(-1px);
}
[data-lt-search="hit-card"]:active {
  transform: scale(0.982);
}
[data-lt-search="spring-btn"] {
  transition: transform 0.16s cubic-bezier(0.22, 1.3, 0.36, 1), opacity 0.16s ease, background-color 0.16s ease;
}
[data-lt-search="spring-btn"]:active {
  transform: scale(0.95);
}
[data-lt-search="shimmer-bar"] {
  animation: ltSearchShimmer 1.25s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-lt-search="backdrop-in"],
  [data-lt-search="backdrop-out"],
  [data-lt-search="island-in"],
  [data-lt-search="island-out"],
  [data-lt-search="clear-btn"],
  [data-lt-search="status-pop"],
  [data-lt-search="pulse-dot"],
  [data-lt-search="chip"],
  [data-lt-search="hit-card"],
  [data-lt-search="shimmer-bar"] {
    animation: none !important;
  }
  [data-lt-search="field"],
  [data-lt-search="search-icon"],
  [data-lt-search="scope-thumb"],
  [data-lt-search="clear-btn"],
  [data-lt-search="close-btn"],
  [data-lt-search="close-btn"] svg,
  [data-lt-search="chip"],
  [data-lt-search="hit-card"],
  [data-lt-search="spring-btn"] {
    transition: none !important;
  }
}
`;

function ensureBookSearchWebStyles() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  if (document.getElementById(BOOK_SEARCH_WEB_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = BOOK_SEARCH_WEB_STYLE_ID;
  style.textContent = BOOK_SEARCH_WEB_CSS;
  document.head.appendChild(style);
}

function CloseGlyph({ size = 14, color }: { size?: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6.5 6.5l11 11M17.5 6.5l-11 11"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function getSearchHistoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      return ls;
    }
  } catch {
    // ignore
  }
  return getNativePrefsStorage();
}

function loadSearchHistory(): string[] {
  try {
    const ls = getSearchHistoryStorage();
    if (ls) {
      const raw = ls.getItem(HISTORY_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const clean = parsed
            .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            .map((x) => x.trim())
            .slice(0, MAX_HISTORY);
          memorySearchHistory = clean;
          return clean;
        }
      }
      memorySearchHistory = [];
      return [];
    }
  } catch {
    // ignore storage read errors
  }
  return [...memorySearchHistory];
}

function saveSearchHistory(next: string[]): void {
  const clean = next.slice(0, MAX_HISTORY);
  memorySearchHistory = clean;
  try {
    const ls = getSearchHistoryStorage();
    if (ls) {
      if (clean.length === 0) ls.removeItem(HISTORY_STORAGE_KEY);
      else ls.setItem(HISTORY_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // ignore storage write errors
  }
}

export function BookSearch<T extends Section>(p: Props<T>) {
  const { isDark } = useAppTheme();
  const useDarkGlass = p.night || isDark;
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const { width: windowWidth } = useWindowDimensions();
  const { isWide, height: windowHeight } = useResponsiveLayout();
  const isWeb = Platform.OS === 'web';
  const useFramedWebMobile = isWeb && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const viewport = useModalViewport(windowHeight, useFramedWebMobile);
  const compact = viewport.visibleHeight < 420;

  const [term, setTerm] = useState(p.initialQuery);
  const [scope, setScope] = useState<BookSearchScope>(p.initialScope ?? 'book');
  const [focused, setFocused] = useState(false);
  const [closing, setClosing] = useState(false);
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory());
  const [page, setPage] = useState<{ hits: Hit[]; more: boolean; query: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const nextPage = useRef<(() => void) | null>(null);
  const inputRef = useRef<{ focus?: () => void } | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closingRef = useRef(false);
  const closeRef = useRef(p.onClose);
  closeRef.current = p.onClose;

  const query = term.trim();
  const { sections, bookTitle, heading, currentCardId } = p;
  const hasSectionScope = Boolean(currentCardId);

  const targetSections = useMemo(() => {
    if (scope === 'section' && currentCardId) {
      const onlyCurrent = sections.filter((sec) => sec.card.id === currentCardId);
      if (onlyCurrent.length > 0) return onlyCurrent;
    }
    return sections;
  }, [sections, scope, currentCardId]);

  const glass = useDarkGlass ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
  const nativeCardBg = useNativeGlassContainerBg(glass.glassDrawerFallback);

  const ink = glass.ink;
  const muted = useDarkGlass ? glass.muted : '#52645C';
  const accent = useDarkGlass ? '#5CE0AE' : '#165F45';
  const accentSoft = useDarkGlass ? 'rgba(92, 224, 174, 0.16)' : 'rgba(25, 94, 71, 0.11)';
  const accentBorder = useDarkGlass ? 'rgba(92, 224, 174, 0.30)' : 'rgba(25, 94, 71, 0.24)';
  const rim = useDarkGlass ? 'rgba(255, 255, 255, 0.11)' : 'rgba(46, 38, 30, 0.09)';
  const divider = useDarkGlass ? 'rgba(255, 255, 255, 0.08)' : 'rgba(46, 38, 30, 0.075)';
  const subtleBg = useDarkGlass ? 'rgba(255, 255, 255, 0.08)' : 'rgba(46, 38, 30, 0.06)';
  const cardBg = useDarkGlass ? 'rgba(255, 255, 255, 0.048)' : 'rgba(46, 38, 30, 0.032)';
  const thumbBg = useDarkGlass ? 'rgba(255, 255, 255, 0.15)' : '#FFFFFF';
  const amber = useDarkGlass ? '#F2B256' : '#D9822B';
  const matchBg = useDarkGlass ? 'rgba(242, 162, 86, 0.34)' : '#FDE2B4';
  const matchInk = useDarkGlass ? '#FFE8C4' : '#7C3616';

  const islandSurfaceWeb: ViewStyle = useDarkGlass
    ? ({
        backgroundColor: 'rgba(24, 27, 33, 0.985)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
        boxShadow:
          '0 22px 54px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.09)',
      } as unknown as ViewStyle)
    : ({
        backgroundColor: 'rgba(252, 249, 243, 0.985)',
        backdropFilter: 'blur(28px) saturate(165%)',
        WebkitBackdropFilter: 'blur(28px) saturate(165%)',
        boxShadow:
          '0 20px 50px rgba(34, 24, 14, 0.18), 0 2px 10px rgba(34, 24, 14, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
      } as unknown as ViewStyle);

  // Web 动效样式一次性注入
  useEffect(() => {
    ensureBookSearchWebStyles();
  }, []);

  // 原生端弹簧入场/退场与滑块动画
  const nativeBackdrop = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0)).current;
  const nativeIslandY = useRef(new Animated.Value(isWeb || reduceMotion ? 0 : -24)).current;
  const nativeIslandScale = useRef(new Animated.Value(isWeb || reduceMotion ? 1 : 0.95)).current;
  const nativeScopeThumb = useRef(new Animated.Value(scope === 'section' ? 1 : 0)).current;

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
    if (isWeb) return;
    if (reduceMotion) {
      nativeScopeThumb.setValue(scope === 'section' ? 1 : 0);
      return;
    }
    Animated.spring(nativeScopeThumb, {
      toValue: scope === 'section' ? 1 : 0,
      damping: 22,
      stiffness: 360,
      mass: 0.85,
      useNativeDriver: true,
    }).start();
  }, [isWeb, nativeScopeThumb, reduceMotion, scope]);

  const handleAnimatedClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    Keyboard.dismiss();
    if (reduceMotion) {
      closeRef.current();
      return;
    }
    setClosing(true);
    if (!isWeb) {
      Animated.parallel([
        Animated.timing(nativeBackdrop, {
          toValue: 0,
          duration: EXIT_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(nativeIslandY, {
          toValue: -16,
          duration: EXIT_DURATION_MS,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start(() => {
        closeRef.current();
      });
      return;
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      closeRef.current();
    }, EXIT_DURATION_MS);
  }, [isWeb, nativeBackdrop, nativeIslandY, reduceMotion]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  // Web 挂入 Modal Portal 后把焦点收拢进搜索框（避免焦点滞留在正文 iframe 内）
  useEffect(() => {
    if (!isWeb || p.initialQuery) return;
    const t = setTimeout(() => {
      inputRef.current?.focus?.();
    }, 40);
    return () => clearTimeout(t);
  }, [isWeb, p.initialQuery]);

  // Web Escape 快捷键平滑关闭（捕获阶段优先拦截，避免与正文阅读快捷键冲突）
  useEffect(() => {
    if (!isWeb || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleAnimatedClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleAnimatedClose, isWeb]);

  const rememberQuery = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setHistory((prev) => {
      const next = [clean, ...prev.filter((item) => item !== clean)].slice(0, MAX_HISTORY);
      saveSearchHistory(next);
      return next;
    });
  };

  useEffect(() => {
    setPage(null);
    setLoading(false);
    nextPage.current = null;
    if (!query) return;
    // Work a few milliseconds at a time. Large local books must not block
    // typing, clearing, dismissing the overlay or switching scope.
    let position = 0;
    let timer: ReturnType<typeof setTimeout>;
    let candidates: Generator<ParagraphHit> | undefined;
    const hits: Hit[] = [];
    const more = () => {
      nextPage.current = null;
      setLoading(true);
      const limit = Math.max(0, hits.length - 1) + BATCH_SIZE;
      const step = () => {
        const started = performance.now();
        while (position < targetSections.length && hits.length <= limit) {
          const { card, chapter, globalIndex } = targetSections[position]!;
          if (!candidates) {
            const body = sectionReadingContent(
              card,
              [bookTitle, card.title, chapter.chapterTitle, heading(chapter)],
              false
            );
            candidates = matchingParagraphs(body.paragraphs, query);
          }
          const next = candidates.next();
          if (next.done) {
            position++;
            candidates = undefined;
          } else {
            hits.push({
              ...next.value,
              cardId: card.id,
              section: globalIndex + 1,
              title: card.title || chapter.chapterTitle,
            });
          }
          if (performance.now() - started >= 7) {
            timer = setTimeout(step, 5);
            return;
          }
        }
        const hasMore = hits.length > limit;
        setPage({ query, hits: hits.slice(0, limit), more: hasMore });
        setLoading(false);
        nextPage.current = hasMore ? more : null;
      };
      step();
    };
    timer = setTimeout(more, 140);
    return () => {
      clearTimeout(timer);
      nextPage.current = null;
    };
  }, [query, targetSections, bookTitle, heading]);

  const found = page?.query === query ? page : null;
  const webNoOutline: TextStyle | undefined = isWeb
    ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle)
    : undefined;

  const handlePickHit = (hit: Hit, hitIdx: number) => {
    if (!found) return;
    rememberQuery(found.query);
    Keyboard.dismiss();
    const hitRefs: BookSearchHitRef[] = found.hits.map((h) => ({
      cardId: h.cardId,
      index: h.index,
      section: h.section,
      title: h.title,
    }));
    p.onLocate(hit.cardId, hit.index, found.query, {
      hits: hitRefs,
      hitIndex: hitIdx,
      scope,
    });
  };

  const formatHitTitle = (hit: Hit) => {
    const clean = hit.title.trim();
    if (!clean) return `第 ${hit.section} 节`;
    if (/^第\s*\d+/.test(clean)) return clean;
    return `第 ${hit.section} 节 · ${clean}`;
  };

  const resultsMaxHeight = compact ? viewport.visibleHeight : isWide
    ? Math.min(500, Math.round(viewport.visibleHeight * 0.62))
    : Math.min(440, Math.round(viewport.visibleHeight * 0.54));

  const isSearchingFirstBatch = Boolean(query) && !found;
  const hitCountKey = found ? `${scope}-${found.query}-${found.hits.length}` : 'idle';

  const spotlightContent = (
    <Animated.View
      onLayout={viewport.onLayout}
      {...(isWeb
        ? ({ dataSet: { ltSearch: closing ? 'backdrop-out' : 'backdrop-in' } } as object)
        : null)}
      style={[
        s.backdrop,
        !isWeb && { opacity: nativeBackdrop },
        isWeb
          ? ({
              backgroundColor: useDarkGlass
                ? 'rgba(0, 0, 0, 0.48)'
                : 'rgba(28, 22, 14, 0.22)',
              backdropFilter: 'blur(3px)',
              WebkitBackdropFilter: 'blur(3px)',
            } as unknown as ViewStyle)
          : {
              backgroundColor: useDarkGlass
                ? 'rgba(0, 0, 0, 0.52)'
                : 'rgba(28, 22, 14, 0.22)',
            },
      ]}
    >
      {/* 点遮罩外部优雅收起 Spotlight 搜索岛 */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={handleAnimatedClose}
        accessibilityRole="button"
        accessibilityLabel="关闭书内查找"
      />

      <View
        pointerEvents="box-none"
        style={[
          s.host,
          {
            paddingTop: compact ? Math.max(insets.top + 2, 6) : isWide && !useFramedWebMobile
              ? 48
              : Math.max(insets.top + 8, 16),
            paddingBottom: Math.max(insets.bottom + 4, compact ? 6 : 12),
            transform: isWide && !useFramedWebMobile ? [{ translateX: -28 }] : undefined,
          },
        ]}
      >
        <Animated.View
          {...(isWeb
            ? ({
                dataSet: {
                  ltSearch: closing ? 'island-out' : 'island-in',
                  searchState: closing ? 'closing' : 'open',
                },
              } as object)
            : null)}
          accessibilityRole="none"
          accessibilityLabel={`在《${p.bookTitle}》中查找`}
          style={[
            s.island,
            isWide && !useFramedWebMobile && s.islandDesktop,
            { borderColor: rim },
            !isWeb && (getFrostedSurfaceStyle(glass, 'drawer', false) as ViewStyle),
            !isWeb && {
              backgroundColor: nativeCardBg,
              transform: [{ translateY: nativeIslandY }, { scale: nativeIslandScale }],
            },
            isWeb && islandSurfaceWeb,
          ]}
        >
          <FrostedGlassBackdrop
            variant={glass.key}
            kind="drawer"
            borderRadius={24}
            webStyleHandled
          />

          {/* 1. 顶部圆润搜索胶囊 + 独立旋转关闭圆钮 */}
          <View style={[s.topRow, compact && { paddingTop: 6, paddingBottom: 4 }]}>
            <View
              {...(isWeb ? ({ dataSet: { ltSearch: 'field' } } as object) : null)}
              style={[
                s.field,
                {
                  backgroundColor: subtleBg,
                  borderColor: focused || query ? accentBorder : 'transparent',
                  ...(isWeb && focused
                    ? ({
                        boxShadow: useDarkGlass
                          ? '0 0 0 3px rgba(92, 224, 174, 0.14)'
                          : '0 0 0 3px rgba(25, 94, 71, 0.10)',
                      } as unknown as ViewStyle)
                    : null),
                },
              ]}
            >
              <View
                {...(isWeb ? ({ dataSet: { ltSearch: 'search-icon' } } as object) : null)}
                style={{
                  transform: [{ scale: focused ? 1.08 : 1 }],
                }}
              >
                <SearchIcon size={16} color={focused || query ? accent : muted} />
              </View>

              <TextInput
                ref={(node) => {
                  inputRef.current = node;
                }}
                accessibilityLabel="搜索本书正文"
                autoFocus={!p.initialQuery}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={80}
                clearButtonMode="never"
                placeholder={`在《${p.bookTitle}》中查找…`}
                placeholderTextColor={muted}
                returnKeyType="search"
                value={term}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onChangeText={setTerm}
                onSubmitEditing={() => {
                  rememberQuery(term);
                  Keyboard.dismiss();
                }}
                style={[s.input, { color: ink }, webNoOutline]}
              />

              {term ? (
                <Pressable
                  {...(isWeb ? ({ dataSet: { ltSearch: 'clear-btn' } } as object) : null)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="清空搜索词"
                  onPress={() => {
                    setTerm('');
                    inputRef.current?.focus?.();
                  }}
                  style={[
                    s.clearCircle,
                    {
                      backgroundColor: useDarkGlass
                        ? 'rgba(255, 255, 255, 0.14)'
                        : 'rgba(46, 38, 30, 0.11)',
                    },
                  ]}
                >
                  <CloseGlyph size={11} color={ink} />
                </Pressable>
              ) : null}
            </View>

            <Pressable
              {...(isWeb ? ({ dataSet: { ltSearch: 'close-btn' } } as object) : null)}
              onPress={handleAnimatedClose}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="取消搜索"
              style={[s.closeBtn, { backgroundColor: subtleBg }]}
            >
              <CloseGlyph size={14} color={muted} />
            </Pressable>
          </View>

          {/* 2. 弹性滑块范围药丸（全书 | 仅本章） + 本机离线/命中状态 */}
          <View style={[s.scopeRow, { borderBottomColor: divider }, compact && { paddingBottom: 4 }]}>
            {hasSectionScope ? (
              <View
                accessibilityRole="tablist"
                accessibilityLabel="查找范围"
                style={[s.scopeTrack, { backgroundColor: subtleBg, borderColor: divider }]}
              >
                <Animated.View
                  pointerEvents="none"
                  {...(isWeb ? ({ dataSet: { ltSearch: 'scope-thumb' } } as object) : null)}
                  style={[
                    s.scopeThumb,
                    {
                      backgroundColor: thumbBg,
                      ...(isWeb
                        ? ({
                            boxShadow: useDarkGlass
                              ? '0 2px 8px rgba(0, 0, 0, 0.34)'
                              : '0 2px 8px rgba(34, 24, 14, 0.08)',
                          } as unknown as ViewStyle)
                        : null),
                      transform: [
                        {
                          translateX: isWeb
                            ? scope === 'section'
                              ? 66
                              : 0
                            : nativeScopeThumb.interpolate({
                                inputRange: [0, 1],
                                outputRange: [0, 66],
                              }),
                        },
                      ],
                    },
                  ]}
                />
                {(
                  [
                    ['book', '全书'],
                    ['section', '仅本章'],
                  ] as const
                ).map(([key, label]) => {
                  const active = scope === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setScope(key)}
                      hitSlop={{ top: 6, bottom: 6 }}
                      accessibilityRole="tab"
                      aria-selected={active}
                      style={s.scopeBtn}
                    >
                      <Text
                        selectable={false}
                        style={[
                          s.scopeBtnText,
                          { color: active ? accent : muted },
                          active && s.scopeBtnTextActive,
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <View style={[s.singleScopeBadge, { backgroundColor: accentSoft }]}>
                <Text style={[s.scopeBtnTextActive, { color: accent, fontSize: 12 }]}>全书</Text>
              </View>
            )}

            {/* 右侧状态指示 */}
            <View
              key={hitCountKey}
              {...(isWeb && found && found.hits.length > 0
                ? ({ dataSet: { ltSearch: 'status-pop' } } as object)
                : null)}
              accessibilityLiveRegion="polite"
              style={s.statusWrap}
            >
              {!query ? (
                <>
                  <LockIcon size={12} color={muted} />
                  <Text numberOfLines={1} style={[s.statusText, { color: muted }]}>
                    本机离线查找
                  </Text>
                </>
              ) : isSearchingFirstBatch ? (
                <>
                  <View
                    {...(isWeb ? ({ dataSet: { ltSearch: 'pulse-dot' } } as object) : null)}
                    style={[s.pulseDot, { backgroundColor: accent }]}
                  />
                  <Text numberOfLines={1} style={[s.statusText, { color: muted }]}>
                    正在查找…
                  </Text>
                </>
              ) : found && found.hits.length === 0 ? (
                <Text numberOfLines={1} style={[s.statusText, { color: muted }]}>
                  未找到匹配
                </Text>
              ) : found ? (
                <View style={[s.countPill, { backgroundColor: accentSoft }]}>
                  <Text
                    numberOfLines={1}
                    style={[s.countPillText, { color: accent }]}
                  >
                    找到 {found.hits.length}
                    {found.more ? '+' : ''} 处
                  </Text>
                </View>
              ) : null}
            </View>
          </View>

          {/* 3. 动态生长正文区（空态精巧紧凑；有命中时向下平滑展开） */}
          <ScrollView
            style={[s.bodyScroll, { maxHeight: resultsMaxHeight }]}
            contentContainerStyle={s.bodyContent}
            showsVerticalScrollIndicator={false}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
          >
            {!query ? (
              <View style={s.emptyWrap}>
                {history.length > 0 ? (
                  <View style={s.historyBlock}>
                    <View style={s.historyHead}>
                      <Text style={[s.historyTitle, { color: muted }]}>最近搜索</Text>
                      <Pressable
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="清空最近搜索记录"
                        onPress={() => {
                          setHistory([]);
                          saveSearchHistory([]);
                        }}
                        style={({ pressed }) => [pressed && s.pressed]}
                      >
                        <Text style={[s.historyClear, { color: muted }]}>清空</Text>
                      </Pressable>
                    </View>

                    <View style={s.historyChips}>
                      {history.map((item, idx) => (
                        <Pressable
                          key={item}
                          {...(isWeb ? ({ dataSet: { ltSearch: 'chip' } } as object) : null)}
                          onPress={() => {
                            setTerm(item);
                            inputRef.current?.focus?.();
                          }}
                          hitSlop={{ top: 4, bottom: 4 }}
                          accessibilityRole="button"
                          accessibilityLabel={`搜索历史：${item}`}
                          style={[
                            s.historyChip,
                            {
                              backgroundColor: subtleBg,
                              borderColor: divider,
                              ...(isWeb
                                ? ({ animationDelay: `${idx * 28}ms` } as unknown as ViewStyle)
                                : null),
                            },
                          ]}
                        >
                          <ClockIcon size={12} color={muted} />
                          <Text numberOfLines={1} style={[s.historyChipText, { color: ink }]}>
                            {item}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                <View style={s.guideRow}>
                  <Text style={[s.guideHint, { color: muted }]}>
                    点结果直达原段落 · 用底部「↑ / ↓」快速切换上一处或下一处
                  </Text>
                  {isWide && !useFramedWebMobile ? (
                    <View style={[s.escKey, { backgroundColor: subtleBg, borderColor: divider }]}>
                      <Text style={[s.escKeyText, { color: muted }]}>Esc</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : isSearchingFirstBatch ? (
              <View style={s.skeletonList}>
                {[0, 1].map((idx) => (
                  <View
                    key={idx}
                    style={[
                      s.skeletonCard,
                      { backgroundColor: cardBg, borderColor: divider },
                    ]}
                  >
                    <View style={[s.skeletonLineShort, { backgroundColor: subtleBg }]} />
                    <View style={[s.skeletonLineLong, { backgroundColor: subtleBg }]}>
                      {isWeb ? (
                        <View
                          {...({ dataSet: { ltSearch: 'shimmer-bar' } } as object)}
                          style={[
                            s.shimmerBar,
                            {
                              backgroundColor: useDarkGlass
                                ? 'rgba(255,255,255,0.09)'
                                : 'rgba(255,255,255,0.65)',
                            },
                          ]}
                        />
                      ) : null}
                    </View>
                  </View>
                ))}
              </View>
            ) : found && found.hits.length === 0 ? (
              <View style={s.noHitBox}>
                <View style={[s.noHitBadge, { backgroundColor: subtleBg }]}>
                  <SearchIcon size={18} color={muted} />
                </View>
                <Text style={[s.noHitTitle, { color: ink }]}>没有找到「{query}」</Text>
                <Text style={[s.noHitSub, { color: muted }]}>
                  {scope === 'section'
                    ? '当前章节没有匹配结果，可以试试切换到「全书」查找。'
                    : '试试更短的关键词，或换个说法再找找。'}
                </Text>
                {scope === 'section' ? (
                  <Pressable
                    {...(isWeb ? ({ dataSet: { ltSearch: 'spring-btn' } } as object) : null)}
                    onPress={() => setScope('book')}
                    accessibilityRole="button"
                    style={[
                      s.switchScopeBtn,
                      { backgroundColor: accentSoft, borderColor: accentBorder },
                    ]}
                  >
                    <Text style={[s.switchScopeBtnText, { color: accent }]}>在全书中查找</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View key={`${scope}-${found?.query ?? ''}`} style={s.hitList}>
                {found?.hits.map((hit, hitIdx) => (
                  <Pressable
                    key={`${hit.cardId}/${hit.index}`}
                    {...(isWeb ? ({ dataSet: { ltSearch: 'hit-card' } } as object) : null)}
                    accessibilityRole="button"
                    accessibilityLabel={`定位第 ${hit.section} 节，第 ${hit.index + 1} 段，${hit.before}${hit.matched}${hit.after}`}
                    onPress={() => handlePickHit(hit, hitIdx)}
                    style={({ pressed }) => [
                      s.hitCard,
                      {
                        backgroundColor: pressed ? accentSoft : cardBg,
                        borderColor: pressed ? accentBorder : divider,
                        ...(isWeb
                          ? ({
                              animationDelay: `${Math.min(hitIdx, 7) * 26}ms`,
                            } as unknown as ViewStyle)
                          : null),
                      },
                    ]}
                  >
                    <View style={s.hitMetaRow}>
                      <Text numberOfLines={1} style={[s.hitChapter, { color: accent }]}>
                        {formatHitTitle(hit)}
                      </Text>
                      <View style={[s.paraPill, { backgroundColor: subtleBg }]}>
                        <Text style={[s.paraBadge, { color: muted }]}>
                          第 {hit.index + 1} 段
                        </Text>
                      </View>
                    </View>
                    <View style={[s.excerptWrap, { borderLeftColor: amber }]}>
                      <Text style={[s.preview, { color: ink }]}>
                        {hit.before}
                        <Text
                          style={[
                            s.match,
                            { backgroundColor: matchBg, color: matchInk },
                          ]}
                        >
                          {hit.matched}
                        </Text>
                        {hit.after}
                      </Text>
                    </View>
                  </Pressable>
                ))}

                {found?.more ? (
                  <Pressable
                    {...(isWeb ? ({ dataSet: { ltSearch: 'spring-btn' } } as object) : null)}
                    disabled={loading}
                    onPress={() => nextPage.current?.()}
                    accessibilityRole="button"
                    style={[
                      s.moreBtn,
                      { backgroundColor: accentSoft, borderColor: accentBorder },
                      loading && s.pressed,
                    ]}
                  >
                    {loading ? (
                      <ActivityIndicator size="small" color={accent} />
                    ) : (
                      <Text style={[s.moreText, { color: accent }]}>加载更多匹配段落</Text>
                    )}
                  </Pressable>
                ) : null}
              </View>
            )}
          </ScrollView>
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
      onRequestClose={handleAnimatedClose}
    >
      <KeyboardAvoidingView
        behavior={isWeb ? undefined : 'padding'}
        style={[s.modalFlex, viewport.keyboardPadding]}
      >
        {useFramedWebMobile ? (
          <View style={s.webPhoneOuter}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={handleAnimatedClose}
              accessible={false}
            />
            <View style={s.webPhoneClip}>{spotlightContent}</View>
          </View>
        ) : (
          spotlightContent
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
    alignItems: 'center',
  },
  island: {
    flexShrink: 1,
    minHeight: 0,
    width: '100%',
    maxWidth: 420,
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#1E1A16',
    shadowOpacity: 0.16,
    shadowRadius: 26,
    shadowOffset: { width: 0, height: 12 },
    elevation: 14,
  },
  islandDesktop: {
    maxWidth: 540,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
    zIndex: 1,
  },
  field: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    gap: 8,
    minHeight: 44,
  },
  input: {
    minWidth: 0,
    flex: 1,
    minHeight: 40,
    paddingVertical: 8,
    fontSize: 14,
  },
  clearCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 10,
    borderBottomWidth: 1,
    zIndex: 1,
  },
  scopeTrack: {
    position: 'relative',
    width: 140,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
    padding: 3,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  scopeThumb: {
    position: 'absolute',
    top: 3,
    bottom: 3,
    left: 3,
    width: 66,
    borderRadius: 999,
  },
  scopeBtn: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  scopeBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  scopeBtnTextActive: {
    fontWeight: '700',
  },
  singleScopeBadge: {
    paddingHorizontal: 12,
    height: 28,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
  },
  pulseDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
  },
  countPill: {
    paddingHorizontal: 9,
    height: 24,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillText: {
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  bodyScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0,
    zIndex: 1,
  },
  bodyContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 14,
  },
  emptyWrap: {
    gap: 12,
  },
  historyBlock: {
    gap: 8,
  },
  historyHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  historyTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  historyClear: {
    fontSize: 12,
    fontWeight: '600',
  },
  historyChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  historyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 200,
  },
  historyChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  guideRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 2,
    paddingTop: 2,
  },
  guideHint: {
    fontSize: 12,
    lineHeight: 18,
    flex: 1,
  },
  escKey: {
    paddingHorizontal: 7,
    height: 22,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  escKeyText: {
    fontSize: 12,
    fontWeight: '700',
  },
  skeletonList: {
    gap: 8,
  },
  skeletonCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  skeletonLineShort: {
    width: '42%',
    height: 12,
    borderRadius: 6,
  },
  skeletonLineLong: {
    width: '100%',
    height: 16,
    borderRadius: 8,
    overflow: 'hidden',
  },
  shimmerBar: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '45%',
  },
  noHitBox: {
    alignItems: 'center',
    paddingVertical: 26,
    paddingHorizontal: 12,
    gap: 8,
  },
  noHitBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  noHitTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  noHitSub: {
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 280,
  },
  switchScopeBtn: {
    marginTop: 6,
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchScopeBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  hitList: {
    gap: 8,
  },
  hitCard: {
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
    gap: 7,
  },
  hitMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  hitChapter: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  paraPill: {
    paddingHorizontal: 8,
    height: 22,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  paraBadge: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  excerptWrap: {
    borderLeftWidth: 2.5,
    paddingLeft: 10,
  },
  preview: {
    fontSize: 13.5,
    lineHeight: 22,
  },
  match: {
    fontWeight: '700',
    borderRadius: 4,
  },
  moreBtn: {
    marginTop: 4,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: {
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.65,
  },
});
