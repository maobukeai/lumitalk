import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRouter, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Path } from 'react-native-svg';
import { BackIcon, CheckIcon, MoonStarsIcon, RefreshIcon, SunIcon } from '../src/components/Icons';
import { AppearanceStatusPreview } from '../src/components/useAppTheme';
import { VoiceOrb } from '../src/components/VoiceOrb';
import { useReduceMotion, useResponsiveLayout } from '../src/components/ScreenShell';
import { UI_PRESETS, type UiAppearance, type UiPreset } from '../src/domain/types';
import { applyLauncherIcon } from '../src/platform/appearanceIcon';
import { useAppStore } from '../src/state/useAppStore';
import { brandArtwork } from '../src/theme/brandArtwork';
import { iconFor, presets } from '../src/theme/presets';
import { getAppPalette, type AppSurfacePalette } from '../src/theme/tokens';

const original: UiAppearance = { uiPreset: 'classic', uiIcon: 'iris', uiTheme: 'dawn' };
const descriptions: Record<UiPreset, string> = {
  iris: '杏色 · 鸢尾紫', classic: '暖橙 · 松针绿', mint: '蜜黄 · 薄荷青',
  sky: '浅橙 · 晴空蓝', coral: '蜜桃 · 珊瑚红', twilight: '月白 · 星夜蓝',
};

function Sample({ preset, dark }: { preset: UiPreset; dark: boolean }) {
  const style = presets[preset];
  const night = dark || preset === 'twilight';
  return (
    <LinearGradient
      colors={night ? [style.night.raised, style.deep] : [style.warmSoft, style.soft]}
      start={{ x: 0.05, y: 0 }} end={{ x: 0.96, y: 1 }} style={s.sample}
    >
      <Svg width="100%" height="100%" viewBox="0 0 120 58" preserveAspectRatio="xMidYMid slice">
        <Circle cx={41} cy={26} r={12} fill={night ? style.night.warm : style.warm} opacity={0.9} />
        {preset === 'twilight' && <Circle cx={46} cy={21} r={11} fill={style.night.raised} />}
        <Path d="M-4 27 Q21 22 49 37 T126 25 V65H-4Z" fill={style.ribbon} />
        <Path d="M-4 30 Q25 26 52 43 Q79 21 125 18V62H-4Z" fill={style.light} />
        <Path d="M-4 40Q24 30 54 49Q94 24 125 25V63H-4Z" fill={style.primary} />
        <Path d="M54 49Q94 24 125 25V63H56Z" fill={style.deep} opacity={0.76} />
        <Path d="M75 10 Q76 15 81 16 Q76 17 75 22 Q74 17 69 16 Q74 15 75 10Z" fill={night ? '#FFF6D0' : style.light} />
        <Circle cx={65} cy={10} r={1.2} fill={night ? '#FFF6D0' : style.light} />
      </Svg>
    </LinearGradient>
  );
}

function Preview({ icon, palette: p, wide, compact, short }: {
  icon: UiPreset; palette: AppSurfacePalette; wide: boolean; compact: boolean; short: boolean;
}) {
  const orbStyle = useAppStore(state => state.voiceOrbStyle);
  const reduced = useReduceMotion();
  const reveal = useRef(new Animated.Value(1)).current;
  const item = presets[p.preset];
  const first = useRef(true);
  useEffect(() => {
    if (first.current || reduced) {
      first.current = false;
      reveal.setValue(1);
      return;
    }
    reveal.setValue(0);
    const transition = Animated.timing(reveal, {
      duration: 260, easing: Easing.out(Easing.cubic), toValue: 1,
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    transition.start();
    return () => transition.stop();
  }, [reveal, p, icon, reduced]);
  const diameter = wide ? 170 : short ? 84 : compact ? 99 : 121;
  return (
    <LinearGradient
      start={{ x: 0, y: 0.16 }} end={{ x: 0.9, y: 1 }}
      colors={p.isDark ? [p.surfaceElevated, p.surface, item.deep] : [p.surface, item.soft, item.warmSoft]}
      style={[s.preview, { borderColor: p.specularRim, borderRadius: item.corners.card }, wide ? s.previewWide : compact && s.previewSmall, short && { height: 103 }]}
    >
      <View style={[s.heroText, wide && s.heroTextWide]}>
        <View style={s.row}>
          <Image source={brandArtwork[icon].mark} style={s.brand} fadeDuration={0} accessible={false} />
          <Text style={[s.brandName, { color: p.ink }]}>晴语</Text>
        </View>
        <Text style={[s.heroTitle, { color: p.ink }, compact && { fontSize: 21 }, short && { marginTop: 5 }, wide && s.heroTitleWide]}>
          {item.name}
        </Text>
        <Text style={[s.heroNote, { color: p.muted }]}>{descriptions[p.preset]}</Text>
      </View>
      <Animated.View style={[s.orb, wide && s.orbWide, {
        opacity: reveal.interpolate({ inputRange: [0, 1], outputRange: [0.58, 1] }),
        transform: [{ scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [0.91, 1] }) }],
      }]} pointerEvents="none">
        <VoiceOrb state="idle" diameter={diameter} orbStyle={orbStyle} preset={p.preset}
          reduceMotion={reduced} statusLabel="" accessibilityLabel={item.name + '语音球预览'} />
      </Animated.View>
    </LinearGradient>
  );
}

