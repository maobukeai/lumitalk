import { formatLocalDate } from '../../src/application/helpers';
import { MonthDaySchema, LocalDateSchema } from '../../src/domain/schemas';
import React, { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  Badge,
  CalendarIcon,
  GhostButton,
  PaperCard,
  PlusIcon,
  PrimaryButton,
  ScreenShell,
  SecondaryButton,
  SheetModal,
  SubpageBar,
  TwoColLayout,
} from '../../src/components';
import type {
  CareNoteType,
  ImportantDate,
  ImportantDateKind,
} from '../../src/domain/types';
import { useAppStore } from '../../src/state/useAppStore';
import { colors, radius, typography } from '../../src/theme/tokens';

const NOTE_TYPE_META: Record<
  CareNoteType,
  { label: string; badgeTone: 'sage' | 'warm' | 'neutral'; suffix?: string }
> = {
  action: { label: '照顾行动', badgeTone: 'sage', suffix: ' (+5 XP)' },
  detail: { label: '新发现细节', badgeTone: 'warm' },
  review: { label: '互动复盘', badgeTone: 'neutral' },
};

function formatDateBadge(item: ImportantDate): string {
  if (item.kind === 'annual') {
    return `每年 ${item.monthDay}`;
  }
  return item.date;
}

export default function CareDetailScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = Array.isArray(params.id) ? params.id[0] : params.id;

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const careProfiles = useAppStore((s) => s.careProfiles);
  const careNotesByProfile = useAppStore((s) => s.careNotesByProfile);
  const selectCareProfile = useAppStore((s) => s.selectCareProfile);
  const updateCareProfile = useAppStore((s) => s.updateCareProfile);
  const addCareNote = useAppStore((s) => s.addCareNote);
  const selectAdvisorProfile = useAppStore((s) => s.selectAdvisorProfile);
  const showToast = useAppStore((s) => s.showToast);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  const profile = useMemo(() => careProfiles.find(p => p.id === rawId) ?? null, [careProfiles, rawId]);

  useEffect(() => {
    if (initialized && profile?.id) {
      void selectCareProfile(profile.id);
    }
  }, [initialized, profile?.id, selectCareProfile]);

  const notes = useMemo(
    () => (profile ? (careNotesByProfile[profile.id] ?? []) : []),
    [careNotesByProfile, profile]
  );

  // 新增照顾/发现流水状态
  const [noteType, setNoteType] = useState<CareNoteType>('action');
  const [noteText, setNoteText] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // 编辑资料与重要日期抽屉状态
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editRelation, setEditRelation] = useState('');
  const [editError, setEditError] = useState('');
  const [editLikes, setEditLikes] = useState('');
  const [editDislikes, setEditDislikes] = useState('');
  const [editCareDetails, setEditCareDetails] = useState('');
  const [editRecentEvents, setEditRecentEvents] = useState('');
  const [editDates, setEditDates] = useState<ImportantDate[]>([]);
  const [newDateLabel, setNewDateLabel] = useState('');
  const [newDateKind, setNewDateKind] = useState<ImportantDateKind>('annual');
  const [newDateValue, setNewDateValue] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const openEditModal = () => {
    if (!profile) return;
    setEditName(profile.nickname);
    setEditRelation(profile.relationship);
    setEditError('');
    setEditLikes(profile.likes);
    setEditDislikes(profile.dislikesTaboos);
    setEditCareDetails(profile.careDetails);
    setEditRecentEvents(profile.recentEvents);
    setEditDates([...profile.importantDates]);
    setNewDateLabel('');
    setNewDateValue('');
    setEditOpen(true);
  };

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/care');
    }
  };

  const handleBringToAdvisor = () => {
    if (!profile) return;
    selectAdvisorProfile(profile.id);
    showToast(`已在本地选中「${profile.nickname}」，发送前需你手动勾选摘要`, 'info');
    router.push({
      pathname: '/(tabs)',
      params: { channel: 'text', mode: 'advisor', fresh:String(Date.now()) },
    });
  };

  const handleSaveNote = async () => {
    if (!profile) return;
    const cleaned = noteText.trim();
    if (cleaned.length === 0) {
      showToast('请先写下要记录的照顾或新发现', 'warning');
      return;
    }

    setSavingNote(true);
    try {
      await addCareNote({
        profileId: profile.id,
        noteType,
        content: cleaned,
      });
      setNoteText('');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '保存记录失败，请重试',
        'error'
      );
    } finally {
      setSavingNote(false);
    }
  };

  const datesWithDraft = (): ImportantDate[] | null => {
    const label = newDateLabel.trim();
    const val = newDateValue.trim().replace(/[./]/g, '-').split('-')
      .map(part => /^\d$/.test(part) ? '0' + part : part).join('-');
    if (!label || !val) {
      setEditError('请同时填写日期名称和日期。');
      return null;
    }
    if (editDates.length >= 30) {
      setEditError('每人最多保留 30 个重要日期。请先移除一个。');
      return null;
    }
    const annual = newDateKind === 'annual';
    if (!(annual ? MonthDaySchema : LocalDateSchema).safeParse(val).success) {
      setEditError(annual ? '请检查月份和日期，例如 12-18。' : '请填写有效的年月日，例如 2027-12-25。');
      return null;
    }
    if (editDates.some(d => d.label === label && d.kind === newDateKind && (d.kind === 'annual' ? d.monthDay : d.date) === val)) {
      setEditError('这个日期已经在列表里了。');
      return null;
    }
    const id = `dt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nextItem: ImportantDate = annual
      ? { id, label, kind: 'annual', monthDay: val }
      : { id, label, kind: 'once', date: val };
    return [...editDates, nextItem];
  };

  const handleAddImportantDate = () => {
    const dates = datesWithDraft();
    if (!dates) return;
    setEditError('');
    setEditDates(dates);
    setNewDateLabel('');
    setNewDateValue('');
  };

  const handleSaveProfilePatch = async () => {
    if (!profile || savingProfile) return;
    if (!editName.trim() || !editRelation.trim()) {
      setEditError('请填写昵称和关系标签。');
      return;
    }
    const dates = newDateLabel.trim() || newDateValue.trim() ? datesWithDraft() : editDates;
    if (!dates) return;
    setEditError('');
    setSavingProfile(true);
    try {
      await updateCareProfile(profile.id, {
        nickname: editName.trim(),
        relationship: editRelation.trim(),
        likes: editLikes,
        dislikesTaboos: editDislikes,
        careDetails: editCareDetails,
        recentEvents: editRecentEvents,
        importantDates: dates,
      });
      setEditOpen(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : '更新档案失败，请重试。');
    } finally {
      setSavingProfile(false);
    }
  };

  if (!profile) {
    return (
      <View style={styles.root}>
        <ScreenShell maxWidthVariant="reading">
          <SubpageBar title="人际档案" onBack={handleBack} />
          <PaperCard style={styles.emptyCard}>
            <Text style={styles.emptyText}>{initialized ? '找不到这份档案，请返回「我的」重新选择。' : '正在载入人物档案…'}</Text>
          </PaperCard>
        </ScreenShell>
      </View>
    );
  }

  const leftCol = (
    <PaperCard style={styles.profileCard}>
      <View style={styles.detailGrid}>
        <View style={styles.detailField}>
          <Text style={styles.detailFieldLabel}>兴趣爱好</Text>
          <Text style={styles.detailFieldVal}>
            {profile.likes || '暂未记录'}
          </Text>
        </View>

        <View style={styles.detailField}>
          <Text style={styles.detailFieldLabel}>忌口与雷区</Text>
          <Text style={styles.detailFieldVal}>
            {profile.dislikesTaboos || '暂未记录'}
          </Text>
        </View>

        <View style={styles.detailField}>
          <Text style={styles.detailFieldLabel}>贴心细节</Text>
          <Text style={styles.detailFieldVal}>
            {profile.careDetails || '暂未记录'}
          </Text>
        </View>

        <View style={styles.detailField}>
          <Text style={styles.detailFieldLabel}>近期大事</Text>
          <Text style={styles.detailFieldVal}>
            {profile.recentEvents || '暂未记录'}
          </Text>
        </View>

        <View style={styles.detailField}>
          <View style={styles.datesHeadRow}>
            <Text style={styles.detailFieldLabel}>重要日期</Text>
            <Pressable onPress={openEditModal} accessibilityRole="button">
              <Text style={styles.editInlineLink}>管理日期</Text>
            </Pressable>
          </View>
          {profile.importantDates.length > 0 ? (
            <View style={styles.dateList}>
              {profile.importantDates.map((d) => (
                <View key={d.id} style={styles.dateRow}>
                  <CalendarIcon size={14} color={colors.brand.primaryDeep} />
                  <Text style={styles.dateLabel}>{d.label}</Text>
                  <Badge label={formatDateBadge(d)} tone="warm" />
                </View>
              ))}
            </View>
          ) : (
            <Text style={styles.detailFieldVal}>暂未添加重要日期</Text>
          )}
        </View>
      </View>

      <SecondaryButton
        label="选用这份档案，帮我想一句"
        style={styles.advisorBtn}
        onPress={handleBringToAdvisor}
      />
    </PaperCard>
  );

  const rightCol = (
    <View style={styles.rightStack}>
      <PaperCard style={styles.noteComposerCard}>
        <Text style={styles.composerTitle}>记下一件小事</Text>
        <View style={styles.chipWrap}>
          {(['action', 'detail', 'review'] as const).map((t) => {
            const active = noteType === t;
            const meta = NOTE_TYPE_META[t];
            return (
              <Pressable
                key={t}
                onPress={() => setNoteType(t)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text
                  style={[styles.chipText, active && styles.chipTextActive]}
                >
                  {meta.label}
                  {meta.suffix ?? ''}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <TextInput
          accessibilityLabel="记录内容" maxLength={2000} value={noteText}
          onChangeText={setNoteText}
          multiline
          textAlignVertical="top"
          placeholder="记下你做过的一件体贴小事，或对方无意间提到的小偏好..."
          placeholderTextColor={colors.text.muted}
          style={styles.noteInput}
        />

        <PrimaryButton
          label="保存记录"
          loading={savingNote}
          onPress={() => void handleSaveNote()}
        />
      </PaperCard>

      <View style={styles.timelineHead}>
        <Text style={styles.timelineTitle}>相处记录</Text>
        <Text style={styles.timelineCount}>{notes.length} 条</Text>
      </View>

      {notes.length > 0 ? (
        <View style={styles.timelineList}>
          {notes.map((n) => {
            const meta = NOTE_TYPE_META[n.noteType];
            return (
              <PaperCard key={n.id} style={styles.timelineItem}>
                <View style={styles.timelineMetaRow}>
                  <Badge label={meta.label} tone={meta.badgeTone} />
                  <Text style={styles.timelineDate}>
                    {formatLocalDate(new Date(n.createdAt))}
                  </Text>
                </View>
                <Text style={styles.timelineContent}>{n.content}</Text>
              </PaperCard>
            );
          })}
        </View>
      ) : (
        <PaperCard variant="subtle" style={styles.emptyTimeline}>
          <Text style={styles.emptyTimelineText}>
            还没有流水记录，记下第一件小事吧。
          </Text>
        </PaperCard>
      )}
    </View>
  );

  return (
    <View style={styles.root}>
      <ScreenShell>
        <SubpageBar
          title={`${profile.nickname} · ${profile.relationship}`}
          onBack={handleBack}
          right={<GhostButton label="编辑资料" onPress={openEditModal} />}
        />

        <TwoColLayout ratio="balanced" left={leftCol} right={rightCol} />
      </ScreenShell>

      <SheetModal
        visible={editOpen}
        onClose={() => !savingProfile && setEditOpen(false)}
        title={`编辑「${profile.nickname}」的资料`}
        subtitle="记录只保存在本机。重要日期会提前 7 天显示在「我的」。"
        footer={
          <View>
            {!!editError && <Text accessibilityRole="alert" style={styles.editError}>{editError}</Text>}
          <View style={styles.modalFooterRow}>
            <SecondaryButton
              label="取消"
              fullWidth={false}
              style={styles.modalCancelBtn}
              disabled={savingProfile}
              onPress={() => setEditOpen(false)}
            />
            <PrimaryButton
              label="保存修改"
              fullWidth={false}
              style={styles.modalConfirmBtn}
              loading={savingProfile}
              onPress={() => void handleSaveProfilePatch()}
            />
          </View>
          </View>
        }
      >
        <View style={styles.formField}>
          <Text style={styles.formLabel}>昵称或代号</Text>
          <TextInput accessibilityLabel="修改昵称" value={editName} onChangeText={setEditName} maxLength={80} style={styles.textInput} />
        </View>
        <View style={styles.formField}>
          <Text style={styles.formLabel}>关系标签</Text>
          <TextInput accessibilityLabel="修改关系" value={editRelation} onChangeText={setEditRelation} maxLength={80} style={styles.textInput} />
        </View>
        <View style={styles.formField}>
          <Text style={styles.formLabel}>兴趣爱好</Text>
          <TextInput
            accessibilityLabel="修改兴趣爱好" maxLength={1000} value={editLikes}
            onChangeText={setEditLikes}
            multiline
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>忌口与雷区</Text>
          <TextInput
            accessibilityLabel="修改注意事项" maxLength={1000} value={editDislikes}
            onChangeText={setEditDislikes}
            multiline
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>贴心细节</Text>
          <TextInput
            accessibilityLabel="修改相处细节" maxLength={1000} value={editCareDetails}
            onChangeText={setEditCareDetails}
            multiline
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>近期大事</Text>
          <TextInput
            accessibilityLabel="修改近期大事" maxLength={1000} value={editRecentEvents}
            onChangeText={setEditRecentEvents}
            multiline
            style={styles.textInput}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>重要日期列表</Text>
          {editDates.map((d) => (
            <View key={d.id} style={styles.editDateRow}>
              <Text style={styles.editDateText}>
                {d.label} · {formatDateBadge(d)}
              </Text>
              <Pressable
                onPress={() =>
                  setEditDates((prev) => prev.filter((item) => item.id !== d.id))
                }
              >
                <Text style={styles.removeDateLink}>删除</Text>
              </Pressable>
            </View>
          ))}

          <View style={styles.addDateBox}>
            <View style={styles.chipWrap}>
              <Pressable
                onPress={() => setNewDateKind('annual')}
                style={[
                  styles.chip,
                  newDateKind === 'annual' && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    newDateKind === 'annual' && styles.chipTextActive,
                  ]}
                >
                  每年重复 (MM-DD)
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setNewDateKind('once')}
                style={[
                  styles.chip,
                  newDateKind === 'once' && styles.chipActive,
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    newDateKind === 'once' && styles.chipTextActive,
                  ]}
                >
                  单次日期 (YYYY-MM-DD)
                </Text>
              </Pressable>
            </View>

            <View style={styles.addDateInputsRow}>
              <TextInput
                accessibilityLabel="日期名称" maxLength={100} value={newDateLabel}
                onChangeText={setNewDateLabel}
                placeholder="名称（如 生日）"
                placeholderTextColor={colors.text.muted}
                style={[styles.textInput, styles.flex1]}
              />
              <TextInput
                accessibilityLabel="日期" maxLength={10} value={newDateValue}
                onChangeText={setNewDateValue}
                placeholder={
                  newDateKind === 'annual' ? '12-18' : '2026-12-25'
                }
                placeholderTextColor={colors.text.muted}
                style={[styles.textInput, styles.flex1]}
              />
            </View>

            <GhostButton
              label="添加到列表"
              icon={<PlusIcon size={14} color={colors.brand.primaryDeep} />}
              onPress={handleAddImportantDate}
            />
          </View>
        </View>
      </SheetModal>

    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 32,
  },
  emptyText: {
    fontSize: 14,
    color: colors.text.secondary,
  },
  profileCard: {
    gap: 14,
  },
  detailGrid: {
    gap: 10,
  },
  detailField: {
    backgroundColor: colors.bg.canvas,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  detailFieldLabel: {
    fontSize: 12,
    color: colors.text.secondary,
    marginBottom: 4,
    fontWeight: '500',
  },
  detailFieldVal: {
    fontSize: 14,
    color: colors.text.primary,
    lineHeight: 22,
  },
  datesHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  editInlineLink: {
    fontSize: 12,
    color: colors.brand.primaryDeep,
    fontWeight: '600',
  },
  dateList: {
    gap: 8,
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dateLabel: {
    flex: 1,
    fontSize: 13.5,
    color: colors.text.primary,
    fontWeight: '500',
  },
  advisorBtn: {
    marginTop: 2,
  },
  rightStack: {
    gap: 14,
  },
  noteComposerCard: {
    gap: 10,
  },
  composerTitle: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 16,
    fontWeight: '600',
    color: colors.text.primary,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  chipActive: {
    backgroundColor: colors.text.primary,
    borderColor: colors.text.primary,
  },
  chipText: {
    fontSize: 12.5,
    color: colors.text.secondary,
    fontWeight: '500',
  },
  chipTextActive: {
    color: colors.bg.canvas,
  },
  noteInput: {
    minHeight: 88,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 22,
    color: colors.text.primary,
  },
  timelineHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginTop: 4,
  },
  timelineTitle: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 16,
    fontWeight: '600',
    color: colors.text.primary,
  },
  timelineCount: {
    fontSize: 12.5,
    color: colors.text.secondary,
  },
  timelineList: {
    gap: 10,
  },
  timelineItem: {
    gap: 6,
  },
  timelineMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  timelineDate: {
    fontSize: 12,
    color: colors.text.secondary,
  },
  timelineContent: {
    fontSize: 14,
    color: colors.text.primary,
    lineHeight: 22,
  },
  emptyTimeline: {
    alignItems: 'center',
    paddingVertical: 22,
  },
  emptyTimelineText: {
    fontSize: 13,
    color: colors.text.secondary,
  },
  editError: { fontSize: 14, color:'#A93420', lineHeight:20, marginBottom:10 },
  formField: {
    marginBottom: 14,
  },
  formLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.text.secondary,
    marginBottom: 6,
  },
  textInput: {
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.canvas,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text.primary,
  },
  editDateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.subtle,
  },
  editDateText: {
    fontSize: 13.5,
    color: colors.text.primary,
  },
  removeDateLink: {
    fontSize: 12.5,
    color: colors.status.danger,
    fontWeight: '500',
  },
  addDateBox: {
    marginTop: 10,
    gap: 8,
    backgroundColor: colors.bg.subtle,
    padding: 12,
    borderRadius: 12,
  },
  addDateInputsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  flex1: {
    flex: 1,
  },
  modalFooterRow: {
    flexDirection: 'row',
    gap: 10,
  },
  modalCancelBtn: {
    flex: 1,
  },
  modalConfirmBtn: {
    flex: 1.4,
  },
});
