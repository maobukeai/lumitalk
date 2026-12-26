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
import { useAppTheme } from '../../src/components/useAppTheme';
import { colors, radius, typography, type AppSurfacePalette } from '../../src/theme/tokens';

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
  const { palette, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(palette, isDark), [palette, isDark]);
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
  const [datesOnly, setDatesOnly] = useState(false);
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

  const openEditModal = (onlyDates = false) => {
    if (!profile) return;
    setDatesOnly(onlyDates);
    setNewDateKind('annual');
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
      <View style={styles.profileHeading}>
        <Text accessibilityRole="header" style={styles.profileName}>{profile.nickname}</Text>
        <Text style={styles.profileRelation}>{profile.relationship}</Text>
      </View>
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
            <Pressable onPress={() => openEditModal(true)} accessibilityRole="button" style={styles.editDates}>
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
        <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="记录类型">
          {(['action', 'detail', 'review'] as const).map((t) => {
            const active = noteType === t;
            const meta = NOTE_TYPE_META[t];
            return (
              <Pressable
                key={t}
                onPress={() => setNoteType(t)}
                accessibilityRole="radio"
                aria-checked={active}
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
          title="人际档案"
          onBack={handleBack}
          right={<GhostButton label="编辑资料" onPress={() => openEditModal()} />}
        />

        <TwoColLayout ratio="balanced" left={leftCol} right={rightCol} />
      </ScreenShell>

      <SheetModal
        visible={editOpen}
        onClose={() => !savingProfile && setEditOpen(false)}
        title={datesOnly ? '管理重要日期' : '编辑人物资料'}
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
        {!datesOnly && (
          <>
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
          </>
        )}

        <View style={styles.formField}>
          {(!datesOnly || editDates.length > 0) && <Text style={styles.formLabel}>重要日期列表</Text>}
          {editDates.map((d) => (
            <View key={d.id} style={styles.editDateRow}>
              <Text style={styles.editDateText}>
                {d.label} · {formatDateBadge(d)}
              </Text>
              <Pressable
                style={styles.editDates}
                accessibilityRole="button"
                accessibilityLabel={`移除日期：${d.label}`}
                onPress={() =>
                  setEditDates((prev) => prev.filter((item) => item.id !== d.id))
                }
              >
                <Text style={styles.removeDateLink}>删除</Text>
              </Pressable>
            </View>
          ))}

          <View style={styles.addDateBox}>
            <View style={styles.chipWrap} accessibilityRole="radiogroup" accessibilityLabel="日期类型">
              <Pressable
                accessibilityRole="radio"
                aria-checked={newDateKind === 'annual'}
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
                  每年重复
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="radio"
                aria-checked={newDateKind === 'once'}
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
                  单次日期
                </Text>
              </Pressable>
            </View>

            <View style={styles.addDateInputsRow}>
              <TextInput
                accessibilityLabel="日期名称" maxLength={100} value={newDateLabel}
                onChangeText={setNewDateLabel}
                placeholder="日期名称（如生日）"
                placeholderTextColor={palette.subtle}
                style={[styles.textInput, styles.dateInput]}
              />
              <TextInput
                accessibilityLabel="日期" maxLength={10} value={newDateValue}
                onChangeText={setNewDateValue}
                placeholder={
                  newDateKind === 'annual' ? '月-日，如 12-18' : '年-月-日，如 2027-12-25'
                }
                placeholderTextColor={palette.subtle}
                style={[styles.textInput, styles.dateInput]}
              />
            </View>

            <GhostButton
              label="添加到列表"
              icon={<PlusIcon size={14} color={isDark ? palette.warm : palette.warmDeep} />}
              onPress={handleAddImportantDate}
            />
          </View>
        </View>
      </SheetModal>

    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const warmAccent = isDark ? palette.warm : palette.warmDeep;
  const dangerColor = isDark ? '#FF7B66' : colors.status.danger;
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.canvas,
    },
    emptyCard: {
      alignItems: 'center',
      paddingVertical: 32,
    },
    emptyText: {
      fontSize: 14,
      color: palette.muted,
    },
    profileCard: {
      gap: 14,
    },
    profileHeading: {
      gap: 4,
    },
    profileName: {
      fontSize: 20,
      lineHeight: 28,
      fontWeight: '700',
      color: palette.ink,
    },
    profileRelation: {
      fontSize: 14,
      lineHeight: 20,
      color: palette.pine,
    },
    detailGrid: {
      gap: 10,
    },
    detailField: {
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    detailFieldLabel: {
      fontSize: 12,
      color: palette.muted,
      marginBottom: 4,
      fontWeight: '500',
    },
    detailFieldVal: {
      fontSize: 14,
      color: palette.ink,
      lineHeight: 22,
    },
    datesHeadRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginVertical: -3,
    },
    editDates: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 6,
      marginRight: -6,
    },
    editInlineLink: {
      fontSize: 12,
      color: warmAccent,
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
      color: palette.ink,
      fontWeight: '500',
    },
    advisorBtn: {
      marginTop: 4,
    },
    rightStack: {
      gap: 14,
    },
    noteComposerCard: {
      gap: 12,
    },
    composerTitle: {
      fontFamily: typography.fontFamily.serif,
      fontSize: 16,
      fontWeight: '600',
      color: palette.ink,
    },
    chipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: radius.pill,
      backgroundColor: isDark ? palette.surfaceSubtle : palette.surface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    chipActive: {
      backgroundColor: isDark ? '#18755A' : palette.ink,
      borderColor: isDark ? palette.pineBorder : palette.ink,
    },
    chipText: {
      fontSize: 12.5,
      color: palette.muted,
      fontWeight: '500',
    },
    chipTextActive: {
      color: '#FFFFFF',
      fontWeight: '600',
    },
    noteInput: {
      minHeight: 88,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      lineHeight: 22,
      color: palette.ink,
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
      color: palette.ink,
    },
    timelineCount: {
      fontSize: 12.5,
      color: palette.muted,
    },
    timelineList: {
      gap: 12,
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
      color: palette.muted,
    },
    timelineContent: {
      fontSize: 14,
      color: palette.ink,
      lineHeight: 22,
    },
    emptyTimeline: {
      alignItems: 'center',
      paddingVertical: 24,
    },
    emptyTimelineText: {
      fontSize: 13,
      color: palette.muted,
    },
    editError: { fontSize: 14, color: dangerColor, lineHeight: 20, marginBottom: 10 },
    formField: {
      marginBottom: 14,
    },
    formLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
      marginBottom: 6,
    },
    textInput: {
      minWidth: 0,
      minHeight: 44,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: isDark ? palette.surfaceSubtle : palette.canvas,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 14,
      color: palette.ink,
    },
    editDateRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: palette.hairline,
    },
    editDateText: {
      flex: 1,
      minWidth: 0,
      fontSize: 13.5,
      color: palette.ink,
    },
    removeDateLink: {
      fontSize: 12.5,
      color: dangerColor,
      fontWeight: '500',
    },
    addDateBox: {
      marginTop: 10,
      gap: 8,
      backgroundColor: palette.surfaceSubtle,
      padding: 12,
      borderRadius: 12,
    },
    addDateInputsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    dateInput: {
      flexBasis: 188,
      flexGrow: 1,
      minWidth: 0,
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
}
