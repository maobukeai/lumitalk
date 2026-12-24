import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { TextDelivery } from '../application/textReference';
import { resolveTouchHitSlop } from '../theme/tokens';
import { BookIcon } from './Icons';
import { useAppTheme } from './useAppTheme';

/** Review only the projected excerpt, without exposing stored keys or annotations. */
export function TextReferencePanel({ delivery, book, onToggle }: {
  delivery: TextDelivery; book?: string; onToggle?: () => void;
}) {
  const { palette, isDark } = useAppTheme();
  const [expanded, setExpanded] = useState(false);
  const { reference, destination } = delivery;
  let host = '';
  try { host = new URL(destination.baseUrl).hostname; } catch { /* validated at connection */ }
  const text = reference && [reference.summary, reference.mantra, reference.coreMechanism].filter(Boolean).join('\n');
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 8px 22px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
          : '0 4px 14px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
      } as object)
    : null;

  return (
    <View style={[
      s.root,
      {
        backgroundColor: palette.pineSoft,
        borderColor: palette.pineBorder,
      },
      glassShadow,
    ]}>
      <Text style={[s.to, { color: palette.muted }]}>发送至 {host || '已配置的文字服务'} · {destination.model}</Text>
      <View style={s.line}>
        <BookIcon color={palette.pine} size={16} />
        <Text style={[s.title, { color: palette.ink }]}>{reference ? book || reference.title : '不附带书籍内容'}</Text>
        {onToggle && (
          <Pressable accessibilityRole="button" hitSlop={resolveTouchHitSlop(38)} onPress={onToggle} style={s.link}>
            <Text style={[s.linkText, { color: palette.pine }]}>{reference ? '移除书摘' : '附上本节'}</Text>
          </Pressable>
        )}
      </View>
      {text && <Text style={[s.text, { color: palette.muted }]} numberOfLines={expanded ? undefined : 4}>{text}</Text>}
      {!!text && text.length > 75 && (
        <Pressable accessibilityRole="button" hitSlop={resolveTouchHitSlop(38)} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={s.link}>
          <Text style={[s.linkText, { color: palette.pine }]}>{expanded ? '收起' : '查看完整参考内容'}</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  root: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  to: { fontSize: 12, lineHeight: 18 },
  title: { fontSize: 14, lineHeight: 20, fontWeight: '700', flex: 1 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: { fontSize: 14, lineHeight: 22 },
  link: { minHeight: 38, justifyContent: 'center', paddingHorizontal: 4, alignSelf: 'flex-start' },
  linkText: { fontSize: 13, fontWeight: '700' },
});
