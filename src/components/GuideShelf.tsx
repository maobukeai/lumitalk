import React, {useMemo, useState} from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import type { EnhancedBookShelfItem } from '../domain/libraryEngine';
import { guideJacket } from './guideArt';
import { BookIcon, ChevronIcon, MicIcon, SearchIcon, ShuffleIcon } from './Icons';
import { useResponsiveLayout } from './ScreenShell';

type Props = {
  books: EnhancedBookShelfItem[];
  onChoose: (book: EnhancedBookShelfItem) => void;
  onRead: (id: string) => void;
  onSettings: () => void;
  searching: boolean;
  onCloseSearch: () => void;
};

type SpotlightProps = {
  title: string;
  eyebrow: string;
  meta: string;
  blurb?: string;
  cover: React.ReactNode;
  talkLabel: string;
  readLabel: string;
  coverLabel: string;
  onTalk: () => void;
  onRead: () => void;
  action?: string;
  busy?: boolean;
  customJacket?: boolean;
};

export function BookSpotlight(p: SpotlightProps) {
  const { width, isCompact, isWide } = useResponsiveLayout();
  return (
        <LinearGradient colors={['#D8EFE5','#E6F2DD','#FFEBCA']} start={{x:0,y:0}} end={{x:1,y:.9}}
          style={[s.hero, isCompact && {padding:15}, isWide && s.heroWide]}>
          <View style={[s.illustration, isWide && {width:360, right:-3}]} pointerEvents="none">
            <Svg viewBox="0 0 240 200" height="100%" width="100%">
              <Circle cx="131" cy="120" r="99" stroke="white" strokeOpacity=".68" strokeWidth="1.4" fill="none"/>
              <Circle cx="130" cy="126" r="78" fill="#FFFFFF" fillOpacity=".22" />
              <Path d="M53 30Q55 41 66 43Q55 45 53 56Q51 45 40 43Q51 41 53 30Z" transform="translate(6,-21)" fill="#EE9D48"/>
              <Path d="M199 125Q201 134 210 136Q201 138 199 147Q197 138 188 136Q197 134 199 125Z" fill="#4F947F"/>
            </Svg>
          </View>
          <View style={s.heroText}>
            <Pressable onPress={p.onRead} accessibilityRole="button" accessibilityLabel={p.coverLabel}>
              <Text style={s.kicker} numberOfLines={1}>{p.eyebrow}</Text>
              <Text style={[s.name, {marginVertical:6}, isCompact && {fontSize:21},
                p.title.length > 7 && {fontSize: width < 354 ? 18 : 21, letterSpacing:0},
                isWide && s.large]}
                numberOfLines={2}>{p.title}</Text>
              <Text style={s.meta} numberOfLines={1}>{p.meta}</Text>
              {width >= 630 && !!p.blurb?.trim() &&
                <Text style={s.teaser} numberOfLines={2}>{p.blurb.trim()}</Text>}
            </Pressable>
            <View style={[s.buttons, width < 355 && {gap:7}]}>
              <Pressable onPress={p.onTalk} accessibilityRole="button"
                disabled={p.busy} accessibilityLabel={p.talkLabel}
                style={({pressed}) => [s.talk, isCompact && {paddingHorizontal:10}, pressed && s.press]}>
                {p.busy ? <ActivityIndicator size="small" color="#FFF" /> : <MicIcon size={15} color="white"/>}
                <Text style={s.talkText}>{p.busy ? '准备中' : '聊这本'}</Text>
              </Pressable>
              <Pressable onPress={p.onRead} accessibilityRole="button" hitSlop={5}
                accessibilityLabel={p.readLabel} style={({pressed}) => [s.read,pressed && s.press]}>
                <Text style={s.link}>{p.action ?? '阅读'}</Text><ChevronIcon size={13} color="#1A5E4C" />
              </Pressable>
            </View>
          </View>
          <Pressable onPress={p.onRead} accessibilityRole="button"
            accessibilityLabel={p.coverLabel}
            style={({pressed}) => [p.customJacket ? s.artwork : s.jacket,
              !p.customJacket && s.leadJacket, !p.customJacket && isCompact && {width:80},
              isWide && {width:130,marginRight:40}, pressed && s.press]}>
            {p.cover}
          </Pressable>
        </LinearGradient>
  );
}

