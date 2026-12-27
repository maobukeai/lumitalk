import { useRouter, type Href } from 'expo-router';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type ViewStyle } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { presets, tint } from '../theme/presets';
import { resolveTouchHitSlop } from '../theme/tokens';
import { BookIcon, ClockIcon, CompassIcon, MicIcon, SoundWaveIcon } from './Icons';
import { useReduceMotion, useResponsiveLayout } from './ScreenShell';
import { useAppTheme } from './useAppTheme';

function ListeningSun({ animate }: { animate: boolean }) {
  const { preset } = useAppTheme();
  const color = presets[preset];
  const classic = preset === 'classic';
  return (
    <View
      pointerEvents="none"
      style={s.art}
      {...(Platform.OS === 'web' && animate
        ? ({ dataSet: { careSun: '1' } } as Record<string, unknown>)
        : {})}
    >
      <Svg viewBox="0 0 170 138" width="100%" height="100%">
        <Circle cx={92} cy={79} r={75} fill={classic ? '#29775F' : color.primary} />
        <Circle cx={92} cy={79} r={61} fill={classic ? '#408A72' : color.light} opacity={classic ? 1 : 0.7} />
        <Path
          d="M24 38l3-8 3 8 8 3-8 3-3 8-3-8-8-3Z M141 24l2-6 2 6 6 2-6 2-2 6-2-6-6-2Z"
          fill="#FFDB98"
        />
        <Path d="M55 77a37 37 0 0 1 74 0" stroke="#FDF6DF" fill="none" strokeWidth={6} />
        <Circle cx={92} cy={81} r={32} fill={preset === 'twilight' ? '#FFF0AF' : '#FFB265'} />
        <Path d="M60 81a32 32 0 0 0 64 0Q95 102 60 81Z" fill={classic ? '#FF8A46' : color.warm} />
        <G stroke={classic ? '#143D35' : '#5E3022'} strokeWidth={3.2} fill="none" strokeLinecap="round">
          <Path d="M77 77q3-5 7 0 M100 77q3-5 7 0 M87 83q5 6 10 0" />
        </G>
        <Rect x={49} y={69} rx={6} width={13} height={24} fill={classic ? '#194D42' : color.deep} />
        <Rect x={122} y={69} rx={6} width={13} height={24} fill={classic ? '#194D42' : color.deep} />
        <Path d="M15 100Q56 80 92 110Q124 89 165 91V135H16Z" fill="#FFEDD0" />
        <Path d="M8 104Q48 89 92 115Q126 96 169 99V138H8Z" fill={classic ? '#7ABFAA' : color.ribbon} />
        <Path d="M-2 98Q37 96 92 119Q134 100 172 109V142H-2Z" fill={classic ? '#195D4E' : color.deep} />
        <Path
          d="M0 118 C30 101 63 136 93 125 S146 101 172 117"
          fill="none"
          stroke={classic ? '#49977B' : color.light}
          strokeWidth="1.4"
        />
      </Svg>
    </View>
  );
}

interface Props {
  calls: number;
  minutes: number;
  read: number;
  notes: number;
  bookmarks: number;
}

