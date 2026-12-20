import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import { ChevronIcon, MicIcon } from './Icons';
import { useResponsiveLayout } from './ScreenShell';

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
    <LinearGradient colors={['#D8EFE5', '#E6F2DD', '#FFEBCA']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.9 }}
      style={[s.hero, isCompact && { padding: 15 }, isWide && s.heroWide]}>
      <View style={[s.illustration, isWide && { width: 360, right: -3 }]} pointerEvents="none">
        <Svg viewBox="0 0 240 200" height="100%" width="100%">
          <Circle cx="131" cy="120" r="99" stroke="white" strokeOpacity=".68" strokeWidth="1.4" fill="none" />
          <Circle cx="130" cy="126" r="78" fill="#FFFFFF" fillOpacity=".22" />
          <Path d="M53 30Q55 41 66 43Q55 45 53 56Q51 45 40 43Q51 41 53 30Z" transform="translate(6,-21)" fill="#EE9D48" />
          <Path d="M199 125Q201 134 210 136Q201 138 199 147Q197 138 188 136Q197 134 199 125Z" fill="#4F947F" />
        </Svg>
      </View>
      <View style={s.heroText}>
        <Pressable onPress={p.onRead} accessibilityRole="button" accessibilityLabel={p.coverLabel}>
          <Text style={s.kicker} numberOfLines={1}>{p.eyebrow}</Text>
          <Text style={[s.name, { marginVertical: 6 }, isCompact && { fontSize: 21 },
            p.title.length > 7 && { fontSize: width < 354 ? 18 : 21, letterSpacing: 0 },
            isWide && s.large]}
            numberOfLines={2}>{p.title}</Text>
          <Text style={s.meta} numberOfLines={1}>{p.meta}</Text>
          {width >= 630 && !!p.blurb?.trim() &&
            <Text style={s.teaser} numberOfLines={2}>{p.blurb.trim()}</Text>}
        </Pressable>
        <View style={[s.buttons, width < 355 && { gap: 7 }]}>
          <Pressable onPress={p.onTalk} accessibilityRole="button"
            disabled={p.busy} accessibilityLabel={p.talkLabel}
            style={({ pressed }) => [s.talk, isCompact && { paddingHorizontal: 10 }, pressed && s.press]}>
            {p.busy ? <ActivityIndicator size="small" color="#FFF" /> : <MicIcon size={15} color="white" />}
            <Text style={s.talkText}>{p.busy ? '准备中' : '聊这本'}</Text>
          </Pressable>
          <Pressable onPress={p.onRead} accessibilityRole="button" hitSlop={5}
            accessibilityLabel={p.readLabel} style={({ pressed }) => [s.read, pressed && s.press]}>
            <Text style={s.link}>{p.action ?? '阅读'}</Text><ChevronIcon size={13} color="#1A5E4C" />
          </Pressable>
        </View>
      </View>
      <Pressable onPress={p.onRead} accessibilityRole="button"
        accessibilityLabel={p.coverLabel}
        style={({ pressed }) => [p.customJacket ? s.artwork : s.jacket,
          !p.customJacket && s.leadJacket, !p.customJacket && isCompact && { width: 80 },
          isWide && { width: 130, marginRight: 40 }, pressed && s.press]}>
        {p.cover}
      </Pressable>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  hero: { borderRadius: 26, padding: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, overflow: 'hidden', minHeight: 178 },
  heroWide: { paddingLeft: 36, paddingRight: 66, minHeight: 242 },
  teaser: { maxWidth: 488, marginTop: 10, fontSize: 16, lineHeight: 25, color: '#284D40' },
  illustration: { position: 'absolute', right: -29, top: 0, bottom: 0, width: '65%' },
  heroText: { flex: 1, minWidth: 0, gap: 6 },
  name: { fontSize: 25, fontWeight: '800', color: '#122F25', letterSpacing: 0.3 },
  large: { fontSize: 34, lineHeight: 45 },
  kicker: { fontSize: 12, lineHeight: 19, color: '#246452', fontWeight: '700' },
  meta: { fontSize: 13, color: '#506B61', lineHeight: 20 },
  talk: { backgroundColor: '#15634F', borderRadius: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: 14, minHeight: 44 },
  talkText: { fontSize: 14, color: '#FFF', fontWeight: '700' },
  link: { fontSize: 14, color: '#165D4C', fontWeight: '700' },
  buttons: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 6 },
  read: { flexDirection: 'row', gap: 2, alignItems: 'center', minHeight: 44 },
  jacket: { width: '86%', maxWidth: 136, aspectRatio: 0.7, borderRadius: 5, backgroundColor: '#F1E1CA', boxShadow: '0 7px 12px rgba(20,42,31,.14), 2px 2px 1px rgba(54,33,5,.12)' },
  artwork: { marginRight: 8, transform: [{ rotate: '7deg' }] },
  leadJacket: { width: 96, marginRight: 9, transform: [{ rotate: '8deg' }], boxShadow: '-4px 10px 15px rgba(37,62,45,.2)' },
  press: { opacity: 0.76, transform: [{ scale: 0.97 }] },
});
