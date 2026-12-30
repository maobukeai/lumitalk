import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, type Href } from 'expo-router';
import { BackIcon, SearchIcon } from '../src/components/Icons';
import { SheetModal } from '../src/components/ScreenShell';
import { useAppTheme } from '../src/components/useAppTheme';
import { useDownloads } from '../src/components/downloads/useDownloads';
import { BrowserShellNotice } from '../src/components/downloads/BrowserShellNotice';
import { OfflineViewer, type OfflineSelection } from '../src/components/downloads/OfflineViewer';
import {
  AnimatedEmptyVault,
  AnimatedSlimTaskRow,
  AnimatedWorkRow,
  ExpandedPartsList,
  DownloadsTabBar,
  FloatingManagePillDock,
} from '../src/components/downloads/DownloadsMotion';
import {
  buildDownloadsScreenModel,
  computeSelectedRemoval,
  downloadListEntries,
  toggleKeysSelection,
  type DownloadListEntry,
  type DownloadsFilter,
  type DownloadWorkGroup,
} from '../src/components/downloads/downloadsScreenLogic';
import { mediaDownloads } from '../src/infrastructure/offline/queue';
import { partKey, type DownloadRow } from '../src/infrastructure/offline/model';
import { resolveTouchHitSlop } from '../src/theme/tokens';

const taskActions = [
  { action: 'pause', label: '暂停' },
  { action: 'resume', label: '继续' },
  { action: 'retry', label: '重试' },
] as const;

