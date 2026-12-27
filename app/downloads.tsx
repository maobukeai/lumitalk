import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { useRouter, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { BackIcon, BookIcon, CheckIcon, ChevronIcon, DownloadIcon, RefreshIcon } from '../src/components/Icons';
import { SheetModal, useResponsiveLayout } from '../src/components/ScreenShell';
import { useAppTheme } from '../src/components/useAppTheme';
import { useDownloads } from '../src/components/downloads/useDownloads';
import { OfflineViewer, type OfflineSelection } from '../src/components/downloads/OfflineViewer';
import { mediaDownloads } from '../src/infrastructure/offline/queue';
import {
  compareSavedParts, formatBytes, partKey, rowFraction, workKey, type DownloadRow, type MediaKind, type SavedMedia,
} from '../src/infrastructure/offline/model';
import type { AppSurfacePalette } from '../src/theme/tokens';

const filters = [
  ['all', '全部'], ['comic', '漫画'], ['video', '影视'],
] as const;

type LibraryRow =
  | { type: 'title'; id: string; title: string }
  | { type: 'task'; id: string; task: DownloadRow }
  | { type: 'work'; id: string; items: SavedMedia[]; size: number }
  | { type: 'part'; id: string; items: SavedMedia[]; item: SavedMedia };

function MediaGlyph({ kind, color }: { kind: MediaKind; color: string }) {
  return kind === 'comic' ? <BookIcon size={22} color={color} /> : (
    <Svg width="23" height="23" viewBox="0 0 24 24" fill="none">
      <Path d="M3 7Q3 4 6 4H18Q21 4 21 7V17Q21 20 18 20H6Q3 20 3 17Z" stroke={color} strokeWidth={1.65} />
      <Path d="M10 8.4L16 12L10 15.6Z" stroke={color} strokeWidth={1.6} strokeLinejoin="round" fill={color} />
    </Svg>
  );
}

function TaskRow({ row, palette: p, onCancel }: {
  row: DownloadRow; palette: AppSurfacePalette; onCancel: () => void;
}) {
  const { part, status } = row;
  const key = partKey(part);
  const failed = status === 'error';
  const active = status === 'running' || status === 'waiting';
  const action = failed ? '重试' : active ? '暂停' : '继续';
  const statusText = failed ? row.message : status === 'waiting' ? '排队中' : status === 'paused' ?
    '已暂停' : row.message || (row.total ? row.finished + '/' + row.total + (part.kind === 'comic' ? ' 页' : ' 段')
      : row.totalBytes ? Math.floor(rowFraction(row) * 100) + '%' : '下载中');
  return (
    <View style={[s.task, { backgroundColor: p.surface, borderColor: p.hairline }]}>
      <View style={s.line}>
        <View style={s.flex}>
          <Text numberOfLines={1} style={[s.name, { color: p.ink }]}>{part.title}</Text>
          <Text numberOfLines={1} style={[s.sub, { color: p.muted }]}>{part.partTitle} · {part.sourceName}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel={action + part.partTitle}
          testID={'task-' + status} disabled={status === 'removing'}
          onPress={() => active ? mediaDownloads.pause(key) : mediaDownloads.resume(key)}
          style={({ pressed }) => [s.small, { backgroundColor: p.pineSoftTint }, pressed && s.pressed]}>
          <Text style={[s.action, { color: p.pine }]}>{action}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={'取消下载' + part.partTitle}
          testID="task-cancel" onPress={onCancel} hitSlop={4} style={s.close}>
          <Svg width="17" height="17" viewBox="0 0 20 20">
            <Path d="M5 5L15 15M15 5L5 15" stroke={p.muted} strokeWidth={1.6} strokeLinecap="round" />
          </Svg>
        </Pressable>
      </View>
      {!failed && (
        <View style={[s.track, { backgroundColor: p.surfaceSubtle }]}>
          <View style={{ width: (100 * rowFraction(row) + '%') as `${number}%`, backgroundColor: p.pine, height: 4 }} />
        </View>
      )}
      <View style={s.between}>
        <Text style={[s.sub, s.flex, { color: p.muted }]}>{statusText}</Text>
        {!failed && <Text style={[s.num, { color: p.muted }]}>
          {formatBytes(row.received)}{row.totalBytes ? ' / ' + formatBytes(row.totalBytes) : ''}
        </Text>}
      </View>
    </View>
  );
}

export default function DownloadsScreen() {
  const router = useRouter();
  const { palette: p } = useAppTheme();
  const { width } = useResponsiveLayout();
  const { rows, error, loaded } = useDownloads();
  const [filter, setFilter] = useState<'all' | MediaKind>('all');
  const [expanded, setExpanded] = useState(new Set<string>());
  const [selected, setSelected] = useState(new Set<string>());
  const [editing, setEditing] = useState(false);
  const [showRestricted, setShowRestricted] = useState(false);
  const [session, setSession] = useState<OfflineSelection>();
  const [confirm, setConfirm] = useState<{ keys: string[]; task?: boolean }>();
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState('');

  const { data, totalBytes, savedKeys, counts, hasRestricted } = useMemo(() => {
    const groups = new Map<string, SavedMedia[]>();
    const data: LibraryRow[] = [];
    const tasks: DownloadRow[] = [];
    const savedKeys: string[] = [];
    const counts = { all: 0, comic: 0, video: 0 };
    let totalBytes = 0;
    let hasRestricted = false;
    rows.forEach((row, key) => {
      if (row.part.rating === 'adult') {
        hasRestricted = true;
        if (!showRestricted) return;
      }
      counts.all++;
      counts[row.part.kind]++;
      if (filter !== 'all' && row.part.kind !== filter) return;
      totalBytes += row.received;
      if (!row.saved) {
        tasks.push(row);
        return;
      }
      savedKeys.push(key);
      const id = workKey(row.part);
      const list = groups.get(id) ?? [];
      list.push(row.saved);
      groups.set(id, list);
    });
    if (tasks.length) {
      data.push({ id: 'queue', type: 'title', title: '下载任务 · ' + tasks.length });
      for (const task of tasks) data.push({ id: partKey(task.part), type: 'task', task });
    }
    if (savedKeys.length) data.push({ id: 'saved', type: 'title', title: '已下载 · ' + groups.size + ' 部' });
    const works = [...groups].map(([id, items]) => ({
      id, items, time: Math.max(...items.map(s => s.savedAt)), size: items.reduce((n, s) => n + s.bytes, 0),
    })).sort((a, b) => b.time - a.time);
    for (const group of works) {
      const { items, id } = group;
      items.sort(compareSavedParts);
      data.push({ type: 'work', id, items, size: group.size });
      if (expanded.has(id) && items.length > 1) {
        for (const item of items) data.push({ type: 'part', id: item.id, item, items });
      }
    }
    return { data, totalBytes, savedKeys, counts, hasRestricted };
  }, [rows, filter, expanded, showRestricted]);

  const setManage = (yes: boolean) => { setSelected(new Set()); setEditing(yes); };
  const toggleSelection = (keys: string[]) => setSelected(old => {
    const next = new Set(old);
    const all = keys.every(key => old.has(key));
    for (const key of keys) { if (all) next.delete(key); else next.add(key); }
    return next;
  });
  const back = () => {
    if (editing) return setManage(false);
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/knowledge' as Href);
  };
  const remove = async () => {
    if (!confirm || removing) return;
    setRemoving(true);
    setNotice('');
    try {
      for (const key of confirm.keys) await mediaDownloads.remove(key);
      setManage(false);
      setConfirm(undefined);
    } catch { setNotice('有文件未能移除，请关闭播放或阅读后重试。'); }
    finally { setRemoving(false); }
  };
  const close = () => { if (!removing) { setConfirm(undefined); setNotice(''); } };
  const check = (on: boolean, partial = false) => (
    <View style={[s.check, {
      borderColor: on || partial ? p.pine : p.hairlineStrong, backgroundColor: on ? p.primarySolid : 'transparent',
    }]}>
      {on ? <CheckIcon size={15} color="#fff" strokeWidth={2.5} /> :
        partial ? <View style={{ width: 9, height: 2, backgroundColor: p.pine }} /> : null}
    </View>
  );
  const render = ({ item }: { item: LibraryRow }) => {
    if (item.type === 'title') return (
      <View style={s.between}>
        <Text style={[s.section, { color: p.ink }]}>{item.title}</Text>
        {item.id === 'queue' && <Text style={[s.sub, { color: p.muted }]}>请保持应用运行</Text>}
      </View>
    );
    if (item.type === 'task') return (
      <TaskRow row={item.task} palette={p} onCancel={() => setConfirm({ keys: [item.id], task: true })} />
    );
    if (item.type === 'part') {
      const part = item.item;
      const key = partKey(part);
      const checked = selected.has(key);
      return (
        <Pressable
          testID="offline-part" accessibilityRole={editing ? 'checkbox' : 'button'}
          aria-checked={editing ? checked : undefined} accessibilityLabel={part.partTitle}
          onPress={() => editing ? toggleSelection([key]) : setSession({ items: item.items, selected: part })}
          style={({ pressed }) => [s.part, { borderColor: p.hairline }, pressed && s.pressed]}>
          {editing ? check(checked) : <Text style={[s.index, { color: p.pine }]}>{part.index + 1}</Text>}
          <Text style={[s.partName, { color: p.ink }]} numberOfLines={2}>
            {part.partTitle}{part.lineName ? ' · ' + part.lineName : ''}
          </Text>
          <Text style={[s.num, { color: p.muted }]}>{formatBytes(part.bytes)}</Text>
        </Pressable>
      );
    }
    const { id, items } = item;
    const first = items[0]!;
    const keys = items.map(partKey);
    const on = keys.every(k => selected.has(k));
    const comic = first.kind === 'comic';
    const detail = items.length > 1 ? items.length + (comic ? ' 话' : ' 集') : first.partTitle;
    const start = () => editing ? toggleSelection(keys) : setSession({ items });
    return (
      <View style={[s.work, { backgroundColor: p.surface, borderColor: p.hairline }]}>
        <Pressable onPress={start} onLongPress={() => {
          if (!editing) { setEditing(true); setSelected(new Set(keys)); }
        }} accessibilityRole={editing ? 'checkbox' : 'button'} testID="offline-work"
          aria-checked={editing ? on : undefined}
          accessibilityLabel={editing ? first.title : (comic ? '离线阅读' : '离线播放') + first.title}
          style={({ pressed }) => [s.workMain, pressed && s.pressed]}>
          {editing && check(on, keys.some(k => selected.has(k)))}
          {(!editing || width > 360) &&
            <LinearGradient colors={comic ? [p.pineSoft, p.pineSoftTint] : [p.warmSoft, p.surfaceSubtle]} style={s.glyph}>
              <MediaGlyph kind={first.kind} color={comic ? p.pine : p.warm} />
            </LinearGradient>}
          <View style={s.flex}>
            <Text style={[s.name, { color: p.ink }]} numberOfLines={1}>{first.title}</Text>
            <Text style={[s.sub, { color: p.muted }]} numberOfLines={1}>{first.sourceName} · {detail}</Text>
            <Text style={[s.num, { color: p.muted }]}>{formatBytes(item.size)}</Text>
          </View>
          {!editing && <Text style={[s.action, { color: p.pine }]}>{comic ? '阅读' : '播放'}</Text>}
        </Pressable>
        {items.length > 1 && (
          <Pressable testID="offline-expand" accessibilityRole="button" accessibilityState={{ expanded: expanded.has(id) }}
            accessibilityLabel={comic ? '查看已下载章节' : '查看已下载选集'}
            onPress={() => setExpanded(old => {
              const next = new Set(old);
              if (next.has(id)) next.delete(id); else next.add(id);
              return next;
            })} style={({ pressed }) => [s.expand, { borderColor: p.hairlineStrong }, pressed && s.pressed]}>
            <View style={{ transform: [{ rotate: expanded.has(id) ? '-90deg' : '90deg' }] }}>
              <ChevronIcon size={18} color={p.muted} />
            </View>
          </Pressable>
        )}
      </View>
    );
  };
  return (
    <SafeAreaView testID="downloads-screen" style={[s.root, { backgroundColor: p.canvas }]}>
      <View style={s.shell}>
        <View style={s.header}>
          <Pressable testID="downloads-back" accessibilityRole="button" accessibilityLabel="返回上一页"
            onPress={back} hitSlop={5} style={[s.back, { backgroundColor: p.surface, borderColor: p.hairline }]}>
            <BackIcon size={20} color={p.ink} />
          </Pressable>
          <Text accessibilityRole="header" style={[s.heading, { color: p.ink }]}>离线下载</Text>
          {savedKeys.length > 0 || editing ? (
            <Pressable testID="manage-downloads" accessibilityRole="button" onPress={() => setManage(!editing)} style={s.touch}>
              <Text style={[s.action, { color: p.pine }]}>{editing ? '完成' : '管理'}</Text>
            </Pressable>
          ) : null}
        </View>
        <View style={[s.filter, { backgroundColor: p.pineSoftTint }]} accessibilityRole="tablist">
          {filters.map(([value, name]) => (
            <Pressable key={value} testID={'downloads-' + value} accessibilityRole="tab"
              accessibilityState={{ selected: value === filter }}
              onPress={() => { setFilter(value); setManage(false); }}
              style={[s.tab, value === filter && { backgroundColor: p.surface }]}>
              <Text style={[s.action, { color: value === filter ? p.pine : p.muted }]}>
                {name}{counts[value] ? ' ' + counts[value] : ''}
              </Text>
            </Pressable>
          ))}
        </View>
        {hasRestricted && !editing && (
          <Pressable testID="downloads-restricted" accessibilityRole="button"
            onPress={() => setShowRestricted(value => !value)}
            style={({ pressed }) => [s.restricted, pressed && s.pressed]}>
            <Text style={[s.sub, { color: p.pine }]}>{showRestricted ? '隐藏分级内容' : '显示分级内容（18+）'}</Text>
          </Pressable>
        )}
        {data.length > 0 &&
          <View style={[s.between, { marginTop: 11 }]}>
            <Text style={[s.sub, { color: p.muted }]}>{filter === 'all' && (!hasRestricted || showRestricted) ? '已占用' : '当前列表'} {formatBytes(totalBytes)}</Text>
            {editing ? <Text style={[s.sub, { color: p.muted }]}>选择整部或展开单独选择</Text> :
              <Text style={[s.sub, { color: p.muted }]}>保存在本机</Text>}
          </View>}
        <FlatList
          key={filter} data={data} keyExtractor={item => item.id} renderItem={render}
          style={s.flex} contentContainerStyle={[s.list, !data.length && s.emptyList]}
          showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          ListEmptyComponent={!loaded ? <ActivityIndicator color={p.pine} /> : (
            <View style={s.empty}>
              <LinearGradient colors={[p.pineSoft, p.surface]} style={s.emptyIcon}>
                <DownloadIcon size={32} color={p.pine} />
              </LinearGradient>
              <Text style={[s.emptyTitle, { color: p.ink }]}>{error ? '存储暂不可用' :
                hasRestricted && !showRestricted ? '分级内容已隐藏' : '还没有离线内容'}</Text>
              <Text style={[s.description, { color: p.muted }]}>{error || '在漫画详情页选话下载，或在影视播放页选择剧集。下载完成后就能在这里断网观看。'}</Text>
              <Pressable accessibilityRole="button" onPress={() => error ? void mediaDownloads.load() : router.navigate('/(tabs)/store' as Href)}
                style={({ pressed }) => [s.cta, { backgroundColor: p.primarySolid }, pressed && s.pressed]}>
                {error && <RefreshIcon color="#fff" size={15} />}
                <Text style={s.ctaText}>{error ? '重新读取' : '去书城'}</Text>
              </Pressable>
            </View>
          )}
        />
        {editing && <View style={[s.footer, { borderColor: p.hairlineStrong }]}>
          <Pressable testID="downloads-select-all" accessibilityRole="button" style={s.touch}
            onPress={() => toggleSelection(savedKeys)}>
            <Text style={[s.action, { color: p.pine }]}>{selected.size === savedKeys.length ? '取消全选' : '全选'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID="downloads-delete" disabled={!selected.size || removing}
            onPress={() => setConfirm({ keys: [...selected] })}
            style={[s.cta, { backgroundColor: p.primarySolid, opacity: selected.size ? 1 : 0.42 }]}>
            <Text style={s.ctaText}>移除所选（{selected.size}）</Text>
          </Pressable>
        </View>}
      </View>
      <SheetModal visible={Boolean(confirm)} onClose={close}
        title={confirm?.task ? '取消这项下载？' : '移除 ' + (confirm?.keys.length ?? 0) + ' 项离线内容？'}>
        <Text style={[s.body, { color: p.muted }]}>
          {confirm?.task ? '将删除这项任务的临时文件，已经下载完成的内容会保留。' :
            '仅移除所选的本机文件，保留收藏和观看进度。再次下载需要来源仍然可用。'}
        </Text>
        {notice ? <Text style={[s.body, { color: p.ink }]}>{notice}</Text> : null}
        <View style={s.footer}>
          <Pressable accessibilityRole="button" disabled={removing} onPress={close} style={s.touch}>
            <Text style={[s.action, { color: p.ink }]}>{confirm?.task ? '保留任务' : '取消'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID="downloads-confirm-delete" disabled={removing}
            onPress={() => void remove()} style={[s.cta, { backgroundColor: '#AD3449' }]}>
            <Text style={s.ctaText}>{removing ? '正在移除…' : confirm?.task ? '取消下载' : '确认移除'}</Text>
          </Pressable>
        </View>
      </SheetModal>
      {session && <OfflineViewer session={session} onClose={() => setSession(undefined)} />}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  shell: { width: '100%', maxWidth: 820, alignSelf: 'center', flex: 1, paddingHorizontal: 18 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  back: { height: 40, width: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, borderWidth: 1 },
  heading: { fontSize: 21, fontWeight: '800', flex: 1 },
  touch: { minHeight: 44, minWidth: 46, alignItems: 'center', justifyContent: 'center' },
  filter: { flexDirection: 'row', alignItems: 'center', borderRadius: 24, padding: 4, marginTop: 5 },
  tab: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  list: { gap: 9, paddingTop: 8, paddingBottom: 34 },
  section: { fontSize: 16, fontWeight: '800', lineHeight: 26, marginTop: 8 },
  task: { padding: 14, borderRadius: 20, borderWidth: 1, gap: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  flex: { flex: 1, minWidth: 0 },
  name: { fontSize: 16, fontWeight: '700', lineHeight: 23 },
  sub: { fontSize: 13, lineHeight: 20 },
  num: { fontSize: 12, lineHeight: 18, fontVariant: ['tabular-nums'] },
  track: { height: 4, borderRadius: 2, overflow: 'hidden' },
  small: { borderRadius: 18, minHeight: 36, justifyContent: 'center', paddingHorizontal: 13 },
  action: { fontWeight: '700', fontSize: 14 },
  close: { width: 34, height: 38, justifyContent: 'center', alignItems: 'center' },
  pressed: { opacity: 0.6 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  check: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, width: 22, height: 22, borderRadius: 11 },
  work: { borderRadius: 21, borderWidth: 1, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  workMain: { flex: 1, minWidth: 0, flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14 },
  glyph: { borderRadius: 16, width: 46, height: 52, alignItems: 'center', justifyContent: 'center' },
  expand: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderLeftWidth: 1, marginRight: 4 },
  part: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingHorizontal: 12, minHeight: 46,
    paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth },
  index: { minWidth: 22, textAlign: 'center', fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  partName: { flex: 1, fontWeight: '600', fontSize: 14, lineHeight: 20 },
  restricted: { minHeight: 38, alignSelf: 'flex-end', justifyContent: 'center' },
  emptyList: { flexGrow: 1, justifyContent: 'center' },
  empty: { alignSelf: 'center', maxWidth: 320, alignItems: 'center', gap: 13, paddingHorizontal: 12, paddingBottom: 32 },
  emptyIcon: { width: 76, height: 76, borderRadius: 27, marginBottom: 8, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontSize: 19, fontWeight: '800' },
  description: { fontSize: 14, lineHeight: 23, textAlign: 'center', paddingBottom: 9 },
  cta: { minHeight: 44, borderRadius: 25, paddingHorizontal: 23, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontSize: 14, fontWeight: '700', color: '#fff' },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: 'transparent' },
  body: { fontSize: 15, lineHeight: 24, marginVertical: 10 },
});
