import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { DownloadQuality } from '../../infrastructure/offline/model';

const choices = [
  ['best', '最高可播'], ['1080', '1080p'], ['720', '720p'], ['compatible', '兼容优先'],
] as const;

export function DownloadQualityBar({ quality, onChange, accent, tint, muted }: {
  quality: DownloadQuality;
  onChange: (value: DownloadQuality) => void;
  accent: string;
  tint: string;
  muted: string;
}) {
  const hint = quality === 'best' ? '优先本机可播的最高档'
    : quality === 'compatible' ? '优先常见的 AVC 编码'
    : '优先 ' + quality + 'p 以内，均超出时选最低档';
  return (
    <View style={styles.container}>
      <Text style={[styles.hint, { color: muted }]}>下载偏好 · {hint}，单档按原片保存</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="下载画质" style={styles.row}>
        {choices.map(([value, label]) => (
          <Pressable key={value} testID={'download-quality-' + value}
            accessibilityRole="radio" accessibilityState={{ checked: value === quality }}
            onPress={() => onChange(value)}
            style={({ pressed }) => [styles.option, value === quality && { backgroundColor: tint },
              pressed && { opacity: 0.65 }]}>
            <Text style={[styles.label, { color: value === quality ? accent : muted }]}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { paddingVertical: 6, gap: 4 },
  hint: { fontSize: 11, lineHeight: 16 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  option: { minHeight: 36, flexGrow: 1, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  label: { fontSize: 12, fontWeight: '600' },
});
