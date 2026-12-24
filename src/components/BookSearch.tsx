import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { matchingParagraphs, sectionReadingContent, type ParagraphHit } from '../domain/readingText';
import type { KnowledgeItem } from '../domain/types';
import { SearchIcon } from './Icons';
import { FrostedGlassBackdrop } from './FrostedGlassBackdrop';
import { FROSTED_GLASS_THEMES, getFrostedSurfaceStyle } from './reader/frostedGlass';
import { useAppTheme } from './useAppTheme';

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

import { getNativePrefsStorage } from '../infrastructure/storage/nativePrefsStorage';

const BATCH_SIZE = 20;
const HISTORY_STORAGE_KEY = 'lumitalk.reader.search_history.v1';
const MAX_HISTORY = 6;
let memorySearchHistory: string[] = [];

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
  const [term, setTerm] = useState(p.initialQuery);
  const [scope, setScope] = useState<BookSearchScope>(p.initialScope ?? 'book');
  const [focused, setFocused] = useState(false);
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory());
  const [page, setPage] = useState<{ hits: Hit[]; more: boolean; query: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const nextPage = useRef<(() => void) | null>(null);
  const inputRef = useRef<{ focus?: () => void } | null>(null);

  const query = term.trim();
  const { sections, bookTitle, heading, currentCardId } = p;

  const targetSections = useMemo(() => {
    if (scope === 'section' && currentCardId) {
      const onlyCurrent = sections.filter((sec) => sec.card.id === currentCardId);
      if (onlyCurrent.length > 0) return onlyCurrent;
    }
    return sections;
  }, [sections, scope, currentCardId]);

  const glass = useDarkGlass ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
  const surface = glass.cardBg;
  const fieldBg = glass.recessedBg;
  const border = glass.border;
  const muted = glass.muted;
  const ink = glass.ink;
  const green = glass.accentBright;
  const greenSoft = glass.accentSoft;
  const matchBg = useDarkGlass ? 'rgba(242,156,86,0.34)' : '#FFE4B8';
  const matchInk = useDarkGlass ? '#FFE7C4' : '#7C3616';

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
  const webNoOutline: TextStyle | undefined =
    Platform.OS === 'web'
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

  return (
    <Modal
      visible
      animationType="fade"
      transparent={Platform.OS === 'web' || Platform.OS === 'ios'}
      statusBarTranslucent
      onRequestClose={p.onClose}
    >
      <View
        style={[
          s.root,
          getFrostedSurfaceStyle(glass, 'drawer', Platform.OS === 'web') as ViewStyle,
          Platform.OS === 'ios' && { backgroundColor: 'transparent' },
          {
            paddingTop: Math.max(insets.top, 10),
          },
        ]}
      >
        <FrostedGlassBackdrop variant={glass.key} kind="drawer" webStyleHandled />
        {/* 1. 顶部贴顶磨砂搜索栏：一行胶囊 + 右侧「取消」，软键盘弹起时把最大空间留给结果列表 */}
        <View
          style={[
            s.headerWrap,
            getFrostedSurfaceStyle(glass, 'bar', Platform.OS === 'web') as ViewStyle,
            { borderBottomColor: border, zIndex: 1 },
          ]}
        >
          <View style={s.headerInner}>
            <View style={s.topRow}>
              <View
                style={[
                  s.field,
                  {
                    backgroundColor: fieldBg,
                    borderColor: focused ? green : 'transparent',
                  },
                ]}
              >
                <SearchIcon size={16} color={focused ? green : muted} />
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
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="清空搜索词"
                    onPress={() => {
                      setTerm('');
                      inputRef.current?.focus?.();
                    }}
                    style={({ pressed }) => [
                      s.clearCircle,
                      {
                        backgroundColor: p.night
                          ? 'rgba(255,248,236,0.16)'
                          : 'rgba(24,46,39,0.12)',
                      },
                      pressed && s.pressed,
                    ]}
                  >
                    <Text style={{ fontSize: 13, lineHeight: 15, fontWeight: '700', color: ink }}>
                      ×
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                onPress={() => {
                  Keyboard.dismiss();
                  p.onClose();
                }}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel="取消搜索"
                style={({ pressed }) => [s.cancelBtn, pressed && s.pressed]}
              >
                <Text style={[s.cancelText, { color: green }]}>取消</Text>
              </Pressable>
            </View>

            {/* 2. 紧凑范围切换胶囊（全书 / 仅本章）+ 命中状态 */}
            <View style={s.scopeRow}>
              <View style={s.scopePills}>
                {(
                  [
                    ['book', '全书'],
                    ...(currentCardId ? ([['section', '仅本章']] as const) : []),
                  ] as const
                ).map(([key, label]) => {
                  const active = scope === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => setScope(key)}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        s.scopePill,
                        {
                          backgroundColor: active ? greenSoft : 'transparent',
                          borderColor: active ? green : border,
                        },
                        pressed && s.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          s.scopePillText,
                          { color: active ? green : muted },
                        ]}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <Text
                accessibilityLiveRegion="polite"
                numberOfLines={1}
                style={[s.statusText, { color: muted }]}
              >
                {!query
                  ? '仅在本机查找'
                  : !found
                    ? '正在查找…'
                    : found.hits.length === 0
                      ? '未找到匹配内容'
                      : `找到 ${found.hits.length}${found.more ? '+' : ''} 处`}
              </Text>
            </View>
          </View>
        </View>

        {/* 3. 全屏可滚动结果区（滑动自动收起软键盘，单手浏览零遮挡） */}
        <ScrollView
          style={s.scroll}
          contentContainerStyle={[
            s.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 24) + 16 },
          ]}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.bodyInner}>
            {!query ? (
              <View style={s.emptyState}>
                {history.length > 0 ? (
                  <View style={s.historyBlock}>
                    <View style={s.historyHead}>
                      <Text style={[s.historyTitle, { color: muted }]}>
                        最近搜索
                      </Text>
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
                        <Text style={[s.historyClear, { color: muted }]}>
                          清空
                        </Text>
                      </Pressable>
                    </View>
                    <View style={s.historyChips}>
                      {history.map((item) => (
                        <Pressable
                          key={item}
                          onPress={() => setTerm(item)}
                          accessibilityRole="button"
                          accessibilityLabel={`搜索历史：${item}`}
                          style={({ pressed }) => [
                            s.historyChip,
                            {
                              backgroundColor: surface,
                              borderColor: border,
                            },
                            pressed && s.pressed,
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[s.historyChipText, { color: ink }]}
                          >
                            {item}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                <Text style={[s.guideHint, { color: muted }]}>
                  输入关键词或原文里的短句，点结果直达原段落，并用底部「↑ / ↓」快速切换上一处或下一处。
                </Text>
              </View>
            ) : found && found.hits.length === 0 ? (
              <View style={s.noHitBox}>
                <Text style={[s.noHitTitle, { color: ink }]}>
                  没有找到「{query}」
                </Text>
                <Text style={[s.noHitSub, { color: muted }]}>
                  {scope === 'section'
                    ? '当前章节没有匹配结果，可以试试切换到「全书」查找。'
                    : '试试更短的关键词，或换个说法再找找。'}
                </Text>
                {scope === 'section' ? (
                  <Pressable
                    onPress={() => setScope('book')}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      s.switchScopeBtn,
                      { backgroundColor: greenSoft },
                      pressed && s.pressed,
                    ]}
                  >
                    <Text style={[s.switchScopeBtnText, { color: green }]}>
                      在全书中查找
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View style={s.hitList}>
                {found?.hits.map((hit, hitIdx) => (
                  <Pressable
                    key={`${hit.cardId}/${hit.index}`}
                    accessibilityRole="button"
                    accessibilityLabel={`定位第 ${hit.section} 节，第 ${hit.index + 1} 段，${hit.before}${hit.matched}${hit.after}`}
                    onPress={() => handlePickHit(hit, hitIdx)}
                    style={({ pressed }) => [
                      s.hitCard,
                      {
                        backgroundColor: pressed ? greenSoft : surface,
                        borderColor: border,
                      },
                    ]}
                  >
                    <View style={s.hitMetaRow}>
                      <Text
                        numberOfLines={1}
                        style={[s.section, { color: green }]}
                      >
                        第 {hit.section} 节 · {hit.title}
                      </Text>
                      <Text style={[s.paraBadge, { color: muted }]}>
                        第 {hit.index + 1} 段
                      </Text>
                    </View>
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
                  </Pressable>
                ))}

                {found?.more ? (
                  <Pressable
                    disabled={loading}
                    onPress={() => nextPage.current?.()}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      s.moreBtn,
                      { backgroundColor: greenSoft },
                      (loading || pressed) && s.pressed,
                    ]}
                  >
                    <Text style={[s.moreText, { color: green }]}>
                      {loading ? '正在加载更多…' : '加载更多匹配段落'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: {
    flex: 1,
  },
  headerWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingTop: 6,
    paddingBottom: 10,
  },
  headerInner: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  field: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 22,
    borderWidth: 1.5,
    paddingHorizontal: 13,
    gap: 8,
    minHeight: 44,
  },
  input: {
    minWidth: 0,
    flex: 1,
    minHeight: 42,
    paddingVertical: 8,
    fontSize: 15,
  },
  clearCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtn: {
    minHeight: 44,
    paddingHorizontal: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
  },
  scopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  scopePills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scopePill: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  scopePillText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  statusText: {
    fontSize: 12.5,
    flexShrink: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 14,
    paddingTop: 14,
  },
  bodyInner: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  emptyState: {
    gap: 20,
    paddingTop: 4,
  },
  historyBlock: {
    gap: 10,
  },
  historyHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  historyTitle: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  historyClear: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  historyChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  historyChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: 220,
  },
  historyChipText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
  guideHint: {
    fontSize: 13,
    lineHeight: 21,
  },
  noHitBox: {
    alignItems: 'center',
    paddingVertical: 40,
    gap: 8,
  },
  noHitTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  noHitSub: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 300,
  },
  switchScopeBtn: {
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  switchScopeBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  hitList: {
    gap: 10,
  },
  hitCard: {
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderRadius: 16,
    borderWidth: 1,
    gap: 6,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 8px rgba(18,28,24,0.04)' } as unknown as ViewStyle)
      : {}),
  },
  hitMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  section: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  paraBadge: {
    fontSize: 12,
  },
  preview: {
    fontSize: 15,
    lineHeight: 23,
  },
  match: {
    fontWeight: '700',
    borderRadius: 3,
  },
  moreBtn: {
    marginTop: 6,
    minHeight: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: {
    fontSize: 14,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.72,
  },
});
