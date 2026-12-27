import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { CompassIcon, PlusIcon } from '../Icons';
import { useReduceMotion, useResponsiveLayout } from '../ScreenShell';
import { presets } from '../../theme/presets';
import { useAppTheme } from '../useAppTheme';

/** An open book and a compass, drawn at the actual size of the available column. */
function LibraryDrawing({ width, dark }: { width: number; dark: boolean }) {
  const { preset } = useAppTheme();
  const art = presets[preset];
  const classic = preset === 'classic';
  return (
    <View pointerEvents="none" aria-hidden>
      <Svg width={width} height={width * 0.68} viewBox="0 0 300 204" fill="none">
        <Circle cx="146" cy="100" r="97" fill={dark ? '#E1FFEF' : '#FFFFFF'} fillOpacity={dark ? 0.06 : 0.5} />
        <Circle cx="146" cy="100" r="82" stroke="#FFFFFF" strokeOpacity={dark ? 0.22 : 1} strokeWidth="1.4" />
        <Ellipse cx="149" cy="179" rx="116" ry="10" fill={classic ? '#12543E' : art.deep} opacity={0.12} />
        <Circle cx="143" cy="74" r="43" fill={classic ? '#FFB666' : art.warm} />
        <Path d="M97 72q-7-14-20-6Q63 48 52 70H37q-7 0-7 7h77q-1-5-10-5Z" fill="#FFF9EC" />
        <Path d="M39 147h179q17 0 17 16t-17 16H39q8-17 0-32Z" fill={classic ? '#216957' : art.deep} />
        <Path d="M46 153h170q12 0 12 10t-12 10H46q6-10 0-20Z" fill="#FFFAED" />
        <Path d="M56 162h138" stroke="#E6D7BE" strokeWidth="2" />
        <Path d="M31 106q62-11 115 28 42-33 110-27l-6 26q-55-10-98 16h-15q-49-27-99-16Z" fill="#F08446" />
        <Path d="M41 95q61-5 105 39 39-39 100-40l2 33q-51-6-102 18-45-23-100-18Z" fill="#F7DCB5" />
        <Path d="M49 75q50-3 97 48 44-48 94-45l-2 46q-45-7-92 18-43-26-94-19Z" fill="#FFFBEF" />
        <Path d="M146 122v20m-78-49q34 3 61 27m-60-13q28 2 45 12m46 3q25-23 59-27" stroke="#DFCCA8" strokeWidth="2.3" strokeLinecap="round" />
        <Path d="M99 136h16v37l-8-6-8 6Z" fill="#F59B42" />
        <Circle cx="225" cy="121" r="43" fill={classic ? '#165343' : art.deep} />
        <Circle cx="225" cy="117" r="40" fill="#FFF5D9" stroke={classic ? '#2F937C' : art.light} strokeWidth="5" />
        <Path d="M225 84v6m0 54v6m-33-33h6m54 0h6" stroke={classic ? '#357865' : art.primary} strokeWidth="3" strokeLinecap="round" />
        <Path d="m245 96-13 28-14-14Z" fill="#F27C42" />
        <Path d="m205 138 13-28 14 14Z" fill={classic ? '#277B68' : art.primary} />
        <Circle cx="225" cy="117" r="4" fill="#FFFBEF" />
        <Path d="M218 25q1 12 13 13-12 1-13 13-1-12-13-13 12-1 13-13M26 124q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9" fill="#E7A342" />
        <Path d="M136 20v-9m-40 32-8-6m92 0 7-7" stroke={classic ? '#EE8745' : art.warm} strokeWidth="4" strokeLinecap="round" />
      </Svg>
    </View>
  );
}

export function BookSourceWelcome({ onDiscover, onImport }: { onDiscover: () => void; onImport: () => void }) {
  const { width, height, isWide } = useResponsiveLayout();
  const { fontScale } = useWindowDimensions();
  const { isDark, palette, preset } = useAppTheme();
  const art = presets[preset];
  const reduceMotion = useReduceMotion();
  const row = width >= 640;
  const compact = width < 390 || (row && width < 780);
  const short = height < 500;
  const drawingWidth = row ? (short ? 156 : isWide ? 280 : 198) : height < 650 ? 154 : 204;
  const primaryInk = isDark ? palette.canvas : '#fff';
  const pressedStyle = reduceMotion ? styles.dim : styles.press;

  return (
    <LinearGradient
      colors={preset === 'classic'
        ? isDark ? ['#142723', '#141E25', '#241F20'] : ['#E1F3EB', '#F6F4E4', '#FDEAD6']
        : isDark ? [art.night.raised, art.night.surface, art.night.canvas] : [art.soft, palette.surface, art.warmSoft]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0.8 }}
      style={[
        styles.welcome,
        { borderColor: palette.hairline },
        row && styles.row,
        isWide && styles.wide,
        short && styles.short,
      ]}
    >
      <LibraryDrawing width={drawingWidth} dark={isDark} />
      <View style={[styles.copy, row && styles.rowCopy, short && { gap: 6 }]}>
        <Text accessibilityRole="header" style={[styles.title, { color: palette.ink }, isWide && styles.wideTitle]}>
          连接你的在线书源
        </Text>
        <Text style={[styles.description, { color: palette.muted }, !row && styles.center]}>
          晴语不内置书库。你可以添加公开的 OPDS 书源，也可以导入本地电子书。
        </Text>
        <View style={[styles.actions, fontScale > 1.25 && compact && styles.stacked]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="发现精选书源"
            onPress={onDiscover}
            style={({ pressed }) => [
              styles.action, { backgroundColor: palette.pine }, pressed && pressedStyle,
            ]}
          >
            <CompassIcon size={17} color={primaryInk} />
            <Text style={[styles.label, { color: primaryInk }]}>{compact ? '发现书源' : '发现精选书源'}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="导入本地图书"
            onPress={onImport}
            style={({ pressed }) => [
              styles.action, styles.secondary,
              { backgroundColor: palette.surfaceTranslucent, borderColor: palette.pineBorder },
              pressed && pressedStyle,
            ]}
          >
            <PlusIcon size={16} color={palette.pine} />
            <Text style={[styles.label, { color: palette.pine }]}>{compact ? '本地导入' : '导入本地图书'}</Text>
          </Pressable>
        </View>
      </View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  welcome: { borderRadius: 24, borderWidth: 1, alignItems: 'center', padding: 20, gap: 14 },
  row: { flexDirection: 'row-reverse', justifyContent: 'space-between', padding: 24, gap: 22 },
  wide: { paddingHorizontal: '6%', paddingVertical: 36 },
  short: { paddingHorizontal: 18, paddingVertical: 14 },
  copy: { width: '100%', maxWidth: 440, alignItems: 'center', gap: 10 },
  rowCopy: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  title: { fontSize: 21, fontWeight: '800', lineHeight: 30 },
  wideTitle: { fontSize: 26, lineHeight: 36 },
  description: { fontSize: 14, lineHeight: 22 },
  center: { textAlign: 'center' },
  actions: { width: '100%', maxWidth: 364, flexDirection: 'row', gap: 10, paddingTop: 8 },
  stacked: { flexDirection: 'column' },
  action: { flexGrow: 1, flexBasis: 0, minHeight: 48, flexDirection: 'row', gap: 5, borderRadius: 26, justifyContent: 'center', alignItems: 'center' },
  secondary: { borderWidth: 1 },
  label: { fontSize: 14, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  dim: { opacity: 0.78 },
  press: { opacity: 0.8, transform: [{ scale: 0.98 }] },
});
