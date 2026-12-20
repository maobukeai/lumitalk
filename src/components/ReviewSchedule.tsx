import { useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { KnowledgeItem } from '../domain/types';
import { MicIcon } from './Icons';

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
        <Text style={s.heading} accessibilityRole="header">复习计划</Text>
        {dates ? <View style={s.track}>
          {(['due', 'upcoming'] as const).map(period => {
            const active = (period === 'upcoming') === future;
            const label = period === 'due' ? '待复习 ' + p.due.length : '之后 ' + p.upcoming.length;
            return <Pressable key={period} accessibilityRole="tab" accessibilityState={{ selected: active }}
              accessibilityLabel={label} hitSlop={4} onPress={() => { setView(period); setLimit(4); }}
              style={({ pressed }) => [s.period, active && s.periodOn, pressed && s.pressed]}>
              <Text style={[s.periodLabel, active && s.periodLabelOn]}>{label}</Text>
            </Pressable>;
          })}
        </View> : <Text style={s.aside}>{future ? '接下来 ' + items.length + ' 项'
          : items.length ? items.length + ' 项待复习' : '今天无待办'}</Text>}
      </View>
      <View style={s.card}>
        {!items.length ? <Text style={s.hint}>在精读里点「加入复习」，就能在这里查看下次练习时间。</Text> : null}
        {items.slice(0, limit).map((item, i) => {
          const when = item.nextReviewAt ? dateLabel(item.nextReviewAt, p.today) : '';
          const dueLabel = future ? when : when === '今天' ? '今天' : when + ' 到期';
          return <View key={item.id} style={[s.row, i > 0 && s.divider, stacked && s.stack]}>
            <Pressable accessibilityRole="button" accessibilityLabel={dueLabel + '，查看' + item.title}
              onPress={() => p.onOpen(item)} style={({ pressed }) => [s.info, !stacked && s.flex, pressed && s.pressed]}>
              <View style={s.meta}>
                <Text style={[s.date, !future && s.warm]}>{dueLabel}</Text>
                {item.bookTitle ? <Text style={s.book} numberOfLines={1}>{item.bookTitle}</Text> : null}
              </View>
              <Text style={s.title} numberOfLines={2}>{item.title}</Text>
            </Pressable>
            <View style={s.actions}>
              <Pressable accessibilityRole="button" accessibilityLabel={'抽查 ' + item.title} hitSlop={4}
                style={({ pressed }) => [s.action, pressed && s.pressed]} onPress={() => p.onQuiz(item)}>
                <Text style={s.quiz}>抽查</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={'开口练 ' + item.title} hitSlop={4}
                style={({ pressed }) => [s.action, s.call, pressed && s.pressed]} onPress={() => p.onSpeak(item)}>
                <MicIcon size={14} color="#FFFFFF" /><Text style={s.callText}>开口练</Text>
              </Pressable>
            </View>
          </View>;
        })}
        {next > 0 || items.length > 4 ? <Pressable accessibilityRole="button"
          onPress={() => setLimit(next > 0 ? limit + next : 4)}
          style={({ pressed }) => [s.more, s.divider, pressed && s.pressed]}>
          <Text style={s.quiz}>{next > 0 ? '再看 ' + next + ' 项' : '收起'}</Text>
        </Pressable> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  section: { gap: 9 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingHorizontal: 2 },
  heading: { color: '#1B211E', fontWeight: '700', fontSize: 15 },
  aside: { color: '#5A6761', fontSize: 12 },
  track: { flexDirection: 'row', backgroundColor: '#EAEDE8', padding: 3, borderRadius: 20, flexWrap: 'wrap' },
  period: { minHeight: 31, paddingHorizontal: 11, justifyContent: 'center', borderRadius: 18 },
  periodOn: { backgroundColor: '#FFFFFF' },
  periodLabel: { color: '#59655F', fontSize: 12, fontWeight: '500' },
  periodLabelOn: { color: '#155A48', fontWeight: '700' },
  card: { backgroundColor: '#FFFEFC', borderRadius: 18, borderWidth: 1, borderColor: '#E1E6DE', overflow: 'hidden' },
  hint: { color: '#56655F', fontSize: 13, lineHeight: 21, padding: 15 },
  divider: { borderTopWidth: 1, borderTopColor: '#EBEEE9' },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, paddingVertical: 13, gap: 10 },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  info: { gap: 6, minWidth: 0 },
  flex: { flex: 1 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
  date: { fontSize: 12, fontWeight: '700', color: '#176652' },
  warm: { color: '#AE481D' },
  book: { color: '#67716B', flexShrink: 1, fontSize: 11 },
  title: { color: '#21352F', fontWeight: '700', fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' },
  action: { paddingHorizontal: 11, borderRadius: 24, minHeight: 38, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF4EF' },
  quiz: { fontSize: 12, fontWeight: '700', color: '#165946' },
  call: { backgroundColor: '#136451', flexDirection: 'row', gap: 4 },
  callText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  more: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.66 },
});