/** Show the printed title immediately, including when image decoding fails. */
function GuideCover({ title }: { title: string }) {
  const jacket = guideJacket(title);
  return (
    <View style={[s.image, s.coverFace, { backgroundColor: jacket?.paper ?? '#FFE0AF' }]}
      pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={s.spine} />
      <Text style={[s.coverTitle, { color: jacket?.ink ?? '#173B37' }]} maxFontSizeMultiplier={1.05}
        numberOfLines={2} adjustsFontSizeToFit>{jacket?.title ?? title}</Text>
      <View style={[s.coverTag, { backgroundColor: jacket?.accent ?? '#F57B4D' }]} />
      {jacket && (
        <Image key={jacket.title} style={[StyleSheet.absoluteFill, s.image]} source={jacket.image}
          fadeDuration={0} resizeMode="cover" accessible={false} />
      )}
    </View>
  );
}

export function GuideShelf(p: Props) {
  const { width, isWide } = useResponsiveLayout();
  const [category, setCategory] = useState('精选');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const topics = useMemo(() => ['精选', ...new Set(p.books.map(b => b.categoryLabel))], [p.books]);
  const selection = useMemo(() => {
    const term = p.searching ? query.trim().toLocaleLowerCase() : '';
    return p.books.filter(b => {
      if (term) return [b.title,b.author,b.categoryLabel, ...b.chapters.map(c => c.chapterTitle)]
        .join(' ').toLocaleLowerCase().includes(term);
      return category === '精选' || b.categoryLabel === category;
    });
  }, [p.books, query, p.searching, category]);
  const start = selection.length > 0 ? offset % selection.length : 0;
  const ordered = [...selection.slice(start), ...selection.slice(0, start)];
  const hero = ordered[0];
  const results = p.searching || category !== '精选' ? ordered : ordered.slice(1);
  const cols = isWide ? 6 : width >= 530 ? 4 : width < 349 ? 2 : 3;

  return (
    <View style={s.wrap}>
      {p.searching ? (
        <View style={s.search}>
          <SearchIcon size={18} color="#456A5A"/>
          <TextInput placeholder="搜书名、作者、章节" accessibilityLabel="搜索精读讲解" autoFocus
            value={query} onChangeText={setQuery} maxLength={90} autoCorrect={false}
            placeholderTextColor="#74847C" style={s.input} />
          <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { setQuery(''); p.onCloseSearch(); }}>
            <Text style={s.link}>取消</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs}>
          {topics.map(label => (
            <Pressable key={label} accessibilityRole="tab" accessibilityState={{selected:category === label}}
              onPress={() => {setCategory(label); setOffset(0);}}
              style={({pressed}) => [s.tab, category === label && s.selected, pressed && s.press]}>
              <Text style={[s.tabText, category === label && s.white]}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {hero && category === '精选' && !p.searching ? (
        <BookSpotlight
          title={hero.title}
          eyebrow={'今日精读　/　' + hero.categoryLabel}
          blurb={hero.chapters[0]?.summary}
          meta={hero.chapters.length + ' 章讲解 · ' + hero.totalCards + ' 节练习'}
          talkLabel={'用《' + hero.title + '》语音对话'}
          readLabel={'阅读《' + hero.title + '》精读'}
          coverLabel={'打开《' + hero.title + '》讲解'}
          onTalk={() => p.onChoose(hero)}
          onRead={() => p.onRead(hero.id)}
          cover={<GuideCover title={hero.title} />}
        />
      ) : null}
      <View style={s.head}>
        <View style={s.headCopy}>
          <Text style={s.h2}>{p.searching ? `找到 ${results.length} 本` : category === '精选' ? '选一本，开口聊' : category}</Text>
          <Text style={s.sub}>晴语精读讲解 · 支持朗读和对话</Text>
        </View>
        {!p.searching && selection.length > 1 &&
          <Pressable accessibilityRole="button" accessibilityLabel="换一组精读推荐" onPress={() => setOffset(n => n+1)}
            style={({pressed}) => [s.refresh, pressed && s.press]}>
            <ShuffleIcon size={14} color="#196450"/><Text style={s.link}>换一组</Text>
          </Pressable>}
      </View>
      {!results.length ? <Text style={s.noResults}>没有匹配的精读，试试其他关键词。</Text> :
        <View style={s.grid}>
          {results.map(book => (
            <Pressable key={book.id} accessibilityRole="button"
              accessibilityLabel={`查看《${book.title}》精读讲解`}
              style={({pressed})=>[s.cell,{width:`${100/cols}%` as const},pressed && s.press]}
              onPress={() => p.onRead(book.id)}>
              <View style={s.jacket}>
                <GuideCover title={book.title} />
              </View>
              <Text style={s.title} numberOfLines={2}>{book.title}</Text>
              <Text style={s.category} numberOfLines={1}>{book.categoryLabel}</Text>
            </Pressable>
          ))}
        </View>}
      <Pressable accessibilityRole="button" accessibilityLabel="连接自己的书源" onPress={p.onSettings}
        style={({pressed}) => [s.custom,pressed && s.press]}>
        <View style={s.icon}><BookIcon color="#21624E" size={22}/></View>
        <View style={s.headCopy}>
          <Text style={s.link}>连接自己的书源</Text>
          <Text style={s.sub}>添加电子书目录，导入授权图书</Text>
        </View>
        <ChevronIcon size={18} color="#215F4D" />
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  wrap:{gap:18, paddingBottom:20},
  search:{flexDirection:'row', alignItems:'center',gap:8,borderRadius:18,backgroundColor:'#FFF',paddingHorizontal:12,minHeight:50},
  input:{flex:1, minWidth:0, color:'#193C31',fontSize:16,minHeight:48},
  tabs:{gap:8,alignItems:'center',paddingRight:12},
  tab:{minHeight:36,justifyContent:'center',backgroundColor:'#FFFFFFDD',paddingHorizontal:15,borderRadius:19,borderColor:'#DFE8E2',borderWidth:1},
  tabText:{fontSize:14,color:'#45574F',fontWeight:'600'},
  selected:{backgroundColor:'#165E4C',borderColor:'#165E4C'},
  white:{color:'#FFF'},
  hero:{borderRadius:26,padding:20,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,overflow:'hidden',minHeight:178},
  heroWide:{paddingLeft:36,paddingRight:66,minHeight:242},
  teaser:{maxWidth:488, marginTop:10, fontSize:16,lineHeight:25,color:'#284D40'},
  illustration:{position:'absolute',right:-29,top:0,bottom:0,width:'65%'},
  heroText:{flex:1,minWidth:0,gap:6},
  name:{fontSize:25,fontWeight:'800',color:'#122F25',letterSpacing:.3},
  large:{fontSize:34,lineHeight:45},
  kicker:{fontSize:12,lineHeight:19,color:'#246452',fontWeight:'700'},
  meta:{fontSize:13,color:'#506B61',lineHeight:20},
  talk:{backgroundColor:'#15634F',borderRadius:24,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:4,paddingHorizontal:14,minHeight:44},
  talkText:{fontSize:14,color:'#FFF',fontWeight:'700'},
  link:{fontSize:14,color:'#165D4C',fontWeight:'700'},
  buttons:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:12,marginTop:6},
  read:{flexDirection:'row',gap:2,alignItems:'center',minHeight:44},
  head:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,marginTop:4},
  headCopy:{flex:1,minWidth:0,gap:4},
  h2:{color:'#1D3029',fontWeight:'700',fontSize:19,letterSpacing:.3},
  sub:{fontSize:12.5,color:'#5B7067',lineHeight:18},
  refresh:{flexDirection:'row',gap:5,alignItems:'center',justifyContent:'center',paddingHorizontal:8,minHeight:42},
  grid:{flexDirection:'row',flexWrap:'wrap',rowGap:23,marginHorizontal:-5},
  cell:{alignItems:'center',paddingHorizontal:5,minWidth:0},
  jacket:{width:'86%',maxWidth:136,aspectRatio:.7,borderRadius:5,backgroundColor:'#F1E1CA',boxShadow:'0 7px 12px rgba(20,42,31,.14), 2px 2px 1px rgba(54,33,5,.12)'},
  artwork:{marginRight:8, transform:[{rotate:'7deg'}]},
  leadJacket:{width:96,marginRight:9,transform:[{rotate:'8deg'}],boxShadow:'-4px 10px 15px rgba(37,62,45,.2)'},
  image:{width:'100%', height:'100%',borderRadius:5},
  coverFace:{overflow:'hidden'},
  spine:{position:'absolute',left:'3%',top:0,bottom:0,width:2,backgroundColor:'#17292122'},
  coverTitle:{marginHorizontal:'10%',marginTop:'14%',fontSize:17,lineHeight:21,fontWeight:'800'},
  coverTag:{position:'absolute',right:'12%',bottom:'12%',width:'32%',height:5,borderRadius:3},
  title:{fontSize:14,lineHeight:21,textAlign:'center',color:'#1C3027',fontWeight:'700',marginTop:11},
  category:{fontSize:12.5,lineHeight:19,color:'#576C63',marginTop:2},
  custom:{flexDirection:'row',gap:12,padding:16,borderRadius:20,backgroundColor:'#FFFFFFCF',alignItems:'center'},
  icon:{backgroundColor:'#E7F3EC',alignItems:'center',justifyContent:'center',width:44,height:44,borderRadius:15},
  noResults:{paddingVertical:30,textAlign:'center',color:'#576C63'},
  press:{opacity:.76,transform:[{scale:.97}]},
});
