import { useRouter, type Href } from 'expo-router';
import { Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { resolveTouchHitSlop } from '../theme/tokens';
import { BookIcon, ClockIcon, MicIcon, SoundWaveIcon, CompassIcon } from './Icons';
import { useAppTheme } from './useAppTheme';

function ListeningSun() {
  return (
    <View pointerEvents="none" style={s.art}>
      <Svg viewBox="0 0 170 138" width="100%" height="100%">
        <Circle cx={92} cy={79} r={75} fill="#29775F" />
        <Circle cx={92} cy={79} r={61} fill="#408A72" />
        <Path d="M24 38l3-8 3 8 8 3-8 3-3 8-3-8-8-3Z M141 24l2-6 2 6 6 2-6 2-2 6-2-6-6-2Z" fill="#FFDB98" />
        <Path d="M55 77a37 37 0 0 1 74 0" stroke="#FDF6DF" fill="none" strokeWidth={6} />
        <Circle cx={92} cy={81} r={32} fill="#FFA456" />
        <Path d="M60 81a32 32 0 0 0 64 0Q95 102 60 81Z" fill="#FF8A46"/>
        <G stroke="#143D35" strokeWidth={3.2} fill="none" strokeLinecap="round">
          <Path d="M77 77q3-5 7 0 M100 77q3-5 7 0 M87 83q5 6 10 0" />
        </G>
        <Rect x={49} y={69} rx={6} width={13} height={24} fill="#194D42"/>
        <Rect x={122} y={69} rx={6} width={13} height={24} fill="#194D42"/>
        <Path d="M15 100Q56 80 92 110Q124 89 165 91V135H16Z" fill="#FFEDD0" />
        <Path d="M8 104Q48 89 92 115Q126 96 169 99V138H8Z" fill="#7ABFAA" />
        <Path d="M-2 98Q37 96 92 119Q134 100 172 109V142H-2Z" fill="#195D4E" />
        <Path d="M0 118 C30 101 63 136 93 125 S146 101 172 117" fill="none" stroke="#49977B" strokeWidth="1.4" />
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

export function ProfileOverview({calls, minutes, read, notes, bookmarks}: Props) {
  const router = useRouter();
  const { isDark, palette, spacingProfile } = useAppTheme();
  const openPractice = (history = false) => router.navigate({
    pathname: '/(tabs)', params: { channel:'voice', fresh:String(Date.now()), openHistory:history ? '1' : '0' },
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
      ink: isDark ? '#4CE0A8' : '#146A55',
      bg: isDark ? 'rgba(76, 224, 168, 0.15)' : '#E1F2E9',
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
  return (
    <>
      <View
        style={[
          s.hero,
          { marginBottom: spacingProfile.cardGap },
          isDark && s.heroObsidian,
          Platform.OS === 'web'
            ? ({
                backgroundImage: isDark
                  ? 'linear-gradient(135deg, #132A24 0%, #102026 58%, #151924 100%)'
                  : 'linear-gradient(135deg, #1A6252 0%, #175749 62%, #134A3E 100%)',
                boxShadow: isDark
                  ? '0 16px 38px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
                  : '0 12px 28px rgba(21, 86, 64, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
              } as unknown as ViewStyle)
            : null,
        ]}
      >
        <View pointerEvents="none" style={s.heroRim} />
        <View style={s.layer}><ListeningSun /></View>
        <View style={s.main}>
          <Text style={s.overline}>{calls ? `近 7 天通话  ·  ${calls} 次` : '本周练习'}</Text>
          <Text style={s.head} numberOfLines={2} adjustsFontSizeToFit>
            {calls ? (minutes < .1 ? '不到 1 分钟' : `${minutes} 分钟`) : '聊两句吧'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="去语音对话"
            hitSlop={resolveTouchHitSlop(40)}
            onPress={() => openPractice()}
            style={({pressed}) => [s.dial, pressed && s.pressed]}
          >
            <MicIcon size={15} color="#174534" />
            <Text style={s.callText}>{calls ? '接着练' : '去对话'}</Text>
          </Pressable>
        </View>
        <View style={[s.stats, isDark && s.statsObsidian]}>
          {([
            [read, '已读小节', '/(tabs)/knowledge'],
            [notes, '读书笔记', '/(tabs)/knowledge?tab=notes'],
            [bookmarks, '书签', '/(tabs)/knowledge?tab=notes'],
          ] as const).map(([value, label, href], i) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={`查看${label}，当前 ${value}`}
              onPress={() => router.navigate(href as Href)}
              style={({ pressed }) => [s.item, i !== 0 && s.divider, pressed && s.pressed]}
            >
              <Text style={s.value}>{value}</Text>
              <Text style={s.label}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <View
        style={[
          s.links,
          {
            marginBottom: spacingProfile.cardGap,
            backgroundColor: palette.surfaceTranslucent,
            borderColor: palette.hairline,
          },
          Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(20px) saturate(175%)',
                WebkitBackdropFilter: 'blur(20px) saturate(175%)',
                boxShadow: isDark
                  ? '0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
                  : '0 6px 18px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
              } as unknown as ViewStyle)
            : null,
        ]}
      >
        {actions.map(({Icon,label,bg,ink,press}) => (
          <Pressable
            key={label}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={press}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>)
              : null)}
            style={({pressed}) => [s.action, pressed && s.pressed]}
          >
            <View style={[s.icon, { backgroundColor: bg }]}><Icon size={21} color={ink}/></View>
            <Text style={[s.actionName, { color: palette.ink }]}>{label}</Text>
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
    marginBottom: 16,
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
  layer:{position:'absolute',top:0,right:0,width:'45%',maxWidth:160,bottom:58,justifyContent:'flex-end'},
  art:{width:'100%',aspectRatio:170/138,maxHeight:146,alignSelf:'flex-end'},
  main:{paddingTop:16,paddingLeft:20,paddingRight:8,paddingBottom:16,gap:4,alignItems:'flex-start',width:'62%',minHeight:116},
  overline:{fontSize:12.5,lineHeight:18,fontWeight:'500',color:'#C8E5D8'},
  head:{fontWeight:'700',fontSize:22,lineHeight:30,color:'#FFFFF9'},
  dial:{marginTop:8,minHeight:40,flexDirection:'row',gap:6,backgroundColor:'#FFE3B6',borderRadius:20,paddingHorizontal:16,alignItems:'center'},
  callText:{color:'#194332',fontSize:13.5,fontWeight:'700'},
  stats:{backgroundColor:'rgba(14, 56, 46, 0.56)',flexDirection:'row',paddingVertical:12,alignItems:'center'},
  statsObsidian:{backgroundColor:'rgba(8, 14, 18, 0.52)'},
  item:{flex:1,alignItems:'center',gap:2,minHeight:44,justifyContent:'center'},
  divider:{borderLeftWidth:1,borderLeftColor:'rgba(241,255,241,.14)'},
  value:{color:'#FFF8EA',fontSize:18,fontWeight:'700',lineHeight:22,fontVariant:['tabular-nums']},
  label:{color:'#C6E2D4',fontSize:12,lineHeight:16},
  links:{flexDirection:'row',alignItems:'center',justifyContent:'space-around',paddingHorizontal:8,paddingVertical:12,borderRadius:22,borderWidth:1,borderColor:'#ECF0E8',backgroundColor:'#FFFFFFD9',marginBottom:16},
  action:{alignItems:'center',flex:1,gap:8,paddingVertical:4,borderRadius:16},
  actionName:{color:'#273932',fontWeight:'600',fontSize:12,lineHeight:18},
  icon:{width:44,height:44,borderRadius:16,alignItems:'center',justifyContent:'center'},
  pressed:{opacity:.75,transform:[{scale:.97}]},
});
