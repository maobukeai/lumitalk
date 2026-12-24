import { ContentReport } from './ContentReport';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckIcon, RefreshIcon, ShieldIcon, SoundWaveIcon, SparkIcon } from './Icons';
import { useAppTheme } from './useAppTheme';
import { resolveTouchHitSlop } from '../theme/tokens';
import type { VoiceTranscriptEntry } from '../domain/types';

type Props = {
  duration: string;
  utterances: VoiceTranscriptEntry[];
  notice: string | null;
  connected: boolean;
  busy: boolean;
  playingKey: string | null;
  onPlay: (key: string, uri: string) => void;
  onFeedback: () => void;
  onRetry: () => void;
  onDone: () => void;
};

export function CallSummary(p: Props) {
  const { palette, isDark } = useAppTheme();
  const [index, choose] = useState(0);
  const turn = p.utterances[index];
  const count = p.utterances.length;
  const key = 'recap-' + index;
  const playing = p.playingKey === key;
  const feedback = p.connected ? 'AI 复盘' : '连接文字 AI';
  const canReview = count > 0;
  const primaryBg = isDark ? '#18755A' : palette.pine;
  const cardShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 14px 34px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 6px 22px rgba(25, 74, 59, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
      } as object)
    : null;

  return (
    <View style={s.wrap}>
      <View style={[
        s.card,
        {
          backgroundColor: palette.surfaceTranslucent,
          borderColor: palette.hairline,
        },
        cardShadow,
      ]}>
        <View style={s.header}>
          <View style={[s.check, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}>
            <CheckIcon size={18} color={palette.pine} />
          </View>
          <Text style={[s.title, { color: palette.ink }]}>通话已结束</Text>
          <Text style={[s.saved, { color: palette.muted }]}>已保存到本机</Text>
        </View>
        <View style={[s.stats, { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline }]}>
          <View style={s.column}>
            <Text style={[s.value, { color: palette.ink }]}>{p.duration}</Text>
            <Text style={[s.label, { color: palette.muted }]}>通话时长</Text>
          </View>
          <View style={[s.divider, { backgroundColor: palette.hairlineStrong }]} />
          <View style={s.column}>
            <Text style={[s.value, { color: palette.ink }]}>{count}</Text>
            <Text style={[s.label, { color: palette.muted }]}>我的发言</Text>
          </View>
          <View style={[s.divider, { backgroundColor: palette.hairlineStrong }]} />
          <View style={s.column}>
            <Text style={[s.value, { color: palette.ink }]}>{p.utterances.filter(t => !!t.audioUri).length}</Text>
            <Text style={[s.label, { color: palette.muted }]}>可听原声</Text>
          </View>
        </View>
        {turn && (
          <View style={[
            s.excerpt,
            {
              backgroundColor: isDark ? palette.warmSoft : '#FBF3E9',
              borderColor: palette.warmBorder,
            },
          ]}>
            <View style={s.header}>
              <Text style={[s.heading, { color: isDark ? palette.warm : '#94521D' }]}>
                {turn.inputSource === 'typed' ? '我打的字' : '我说的话'}   {index + 1} / {count}
              </Text>
              {turn.audioUri && (
                <Pressable accessibilityRole="button" hitSlop={resolveTouchHitSlop(36)}
                  onPress={() => p.onPlay(key, turn.audioUri!)} style={s.link}>
                  <SoundWaveIcon size={15} color={palette.pine} />
                  <Text style={[s.linkText, { color: palette.pine }]}>{playing ? '停止回听' : '听我的原声'}</Text>
                </Pressable>
              )}
            </View>
            <Text selectable style={[s.quote, { color: palette.ink }]}>{turn.text}</Text>
            {count > 1 && (
              <View style={s.row}>
                {[-1, 1].map(step => {
                  const next = index + step;
                  const disabled = next < 0 || next >= count;
                  return (
                    <Pressable key={step} accessibilityRole="button" disabled={disabled}
                      hitSlop={resolveTouchHitSlop(40)}
                      style={({ pressed }) => [
                        s.turn,
                        { backgroundColor: palette.glassPillBg, borderColor: palette.hairline },
                        disabled && s.disabled,
                        pressed && !disabled && s.down,
                      ]}
                      onPress={() => {
                        if (playing && turn.audioUri) p.onPlay(key, turn.audioUri);
                        choose(next);
                      }}>
                      <Text style={[s.linkText, { color: palette.pine }]}>{step < 0 ? '上一句' : '下一句'}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        )}
        {canReview && (
          <Pressable onPress={p.onFeedback} disabled={p.busy}
            accessibilityRole="button" accessibilityLabel={feedback}
            style={({ pressed }) => [
              s.action,
              {
                backgroundColor: primaryBg,
                borderColor: isDark ? palette.pineBorder : 'transparent',
                borderWidth: isDark ? 1 : 0,
              },
              (pressed || p.busy) && s.down,
            ]}>
            {p.busy ? <ActivityIndicator color="#FFFFFF" /> : <SparkIcon size={18} color="#FFFFFF" />}
            <Text style={s.primaryText}>{feedback}</Text>
          </Pressable>
        )}
        <View style={s.notice}>
          <ShieldIcon color={palette.muted} size={14} />
          <Text style={[s.tip, { color: palette.muted }]}>
            {p.notice || (canReview ? '通话时已发送实时音频。复盘只发送你确认的文字。' : '没有收到你的发言。再试一次，接通后直接开口。')}
          </Text>
        </View>
      </View>
      <View style={s.row}>
        <Pressable accessibilityRole="button" onPress={p.onRetry} disabled={p.busy}
          style={({ pressed }) => [
            s.action,
            s.flexAction,
            canReview
              ? { backgroundColor: palette.pineSoft, borderWidth: 1, borderColor: palette.pineBorder }
              : { backgroundColor: primaryBg, borderWidth: isDark ? 1 : 0, borderColor: palette.pineBorder },
            pressed && s.down,
          ]}>
          <RefreshIcon color={canReview ? palette.pine : '#FFFFFF'} size={16} />
          <Text style={canReview ? [s.linkText, { color: palette.pine }] : s.primaryText}>再练一次</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={p.onDone} disabled={p.busy}
          style={({ pressed }) => [
            s.action,
            s.flexAction,
            {
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.hairlineStrong,
              borderWidth: 1,
            },
            pressed && s.down,
          ]}>
          <Text style={[s.linkText, { color: palette.ink }]}>完成练习</Text>
        </Pressable>
      </View>
      <ContentReport area="voice" tint={palette.muted} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 16 },
  card: { padding: 20, gap: 16, borderRadius: 24, borderWidth: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  check: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontWeight: '700', fontSize: 18, flexGrow: 1 },
  saved: { fontSize: 12, fontWeight: '500' },
  stats: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderRadius: 16, borderWidth: 1 },
  column: { flex: 1, alignItems: 'center', gap: 4 },
  divider: { height: 28, width: 1 },
  value: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  label: { fontSize: 12, fontWeight: '500' },
  excerpt: { padding: 16, gap: 8, borderRadius: 18, borderWidth: 1 },
  quote: { fontSize: 16, lineHeight: 26, fontWeight: '500' },
  heading: { fontSize: 12, fontWeight: '700', flexGrow: 1, paddingVertical: 4 },
  link: { minHeight: 36, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  linkText: { fontWeight: '700', fontSize: 14 },
  row: { flexDirection: 'row', gap: 12 },
  turn: { flex: 1, minHeight: 40, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.35 },
  action: { minHeight: 48, borderRadius: 20, justifyContent: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16 },
  flexAction: { flex: 1 },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  down: { opacity: 0.78 },
  notice: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  tip: { fontSize: 12, lineHeight: 18, flex: 1 },
});
