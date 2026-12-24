import { useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useAppStore, type ReadingNoteItem } from '../state/useAppStore';
import { getAppPalette, resolveTouchHitSlop } from '../theme/tokens';
import { SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

type Props = { item: ReadingNoteItem; night?: boolean; onClose(): void };

export function ReadingNoteEditor({ item, night, onClose }: Props) {
  const { isDark: globalDark } = useAppTheme();
  const effectiveDark = night ?? globalDark;
  const palette = getAppPalette(effectiveDark ? 'obsidian' : 'dawn');

  const [draft, setDraft] = useState(item.note);
  const [confirm, setConfirm] = useState<'delete' | 'discard' | null>(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const working = useRef(false);
  const dirty = draft.trim() !== item.note;
  const canSave = dirty && draft.trim().length > 0 && draft.length <= 4000;
  const red = effectiveDark ? '#FF9A85' : '#AE3A24';
  const primaryBg = effectiveDark ? '#18755A' : palette.pine;
  const dangerBg = effectiveDark ? '#C24234' : '#AD3D28';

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
  return (
    <SheetModal
      visible
      onClose={close}
      nightMode={effectiveDark}
      title={confirm === 'delete' ? '删除这条笔记？' : confirm ? '放弃这次修改？' : '编辑读书笔记'}
      maxHeightRatio={0.92}
      footer={
        <View style={s.footer}>
          {failure ? <Text accessibilityRole="alert" style={[s.explain, { color: red }]}>{failure}</Text> : null}
          <View style={s.buttons}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => review(confirm ? null : 'delete')}
              style={({ pressed }) => [
                s.secondary,
                {
                  backgroundColor: confirm
                    ? palette.pineSoft
                    : (effectiveDark ? 'rgba(255, 118, 92, 0.14)' : 'rgba(174, 58, 36, 0.08)'),
                  borderColor: confirm
                    ? palette.pineBorder
                    : (effectiveDark ? 'rgba(255, 138, 112, 0.30)' : 'rgba(174, 58, 36, 0.22)'),
                },
                pressed && s.pressed,
              ]}
            >
              <Text style={[s.label, { color: confirm ? palette.pine : red }]}>{confirm ? '继续编辑' : '删除笔记'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy || (!confirm && !canSave)}
              onPress={() => void commit()}
              style={({ pressed }) => [
                s.primary,
                {
                  backgroundColor: confirm ? dangerBg : primaryBg,
                  borderColor: effectiveDark
                    ? (confirm ? 'rgba(255, 154, 133, 0.36)' : palette.pineBorder)
                    : 'transparent',
                  borderWidth: effectiveDark ? 1 : 0,
                },
                (busy || (!confirm && !canSave)) && s.disabled,
                pressed && s.pressed,
              ]}
            >
              <Text style={[s.label, { color: '#FFFFFF' }]}>
                {busy ? '处理中…' : confirm === 'delete' ? '确认删除' : confirm ? '放弃修改' : '保存修改'}
              </Text>
            </Pressable>
          </View>
        </View>
      }
    >
      <View style={s.body}>
        <Text style={[s.explain, { color: palette.pine, fontWeight: '600' }]} numberOfLines={2}>
          {'《' + item.bookTitle + '》' + item.chapterTitle}
        </Text>
        {confirm ? (
          <>
            <View style={[s.quoteBox, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}>
              <Text style={[s.quote, { color: palette.ink }]} numberOfLines={4}>
                {confirm === 'delete' ? item.note : draft || item.note}
              </Text>
            </View>
            <Text style={[s.explain, { color: palette.muted }]}>
              {confirm === 'delete'
                ? '会移除这条笔记和它的摘录。书中原文与书签都会保留。'
                : '当前修改不会保存，原笔记会保留。'}
            </Text>
          </>
        ) : (
          <>
            {item.passage ? (
              <View style={[s.quoteBox, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}>
                <Text selectable numberOfLines={expanded ? undefined : 3} style={[s.quote, { color: palette.muted }]}>
                  {item.passage}
                </Text>
                {item.passage.length > 42 || item.passage.includes('\n') ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={resolveTouchHitSlop(32)}
                    accessibilityState={{ expanded }}
                    style={s.toggle}
                    onPress={() => { Keyboard.dismiss(); setExpanded(!expanded); }}
                  >
                    <Text style={[s.toggleText, { color: palette.pine }]}>{expanded ? '收起摘录' : '展开摘录'}</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            <TextInput
              value={draft}
              editable={!busy}
              multiline
              maxLength={4000}
              textAlignVertical="top"
              style={[
                s.input,
                {
                  color: palette.ink,
                  borderColor: palette.hairlineStrong,
                  backgroundColor: effectiveDark ? 'rgba(14, 18, 26, 0.84)' : palette.surface,
                },
                Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null,
              ]}
              onChangeText={value => { setDraft(value); setFailure(''); }}
              selectionColor={palette.pine}
              accessibilityLabel="修改笔记内容"
              placeholder="写下你的想法"
              placeholderTextColor={palette.subtle}
            />
            <Text style={[s.count, { color: palette.subtle }]}>{draft.length} / 4000</Text>
          </>
        )}
      </View>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  body: { gap: 12 },
  quoteBox: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 6 },
  quote: { fontSize: 14, lineHeight: 22 },
  toggle: { minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' },
  toggleText: { fontSize: 13, fontWeight: '700' },
  explain: { fontSize: 13, lineHeight: 20 },
  input: {
    minHeight: 120,
    maxHeight: 220,
    fontSize: 16,
    lineHeight: 24,
    padding: 14,
    borderWidth: 1,
    borderRadius: 16,
  },
  count: { fontSize: 12, textAlign: 'right', fontVariant: ['tabular-nums'] },
  footer: { gap: 12 },
  buttons: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  secondary: {
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderRadius: 24,
    borderWidth: 1,
  },
  primary: {
    flex: 1,
    borderRadius: 24,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  label: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  disabled: { opacity: 0.48 },
  pressed: { opacity: 0.72 },
});
