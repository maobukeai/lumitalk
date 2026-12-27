import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { BookIcon, ChevronIcon, PlusIcon, ShieldIcon } from './Icons';
import { useReduceMotion, useResponsiveLayout } from './ScreenShell';
import { presets } from '../theme/presets';
import { useAppTheme } from './useAppTheme';

interface Props {
  empty: boolean;
  onImport: () => void;
  onStore: () => void;
}

export function ShelfStart(p: Props) {
  const { isWide, height } = useResponsiveLayout();
  const { isDark, palette, preset } = useAppTheme();
  const art = presets[preset];
  const reduceMotion = useReduceMotion();
  const compact = height < 650;
  const showMobileDrawing = !isWide && !compact;
  const down = reduceMotion ? { opacity: 0.76 } : s.down;
  return (
    <View style={[s.stack, compact && { gap: 12 }]}>
      {p.empty && (
        <LinearGradient
          colors={
            preset !== 'classic'
              ? isDark ? [art.night.raised, art.night.surface, art.night.canvas] : [art.warmSoft, palette.surface, art.soft]
              : isDark
              ? ['#172421', '#141B26', '#1B1822']
              : ['#FDE9D6', '#F9F2DE', '#E0F2E9']
          }
          start={{ x: 0.1, y: 0.05 }}
          end={{ x: 1, y: 0.85 }}
          style={[
            s.welcome,
            { borderColor: palette.hairline },
            isWide && { padding: 32 },
            compact && { padding: 16, gap: 8 },
            showMobileDrawing && { alignItems: 'center' },
            Platform.OS === 'web'
              ? ({
                  boxShadow: isDark
                    ? '0 16px 38px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
                    : '0 10px 28px rgba(24, 36, 30, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
                } as unknown as ViewStyle)
              : null,
          ]}
        >
          {(isWide || showMobileDrawing) && <View pointerEvents="none" aria-hidden style={isWide && s.drawing}>
            <Svg width={isWide ? 255 : 145} height={isWide ? 204 : 116} viewBox="0 0 255 204">
              <Circle cx="132" cy="102" r="97" fill="#FFFFFF" fillOpacity={isDark ? '.09' : '.42'} />
              <Circle cx="132" cy="102" r="82" fill="none" stroke="#FFF" strokeOpacity={isDark ? '.22' : '1'} strokeWidth="1.3" />
              <Path d="M53 141h144q18 0 18 17t-18 17H53Z" fill={preset === 'classic' ? '#135B4F' : art.deep} />
              <Path d="M55 147h140q13 0 13 11t-13 11H55q8-9 0-22" fill="#FFF4DA" />
              <Path d="M193 112H70q-16 0-16 14t16 15h123Z" fill="#EC8049" />
              <Path d="M192 118H71q-10 0-10 8t10 9h121q-7-9 0-17" fill="#FFF7E8" />
              <Path d="M172 124h-14v29l7-6 7 6Z" fill="#FFC668" />
              <Path d="M43 77q29-22 85 15 44-34 87-17l-2 17q-31-6-81 20h-8Q80 89 49 96Z" fill={preset === 'classic' ? '#3C9D85' : art.light} />
              <Path d="M50 58q31-7 78 34 39-41 80-33l3 24q-39-9-83 26-44-32-76-23Z" fill="#FFF9EA" />
              <Path d="M128 93v15M65 69q24 3 45 20 M148 88q25-18 47-19" stroke="#E4CDAA" strokeWidth="2" fill="none" strokeLinecap="round" />
              <Path d="M106 20h47q10 0 10 10v19q0 10-10 10h-16l-13 11V59h-18q-10 0-10-10V30q0-10 10-10" fill={preset === 'classic' ? '#F79A46' : art.warm} />
              <Path d="M117 35v4m24-4v4m-17 4q5 6 10 0" stroke="#523322" strokeWidth="3.5" strokeLinecap="round" fill="none" />
              <Path d="M42 101q2 11 12 13-10 2-12 12-2-10-12-12 10-2 12-13M197 26q1 8 9 10-8 1-9 9-1-8-9-9 8-2 9-10" fill="#ECB056" />
            </Svg>
          </View>}
          {!showMobileDrawing && <View style={[s.icon, compact && { width: 40, height: 40 }, { backgroundColor: isDark ? 'rgba(76, 224, 168, 0.16)' : 'rgba(255, 255, 255, 0.84)' }]}>
            <BookIcon size={24} color={palette.pine} />
          </View>}
          <Text accessibilityRole="header" style={[s.title, { color: palette.ink }, showMobileDrawing && s.center]}>把喜欢的书带进对话</Text>
          <Text style={[s.desc, { color: palette.muted }, showMobileDrawing && s.center]}>导入电子书或粘贴一段文字，就能开始阅读、跟读和练习表达。</Text>
          <View style={[s.actions, showMobileDrawing && { alignSelf: 'center', width: '100%' }]}>
            <Pressable
              onPress={p.onImport}
              accessibilityRole="button"
              accessibilityLabel="导入本地图书"
              style={({ pressed }) => [
                s.action,
                s.primary,
                { backgroundColor: palette.pine },
                pressed && down,
              ]}
            >
              <PlusIcon color={isDark ? '#0A0B0E' : '#FFFFFF'} size={16} />
              <Text style={[s.actionText, { color: isDark ? '#0A0B0E' : '#FFFFFF' }]}>导入图书</Text>
            </Pressable>
            <Pressable
              onPress={p.onStore}
              accessibilityRole="button"
              accessibilityLabel="去书城挑书"
              style={({ pressed }) => [
                s.action,
                s.secondary,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.10)' : 'rgba(255, 255, 255, 0.88)',
                  borderWidth: 1,
                  borderColor: palette.hairline,
                },
                pressed && down,
              ]}
            >
              <Text style={[s.actionText, { color: palette.pine }]}>去书城</Text>
              <ChevronIcon size={15} color={palette.pine} />
            </Pressable>
          </View>
        </LinearGradient>
      )}
      {p.empty && (
        <View
          style={[
            s.note,
            compact && { padding: 12 },
            {
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.hairline,
            },
          ]}
        >
          <ShieldIcon color={palette.pine} size={16} />
          <Text style={[s.info, { color: palette.muted }]}>
            导入内容默认仅在本机使用。支持 EPUB、PDF、DOCX、Markdown 和 TXT。
          </Text>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  center: { textAlign: 'center' },
  drawing: { position: 'absolute', right: '7%', top: '50%', transform: [{ translateY: -102 }] },
  stack: { gap: 16, paddingBottom: 16 },
  welcome: { borderRadius: 24, padding: 20, gap: 12, alignItems: 'flex-start', borderWidth: 1 },
  icon: { width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  title: { fontSize: 22, lineHeight: 30, fontWeight: '800', color: '#21372F' },
  desc: { fontSize: 14, color: '#48645A', lineHeight: 22, maxWidth: 450 },
  actions: { flexDirection: 'row', gap: 12, alignSelf: 'stretch', maxWidth: 384, paddingTop: 8 },
  action: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, borderRadius: 24 },
  primary: { flex: 1.15, backgroundColor: '#195E47' },
  secondary: { flex: 1, backgroundColor: '#FFFFFFDE' },
  actionText: { color: '#195E47', fontSize: 14, fontWeight: '700' },
  note: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', padding: 16, borderRadius: 16, borderWidth: 1, backgroundColor: '#FFFFFFB8' },
  info: { color: '#52665E', flex: 1, fontSize: 12.5, lineHeight: 19 },
  down: { opacity: 0.76, transform: [{ scale: 0.98 }] },
});
