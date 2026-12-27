import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { brandArtwork } from '../theme/brandArtwork';
import { presets } from '../theme/presets';
import { ChevronIcon } from './Icons';
import { useAppTheme } from './useAppTheme';

export function AppearanceButton({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const { palette, preset, icon } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel="风格与图标"
      testID="open-appearance"
      onPress={() => router.push('/appearance' as Href)}
      style={({ pressed }) => [
        s.row, compact ? [s.pill, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }] : s.entry,
        pressed && { opacity: 0.7, transform: [{ scale: 0.98 }] },
      ]}
    >
      <Image source={brandArtwork[icon].tile} accessible={false} fadeDuration={0}
        style={compact ? s.small : s.large} />
      <Text numberOfLines={1} style={[s.name, {
        fontSize: compact ? 13 : 15, color: compact ? palette.pine : palette.ink,
      }]}>风格与图标</Text>
      {!compact && <>
        <View style={s.spacer} />
        <Text numberOfLines={1} style={[s.value, { color: palette.muted }]}>{presets[preset].name}</Text>
        <ChevronIcon size={15} color={palette.subtle} />
      </>}
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  entry: { minHeight: 48 },
  pill: { alignSelf: 'center', minHeight: 38, paddingLeft: 6, paddingRight: 11, gap: 5, borderRadius: 22, borderWidth: 1 },
  small: { width: 25, height: 25, borderRadius: 7 },
  large: { width: 32, height: 32, borderRadius: 9 },
  name: { fontWeight: '600', flexShrink: 1 },
  spacer: { flex: 1 },
  value: { fontSize: 13, flexShrink: 1 },
});
