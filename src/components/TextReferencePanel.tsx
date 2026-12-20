import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { TextDelivery } from '../application/textReference';
import { BookIcon } from './Icons';

/** Review only the projected excerpt, without exposing stored keys or annotations. */
export function TextReferencePanel({ delivery, book, onToggle }: {
  delivery: TextDelivery; book?: string; onToggle?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { reference, destination } = delivery;
  let host = '';
  try { host = new URL(destination.baseUrl).hostname; } catch { /* validated at connection */ }
  const text = reference && [reference.summary, reference.mantra, reference.coreMechanism].filter(Boolean).join('\n');
  return (
    <View style={s.root}>
      <Text style={s.to}>发送至 {host || '已配置的文字服务'} · {destination.model}</Text>
      <View style={s.line}>
        <BookIcon color="#0E684D" size={16}/>
        <Text style={s.title}>{reference ? book || reference.title : '不附带书籍内容'}</Text>
        {onToggle && <Pressable accessibilityRole="button" onPress={onToggle} style={s.link}>
          <Text style={s.linkText}>{reference ? '移除书摘' : '附上本节'}</Text>
        </Pressable>}
      </View>
      {text && <Text style={s.text} numberOfLines={expanded ? undefined : 4}>{text}</Text>}
      {!!text && text.length > 75 &&
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} onPress={() => setExpanded(!expanded)} style={s.link}>
          <Text style={s.linkText}>{expanded ? '收起' : '查看完整参考内容'}</Text>
        </Pressable>}
    </View>
  );
}
const s = StyleSheet.create({
  root: { backgroundColor:'#EDF6EF', borderRadius:19, paddingHorizontal:15, paddingVertical:14, gap:6 },
  to: { color:'#476456', fontSize:12, lineHeight:18 },
  title: { color:'#124837', fontSize:14, lineHeight:20, fontWeight:'600', flex:1 },
  line: { flexDirection:'row', alignItems:'center', gap:7 },
  text: { color:'#314E43', fontSize:14, lineHeight:23 },
  link: { minHeight:38, justifyContent:'center', paddingHorizontal:3 },
  linkText: { fontSize:13, fontWeight:'600', color:'#116449' },
});
