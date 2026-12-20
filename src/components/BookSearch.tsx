import { useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { matchingParagraphs, sectionReadingContent, type ParagraphHit } from '../domain/readingText';
import type { KnowledgeItem } from '../domain/types';
import { SearchIcon } from './Icons';
import { SheetModal } from './ScreenShell';

type Section = {
  card: KnowledgeItem;
  chapter: { chapterTitle: string; chapterIndex: number };
  globalIndex: number;
};
type Hit = ParagraphHit & { cardId: string; section: number; title: string };
type Props<T extends Section> = {
  bookTitle: string;
  sections: readonly T[];
  heading(chapter: T['chapter']): string;
  initialQuery: string;
  night: boolean;
  onClose(): void;
  onLocate(cardId: string, index: number, query: string): void;
};

const batchSize = 12;

export function BookSearch<T extends Section>(p: Props<T>) {
  const [term, setTerm] = useState(p.initialQuery);
  const [page, setPage] = useState<{ hits: Hit[]; more: boolean; query: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const nextPage = useRef<(() => void) | null>(null);
  const query = term.trim();
  const muted = p.night ? '#BCCDC4' : '#586A61';
  const ink = p.night ? '#FCF7ED' : '#182E27';
  const green = p.night ? '#9AEACB' : '#145D4A';
  const soft = p.night ? '#253A32' : '#EDF3EC';
  const { sections, bookTitle, heading } = p;

  useEffect(() => {
    setPage(null);
    setLoading(false);
    nextPage.current = null;
    if (!query) return;
    // Work a few milliseconds at a time. Large local books must not block
    // typing, clearing, dismissing the sheet or switching to another title.
    let position = 0;
    let timer: ReturnType<typeof setTimeout>;
    let candidates: Generator<ParagraphHit> | undefined;
    const hits: Hit[] = [];
    const more = () => {
      nextPage.current = null;
      setLoading(true);
      const limit = Math.max(0, hits.length - 1) + batchSize;
      const step = () => {
        const started = performance.now();
        while (position < sections.length && hits.length <= limit) {
          const { card, chapter, globalIndex } = sections[position]!;
          if (!candidates) {
            const body = sectionReadingContent(card, [bookTitle, card.title,
              chapter.chapterTitle, heading(chapter)], false);
            candidates = matchingParagraphs(body.paragraphs, query);
          }
          const next = candidates.next();
          if (next.done) {
            position++;
            candidates = undefined;
          } else {
            hits.push({ ...next.value, cardId: card.id, section: globalIndex + 1,
              title: card.title || chapter.chapterTitle });
          }
          if (performance.now() - started >= 7) {
            timer = setTimeout(step, 5);
            return;
          }
        }
        // Keep one extra match to avoid offering an empty next page.
        const hasMore = hits.length > limit;
        setPage({ query, hits: hits.slice(0, limit), more: hasMore });
        setLoading(false);
        nextPage.current = hasMore ? more : null;
      };
      step();
    };
    timer = setTimeout(more, 160);
    return () => { clearTimeout(timer); nextPage.current = null; };
  }, [query, sections, bookTitle, heading]);

  const found = page?.query === query ? page : null;
  return <SheetModal visible title="搜索本书" onClose={p.onClose} nightMode={p.night} maxHeightRatio={0.93}
    subtitle={'《' + p.bookTitle + '》 · 仅在本机查找'}>
    <View style={[s.field, { backgroundColor: soft }]}>
      <SearchIcon size={17} color={muted} />
      <TextInput accessibilityLabel="搜索本书正文" autoFocus={!p.initialQuery}
        autoCapitalize="none" autoCorrect={false} maxLength={80} clearButtonMode="never"
        placeholder="输入关键词或原文中的一句话" placeholderTextColor={muted}
        returnKeyType="search" value={term} onChangeText={setTerm} onSubmitEditing={Keyboard.dismiss}
        style={[s.input, { color: ink }]} />
      {term ? <Pressable hitSlop={6} accessibilityRole="button" accessibilityLabel="清空搜索词"
        style={s.clear} onPress={() => setTerm('')}><Text style={[s.clearText, { color: green }]}>清空</Text></Pressable> : null}
    </View>
    <Text accessibilityLiveRegion="polite" style={[s.info, { color: muted }]}>
      {!query ? '点结果回到原段落，接着听或跟读。' : !found ? '正在查找…'
        : !found.hits.length ? '没有找到这段文字，试试更短的关键词。'
          : '找到 ' + found.hits.length + (found.more ? '+' : '') + ' 段 · 点选定位'}
    </Text>
    {found?.hits.map(hit =>
      <Pressable key={hit.cardId + '/' + hit.index} accessibilityRole="button"
        accessibilityLabel={'定位第 ' + hit.section + ' 节，第 ' + (hit.index + 1) + ' 段，' + hit.before + hit.matched + hit.after}
        onPress={() => { Keyboard.dismiss(); p.onLocate(hit.cardId, hit.index, found.query); }}
        style={({ pressed }) => [s.hit, { borderColor: soft }, pressed && { backgroundColor: soft }]}>
        <Text numberOfLines={1} style={[s.section, { color: green }]}>第 {hit.section} 节 · {hit.title}</Text>
        <Text style={[s.preview, { color: ink }]}>{hit.before}<Text style={s.match}>{hit.matched}</Text>{hit.after}</Text>
      </Pressable>
    )}
    {found?.more ? <Pressable disabled={loading} onPress={() => nextPage.current?.()} accessibilityRole="button"
      style={s.more}><Text style={[s.moreText, { color: green }]}>{loading ? '正在查找…' : '查看更多段落'}</Text></Pressable> : null}
  </SheetModal>;
}

const s = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', borderRadius: 17, paddingHorizontal: 13, gap: 8 },
  input: { minWidth: 0, flex: 1, minHeight: 48, paddingVertical: 10, fontSize: 15 },
  clear: { minHeight: 42, justifyContent: 'center' },
  clearText: { fontSize: 13, fontWeight: '600' },
  info: { fontSize: 13, lineHeight: 20, marginTop: 15, marginBottom: 8 },
  hit: { paddingVertical: 14, borderTopWidth: 1, gap: 7 },
  section: { fontSize: 12, lineHeight: 18, fontWeight: '700' },
  preview: { fontSize: 15, lineHeight: 23 },
  match: { color: '#7C3616', fontWeight: '700', backgroundColor: '#FFE4B5' },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  moreText: { fontSize: 14, fontWeight: '700' },
});
