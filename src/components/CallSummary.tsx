import { ContentReport } from './ContentReport';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckIcon, RefreshIcon, ShieldIcon, SoundWaveIcon, SparkIcon } from './Icons';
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
  const [index, choose] = useState(0);
  const turn = p.utterances[index];
  const count = p.utterances.length;
  const key = 'recap-' + index;
  const playing = p.playingKey === key;
  const feedback = p.connected ? 'AI 复盘' : '连接文字 AI';
  const canReview = count > 0;
  return (
    <View style={s.wrap}>
      <View style={s.card}>
        <View style={s.header}>
          <View style={s.check}><CheckIcon size={18} color="#116650" /></View>
          <Text style={s.title}>通话已结束</Text>
          <Text style={s.saved}>已保存到本机</Text>
        </View>
        <View style={s.stats}>
          <View style={s.column}>
            <Text style={s.value}>{p.duration}</Text>
            <Text style={s.label}>通话时长</Text>
          </View>
          <View style={s.divider} />
          <View style={s.column}>
            <Text style={s.value}>{count}</Text>
            <Text style={s.label}>我的发言</Text>
          </View>
          <View style={s.divider} />
          <View style={s.column}>
            <Text style={s.value}>{p.utterances.filter(t => !!t.audioUri).length}</Text>
            <Text style={s.label}>可听原声</Text>
          </View>
        </View>
        {turn && <View style={s.excerpt}>
          <View style={s.header}>
            <Text style={s.heading}>{turn.inputSource === 'typed' ? '我打的字' : '我说的话'}   {index + 1} / {count}</Text>
            {turn.audioUri && (
              <Pressable accessibilityRole="button" hitSlop={6}
                onPress={() => p.onPlay(key, turn.audioUri!)} style={s.link}>
                <SoundWaveIcon size={15} color="#10644F" />
                <Text style={s.linkText}>{playing ? '停止回听' : '听我的原声'}</Text>
              </Pressable>
            )}
          </View>
          <Text selectable style={s.quote}>{turn.text}</Text>
          {count > 1 && <View style={s.row}>
            {[-1, 1].map(step => {
              const next = index + step;
              const disabled = next < 0 || next >= count;
              return <Pressable key={step} accessibilityRole="button" disabled={disabled}
                style={[s.turn, disabled && s.disabled]} onPress={() => {
                  if (playing && turn.audioUri) p.onPlay(key, turn.audioUri);
                  choose(next);
                }}><Text style={s.linkText}>{step < 0 ? '上一句' : '下一句'}</Text></Pressable>;
            })}
          </View>}
        </View>}
        {canReview && <Pressable onPress={p.onFeedback} disabled={p.busy}
          accessibilityRole="button" accessibilityLabel={feedback}
          style={({ pressed }) => [s.action, s.primary, (pressed || p.busy) && s.down]}>
          {p.busy ? <ActivityIndicator color="white" /> : <SparkIcon size={18} color="white" />}
          <Text style={s.primaryText}>{feedback}</Text>
        </Pressable>}
        <View style={s.notice}>
          <ShieldIcon color="#53736A" size={14} />
          <Text style={s.tip}>
            {p.notice || (canReview ? '通话时已发送实时音频。复盘只发送你确认的文字。' : '没有收到你的发言。再试一次，接通后直接开口。')}
          </Text>
        </View>
      </View>
      <View style={s.row}>
        <Pressable accessibilityRole="button" onPress={p.onRetry} disabled={p.busy}
          style={({ pressed }) => [s.action, s.retry, !canReview && s.primary, pressed && s.down]}>
          <RefreshIcon color={canReview ? '#12654F' : '#FFF'} size={16} />
          <Text style={canReview ? s.linkText : s.primaryText}>再练一次</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={p.onDone} disabled={p.busy}
          style={({ pressed }) => [s.action, s.finish, pressed && s.down]}>
          <Text style={s.linkText}>完成练习</Text>
        </Pressable>
      </View>
      <ContentReport area="voice"/>
    </View>
  );
}

const s = StyleSheet.create({
  wrap:{ gap:14 },
  card:{ padding:18, gap:17, backgroundColor:'#FFFEFC', borderRadius:26, borderWidth:1, borderColor:'#E7EAE6' },
  header:{ flexDirection:'row', alignItems:'center', gap:8, flexWrap:'wrap' },
  check:{ backgroundColor:'#DCF3E9', padding:6, borderRadius:20 },
  title:{ color:'#223D35', fontWeight:'700', fontSize:18, flexGrow:1 },
  saved:{ fontSize:12, color:'#52756A' },
  stats:{ flexDirection:'row', alignItems:'center', paddingVertical:4 },
  column:{ flex:1, alignItems:'center', gap:4 },
  divider:{ height:26, width:1, backgroundColor:'#E9EDEB' },
  value:{ color:'#153E34', fontSize:23, fontWeight:'700', fontVariant:['tabular-nums'] },
  label:{ color:'#677870', fontSize:12 },
  excerpt:{ padding:14, paddingTop:9, gap:6, backgroundColor:'#FBF3E9', borderRadius:18 },
  quote:{ color:'#2C362E', fontSize:17, lineHeight:27, fontWeight:'500' },
  heading:{ fontSize:12, fontWeight:'600', color:'#94521D', flexGrow:1, paddingVertical:6 },
  link:{ minHeight:35, flexDirection:'row', alignItems:'center', gap:5 },
  linkText:{ color:'#10644F', fontWeight:'700', fontSize:14 },
  row:{ flexDirection:'row', gap:10 },
  turn:{ paddingTop:7, flex:1, minHeight:34, alignItems:'center' },
  disabled:{ opacity:0.35 },
  action:{ minHeight:49, borderRadius:20, justifyContent:'center', flexDirection:'row', alignItems:'center', gap:6 },
  primary:{ backgroundColor:'#10644F' },
  primaryText:{ color:'white', fontSize:16, fontWeight:'700' },
  down:{ opacity:0.78 },
  notice:{ flexDirection:'row', gap:5, alignItems:'center' },
  tip:{ color:'#526B63', fontSize:12, lineHeight:18, flex:1 },
  retry:{ flex:1, backgroundColor:'#E1EFE8' },
  finish:{ flex:1, borderColor:'#D8E5DF', borderWidth:1, backgroundColor:'white' },
});