export default function DownloadsScreen() {
  const router = useRouter();
  const { palette: p } = useAppTheme();
  const { rows, error, loaded } = useDownloads();

  const [filter, setFilter] = useState<DownloadsFilter>('all');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState(false);
  const [showRestricted, setShowRestricted] = useState(false);
  const [session, setSession] = useState<OfflineSelection>();
  const [confirm, setConfirm] = useState<{ items: DownloadRow[]; task?: boolean }>();
  const [removing, setRemoving] = useState(false);
  const [removedCount, setRemovedCount] = useState(0);
  const [notice, setNotice] = useState('');

  const model = useMemo(
    () => buildDownloadsScreenModel(rows, filter, showRestricted, query),
    [rows, filter, showRestricted, query]
  );

  const listData = useMemo(
    () => downloadListEntries(model.tasks, model.works, expanded),
    [model.tasks, model.works, expanded]
  );

  const removalSummary = useMemo(
    () => computeSelectedRemoval(selected, rows),
    [selected, rows]
  );

  const allVisibleSelected =
    model.savedKeys.length > 0 && model.savedKeys.every((key) => selected.has(key));

  const setManage = (next: boolean) => {
    setSelected(new Set());
    setEditing(next);
  };

  const handleToggleKeys = (keys: readonly string[]) => {
    setSelected((prev) => toggleKeysSelection(prev, keys));
  };

  const handleBack = () => {
    if (editing) {
      setManage(false);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/knowledge' as Href);
  };

  const handleRemoveConfirmed = async () => {
    if (!confirm || removing) return;
    setRemoving(true);
    setRemovedCount(0);
    setNotice('');
    try {
      if (confirm.task) {
        const task = confirm.items[0]!;
        await mediaDownloads.remove(partKey(task.part), task);
      }
      const failed = confirm.task ? [] : await mediaDownloads.removeSaved(confirm.items, setRemovedCount);
      if (failed.length) {
        setSelected(new Set(failed.map(item => partKey(item.part))));
        setConfirm({ ...confirm, items: failed });
        setNotice(`还有 ${failed.length} 项未能移除，请关闭播放或阅读后重试。`);
      } else {
        setManage(false);
        setConfirm(undefined);
      }
    } catch {
      setNotice('操作未完成，请检查本机存储后重试。');
    } finally {
      setRemoving(false);
    }
  };

  const closeConfirm = () => {
    if (!removing) {
      setConfirm(undefined);
      setNotice('');
    }
  };

  const openWork = (group: DownloadWorkGroup, selected?: DownloadRow['saved']) => {
    // 搜到单话时直接从命中项进入，仍允许连续阅读或播放同一作品的其他可见下载。
    const parts = mediaDownloads.localParts(group.first)
      .filter(item => showRestricted || item.rating !== 'adult');
    if (!parts.length) return;
    const start = selected ?? (query.trim() && group.items.length < parts.length ? group.first : undefined);
    setSession({ items: parts, selected: start });
  };

  const renderItem = ({ item }: { item: DownloadListEntry }) => {
    if (item.kind === 'task') {
      const taskKey = partKey(item.task.part);
      const active = item.task.status === 'running' || item.task.status === 'waiting';
      return (
        <AnimatedSlimTaskRow
          row={item.task}
          palette={p}
          onTogglePause={() => (active ? mediaDownloads.pause(taskKey) : mediaDownloads.resume(taskKey))}
          onCancel={() => setConfirm({ items: [item.task], task: true })}
        />
      );
    }

    const { group, workIndex } = item;
    const isLast = workIndex === model.works.length - 1;
    if (item.kind === 'parts') {
      return (
        <ExpandedPartsList
          items={item.items}
          first={item.offset === 0}
          last={item.offset + item.items.length === group.items.length}
          editing={editing}
          selected={selected}
          palette={p}
          showBottomDivider={!isLast}
          onSelectPart={key => handleToggleKeys([key])}
          onOpenPart={part => openWork(group, part)}
        />
      );
    }
    const isExpanded = expanded.has(group.id);

    return (
      <AnimatedWorkRow
        group={group}
        index={workIndex}
        isLast={isLast}
        editing={editing}
        expanded={isExpanded}
        selected={selected}
        palette={p}
        onPressWork={() => {
          if (editing) {
            handleToggleKeys(group.keys);
          } else {
            openWork(group);
          }
        }}
        onLongPressWork={() => {
          if (!editing) {
            setEditing(true);
            setSelected(new Set(group.keys));
          }
        }}
        onToggleExpand={() => {
          setExpanded((prev) => {
            const next = new Set(prev);
            if (next.has(group.id)) next.delete(group.id);
            else next.add(group.id);
            return next;
          });
        }}
      />
    );
  };

  const dangerColor = p.isDark ? '#D94B67' : '#BA2E49';
  const searching = Boolean(query.trim());
  const hiddenOnly = model.hasRestricted && !showRestricted && !searching;
  const clearSearch = () => {
    setQuery('');
    setManage(false);
  };

  return (
    <SafeAreaView testID="downloads-screen" style={[s.root, { backgroundColor: p.canvas }]}>
      <View style={s.shell}>
        {/* 极简留白顶栏 */}
        <View style={s.header}>
          <View style={s.headerSideLeft}>
            <Pressable
              testID="downloads-back"
              accessibilityRole="button"
              accessibilityLabel="返回上一页"
              hitSlop={resolveTouchHitSlop(36)}
              onPress={handleBack}
              style={({ pressed }) => [s.backBtn, pressed && s.pressed]}
            >
              <BackIcon size={20} color={p.ink} />
            </Pressable>
          </View>

          <Text accessibilityRole="header" style={[s.heading, { color: p.ink }]}>
            离线下载
          </Text>

          <View style={s.headerSideRight}>
            {model.savedKeys.length > 0 || editing ? (
              <Pressable
                testID="manage-downloads"
                accessibilityRole="button"
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => setManage(!editing)}
                style={({ pressed }) => [s.manageBtn, pressed && s.pressed]}
              >
                <Text style={[s.manageText, { color: p.pine }]}>
                  {editing ? '完成' : '管理'}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <BrowserShellNotice />
        {rows.size > 0 || query ? (
          <View style={[s.search, { backgroundColor: p.surfaceSubtle }]}
            {...(Platform.OS === 'web' ? { dataSet: { searchShell: 'downloads' } } as object : {})}>
            <SearchIcon size={17} color={p.muted} />
            <TextInput
              testID="downloads-search"
              accessibilityLabel="搜索离线下载"
              placeholder="搜索作品、话数、集数或来源"
              placeholderTextColor={p.muted}
              style={[s.searchInput, { color: p.ink }]}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              maxLength={120}
              value={query}
              onChangeText={value => {
                if (editing) setManage(false);
                setQuery(value);
              }}
            />
            {query ? (
              <Pressable testID="downloads-clear-search" accessibilityRole="button"
                accessibilityLabel="清空搜索" onPress={clearSearch}
                style={({ pressed }) => [s.clearSearch, pressed && s.pressed]}>
                <Text style={[s.actionLabel, { color: p.pine }]}>清空</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        <DownloadsTabBar
          filter={filter}
          counts={model.counts}
          totalSizeLabel={model.totalSizeLabel}
          palette={p}
          onChangeFilter={(next) => {
            setFilter(next);
            setManage(false);
          }}
        />

        {model.hasRestricted && !editing ? (
          <View style={s.restrictedRow}>
            <Pressable
              testID="downloads-restricted"
              accessibilityRole="button"
              hitSlop={resolveTouchHitSlop(28)}
              onPress={() => setShowRestricted((v) => !v)}
              style={({ pressed }) => [
                s.restrictedPill,
                { backgroundColor: p.pineSoftTint },
                pressed && s.pressed,
              ]}
            >
              <Text style={[s.restrictedText, { color: p.pine }]}>
                {showRestricted ? '隐藏分级内容' : '显示分级内容（18+）'}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {model.tasks.length > 1 && !editing ? (
          <View style={s.actions}>
            <Text style={[s.taskCount, { color: p.muted }]}>
              {searching ? '匹配任务' : '下载任务'} · {model.tasks.length}
            </Text>
            {taskActions.map(({ action, label }) => {
              const keys = model.taskKeys[action];
              if (!keys.length) return null;
              return (
                <Pressable key={action} testID={`downloads-${action}`}
                  accessibilityRole="button" accessibilityLabel={`${label}当前列表中的 ${keys.length} 项任务`}
                  onPress={() => mediaDownloads.applyToTasks(action, keys)}
                  style={({ pressed }) => [s.action, pressed && s.pressed]}>
                  <Text style={[s.actionLabel, { color: p.pine }]}>{label} {keys.length}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* 无框通透列表区 */}
        <FlatList
          key={filter}
          data={listData}
          windowSize={7}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          style={s.listFlex}
          contentContainerStyle={[
            s.listContent,
            editing && s.listContentEditing,
            listData.length === 0 && s.emptyListContent,
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            !loaded ? (
              <ActivityIndicator color={p.pine} />
            ) : (
              <AnimatedEmptyVault
                title={
                  error
                    ? '存储暂不可用'
                    : searching
                      ? '没有匹配的离线内容'
                    : hiddenOnly
                      ? '分级内容已隐藏'
                      : '还没有离线内容'
                }
                description={
                  error || (searching
                    ? '试试更短的关键词，或清空搜索查看当前分类。'
                    : hiddenOnly ? '点「显示分级内容」查看本机已保存的作品。'
                      : '在漫画或影视详情页选择要下载的内容，保存后即可离线查看。')
                }
                ctaLabel={error ? '重新读取' : searching ? '清空搜索' : '去书城'}
                isError={Boolean(error)}
                palette={p}
                onPressCta={() =>
                  error
                    ? void mediaDownloads.load()
                    : searching ? clearSearch() : router.navigate('/(tabs)/store' as Href)
                }
              />
            )
          }
        />

        {/* 管理态毛玻璃悬浮药丸条 */}
        {editing ? (
          <FloatingManagePillDock
            allSelected={allVisibleSelected}
            selectedCount={removalSummary.count}
            selectedSizeLabel={removalSummary.sizeLabel}
            removing={removing}
            palette={p}
            onToggleSelectAll={() => handleToggleKeys(model.savedKeys)}
            onDeleteSelected={() => {
              const items = [...selected].map(key => rows.get(key))
                .filter((row): row is DownloadRow => row?.status === 'saved');
              if (items.length) setConfirm({ items });
            }}
          />
        ) : null}
      </View>

      <SheetModal
        visible={Boolean(confirm)}
        onClose={closeConfirm}
        title={
          confirm?.task
            ? '取消这项下载？'
            : `移除 ${confirm?.items.length ?? 0} 项离线内容？`
        }
      >
        <Text style={[s.modalBody, { color: p.muted }]}>
          {confirm?.task
            ? '将删除这项任务的临时文件，已经下载完成的内容会保留。'
            : '仅移除所选的本机文件，保留收藏与观看进度。再次下载需要来源仍然可用。'}
        </Text>
        {notice ? <Text style={[s.modalNotice, { color: p.ink }]}>{notice}</Text> : null}
        <View style={s.modalFooter}>
          <Pressable
            accessibilityRole="button"
            disabled={removing}
            onPress={closeConfirm}
            style={({ pressed }) => [s.modalCancelBtn, pressed && s.pressed]}
          >
            <Text style={[s.modalCancelText, { color: p.ink }]}>
              {confirm?.task ? '保留任务' : '取消'}
            </Text>
          </Pressable>
          <Pressable
            testID="downloads-confirm-delete"
            accessibilityRole="button"
            disabled={removing}
            onPress={() => void handleRemoveConfirmed()}
            style={({ pressed }) => [
              s.modalConfirmBtn,
              { backgroundColor: dangerColor },
              pressed && s.pressed,
            ]}
          >
            <Text style={s.modalConfirmText}>
              {removing
                ? confirm && confirm.items.length > 1 ? `处理中 ${removedCount}/${confirm.items.length}` : '正在移除…'
                : confirm?.task ? '取消下载' : '确认移除'}
            </Text>
          </Pressable>
        </View>
      </SheetModal>

      {session ? <OfflineViewer session={session} onClose={() => setSession(undefined)} /> : null}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  shell: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flex: 1,
    position: 'relative',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 6,
    minHeight: 48,
  },
  headerSideLeft: {
    minWidth: 56,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },
  headerSideRight: {
    minWidth: 56,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  backBtn: {
    width: 36,
    height: 36,
    marginLeft: -6,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: {
    fontSize: 16.5,
    fontWeight: '700',
    letterSpacing: -0.25,
    textAlign: 'center',
  },
  manageBtn: {
    minHeight: 36,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  manageText: {
    fontSize: 14,
    fontWeight: '600',
  },
  search: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    marginHorizontal: 20,
    marginBottom: 10,
    paddingHorizontal: 12,
    gap: 8,
    borderRadius: 14,
    minHeight: 42,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    paddingVertical: 6,
    fontSize: 14,
  },
  clearSearch: { minHeight: 40, minWidth: 40, alignItems: 'center', justifyContent: 'center' },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    marginHorizontal: 16,
    marginBottom: 4,
  },
  taskCount: { marginLeft: 4, marginRight: 'auto', fontSize: 12.5, fontWeight: '500' },
  action: { minHeight: 40, paddingHorizontal: 8, justifyContent: 'center' },
  actionLabel: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  restrictedRow: {
    paddingHorizontal: 20,
    paddingBottom: 6,
    alignItems: 'flex-end',
  },
  restrictedPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  restrictedText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  listFlex: { flex: 1 },
  listContent: {
    paddingTop: 4,
    paddingBottom: 32,
  },
  listContentEditing: {
    paddingBottom: 92,
  },
  emptyListContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  pressed: { opacity: 0.62 },
  modalBody: {
    fontSize: 14.5,
    lineHeight: 22,
    marginVertical: 10,
  },
  modalNotice: {
    fontSize: 13.5,
    fontWeight: '600',
    marginBottom: 8,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
  },
  modalCancelBtn: {
    minHeight: 44,
    minWidth: 64,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '600',
  },
  modalConfirmBtn: {
    minHeight: 44,
    borderRadius: 999,
    paddingHorizontal: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
});