export function ProfileOverview({ calls, minutes, read, notes, bookmarks }: Props) {
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const { width, horizontalPadding } = useResponsiveLayout();
  const { fontScale } = useWindowDimensions();
  const actionSpace = width - horizontalPadding * 2 - 18;
  const wrapActions = actionSpace < (48 * fontScale + 10) * 4;
  const { isDark, palette, spacingProfile, preset } = useAppTheme();
  const classic = preset === 'classic';
  const style = presets[preset];
  const heroStart = isDark ? style.night.raised : style.primary;
  const heroEnd = isDark ? style.night.surface : style.deep;

  const openPractice = (history = false) =>
    router.navigate({
      pathname: '/(tabs)',
      params: { channel: 'voice', fresh: String(Date.now()), openHistory: history ? '1' : '0' },
    } as Href);

  const actions = [
    {
      label: '对话记录',
      Icon: ClockIcon,
      ink: isDark ? '#FF9F6E' : '#AE4C21',
      bg: isDark ? 'rgba(255, 138, 76, 0.16)' : '#FFF0DE',
      press: () => openPractice(true),
    },
    {
      label: '音色设置',
      Icon: SoundWaveIcon,
      ink: palette.pine,
      bg: palette.pineSoft,
      press: () => router.push('/speech-settings' as Href),
    },
    {
      label: '阅读笔记',
      Icon: BookIcon,
      ink: isDark ? '#9EB8FF' : '#505E96',
      bg: isDark ? 'rgba(130, 168, 255, 0.16)' : '#E9EDFB',
      press: () => router.navigate('/(tabs)/knowledge?tab=notes' as Href),
    },
    {
      label: '书源管理',
      Icon: CompassIcon,
      ink: isDark ? '#F5B87A' : '#985235',
      bg: isDark ? 'rgba(245, 184, 122, 0.16)' : '#FCEBE3',
      press: () => router.push('/settings?section=books' as Href),
    },
  ];

  const cardBg = !classic ? palette.surfaceTranslucent : isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.94)';
  const cardBorder = !classic ? palette.hairline : isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(25, 94, 71, 0.11)';

  return (
    <>
      {/* 保留原版松绿暖阳插画卡 + 方案 A 加强流光/悬浮/弹跳动效 */}
      <View
        testID="care-hero-card"
        style={[
          s.hero,
          { marginBottom: Math.min(spacingProfile.cardGap, 12) },
          isDark && s.heroObsidian,
          !classic && { backgroundColor: heroStart, borderColor: palette.pineBorder },
          Platform.OS === 'web'
            ? ({
                backgroundImage: !classic
                  ? `linear-gradient(125deg, ${heroStart} 0%, ${heroEnd} 92%)`
                  : isDark
                  ? 'linear-gradient(135deg, #132A24 0%, #102026 58%, #151924 100%)'
                  : 'linear-gradient(135deg, #1A6252 0%, #175749 62%, #134A3E 100%)',
                boxShadow: isDark
                  ? '0 16px 38px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
                  : `0 12px 28px ${tint(style.deep, 0.18)}, inset 0 1px 0 rgba(255, 255, 255, 0.24)`,
              } as unknown as ViewStyle)
            : null,
        ]}
        {...(Platform.OS === 'web'
          ? ({
              dataSet: {
                careHero: '1',
                ...(!reduceMotion ? { careStagger: '1' } : {}),
              },
            } as Record<string, unknown>)
          : {})}
      >
        <View pointerEvents="none" style={s.heroRim} />
        {Platform.OS === 'web' && !reduceMotion ? (
          <View
            pointerEvents="none"
            style={[
              s.heroSheen,
              {
                backgroundImage:
                  'linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.18), transparent)',
              } as unknown as ViewStyle,
            ]}
            {...({ dataSet: { careSheen: '1' } } as Record<string, unknown>)}
          />
        ) : null}
        <View style={s.layer}>
          <ListeningSun animate={!reduceMotion} />
        </View>
        <View style={s.main}>
          <Text style={s.overline}>
            {calls ? `近 7 天通话  ·  ${calls} 次` : '本周练习'}
          </Text>
          <Text style={s.head} numberOfLines={2} adjustsFontSizeToFit>
            {calls ? (minutes < 0.1 ? '不到 1 分钟' : `${minutes} 分钟`) : '聊两句吧'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="去语音对话"
            hitSlop={resolveTouchHitSlop(40)}
            onPress={() => openPractice()}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { careCta: '1' } } as Record<string, unknown>)
              : {})}
            style={({ pressed }) => [s.dial, pressed && s.pressed]}
          >
            <MicIcon size={15} color={classic ? '#174534' : style.ink} />
            <Text style={[s.callText, !classic && { color: style.ink }]}>{calls ? '接着练' : '去对话'}</Text>
          </Pressable>
        </View>
        <View style={[s.stats, isDark && s.statsObsidian, !classic && { backgroundColor: tint(style.night.canvas, isDark ? 0.45 : 0.27) }]}>
          {(
            [
              [read, '已读小节', '/(tabs)/knowledge'],
              [notes, '读书笔记', '/(tabs)/knowledge?tab=notes'],
              [bookmarks, '书签', '/(tabs)/knowledge?tab=notes'],
            ] as const
          ).map(([value, label, href], i) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={`查看${label}，当前 ${value}`}
              onPress={() => router.navigate(href as Href)}
              {...(Platform.OS === 'web'
                ? ({ dataSet: { careStat: '1' } } as Record<string, unknown>)
                : {})}
              style={({ pressed }) => [s.item, i !== 0 && s.divider, pressed && s.pressed]}
            >
              <Text style={s.value}>{value}</Text>
              <Text style={s.label}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {/* 4 宫格高频工具（清透冰玻卡 + 悬停微跃动效） */}
      <View
        style={[
          s.links,
          wrapActions && { flexWrap: 'wrap', rowGap: 6 },
          {
            marginBottom: Math.min(spacingProfile.cardGap, 12),
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
          Platform.OS === 'web'
            ? ({
                backgroundImage: !classic
                  ? `linear-gradient(180deg, ${palette.surfaceElevated} 0%, ${palette.surfaceTranslucent} 100%)`
                  : isDark
                  ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
                  : 'linear-gradient(180deg, rgba(255, 253, 249, 0.95) 0%, rgba(249, 246, 238, 0.98) 100%)',
                backdropFilter: 'blur(22px) saturate(155%)',
                WebkitBackdropFilter: 'blur(22px) saturate(155%)',
                boxShadow: isDark
                  ? '0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
                  : '0 6px 20px rgba(24, 36, 28, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
                ...(!reduceMotion ? { animationDelay: '55ms' } : {}),
              } as unknown as ViewStyle)
            : null,
        ]}
        {...(Platform.OS === 'web' && !reduceMotion
          ? ({ dataSet: { careStagger: '1' } } as Record<string, unknown>)
          : {})}
      >
        {actions.map(({ Icon, label, bg, ink, press }) => (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={press}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { careQuick: '1' } } as Record<string, unknown>)
              : {})}
            style={({ pressed }) => [
              s.action,
              wrapActions ? {
                flexDirection: 'row',
                flexBasis: actionSpace < 2 * (48 * fontScale + 60) ? '100%' : '50%',
                paddingHorizontal: 4,
              } : { flex: 1 },
              pressed && s.pressed,
            ]}
          >
            <View
              style={[s.icon, { backgroundColor: bg }]}
              {...(Platform.OS === 'web'
                ? ({ dataSet: { careQuickIcon: '1' } } as Record<string, unknown>)
                : {})}
            >
              <Icon size={20} color={ink} />
            </View>
            <Text style={[s.actionName, { color: palette.ink }]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  hero: {
    position: 'relative',
    backgroundColor: '#195D4E',
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  heroObsidian: {
    backgroundColor: '#122420',
    borderColor: 'rgba(76, 224, 168, 0.22)',
  },
  heroRim: {
    position: 'absolute',
    top: 0,
    left: 24,
    right: 24,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    zIndex: 2,
  },
  heroSheen: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '44%',
    zIndex: 1,
  },
  layer: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: '45%',
    maxWidth: 160,
    bottom: 54,
    justifyContent: 'flex-end',
  },
  art: {
    width: '100%',
    aspectRatio: 170 / 138,
    maxHeight: 142,
    alignSelf: 'flex-end',
  },
  main: {
    paddingTop: 15,
    paddingLeft: 20,
    paddingRight: 8,
    paddingBottom: 15,
    gap: 4,
    alignItems: 'flex-start',
    width: '62%',
    minHeight: 112,
    zIndex: 2,
  },
  overline: { fontSize: 12.5, lineHeight: 18, fontWeight: '500', color: '#C8E5D8' },
  head: { fontWeight: '700', fontSize: 22, lineHeight: 30, color: '#FFFFF9' },
  dial: {
    marginTop: 7,
    minHeight: 38,
    flexDirection: 'row',
    gap: 6,
    backgroundColor: '#FFE3B6',
    borderRadius: 20,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  callText: { color: '#194332', fontSize: 13.5, fontWeight: '700' },
  stats: {
    backgroundColor: 'rgba(14, 56, 46, 0.56)',
    flexDirection: 'row',
    paddingVertical: 10,
    alignItems: 'center',
    zIndex: 2,
  },
  statsObsidian: { backgroundColor: 'rgba(8, 14, 18, 0.52)' },
  item: { flex: 1, alignItems: 'center', gap: 2, minHeight: 42, justifyContent: 'center' },
  divider: { borderLeftWidth: 1, borderLeftColor: 'rgba(241, 255, 241, 0.14)' },
  value: { color: '#FFF8EA', fontSize: 17.5, fontWeight: '700', lineHeight: 21, fontVariant: ['tabular-nums'] },
  label: { color: '#C6E2D4', fontSize: 11.5, lineHeight: 15 },
  links: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    paddingVertical: 11,
    borderRadius: 20,
    borderWidth: 1,
  },
  action: { alignItems: 'center', gap: 7, paddingVertical: 3, borderRadius: 14 },
  actionName: { fontWeight: '600', fontSize: 12, lineHeight: 17 },
  icon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.78, transform: [{ scale: 0.96 }] },
});