export default function AppearanceScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { isWide, width, height } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const availableHeight = height - insets.top - insets.bottom;
  const short = !isWide && availableHeight < 636;
  const small = !isWide && (width <= 359 || availableHeight < 724);
  const [draft, setDraft] = useState<UiAppearance>(() => {
    const { uiTheme, uiPreset, uiIcon } = useAppStore.getState();
    return { uiTheme, uiPreset, uiIcon };
  });
  const [saving, setSaving] = useState(false);
  const guard = useRef(false);
  const { uiTheme, uiPreset, uiIcon } = draft;
  const p = getAppPalette(uiTheme, uiPreset);
  const icon = iconFor(uiPreset, uiIcon);
  const previewStatus = useContext(AppearanceStatusPreview);
  useLayoutEffect(() => {
    previewStatus(p.isDark);
    return () => previewStatus();
  }, [p.isDark, previewStatus]);
  const ink = { color: p.ink };
  const accent = { color: p.pine };
  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)' as Href);
  };
  const apply = async () => {
    if (guard.current) return;
    guard.current = true;
    setSaving(true);
    try {
      const store = useAppStore.getState();
      const was = iconFor(store.uiPreset, store.uiIcon);
      if (!await store.setAppearance(draft)) return;
      const status = await applyLauncherIcon(icon);
      if (status === 'failed') store.showToast('页面已更新，系统图标切换失败，可再次应用重试。', 'warning');
      else if (status === 'unsupported' && was !== icon) store.showToast('当前版本仅支持更换应用内图标。', 'info');
      // 系统更换图标期间用户可能已用手势或硬件返回，避免再退出上一页。
      if (navigation.isFocused()) back();
    } finally {
      guard.current = false;
      setSaving(false);
    }
  };

  const actions = (
    <View style={[s.actions, { backgroundColor: p.canvas }, isWide && s.actionsWide, short && { paddingVertical: 7 }]}>
      <Pressable testID="apply-appearance" accessibilityRole="button" accessibilityLabel="应用风格" aria-busy={saving}
        disabled={saving} onPress={() => void apply()}
        style={({ pressed }) => [s.apply, {
          height: short ? 46 : 52, backgroundColor: p.primarySolid, shadowColor: p.primarySolid, borderRadius: presets[uiPreset].corners.button,
          opacity: saving ? 0.66 : pressed ? 0.84 : 1,
        }]}>
        <CheckIcon size={18} color="white" strokeWidth={2.35} />
        <Text style={s.applyText}>{saving ? '正在应用…' : '应用风格'}</Text>
      </Pressable>
    </View>
  );

  return (
    <SafeAreaView style={[s.root, { backgroundColor: p.canvas }]} testID="appearance-screen">
      <View style={[s.shell, { maxWidth: isWide ? 1000 : 560, paddingHorizontal: isWide ? 32 : small ? 14 : 20 }]}>
        <View style={[s.header, isWide && s.headerWide, short && { paddingVertical: 7, minHeight: 52 }]}>
          <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="返回上一页"
            disabled={saving} hitSlop={4} style={[s.back, { backgroundColor: p.surface, borderColor: p.hairline }]}>
            <BackIcon size={20} color={p.ink} />
          </Pressable>
          <Text accessibilityRole="header" style={[s.title, ink, isWide && { fontSize: 23 }]}>风格与图标</Text>
          <View style={[s.modes, { backgroundColor: p.pineSoftTint }]} accessibilityRole="radiogroup" accessibilityLabel="明暗模式">
            {(['dawn', 'obsidian'] as const).map(mode => {
              const light = mode === 'dawn';
              const selected = mode === uiTheme;
              const label = light ? '浅色' : '深色';
              const Icon = light ? SunIcon : MoonStarsIcon;
              return (
                <Pressable key={mode} testID={'appearance-mode-' + mode}
                  accessibilityRole="radio" accessibilityLabel={label} aria-checked={selected}
                  disabled={saving} onPress={() => setDraft({ ...draft, uiTheme: mode })}
                  style={[s.mode, selected && { backgroundColor: p.surface }]}>
                  <Icon size={15} color={selected ? p.pine : p.muted} />
                  {!small && <Text style={[s.modeText, { color: selected ? p.pine : p.muted }]}>{label}</Text>}
                </Pressable>
              );
            })}
          </View>
        </View>

        <ScrollView style={s.scroll} showsVerticalScrollIndicator={false}
          contentContainerStyle={[s.content, isWide && s.contentWide, small && { paddingTop: 5 }, short && { paddingTop: 2, paddingBottom: 4 }]}>
          <Preview icon={icon} palette={p} wide={isWide} compact={small} short={short} />
          <View style={[s.options, isWide && s.optionsWide]}>
            <View style={[s.sectionHeader, small && { marginTop: short ? 4 : 9, marginBottom: short ? 3 : 8 }, isWide && { marginTop: 0 }]}>
              <Text style={[s.section, ink]}>风格预设</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="恢复原搭配" disabled={saving}
                testID="appearance-original" hitSlop={4} onPress={() => setDraft(original)}
                style={({ pressed }) => [s.link, pressed && s.pressed]}>
                <RefreshIcon size={14} color={p.pine} />
                <Text style={[s.linkText, accent]}>恢复原搭配</Text>
              </Pressable>
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel="风格预设" style={[s.tiles, short && { rowGap: 7 }]}>
              {UI_PRESETS.map(key => {
                const selected = uiPreset === key;
                const theme = getAppPalette(uiTheme, key);
                return (
                  <Pressable key={key} testID={'preset-' + key}
                    accessibilityRole="radio" aria-checked={selected}
                    accessibilityLabel={presets[key].name} disabled={saving}
                    onPress={() => setDraft({ ...draft, uiPreset: key, uiIcon: 'auto' })}
                    style={({ pressed }) => [s.tile, {
                      height: isWide ? 108 : short ? 69 : small ? 80 : 96,
                      borderColor: selected ? theme.pine : p.hairline,
                      backgroundColor: selected ? theme.pineSoft : p.surface,
                    }, pressed && s.pressed]}>
                    <Sample preset={key} dark={p.isDark} />
                    <Text numberOfLines={1} style={[s.tileText, short && { paddingVertical: 2 }, {
                      color: selected ? theme.pine : p.ink, fontWeight: selected ? '700' : '500',
                    }]}>{presets[key].name}</Text>
                    {selected && <View style={[s.tick, { backgroundColor: theme.primarySolid }]}>
                      <CheckIcon size={12} color="white" strokeWidth={2.8} />
                    </View>}
                  </Pressable>
                );
              })}
            </View>

            <View style={[s.sectionHeader, small && { marginTop: short ? 4 : 9, marginBottom: short ? 3 : 8 }]}>
              <Text style={[s.section, ink]}>应用图标</Text>
              {uiIcon === 'auto'
                ? <Text style={[s.note, { color: p.muted }]}>随风格切换</Text>
                : <Pressable accessibilityRole="button" disabled={saving}
                    onPress={() => setDraft({ ...draft, uiIcon: 'auto' })} style={s.link}>
                    <Text style={[s.linkText, accent]}>使用配套图标</Text>
                  </Pressable>}
            </View>
            <View style={s.icons} accessibilityRole="radiogroup" accessibilityLabel="应用图标">
              {UI_PRESETS.map(key => (
                <Pressable key={key} accessibilityRole="radio" testID={'icon-' + key}
                  accessibilityLabel={presets[key].iconName} aria-checked={icon === key}
                  onPress={() => setDraft({ ...draft, uiIcon: uiPreset === key ? 'auto' : key })}
                  disabled={saving} hitSlop={1}
                  style={({ pressed }) => [s.iconFrame, { borderColor: icon === key ? p.pine : 'transparent' },
                    pressed && s.pressed]}>
                  <Image source={brandArtwork[key].tile} style={[s.iconImage, { borderColor: p.hairline }]}
                    fadeDuration={0} accessible={false} />
                </Pressable>
              ))}
            </View>
            <Text style={[s.caption, { color: p.muted, marginTop: short ? 5 : 10 }]} testID="selected-icon" accessibilityLiveRegion="polite">
              {presets[icon].iconName}{uiIcon === 'auto' ? ' · 可单独选择图标' : ' · 已单独选择'}
            </Text>
            {isWide && actions}
          </View>
        </ScrollView>
        {!isWide && actions}
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  shell: { flex: 1, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', gap: 11, alignItems: 'center', paddingVertical: 10, minHeight: 58 },
  headerWide: { paddingTop: 26, paddingBottom: 22 },
  back: { height: 39, width: 39, borderRadius: 21, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontSize: 19, fontWeight: '700', letterSpacing: 0.2 },
  modes: { gap: 1, padding: 3, borderRadius: 21, flexDirection: 'row' },
  mode: { flexDirection: 'row', height: 33, minWidth: 35, borderRadius: 18, paddingHorizontal: 9, gap: 4, alignItems: 'center', justifyContent: 'center' },
  modeText: { fontSize: 12, fontWeight: '600' },
  scroll: { flex: 1 },
  content: { paddingTop: 12, paddingBottom: 12 },
  contentWide: { flexDirection: 'row', gap: 36, alignItems: 'stretch', paddingBottom: 32 },
  preview: { height: 166, borderWidth: 1, borderRadius: 25, overflow: 'hidden', flexDirection: 'row', alignItems: 'center' },
  previewSmall: { height: 130, borderRadius: 20 },
  previewWide: { height: 'auto', width: '40%', flexDirection: 'column', justifyContent: 'center', gap: 36, borderRadius: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  heroText: { width: '48%', paddingLeft: '6%', zIndex: 1 },
  heroTextWide: { width: '100%', paddingLeft: 0, alignItems: 'center' },
  brand: { width: 24, height: 24 },
  brandName: { fontSize: 15, fontWeight: '600', letterSpacing: 1 },
  heroTitle: { fontSize: 24, fontWeight: '800', letterSpacing: 0.7, marginTop: 12 },
  heroTitleWide: { fontSize: 32, marginTop: 24 },
  heroNote: { fontSize: 13, marginTop: 4, fontWeight: '500' },
  orb: { width: '52%', alignItems: 'center', justifyContent: 'center' },
  orbWide: { width: '100%' },
  options: { width: '100%' },
  optionsWide: { flex: 1, minWidth: 0, width: 'auto' },
  sectionHeader: { marginTop: 21, marginBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 37 },
  section: { fontSize: 17, fontWeight: '700' },
  note: { fontSize: 13, fontWeight: '500' },
  link: { flexDirection: 'row', alignItems: 'center', minHeight: 37, gap: 5 },
  linkText: { fontSize: 13, fontWeight: '600' },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', columnGap: '2.75%', rowGap: 11 },
  tile: { width: '31.5%', borderWidth: 1.8, borderRadius: 16, overflow: 'hidden', padding: 3, alignItems: 'center', justifyContent: 'center' },
  sample: { overflow: 'hidden', width: '100%', flex: 1, borderRadius: 11 },
  tileText: { fontSize: 13, lineHeight: 19, paddingVertical: 5 },
  tick: { position: 'absolute', right: 8, top: 8, height: 20, width: 20, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'white' },
  icons: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  iconFrame: { width: '15.6%', maxWidth: 70, aspectRatio: 1, borderWidth: 2, borderRadius: '28%', padding: 3, alignItems: 'center', justifyContent: 'center' },
  iconImage: { width: '100%', height: '100%', borderRadius: '24%', borderWidth: 1 },
  caption: { fontSize: 13, lineHeight: 20, textAlign: 'center' },
  actions: { paddingTop: 12, paddingBottom: 14 },
  actionsWide: { marginTop: 'auto', paddingTop: 30, paddingBottom: 0 },
  apply: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, shadowOpacity: 0.22, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 3 },
  applyText: { color: 'white', fontSize: 16, fontWeight: '700', letterSpacing: 0.8 },
  pressed: { opacity: 0.8, transform: [{ scale: 0.97 }] },
});
