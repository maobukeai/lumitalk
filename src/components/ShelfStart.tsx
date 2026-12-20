import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import type { EnhancedBookShelfItem } from '../domain/libraryEngine';
import { BookIcon, ChevronIcon, PlusIcon, ShieldIcon } from './Icons';
import { useResponsiveLayout } from './ScreenShell';
import { guideArt } from './guideArt';

interface Props {
  empty: boolean;
  books: EnhancedBookShelfItem[];
  hasProgress: boolean;
  onImport: () => void;
  onStore: () => void;
  onRead: (book: EnhancedBookShelfItem) => void;
  onGuides: () => void;
}

export function ShelfStart(p: Props) {
  const {isWide, width} = useResponsiveLayout();
  const max = isWide ? 6 : width > 526 ? 4 : 3;
  return (
    <View style={s.stack}>
      {p.empty && (
        <LinearGradient colors={['#FDE9D6', '#F9F2DE', '#E0F2E9']} start={{x:.1,y:.05}}
          end={{x:1,y:.85}} style={[s.welcome, isWide && {padding:32}]}>
          {isWide && <View pointerEvents="none" style={s.drawing}>
            <Svg width={255} height={204} viewBox="0 0 255 204">
              <Circle cx="132" cy="102" r="97" fill="#FFFFFF" fillOpacity=".42" />
              <Circle cx="132" cy="102" r="82" fill="none" stroke="#FFF" strokeWidth="1.3"/>
              <Path d="M53 141h144q18 0 18 17t-18 17H53Z" fill="#135B4F"/>
              <Path d="M55 147h140q13 0 13 11t-13 11H55q8-9 0-22" fill="#FFF4DA"/>
              <Path d="M193 112H70q-16 0-16 14t16 15h123Z" fill="#EC8049"/>
              <Path d="M192 118H71q-10 0-10 8t10 9h121q-7-9 0-17" fill="#FFF7E8"/>
              <Path d="M172 124h-14v29l7-6 7 6Z" fill="#FFC668" />
              <Path d="M43 77q29-22 85 15 44-34 87-17l-2 17q-31-6-81 20h-8Q80 89 49 96Z" fill="#3C9D85"/>
              <Path d="M50 58q31-7 78 34 39-41 80-33l3 24q-39-9-83 26-44-32-76-23Z" fill="#FFF9EA" />
              <Path d="M128 93v15M65 69q24 3 45 20 M148 88q25-18 47-19" stroke="#E4CDAA" strokeWidth="2" fill="none" strokeLinecap="round"/>
              <Path d="M106 20h47q10 0 10 10v19q0 10-10 10h-16l-13 11V59h-18q-10 0-10-10V30q0-10 10-10" fill="#F79A46" />
              <Path d="M117 35v4m24-4v4m-17 4q5 6 10 0" stroke="#523322" strokeWidth="3.5" strokeLinecap="round" fill="none" />
              <Path d="M42 101q2 11 12 13-10 2-12 12-2-10-12-12 10-2 12-13M197 26q1 8 9 10-8 1-9 9-1-8-9-9 8-2 9-10" fill="#ECB056" />
            </Svg>
          </View>}
          <View style={s.icon}><BookIcon size={24} color="#145E49" /></View>
          <Text style={s.title}>把喜欢的书带进对话</Text>
          <Text style={s.desc}>导入电子书或粘贴一段文字，就能开始阅读、跟读和练习表达。</Text>
          <View style={s.actions}>
            <Pressable onPress={p.onImport} accessibilityRole="button" accessibilityLabel="导入本地图书"
              style={({pressed}) => [s.action, s.primary, pressed && s.down]}>
              <PlusIcon color="#FFF" size={16} />
              <Text style={[s.actionText,{color:'#FFF'}]}>导入图书</Text>
            </Pressable>
            <Pressable onPress={p.onStore} accessibilityRole="button" accessibilityLabel="去书城挑书"
              style={({pressed}) => [s.action, s.secondary, pressed && s.down]}>
              <Text style={s.actionText}>去书城</Text>
              <ChevronIcon size={15} color="#165F4D"/>
            </Pressable>
          </View>
        </LinearGradient>
      )}
      {p.books.length > 0 &&
        <View style={s.guides}>
          <View style={s.top}>
            <Text style={s.subtitle}>{p.hasProgress ? '最近读过的精读' : '从精读开始'}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="查看全部精读"
              onPress={p.onGuides} style={({pressed})=>[s.link, pressed && s.down]}>
              <Text style={s.actionText}>全部</Text>
              <ChevronIcon size={14} color="#165F4D"/>
            </Pressable>
          </View>
          <View style={s.tiles}>
            {p.books.slice(0, max).map(b => (
              <Pressable key={b.id} accessibilityRole="button" accessibilityLabel={'阅读《' + b.title + '》精读'}
                onPress={() => p.onRead(b)} style={({pressed}) => [s.tile, pressed && s.down]}>
                <View style={s.cover}>
                  <Image resizeMode="cover" source={guideArt(b.title)} style={s.image}/>
                </View>
                <Text numberOfLines={2} style={s.name}>{b.title}</Text>
                <Text numberOfLines={1} style={s.category}>
                  {b.readProgressPercent > 0 ? '已读 ' + b.readProgressPercent + '%' : b.categoryLabel}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      }
      {p.empty && <View style={s.note}>
        <ShieldIcon color="#4A7060" size={16}/>
        <Text style={s.info}>导入内容默认仅在本机使用。支持 EPUB、PDF、DOCX、Markdown 和 TXT。</Text>
      </View>}
    </View>
  );
}

const s=StyleSheet.create({
  drawing:{position:'absolute',right:'7%',top:'50%',transform:[{translateY:-102}]},
  stack:{gap:21, paddingBottom:14},
  welcome:{borderRadius:25, padding:20, gap:10, alignItems:'flex-start'},
  icon:{width:47,height:47,borderRadius:17,backgroundColor:'#FFFFFFC9',alignItems:'center',justifyContent:'center',marginBottom:4},
  title:{fontSize:21,lineHeight:30,fontWeight:'800',color:'#21372F'},
  desc:{fontSize:14,color:'#48645A',lineHeight:22,maxWidth:450},
  actions:{flexDirection:'row', gap:9, alignSelf:'stretch', maxWidth:380, paddingTop:9},
  action:{flexDirection:'row',alignItems:'center',justifyContent:'center', gap:4,minHeight:47, borderRadius:24},
  primary:{flex:1.14, backgroundColor:'#16634E'},
  secondary:{flex:1, backgroundColor:'#FFFFFFDE'},
  actionText:{color:'#165F4D', fontSize:14,fontWeight:'700'},
  guides:{gap:11},
  top:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  subtitle:{fontSize:18,color:'#233B32',fontWeight:'700'},
  link:{minHeight:39, flexDirection:'row', alignItems:'center',gap:4},
  tiles:{flexDirection:'row',justifyContent:'space-between',gap:9},
  tile:{flex:1,alignItems:'center',minWidth:0},
  cover:{width:'91%',maxWidth:134,aspectRatio:.7,borderRadius:6,boxShadow:'0 6px 14px rgba(46,36,24,0.17)'},
  image:{width:'100%',height:'100%',borderRadius:6},
  name:{color:'#21392F',marginTop:10,textAlign:'center',fontSize:14,lineHeight:20,fontWeight:'700'},
  category:{color:'#597269',marginTop:3,fontSize:12},
  note:{flexDirection:'row', gap:8,alignItems:'flex-start',padding:14,borderRadius:16,backgroundColor:'#FFFFFFB8'},
  info:{color:'#52665E',flex:1,fontSize:12.5,lineHeight:19},
  down:{opacity:.76,transform:[{scale:.98}]},
});
