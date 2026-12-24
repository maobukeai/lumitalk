import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import type { KnowledgeItem } from '../domain/types';
import { resolveTouchHitSlop } from '../theme/tokens';
import { MicIcon } from './Icons';
import { useAppTheme } from './useAppTheme';

type Props = {
  due: readonly KnowledgeItem[];
  upcoming: readonly KnowledgeItem[];
  today: string;
  onOpen(item: KnowledgeItem): void;
  onQuiz(item: KnowledgeItem): void;
  onSpeak(item: KnowledgeItem): void;
};

function dateLabel(date: string, today: string) {
  if (date === today) return '今天';
  const [year, month, day] = date.split('-');
  return (year === today.slice(0, 4) ? '' : year + '年') + Number(month) + '月' + Number(day) + '日';
}

export function ReviewSchedule(p: Props) {
  const { width, fontScale } = useWindowDimensions();
  const { isDark, palette } = useAppTheme();
  const stacked = width / fontScale < 375;
  const [view, setView] = useState<'due' | 'upcoming' | null>(null);
  const [limit, setLimit] = useState(4);
  const future = p.upcoming.length > 0 && (!p.due.length || view === 'upcoming');
  const items = future ? p.upcoming : p.due;
  const dates = p.due.length > 0 && p.upcoming.length > 0;
  const next = Math.min(items.length - limit, 8);
  return (
    <View style={s.section}>
      <View style={s.header}>
        <Text style={[s.heading, { color: palette.ink }]} accessibilityRole="header">复习计划</Text>
        {dates ? (
          <View style={[s.track, { backgroundColor: palette.surfaceSubtle }]}>
            {(['due', 'upcoming'] as const).map(period => {
              const active = (period === 'upcoming') === future;
              const label = period === 'due' ? '待复习 ' + p.due.length : '之后 ' + p.upcoming.length;
              return (
                <Pressable
                  key={period}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={label}
                  hitSlop={resolveTouchHitSlop(36)}
                  onPress={() => { setView(period); setLimit(4); }}
                  style={({ pressed }) => [
                    s.period,
                    active && { backgroundColor: isDark ? palette.pineSoft : '#FFFFFF' },
                    pressed && s.pressed,
                  ]}
                >
                  <Text
                    style={[
                      s.periodLabel,
                      { color: active ? palette.pine : palette.muted },
                      active && s.periodLabelOn,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Text style={[s.aside, { color: palette.muted }]}>
            {future ? '接下来 ' + items.length + ' 项'
              : items.length ? items.length + ' 项待复习' : '今天无待办'}
          </Text>
        )}
      </View>
      <View
        style={[
          s.card,
          { backgroundColor: palette.surfaceTranslucent, borderColor: palette.hairline },
          Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(18px) saturate(170%)',
                WebkitBackdropFilter: 'blur(18px) saturate(170%)',
                boxShadow: isDark
                  ? '0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
                  : '0 4px 14px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
              } as unknown as ViewStyle)
            : null,
        ]}
      >
        {!items.length ? (
          <Text style={[s.hint, { color: palette.muted }]}>
            在精读里点「加入复习」，就能在这里查看下次练习时间。
          </Text>
        ) : null}
        {items.slice(0, limit).map((item, i) => {
          const when = item.nextReviewAt ? dateLabel(item.nextReviewAt, p.today) : '';
          const dueLabel = future ? when : when === '今天' ? '今天' : when + ' 到期';
          return (
            <View
              key={item.id}
              style={[
                s.row,
                i > 0 && { borderTopWidth: 1, borderTopColor: palette.hairline },
                stacked && s.stack,
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={dueLabel + '，查看' + item.title}
                onPress={() => p.onOpen(item)}
                style={({ pressed }) => [s.info, !stacked && s.flex, pressed && s.pressed]}
              >
                <View style={s.meta}>
                  <Text style={[s.date, { color: !future ? palette.warm : palette.pine }]}>{dueLabel}</Text>
                  {item.bookTitle ? (
                    <Text style={[s.book, { color: palette.subtle }]} numberOfLines={1}>
                      {item.bookTitle}
                    </Text>
                  ) : null}
                </View>
                <Text style={[s.title, { color: palette.ink }]} numberOfLines={2}>{item.title}</Text>
              </Pressable>
              <View style={s.actions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'抽查 ' + item.title}
                  hitSlop={resolveTouchHitSlop(36)}
                  style={({ pressed }) => [
                    s.action,
                    { backgroundColor: palette.pineSoft },
                    pressed && s.pressed,
                  ]}
                  onPress={() => p.onQuiz(item)}
                >
                  <Text style={[s.quiz, { color: palette.pine }]}>抽查</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={'开口练 ' + item.title}
                  hitSlop={resolveTouchHitSlop(36)}
                  style={({ pressed }) => [
                    s.action,
                    s.call,
                    { backgroundColor: palette.pine },
                    pressed && s.pressed,
                  ]}
                  onPress={() => p.onSpeak(item)}
                >
                  <MicIcon size={14} color={isDark ? '#0A0B0E' : '#FFFFFF'} />
                  <Text style={[s.callText, { color: isDark ? '#0A0B0E' : '#FFFFFF' }]}>开口练</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
        {next > 0 || items.length > 4 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => setLimit(next > 0 ? limit + next : 4)}
            style={({ pressed }) => [
              s.more,
              { borderTopWidth: 1, borderTopColor: palette.hairline },
              pressed && s.pressed,
            ]}
          >
            <Text style={[s.quiz, { color: palette.pine }]}>{next > 0 ? '再看 ' + next + ' 项' : '收起'}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  section: { gap: 12 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingHorizontal: 4 },
  heading: { color: '#1B211E', fontWeight: '700', fontSize: 16 },
  aside: { color: '#5A6761', fontSize: 12 },
  track: { flexDirection: 'row', backgroundColor: '#EAEDE8', padding: 4, borderRadius: 20, flexWrap: 'wrap' },
  period: { minHeight: 34, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 18 },
  periodOn: { backgroundColor: '#FFFFFF' },
  periodLabel: { color: '#59655F', fontSize: 12, fontWeight: '500' },
  periodLabelOn: { fontWeight: '700' },
  card: { backgroundColor: '#FFFEFC', borderRadius: 20, borderWidth: 1, borderColor: '#E1E6DE', overflow: 'hidden' },
  hint: { color: '#56655F', fontSize: 13, lineHeight: 20, padding: 16 },
  divider: { borderTopWidth: 1, borderTopColor: '#EBEEE9' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  info: { gap: 4, minWidth: 0 },
  flex: { flex: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  date: { fontSize: 12, fontWeight: '700', color: '#176652' },
  warm: { color: '#AE481D' },
  book: { color: '#67716B', flexShrink: 1, fontSize: 12 },
  title: { color: '#21352F', fontWeight: '700', fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  action: { paddingHorizontal: 12, borderRadius: 24, minHeight: 36, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF4EF' },
  quiz: { fontSize: 12, fontWeight: '700', color: '#165946' },
  call: { backgroundColor: '#136451', flexDirection: 'row', gap: 4 },
  callText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.66 },
});
