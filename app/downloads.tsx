import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, type Href } from 'expo-router';
import { BackIcon } from '../src/components/Icons';
import { SheetModal } from '../src/components/ScreenShell';
import { useAppTheme } from '../src/components/useAppTheme';
import { useDownloads } from '../src/components/downloads/useDownloads';
import { OfflineViewer, type OfflineSelection } from '../src/components/downloads/OfflineViewer';
import {
  AnimatedEmptyVault,
  AnimatedSlimTaskRow,
  AnimatedWorkRow,
  DownloadsTabBar,
  FloatingManagePillDock,
} from '../src/components/downloads/DownloadsMotion';
import {
  buildDownloadsScreenModel,
  computeSelectedRemoval,
  toggleKeysSelection,
  type DownloadsFilter,
  type DownloadWorkGroup,
} from '../src/components/downloads/downloadsScreenLogic';
import { mediaDownloads } from '../src/infrastructure/offline/queue';
import { partKey, type DownloadRow } from '../src/infrastructure/offline/model';
import { resolveTouchHitSlop } from '../src/theme/tokens';

type ListEntry =
  | { kind: 'task'; id: string; task: DownloadRow }
  | { kind: 'work'; id: string; group: DownloadWorkGroup; workIndex: number };

export default function DownloadsScreen() {
  const router = useRouter();
  const { palette: p } = useAppTheme();
  const { rows, error, loaded } = useDownloads();

  const [filter, setFilter] = useState<DownloadsFilter>('all');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState(false);
  const [showRestricted, setShowRestricted] = useState(false);
  const [session, setSession] = useState<OfflineSelection>();
  const [confirm, setConfirm] = useState<{ keys: string[]; task?: boolean }>();
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState('');

  const model = useMemo(
    () => buildDownloadsScreenModel(rows, filter, showRestricted),
    [rows, filter, showRestricted]
  );

  const listData = useMemo<ListEntry[]>(() => {
    const entries: ListEntry[] = [];
    model.tasks.forEach((task) => {
      entries.push({ kind: 'task', id: `task:${partKey(task.part)}`, task });
    });
    model.works.forEach((group, workIndex) => {
      entries.push({ kind: 'work', id: `work:${group.id}`, group, workIndex });
    });
    return entries;
  }, [model.tasks, model.works]);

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
    setNotice('');
    try {
      for (const key of confirm.keys) {
        await mediaDownloads.remove(key);
      }
      setManage(false);
      setConfirm(undefined);
    } catch {
      setNotice('有文件未能移除，请关闭播放或阅读后重试。');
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

  const renderItem = ({ item }: { item: ListEntry }) => {
    if (item.kind === 'task') {
      const taskKey = partKey(item.task.part);
      const active = item.task.status === 'running' || item.task.status === 'waiting';
      return (
        <AnimatedSlimTaskRow
          row={item.task}
          palette={p}
          onTogglePause={() => (active ? mediaDownloads.pause(taskKey) : mediaDownloads.resume(taskKey))}
          onCancel={() => setConfirm({ keys: [taskKey], task: true })}
        />
      );
    }

    const { group, workIndex } = item;
    const isLast = workIndex === model.works.length - 1;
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
            setSession({ items: [...group.items] });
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
        onSelectPart={(key) => handleToggleKeys([key])}
        onOpenPart={(part) => setSession({ items: [...group.items], selected: part })}
      />
    );
  };

  const dangerColor = p.isDark ? '#D94B67' : '#BA2E49';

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

        {/* B1 纯文字筛选 + 跟手弹簧短圆指示点 + 右侧总体积 */}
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

        {/* 无框通透列表区 */}
        <FlatList
          key={filter}
          data={listData}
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
                    : model.hasRestricted && !showRestricted
                      ? '分级内容已隐藏'
                      : '还没有离线内容'
                }
                description={
                  error ||
                  '在漫画或影视详情页点「缓存」选好集数，离线后在这里断网即看。'
                }
                ctaLabel={error ? '重新读取' : '去书城'}
                isError={Boolean(error)}
                palette={p}
                onPressCta={() =>
                  error
                    ? void mediaDownloads.load()
                    : router.navigate('/(tabs)/store' as Href)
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
            onDeleteSelected={() => setConfirm({ keys: [...selected] })}
          />
        ) : null}
      </View>

      <SheetModal
        visible={Boolean(confirm)}
        onClose={closeConfirm}
        title={
          confirm?.task
            ? '取消这项下载？'
            : `移除 ${confirm?.keys.length ?? 0} 项离线内容？`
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
              {removing ? '正在移除…' : confirm?.task ? '取消下载' : '确认移除'}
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
