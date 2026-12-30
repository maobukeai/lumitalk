import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { chapterDisposition, searchImportChapters, type ImportChapter } from '../../application/importDirectory';
import type { PreviewDocumentCard } from '../../application/knowledgeUseCases';
import { isComicManifestText, readingPracticeText } from '../../domain/readingText';
import { useAppTheme } from '../useAppTheme';

const PAGE_SIZE = 8;

interface Props {
  chapters: readonly ImportChapter[];
  retained: ReadonlySet<PreviewDocumentCard>;
  skipDuplicates: boolean;
  onPageChange: () => void;
}

function PageButton({ label, onPress, disabled }: {
  label: string; onPress: () => void; disabled: boolean;
}) {
  const { palette } = useAppTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
      onPress={onPress} style={styles.action}>
      <Text style={[styles.button, {color: disabled ? palette.subtle : palette.pine}]}>{label}</Text>
    </Pressable>
  );
}

function ChapterText({ chapter, retained, skipDuplicates }: Pick<Props, 'retained' | 'skipDuplicates'> & {
  chapter: ImportChapter;
}) {
  const { palette } = useAppTheme();
  const [index, setIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const card = chapter.cards[index]!;
  const text = isComicManifestText(card.rawSourceText) ? card.summary : readingPracticeText(card.rawSourceText);
  const reason = card.isDuplicate ? '书架中已有' : !retained.has(card) ? '本次导入内重复' : '';
  const select = (next: number) => { setExpanded(false); setIndex(next); };
  return (
    <View style={[styles.detail, {borderTopColor:palette.hairline}]}>
      {chapter.cards.length > 1 && (
        <View style={styles.row}>
          <PageButton label="上一节" disabled={!index} onPress={() => select(index - 1)} />
          <Text style={[styles.counter, {color: palette.muted}]}>{index + 1} / {chapter.cards.length} 节</Text>
          <PageButton label="下一节" disabled={index + 1 === chapter.cards.length} onPress={() => select(index + 1)} />
        </View>
      )}
      <Text style={[styles.status, {color:palette.pine}]} accessibilityLiveRegion="polite">
        {reason ? reason + (skipDuplicates ? ' · 将跳过' : ' · 仍保留') : '将保留'}
      </Text>
      <Text selectable testID="import-section-text" style={[styles.body,{color:palette.ink}]}>
        {expanded || text.length <= 200 ? text : text.slice(0,200).replace(/[\ud800-\udbff]$/, '') + '…'}
      </Text>
      {text.length > 200 && (
        <Pressable accessibilityRole="button" aria-expanded={expanded} accessibilityState={{ expanded }}
          onPress={() => setExpanded(value => !value)} style={styles.action}>
          <Text style={[styles.button, {color:palette.pine}]}>{expanded ? '收起本节' : '展开本节'}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** 与导入表单共用同一个弹层和滚动容器。始终只渲染一页和一个展开的小节。 */
export function ImportDirectory({ chapters, retained, skipDuplicates, onPageChange }: Props) {
  const { palette } = useAppTheme();
  const [query, setQuery] = useState('');
  const [duplicates, setDuplicates] = useState(false);
  const [page, setPage] = useState(0);
  const [opened, setOpened] = useState<string | null>(null);
  const duplicateCount = useMemo(() => chapters.reduce((sum, chapter) =>
    sum + Number(chapter.duplicates > 0), 0), [chapters]);
  const filtered = useMemo(() => searchImportChapters(chapters, query, duplicates), [chapters, query, duplicates]);
  const last = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const reset = () => { setPage(0); setOpened(null); };
  const changePage = (next: number) => {
    setPage(next);
    setOpened(null);
    onPageChange();
  };
  const pages = last > 0 && (
    <View style={[styles.row, {backgroundColor:palette.surfaceSubtle, borderRadius:12}]}>
      <PageButton label="首页" disabled={!page} onPress={() => changePage(0)} />
      <PageButton label="上页" disabled={!page} onPress={() => changePage(page - 1)} />
      <Text style={[styles.counter,{color:palette.ink}]} accessibilityLiveRegion="polite">
        {page + 1} / {last + 1}
      </Text>
      <PageButton label="下页" disabled={page === last} onPress={() => changePage(page + 1)} />
      <PageButton label="末页" disabled={page === last} onPress={() => changePage(last)} />
    </View>
  );
  return (
    <View style={styles.stack}>
      <View style={[styles.search,{borderColor:palette.hairlineStrong, backgroundColor:palette.surface}]}>
        <TextInput accessibilityLabel="搜索预览目录" placeholder="搜索章名或输入目录序号"
          value={query} maxLength={120} placeholderTextColor={palette.subtle} autoCorrect={false}
          returnKeyType="search" onChangeText={value => {setQuery(value); reset();}}
          style={[styles.input, {color:palette.ink}]} />
        {!!query && <PageButton label="清空" disabled={false} onPress={() => {setQuery(''); reset();}} />}
      </View>
      <View style={styles.row}>
        <Text style={[styles.count, {color:palette.muted}]} accessibilityLiveRegion="polite">
          {filtered.length} / {chapters.length} 章
        </Text>
        {duplicateCount > 0 && (
          <Pressable accessibilityRole="checkbox" accessibilityLabel="只看含重复内容的章节" aria-checked={duplicates}
            accessibilityState={{checked:duplicates}} onPress={() => {setDuplicates(!duplicates); reset();}}
            style={[styles.filter,{backgroundColor:duplicates ? palette.pineSoft : palette.surfaceSubtle}]}>
            <Text style={[styles.button, {color: duplicates ? palette.pine : palette.muted}]}>
              {duplicates ? '✓ ' : ''}含重复 · {duplicateCount} 章
            </Text>
          </Pressable>
        )}
      </View>
      {pages}
      {filtered.length === 0 && (
        <Text style={[styles.empty,{color:palette.muted}]}>
          {duplicates ? '没有匹配的重复内容，可取消筛选。' : '没有找到章节，试试其他章名或目录序号。'}
        </Text>
      )}
      {filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(chapter => {
        const selected = chapter.key === opened;
        const status = chapterDisposition(chapter, skipDuplicates);
        return (
          <View key={chapter.key} testID="import-preview-chapter"
            style={[styles.card,{backgroundColor:palette.surface, borderColor:selected ? palette.pine : palette.hairline}]}>
            <Pressable accessibilityRole="button" aria-expanded={selected} accessibilityState={{expanded:selected}}
              accessibilityLabel={`目录第 ${chapter.chapterIndex} 项，${chapter.chapterTitle}，${status}`}
              onPress={() => setOpened(selected ? null : chapter.key)} style={styles.head}>
              <Text style={[styles.index,{color:palette.pine}]}>{String(chapter.chapterIndex).padStart(2, '0')}</Text>
              <View style={styles.titleGroup}>
                <Text style={[styles.name,{color:palette.ink}]} numberOfLines={selected ? undefined : 2}>{chapter.chapterTitle}</Text>
                <Text style={[styles.meta,{color:palette.muted}]}>{status}</Text>
              </View>
              <Text style={[styles.button,{color:palette.pine}]}>{selected ? '收起' : '查看'}</Text>
            </Pressable>
            {selected && <ChapterText chapter={chapter} retained={retained} skipDuplicates={skipDuplicates} />}
          </View>
        );
      })}
      {pages}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {gap:8},
  row: {flexDirection:'row', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap'},
  action: {minHeight:42, minWidth:44, paddingHorizontal:6, alignItems:'center', justifyContent:'center'},
  button: {fontSize:13, fontWeight:'600'},
  count: {fontSize:12.5, paddingVertical:6},
  counter: {fontSize:12.5, flexGrow:1, textAlign:'center', fontVariant:['tabular-nums']},
  filter: {minHeight:40, paddingHorizontal:12, borderRadius:20, justifyContent:'center'},
  search: {flexDirection:'row', paddingHorizontal:12, alignItems:'center', borderRadius:14, borderWidth:1},
  input: {flex:1, minWidth:0, fontSize:14, minHeight:46},
  empty: {fontSize:14, lineHeight:22, paddingVertical:22, textAlign:'center'},
  card: {borderWidth:1, borderRadius:14, paddingHorizontal:12},
  head: {flexDirection:'row', alignItems:'center', gap:10, paddingVertical:10},
  index: {fontSize:12, fontWeight:'700', fontVariant:['tabular-nums']},
  titleGroup: {flex:1, minWidth:0, gap:3},
  name: {fontSize:14, lineHeight:21, fontWeight:'600'},
  meta: {fontSize:12, lineHeight:17},
  detail: {borderTopWidth:StyleSheet.hairlineWidth, paddingBottom:10},
  status: {fontSize:12, lineHeight:19, marginVertical:6, fontWeight:'600'},
  body: {fontSize:14.5, lineHeight:24},
});
