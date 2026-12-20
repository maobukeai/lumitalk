import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { EnhancedBookShelfItem } from '../domain/libraryEngine';
import { type CoverFrame, CoverPickError, pickPersonalCover } from '../platform/personalCover';
import { useAppStore } from '../state/useAppStore';
import { BookCover } from './BookCover';
import { RefreshIcon, PlusIcon } from './Icons';
import { PrimaryButton, SecondaryButton } from './ScreenShell';

type Props = { book: EnhancedBookShelfItem; onClose: () => void };

export function ShelfCoverEditor({ book, onClose }: Props) {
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
  return <View style={s.wrap}>
    <View style={s.preview}>
      <View style={s.jacket}>
        <BookCover size="lg" fluid title={book.title} author={book.author} source={book.source}
          categoryLabel={book.categoryLabel} showBadge={false} coverColor={book.coverColor}
          coverAccent={book.coverAccent} coverUri={draft ?? original}/>
      </View>
      <Text style={s.status} accessibilityLiveRegion="polite">
        {changed ? draft ? '新封面预览' : '原封面预览' : existing ? '当前自选封面' : '当前封面'}
      </Text>
    </View>
    {frames.length > 1 && <View style={s.options}>
      {frames.map(frame => (
        <Pressable key={frame.label} accessibilityRole="radio" disabled={!!busy}
          accessibilityLabel={'取景' + frame.label} accessibilityState={{checked: frame.uri === draft}}
          onPress={() => setDraft(frame.uri)}
          style={[s.button, s.undo, frame.uri === draft && s.selected]}>
          <Text style={[s.label, frame.uri === draft && s.selectedText]}>{frame.label}</Text>
        </Pressable>
      ))}
    </View>}
    <View style={s.options}>
      <Pressable accessibilityRole="button" accessibilityLabel="从本机选择封面图片"
        disabled={!!busy} onPress={select} style={({pressed}) => [s.button, pressed && s.pressed]}>
        {busy === 'picking' ? <ActivityIndicator color="#16614D"/> : <PlusIcon size={17} color="#16614D"/>}
        <Text style={s.label}>{busy === 'picking' ? '正在处理' : draft ? '换一张图' : '从本机选图'}</Text>
      </Pressable>
      {!!draft && <Pressable accessibilityRole="button" accessibilityLabel="恢复原封面"
        style={({pressed}) => [s.button, s.undo, pressed && s.pressed]} disabled={!!busy}
        onPress={() => { setDraft(null); setFrames([]); setError(''); }}>
        <RefreshIcon size={15} color="#16614D"/><Text style={s.label}>恢复原封面</Text>
      </Pressable>}
    </View>
    <Text style={s.hint}>JPG、PNG 或 WebP，最大 15 MB。裁切后仅保留本机缩略图，备份会包含它。原书文件不变。</Text>
    {!!error && <Text style={s.error} accessibilityRole="alert">{error}</Text>}
    <View style={s.options}>
      <SecondaryButton label="取消" fullWidth={false} style={s.cancel} disabled={busy === 'saving'} onPress={onClose}/>
      <PrimaryButton label="保存封面" fullWidth={false} style={s.save} loading={busy === 'saving'}
        onPress={save} disabled={!changed || !!busy}/>
    </View>
  </View>;
}

const s = StyleSheet.create({
  wrap:{ gap:14 },
  preview:{ alignItems:'center', paddingVertical:18, gap:14, borderRadius:22, backgroundColor:'#F3EEDF' },
  jacket:{ width:128, shadowColor:'#493929', shadowOpacity:0.22, shadowRadius:9, shadowOffset:{width:1,height:6} },
  status:{ fontSize:13, fontWeight:'600', color:'#78533A' },
  options:{ flexDirection:'row', gap:10, alignItems:'center' },
  button:{ flex:1, flexDirection:'row', gap:5, justifyContent:'center', alignItems:'center', paddingHorizontal:5,
    paddingVertical:10, minHeight:46, backgroundColor:'#DCF1E7', borderRadius:17 },
  selected:{ backgroundColor:'#16614D' },
  selectedText:{ color:'#FFF' },
  undo:{ backgroundColor:'#ECEFE9' },
  label:{ fontSize:14, flexShrink:1, color:'#155D4A', fontWeight:'600' },
  hint:{ color:'#56665E', fontSize:13, lineHeight:21 },
  error:{ color:'#A94225', lineHeight:20, fontSize:14 },
  cancel:{ flex:1 },
  save:{ flex:1.45, backgroundColor:'#14614D' },
  pressed:{ opacity:.7 },
});
