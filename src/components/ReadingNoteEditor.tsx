import { useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAppStore, type ReadingNoteItem } from '../state/useAppStore';
import { SheetModal } from './ScreenShell';

type Props = { item: ReadingNoteItem; night?: boolean; onClose(): void };

export function ReadingNoteEditor({ item, night, onClose }: Props) {
  const [draft, setDraft] = useState(item.note);
  const [confirm, setConfirm] = useState<'delete' | 'discard' | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const working = useRef(false);
  const dirty = draft.trim() !== item.note;
  const canSave = dirty && draft.trim().length > 0 && draft.length <= 4000;
  const ink = night ? '#F4EEDF' : '#182E28';
  const muted = night ? '#BBC6C0' : '#596C65';
  const green = night ? '#99E8C4' : '#195C4B';
  const soft = night ? '#243E35' : '#EDF4EF';
  const red = night ? '#FFA78E' : '#AE3A24';
  const review = (kind: 'delete' | 'discard' | null) => {
    Keyboard.dismiss();
    setFailure('');
    setConfirm(kind);
  };
  const close = () => {
    if (working.current) return;
    if (confirm) return review(null);
    if (dirty) return review('discard');
    onClose();
  };
  const commit = async () => {
    if (working.current) return;
    if (confirm === 'discard') return onClose();
    if (!confirm && !canSave) return;
    working.current = true;
    setBusy(true);
    setFailure('');
    Keyboard.dismiss();
    try {
      const state = useAppStore.getState();
      if (confirm === 'delete') await state.deleteReadingNote(item.id, item.note);
      else await state.editReadingNote(item.id, draft, item.note);
      onClose();
      state.showToast(confirm ? '笔记已删除' : '笔记已更新', 'success');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : '未能写入本机，原笔记已保留。');
    } finally {
      working.current = false;
      setBusy(false);
    }
  };
  return <SheetModal visible onClose={close} nightMode={night}
    title={confirm === 'delete' ? '删除这条笔记？' : confirm ? '放弃这次修改？' : '编辑读书笔记'}
    maxHeightRatio={0.92} footer={<View style={s.footer}>
      {failure ? <Text accessibilityRole="alert" style={[s.explain, { color: red }]}>{failure}</Text> : null}
      <View style={s.buttons}>
        <Pressable accessibilityRole="button" disabled={busy} onPress={() => review(confirm ? null : 'delete')}
          style={({ pressed }) => [s.secondary, pressed && s.pressed]}>
          <Text style={[s.label, { color: confirm ? green : red }]}>{confirm ? '继续编辑' : '删除笔记'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={busy || (!confirm && !canSave)}
          onPress={() => void commit()}
          style={({ pressed }) => [s.primary, confirm && s.danger,
            (busy || (!confirm && !canSave)) && s.disabled, pressed && s.pressed]}>
          <Text style={[s.label, { color: '#FFFFFF' }]}>{busy ? '处理中…' : confirm === 'delete'
            ? '确认删除' : confirm ? '放弃修改' : '保存修改'}</Text>
        </Pressable>
      </View>
    </View>}>
    <View style={s.body}>
      <Text style={[s.explain, { color: green }]} numberOfLines={2}>{'《' + item.bookTitle + '》' + item.chapterTitle}</Text>
      {confirm ? <>
        <View style={[s.quoteBox, { backgroundColor: soft }]}>
          <Text style={[s.quote, { color: ink }]} numberOfLines={4}>
            {confirm === 'delete' ? item.note : draft || item.note}
          </Text>
        </View>
        <Text style={[s.explain, { color: muted }]}>{confirm === 'delete'
          ? '会移除这条笔记和它的摘录。书中原文与书签都会保留。' : '当前修改不会保存，原笔记会保留。'}</Text>
      </> : <>
        {item.passage ? <View style={[s.quoteBox, { backgroundColor: soft }]}>
          <Text selectable numberOfLines={expanded ? undefined : 3}
            style={[s.quote, { color: muted }]}>{item.passage}</Text>
          {item.passage.length > 42 || item.passage.includes('\n') ?
            <Pressable accessibilityRole="button" hitSlop={5} accessibilityState={{ expanded }}
              style={s.toggle} onPress={() => { Keyboard.dismiss(); setExpanded(!expanded); }}>
              <Text style={[s.toggleText, { color: green }]}>{expanded ? '收起摘录' : '展开摘录'}</Text>
            </Pressable> : null}
        </View> : null}
        <TextInput value={draft} editable={!busy} multiline maxLength={4000} textAlignVertical="top"
          style={[s.input, { color: ink, borderColor: night ? '#50665D' : '#B8CFC4' }]}
          onChangeText={value => { setDraft(value); setFailure(''); }} selectionColor={green}
          accessibilityLabel="修改笔记内容" placeholder="写下你的想法" placeholderTextColor={muted}/>
        <Text style={[s.count, { color: muted }]}>{draft.length} / 4000</Text>
      </>}
    </View>
  </SheetModal>;
}

const s = StyleSheet.create({
  body: { gap: 12 },
  quoteBox: { borderRadius: 14, padding: 13 },
  quote: { fontSize: 14, lineHeight: 22 },
  toggle: { minHeight: 30, justifyContent: 'flex-end', alignSelf: 'flex-start' },
  toggleText: { fontSize: 13, fontWeight: '600' },
  explain: { fontSize: 13, lineHeight: 20 },
  input: { minHeight: 114, maxHeight: 212, fontSize: 16, lineHeight: 24, padding: 13,
    borderWidth: 1, borderRadius: 15 },
  count: { fontSize: 12, textAlign: 'right' },
  footer: { gap: 10 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  secondary: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 8 },
  primary: { flex: 1, borderRadius: 24, minHeight: 47, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#106451', paddingHorizontal: 8 },
  danger: { backgroundColor: '#AD3D28' },
  label: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.65 },
});
