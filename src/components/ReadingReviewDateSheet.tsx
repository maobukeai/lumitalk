import { useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { addDaysToLocalDate, REVIEW_INTERVAL_DAYS } from '../domain/knowledgeEngine';
import type { KnowledgeItem } from '../domain/types';
import { useAppStore } from '../state/useAppStore';
import { CheckIcon } from './Icons';
import { PrimaryButton, SheetModal } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

type Props = {
  current: KnowledgeItem;
  onClose(): void;
};

/** 精读、正文和自测共享同一个明确的加入动作。只看答案或标已读不会改动排期。 */
export function useReadingReview(card: KnowledgeItem | null | undefined) {
  const mark = useAppStore(s => s.markKnowledgeUnderstood);
  const [current, setCurrent] = useState<KnowledgeItem | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const personal = card?.source === 'user' && !!card.rawSourceText;
  const join = card?.mastery === 'new' || (personal && card?.mastery === 'learning' && !card.nextReviewAt);
  const date = !join && personal ? card?.nextReviewAt ?? null : null;
  const plan = useMemo(() => join || date ? { date, saving } : null, [join, date, saving]);
  const close = () => setCurrent(null);
  const open = async () => {
    if (busy.current || !card || !plan) return;
    if (date) {
      setCurrent(card);
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      await mark(card.id, card);
    } catch {
      useAppStore.getState().showToast('复习计划未能更新，请重新打开本节后再试。', 'error');
    } finally {
      setSaving(false);
      busy.current = false;
    }
  };
  const sheet = current && <ReadingReviewDateSheet key={current.id} current={current} onClose={close} />;
  return { plan, saving, open, close, sheet };
}

function ReadingReviewDateSheet({ current, onClose }: Props) {
  const { palette, isDark } = useAppTheme();
  const today = useAppStore(s => s.todayDate);
  const reschedule = useAppStore(s => s.rescheduleReadingReview);
  const [selection, setSelection] = useState({ today, date: current.nextReviewAt });
  const changedDay = selection.today !== today;
  const date = changedDay ? null : selection.date;
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const changed = !!date && date > today && date !== current.nextReviewAt;
  const accent = isDark ? palette.pine : '#10634E';

  const save = async () => {
    if (locked.current || !date || !changed) return;
    locked.current = true;
    setWorking(true);
    setError('');
    try {
      await reschedule(current, date, selection.today);
      onClose();
      useAppStore.getState().showToast('下次复习 ' + date, 'success');
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      setError(/已更新|请选今天|请先在原文/.test(message) ? message : '暂时无法调整复习日期，请重试。');
    } finally {
      setWorking(false);
      locked.current = false;
    }
  };

  return (
    <SheetModal
      visible
      title="调整复习日期"
      subtitle={current.title}
      onClose={() => { if (!locked.current) onClose(); }}
      footer={
        <PrimaryButton label="保存日期" disabled={working || !changed} loading={working}
          onPress={() => void save()} />
      }
    >
      <View style={s.stack}>
        <Text accessibilityLiveRegion="polite" style={[s.caption, { color: palette.muted }]}>
          原定 {current.nextReviewAt} 复习。{changedDay ? '日期已更新，请重新选择。' : '改期会保留掌握度和积分。'}
        </Text>
        <View accessibilityRole="radiogroup" accessibilityLabel="下次复习日期" style={s.options}>
          {REVIEW_INTERVAL_DAYS.map(days => {
            const target = addDaysToLocalDate(today, days);
            const label = days === 1 ? '明天' : days + ' 天后';
            const selected = date === target;
            const color = selected ? accent : palette.ink;
            return (
              <Pressable key={days} testID={'review-date-' + days} accessibilityRole="radio"
                aria-checked={selected} accessibilityLabel={label + '，' + target}
                disabled={working} onPress={() => { setError(''); setSelection({ today, date: target }); }}
                style={({ pressed }) => [
                  s.option, { backgroundColor: selected ? palette.pineSoft : palette.surfaceSubtle,
                    borderColor: selected ? accent : 'transparent' }, pressed && s.pressed,
                ]}>
                <Text style={[s.label, { color }]}>{label}</Text>
                <Text style={[s.date, { color: selected ? accent : palette.muted }]}>{target}</Text>
                <View style={s.check}>{selected ? <CheckIcon size={17} color={accent}/> : null}</View>
              </Pressable>
            );
          })}
        </View>
        {!changedDay && !!error && <Text accessibilityRole="alert" style={[s.caption, { color: isDark ? palette.warm : palette.warmDeep }]}>{error}</Text>}
      </View>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  stack: { gap: 14 },
  caption: { fontSize: 14, lineHeight: 21 },
  options: { gap: 6 },
  option: {
    flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 6,
    paddingVertical: 10, paddingHorizontal: 14, borderRadius: 15, borderWidth: 1,
  },
  label: { flex: 1, fontSize: 15, fontWeight: '600' },
  date: { flexShrink: 1, fontSize: 14, lineHeight: 22, fontVariant: ['tabular-nums'] },
  check: { width: 18, alignItems: 'center' },
  pressed: { opacity: 0.72 },
});
