import { useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EnhancedBookShelfItem } from '../domain/libraryEngine';
import { type CoverFrame, CoverPickError, pickPersonalCover } from '../platform/personalCover';
import { useAppStore } from '../state/useAppStore';
import { BookCover } from './BookCover';
import { RefreshIcon, PlusIcon } from './Icons';
import { PrimaryButton, SecondaryButton } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

type Props = { book: EnhancedBookShelfItem; onClose: () => void };

export function ShelfCoverEditor({ book, onClose }: Props) {
  const { palette, isDark } = useAppTheme();
  const existing = useAppStore(state => state.personalCoversByBookId[book.id] ?? null);
  const setCover = useAppStore(state => state.setPersonalCover);
  const toast = useAppStore(state => state.showToast);
  const [draft, setDraft] = useState(existing);
  const [frames, setFrames] = useState<CoverFrame[]>([]);
  const [busy, setBusy] = useState<'picking' | 'saving' | null>(null);
  const [error, setError] = useState('');
  const working = useRef(false);
  const original = existing ? book.sourceCoverUri : book.coverUri;
  const changed = draft !== existing;
  const primaryBg = isDark ? '#18755A' : palette.pine;
  const errorColor = isDark ? '#FF9A85' : '#A94225';
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
      } as object)
    : null;

  const select = async () => {
    if (working.current) return;
    working.current = true;
    setBusy('picking');
    setError('');
    try {
      const thumbnails = await pickPersonalCover();
      if (thumbnails?.length) {
        setFrames(thumbnails);
        setDraft((thumbnails.find(f => f.label === '居中') ?? thumbnails[0]!).uri);
      }
    } catch (e) {
      setError(e instanceof CoverPickError ? e.message : '图片未能打开，请换一张本机图片。');
    } finally {
      setBusy(null);
      working.current = false;
    }
  };
  const save = async () => {
    if (working.current || !changed) return;
    working.current = true;
    setBusy('saving');
    setError('');
    try {
      await setCover(book.id, draft);
      toast(draft ? '已更新书架封面' : '已恢复原封面', 'success');
      onClose();
    } catch {
      setError('封面未能保存，原来的封面没有变。请检查存储空间再试。');
    } finally {
      setBusy(null);
      working.current = false;
    }
  };
  return (
    <View style={s.wrap}>
      <View style={[
        s.preview,
        {
          backgroundColor: palette.surfaceSubtle,
          borderColor: palette.hairline,
        },
        glassShadow,
      ]}>
        <View style={s.jacket}>
          <BookCover size="lg" fluid title={book.title} author={book.author} source={book.source}
            categoryLabel={book.categoryLabel} showBadge={false} coverColor={book.coverColor}
            coverAccent={book.coverAccent} coverUri={draft ?? original} />
        </View>
        <Text style={[s.status, { color: isDark ? palette.warm : '#78533A' }]} accessibilityLiveRegion="polite">
          {changed ? (draft ? '新封面预览' : '原封面预览') : (existing ? '当前自选封面' : '当前封面')}
        </Text>
      </View>
      {frames.length > 1 && (
        <View style={s.options}>
          {frames.map(frame => {
            const active = frame.uri === draft;
            return (
              <Pressable key={frame.label} accessibilityRole="radio" disabled={!!busy}
                accessibilityLabel={'取景' + frame.label} accessibilityState={{ checked: active }}
                onPress={() => setDraft(frame.uri)}
                style={[
                  s.button,
                  {
                    backgroundColor: active ? primaryBg : palette.surfaceSubtle,
                    borderColor: active ? palette.pineBorder : palette.hairline,
                  },
                ]}>
                <Text style={[s.label, { color: active ? '#FFFFFF' : palette.ink }]}>{frame.label}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <View style={s.options}>
        <Pressable accessibilityRole="button" accessibilityLabel="从本机选择封面图片"
          disabled={!!busy} onPress={select}
          style={({ pressed }) => [
            s.button,
            { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder },
            pressed && s.pressed,
          ]}>
          {busy === 'picking' ? <ActivityIndicator color={palette.pine} /> : <PlusIcon size={17} color={palette.pine} />}
          <Text style={[s.label, { color: palette.pine }]}>{busy === 'picking' ? '正在处理' : draft ? '换一张图' : '从本机选图'}</Text>
        </Pressable>
        {!!draft && (
          <Pressable accessibilityRole="button" accessibilityLabel="恢复原封面"
            style={({ pressed }) => [
              s.button,
              { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline },
              pressed && s.pressed,
            ]}
            disabled={!!busy}
            onPress={() => { setDraft(null); setFrames([]); setError(''); }}>
            <RefreshIcon size={15} color={palette.pine} />
            <Text style={[s.label, { color: palette.ink }]}>恢复原封面</Text>
          </Pressable>
        )}
      </View>
      <Text style={[s.hint, { color: palette.muted }]}>
        JPG、PNG 或 WebP，最大 15 MB。裁切后仅保留本机缩略图，备份会包含它。原书文件不变。
      </Text>
      {!!error && <Text style={[s.error, { color: errorColor }]} accessibilityRole="alert">{error}</Text>}
      <View style={s.options}>
        <SecondaryButton
          label="取消"
          fullWidth={false}
          style={[
            s.cancel,
            isDark && { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairlineStrong },
          ]}
          textStyle={isDark ? { color: palette.ink } : undefined}
          disabled={busy === 'saving'}
          onPress={onClose}
        />
        <PrimaryButton
          label="保存封面"
          fullWidth={false}
          style={[s.save, { backgroundColor: primaryBg }]}
          loading={busy === 'saving'}
          onPress={save}
          disabled={!changed || !!busy}
        />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 16 },
  preview: { alignItems: 'center', paddingVertical: 20, gap: 14, borderRadius: 22, borderWidth: 1 },
  jacket: { width: 128, shadowColor: '#000000', shadowOpacity: 0.24, shadowRadius: 10, shadowOffset: { width: 1, height: 6 } },
  status: { fontSize: 13, fontWeight: '600' },
  options: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  button: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 10,
    minHeight: 46,
    borderRadius: 16,
    borderWidth: 1,
  },
  label: { fontSize: 14, flexShrink: 1, fontWeight: '600' },
  hint: { fontSize: 13, lineHeight: 20 },
  error: { lineHeight: 20, fontSize: 14, fontWeight: '500' },
  cancel: { flex: 1 },
  save: { flex: 1.45 },
  pressed: { opacity: 0.72 },
});
