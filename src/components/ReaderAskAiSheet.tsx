import { ContentReport } from './ContentReport';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { sanitizeTextForExternal } from '../application/voiceUseCases';
import { BookIcon, BookmarkIcon, CheckIcon, ChevronIcon, LockIcon, MicIcon, SparkIcon } from './Icons';
import { SheetModal, useReduceMotion, useResponsiveLayout } from './ScreenShell';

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

const options = [
  ['explain', '讲明白'], ['example', '举个例子'], ['discuss', '深入聊聊'], ['compare', '跨书对比'],
] as const;

export function ReaderAskAiSheet(p: ReaderAskAiSheetProps) {
  const [expanded, setExpanded] = useState(false);
  const [action, setAction] = useState<ReaderAskAction>('explain');
  const [question, setQuestion] = useState('');
  const [sent, setSent] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const answerOffset = useRef(0);
  const reduceMotion = useReduceMotion();
  const { width, height } = useResponsiveLayout();
  const tiny = width < 365;
  const { passage, localOnly, loading, answer, destination } = p;
  const canSend = !!destination && !localOnly;
  const dark = p.nightMode;
  const color = dark ? '#F4F4EA' : '#192D26';
  const muted = dark ? '#B3C5BF' : '#536962';
  const green = dark ? '#88E4C5' : '#12604B';
  const pale = dark ? '#233E37' : '#E6F1EA';
  const card = dark ? '#28332F' : '#FFFFFF';
  const edge = dark ? '#42564F' : '#DFE7E0';
  const red = dark ? '#FFBFA5' : '#A43927';
  const text = canSend ? sanitizeTextForExternal(passage.slice(0, 1800)) : passage;
  let host = '';
  if (destination) {
    try { host = new URL(destination.baseUrl).host; } catch { host = '所选文字服务'; }
  }
  const blocked = saving || loading;
  const submit = () => {
    if (!canSend || blocked) return;
    Keyboard.dismiss();
    const value = question.trim();
    setSent(value);
    p.onSelectAction(action, value || undefined);
  };

  useEffect(() => {
    if (!answer && !p.errorMessage) return;
    const task = requestAnimationFrame(() => scroll.current?.scrollTo({
      y: Math.max(0, answerOffset.current - 8), animated: !reduceMotion,
    }));
    return () => cancelAnimationFrame(task);
  }, [answer, p.errorMessage, reduceMotion]);

  const save = async () => {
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
  };
  const footer = <View style={s.row}>
    <Pressable accessibilityRole="button" disabled={blocked || saved}
      accessibilityLabel={saved ? '已存笔记' : note === null ? '存为读书笔记' : '取消写批注'}
      onPress={() => { setSaveError(false); setNote(note === null ? '' : null); }}
      style={({ pressed }) => [s.button, { backgroundColor: pale, flex: 0.85 }, (blocked || pressed) && s.dim]}>
      {saved ? <CheckIcon size={17} color={green}/> : <BookmarkIcon size={17} color={green}/>}
      <Text style={[s.bold, { color: green }]}>{saved ? '已存笔记' : note === null ? '存笔记' : '取消'}</Text>
    </Pressable>
    {note !== null ? (
      <Pressable accessibilityRole="button" accessibilityLabel="确认存为读书笔记" disabled={saving}
        onPress={() => void save()} style={({ pressed }) => [s.button, s.primary, (saving || pressed) && s.dim]}>
        <Text style={s.white}>{saving ? '保存中…' : '确认保存'}</Text>
      </Pressable>
    ) : (
      <Pressable accessibilityRole="button" accessibilityLabel="用选段发起语音练习"
        disabled={saving} onPress={() => p.onPracticePassage(passage)}
        style={({ pressed }) => [s.button, s.primary, pressed && s.dim]}>
        <MicIcon size={19} color="#FFF" />
        <Text style={s.white}>用这段语音聊</Text>
      </Pressable>
    )}
  </View>;

  return (
    <SheetModal visible={p.visible} onClose={p.onClose} title={note === null ? '问这一段' : '记下这一段'}
      maxHeightRatio={height < 710 ? .95 : .88} scrollRef={scroll} footer={footer} nightMode={dark}>
      <View style={s.stack}>
        <View style={[s.box, { backgroundColor: pale }]}>
          <View style={s.row}>
            <BookIcon size={16} color={green} />
            <Text numberOfLines={2} style={[s.meta, s.flex, { color: green, fontWeight: '700' }]}>
              《{p.bookTitle}》 · {p.chapterTitle}
            </Text>
          </View>
          <Text selectable style={[s.quote, { color }]} numberOfLines={expanded ? undefined : tiny ? 3 : 4}>
            {note === null ? text : passage.slice(0, 4000)}
          </Text>
          {passage.length > (tiny ? 36 : 60) && (
            <Pressable hitSlop={6} accessibilityRole="button" accessibilityState={{ expanded }}
              onPress={() => setExpanded(v => !v)}>
              <Text style={[s.meta, { color: green, fontWeight: '700' }]}>
                {expanded ? '收起选段' : '展开查看'} · {note !== null ? Math.min(4000, passage.length) : text.length} 字
              </Text>
            </Pressable>
          )}
        </View>

        {note !== null ? <>
          <TextInput multiline autoFocus accessibilityLabel="读书笔记批注内容" maxLength={4000}
            style={[s.field, s.note, { color, borderColor: edge, backgroundColor: card }]}
            placeholderTextColor={muted} placeholder="写下想到的话，也可以只收藏原句"
            value={note} editable={!saving} onChangeText={setNote} />
          {answer && <Pressable accessibilityRole="button" onPress={() => setNote(answer.slice(0, 4000))}>
            <Text style={[s.bold, { color: green }]}>把刚才的回答填入笔记</Text>
          </Pressable>}
          <Text style={[s.meta, { color: muted }]}>保存在本机的「书架 → 笔记」。{passage.length > 4000 ? '收录选段前 4000 字。' : ''}</Text>
          {saveError && <Text accessibilityRole="alert" style={[s.meta, { color: red }]}>保存失败，内容已保留。请重试。</Text>}
        </> : !canSend ? (
          <View style={[s.box, { backgroundColor: card }]}>
            <View style={s.row}>
              {localOnly ? <LockIcon size={17} color={green} /> : <SparkIcon size={18} color={green} />}
              <Text style={[s.bold, { color }]}>{localOnly ? '这一节仅限本机' : '还没有连接文字 AI'}</Text>
            </View>
            <Text style={[s.copy, { color: muted }]}>{localOnly ?
              '可以直接存笔记。想问 AI 或语音讨论，先允许这一节在线使用。' :
              '连接后可以请 AI 解释这段话、举例或对比其他精读观点。语音使用独立的连接。'}</Text>
            <Pressable onPress={localOnly ? p.onPermission : p.onSetup}
              accessibilityRole="button" style={({pressed}) => [s.button, { backgroundColor: pale }, pressed && s.dim]}>
              <Text style={[s.bold, { color: green }]}>{localOnly ? '设置本节权限' : '连接文字 AI'}</Text>
              <ChevronIcon size={16} color={green} />
            </Pressable>
          </View>
        ) : <>
          <View style={s.options}>
            {options.map(([key, label]) => (
              <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: key === action }}
                onPress={() => setAction(key)} disabled={blocked}
                style={({ pressed }) => [s.chip, { flexBasis: tiny ? '43%' : '20%',
                  backgroundColor: key === action ? '#13664F' : card,
                  borderColor: key === action ? '#13664F' : edge }, pressed && s.dim]}>
                <Text style={[s.option, { color: key === action ? '#FFF' : color }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput value={question} onChangeText={setQuestion} maxLength={400}
            accessibilityLabel="输入自定义问题" multiline editable={!loading}
            placeholderTextColor={muted} placeholder="也可以直接问，例如开会时怎么说？"
            style={[s.field, { color, backgroundColor: card, borderColor: edge }]} />
          <View style={[s.box, { backgroundColor: card }]}>
            <Text style={[s.meta, { color: muted }]}>
              {action === 'compare' ? '发送选段、问题和最多 3 条内置精读观点。' : '只发送选段和问题。'}
              {passage.length > 1800 ? '仅取前 1800 字。' : ''}不会带上个人笔记。
            </Text>
            <Text style={[s.meta, { color }]}>{host} · {destination?.model}</Text>
            <Pressable accessibilityRole="button" onPress={submit} disabled={blocked}
              style={({ pressed }) => [s.button, { backgroundColor: pale }, (blocked || pressed) && s.dim]}>
              {loading ? <ActivityIndicator size="small" color={green} /> : <SparkIcon size={16} color={green} />}
              <Text style={[s.bold, { color: green }]}>
                {loading ? '正在回答…' : p.errorMessage ? '重新提问' : '发送给文字 AI'}
              </Text>
            </Pressable>
          </View>

          <View onLayout={e => { answerOffset.current = e.nativeEvent.layout.y; }}>
            {p.errorMessage && <Text style={[s.copy, { color: red }]} accessibilityRole="alert">{p.errorMessage}</Text>}
            {p.usedOnlineModel && answer ? (
              <View style={[s.box, { backgroundColor: card }]}>
                <Text style={[s.bold, { color: green }]}>
                  {options.find(([id]) => id === p.activeAction)?.[1]} · AI 回答
                </Text>
                {!!sent && <Text style={[s.copy, { color: muted }]}>{sent}</Text>}
                <Text selectable accessibilityLiveRegion="polite" style={[s.quote, { color }]}>{answer}</Text>
                <ContentReport area="book" tint={muted}/>
              </View>
            ) : null}
          </View>
          {p.crossBookMatches.map(m => (
            <Pressable key={m.cardId} disabled={!m.bookId} accessibilityRole="button"
              accessibilityLabel={`打开《${m.bookTitle}》对比阅读`}
              onPress={() => m.bookId && p.onOpenCrossBook(m.bookId, m.cardId)}
              style={({ pressed }) => [s.box, { backgroundColor: card }, pressed && s.dim]}>
              <View style={s.row}>
                <Text style={[s.meta, s.flex, { color: green }]}>《{m.bookTitle}》 · {m.chapterTitle}</Text>
                <ChevronIcon color={green} size={15} />
              </View>
              <Text style={[s.bold, { color }]}>{m.title}</Text>
              <Text style={[s.copy, { color: muted }]} numberOfLines={3}>{m.excerpt}</Text>
            </Pressable>
          ))}
        </>}
      </View>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12 },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  box: { padding: 14, gap: 8, borderRadius: 18 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    gap: 6, minHeight: 46, paddingHorizontal: 8, paddingVertical: 9, borderRadius: 24 },
  primary: { backgroundColor: '#13664F', flex: 1.2 },
  bold: { fontWeight: '700', fontSize: 14, lineHeight: 21 },
  white: { color: '#FFF', fontWeight: '700', fontSize: 14, lineHeight: 21 },
  quote: { fontSize: 16, lineHeight: 27 },
  meta: { fontSize: 12, lineHeight: 19 },
  copy: { fontSize: 14, lineHeight: 22 },
  dim: { opacity: .54 },
  options: { gap: 6, flexDirection: 'row', flexWrap: 'wrap' },
  chip: { flexGrow: 1, paddingHorizontal: 4, paddingVertical: 8, minHeight: 42, borderRadius: 22,
    justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  option: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
  field: { fontSize: 14, lineHeight: 22, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14,
    paddingVertical: 12, minHeight: 54, maxHeight: 125, textAlignVertical: 'top' },
  note: { minHeight: 118, maxHeight: 206 },
});
