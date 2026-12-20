import { useRouter, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { BookIcon, ClockIcon, MicIcon, SoundWaveIcon, CompassIcon } from './Icons';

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
  const openPractice = (history = false) => router.navigate({
    pathname: '/(tabs)', params: { channel:'voice', fresh:String(Date.now()), openHistory:history ? '1' : '0' },
  } as Href);
  const actions = [
    { label:'对话记录', Icon:ClockIcon, ink:'#AE4C21', bg:'#FFF0DE', press:() => openPractice(true) },
    { label:'音色设置', Icon:SoundWaveIcon, ink:'#146A55', bg:'#E1F2E9', press:() => router.push('/speech-settings' as Href) },
    { label:'阅读笔记', Icon:BookIcon, ink:'#505E96', bg:'#E9EDFB', press:() => router.navigate('/(tabs)/knowledge?tab=notes' as Href) },
    { label:'书源管理', Icon:CompassIcon, ink:'#985235', bg:'#FCEBE3', press:() => router.push('/settings?section=books' as Href) },
  ];
  return (
    <>
      <View style={s.hero}>
        <View style={s.layer}><ListeningSun /></View>
        <View style={s.main}>
          <Text style={s.overline}>{calls ? `近 7 天通话  ·  ${calls} 次` : '本周练习'}</Text>
          <Text style={s.head} numberOfLines={2} adjustsFontSizeToFit>
            {calls ? (minutes < .1 ? '不到 1 分钟' : `${minutes} 分钟`) : '聊两句吧'}
          </Text>
          <Pressable accessibilityRole="button" accessibilityLabel="去语音对话" onPress={() => openPractice()}
            style={({pressed}) => [s.dial,pressed && s.pressed]}>
            <MicIcon size={15} color="#174534" />
            <Text style={s.callText}>{calls ? '接着练' : '去对话'}</Text>
          </Pressable>
        </View>
        <View style={s.stats}>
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
      <View style={s.links}>
        {actions.map(({Icon,label,bg,ink,press}) => (
          <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
            onPress={press} style={({pressed}) => [s.action, pressed && s.pressed]}>
            <View style={[s.icon,{backgroundColor:bg}]}><Icon size={21} color={ink}/></View>
            <Text style={s.actionName}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}
const s = StyleSheet.create({
  hero: {backgroundColor:'#195D4E',borderRadius:22,overflow:'hidden',marginBottom:10,boxShadow:'0px 6px 16px rgba(21,86,64,.13)'},
  layer:{position:'absolute',top:0,right:0,width:'45%',maxWidth:160,bottom:58,justifyContent:'flex-end'},
  art:{width:'100%',aspectRatio:170/138,maxHeight:146,alignSelf:'flex-end'},
  main:{paddingTop:15,paddingLeft:19,paddingRight:8,paddingBottom:12,gap:4,alignItems:'flex-start',width:'62%',minHeight:112},
  overline:{fontSize:12.5,lineHeight:18,fontWeight:'500',color:'#C8E5D8'},
  head:{fontWeight:'700',fontSize:21,lineHeight:29,color:'#FFFFF9'},
  dial:{marginTop:4,minHeight:38,flexDirection:'row',gap:5,backgroundColor:'#FFE3B6',borderRadius:20,paddingHorizontal:14,alignItems:'center'},
  callText:{color:'#194332',fontSize:13.5,fontWeight:'700'},
  stats:{backgroundColor:'#154E42',flexDirection:'row',paddingVertical:10,alignItems:'center'},
  item:{flex:1,alignItems:'center',gap:2},
  divider:{borderLeftWidth:1,borderLeftColor:'rgba(241,255,241,.14)'},
  value:{color:'#FFF8EA',fontSize:17,fontWeight:'700',lineHeight:21,fontVariant:['tabular-nums']},
  label:{color:'#C6E2D4',fontSize:11.5,lineHeight:16},
  links:{flexDirection:'row',alignItems:'center',justifyContent:'space-around',paddingHorizontal:4,paddingVertical:11,borderRadius:20,borderWidth:1,borderColor:'#ECF0E8',backgroundColor:'#FFFFFFD9',marginBottom:10},
  action:{alignItems:'center',flex:1,gap:7},
  actionName:{color:'#273932',fontWeight:'600',fontSize:12,lineHeight:18},
  icon:{width:41,height:41,borderRadius:16,alignItems:'center',justifyContent:'center'},
  pressed:{opacity:.75,transform:[{scale:.97}]},
});
