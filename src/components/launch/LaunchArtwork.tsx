import { memo } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import { useResponsiveLayout } from '../ScreenShell';
import { createLaunchMotion } from './launchMotion';
import { launchGeometry } from './launchTiming';
import type { UiPreset } from '../../domain/types';
import { brandArtwork } from '../../theme/brandArtwork';
import { presets } from '../../theme/presets';
import type { AppSurfacePalette } from '../../theme/tokens';
import * as irisLayers from './markLayers.generated';
import { alternateLayers } from './alternateLayers.generated';

// Web 的 Animated 组件会把 StyleSheet 展平，丢失预编译的 CSS 关键帧。
const Layer = Platform.OS === 'web' ? View as typeof Animated.View : Animated.View;
const Caption = Platform.OS === 'web' ? Text as typeof Animated.Text : Animated.Text;
const full = StyleSheet.absoluteFill;
const glints = [
  { x: -0.62, y: -0.14, size: 0.1, color: '#8A7BF7', delay: 0 },
  { x: 0.58, y: -0.29, size: 0.09, color: '#FFAE59', delay: 0.06 },
  { x: 0.66, y: 0.06, size: 0.065, color: '#8194F6', delay: 0.12 },
];

function MorningPages({ palette }: { palette: AppSurfacePalette }) {
  const iris = palette.preset === 'iris' && !palette.isDark;
  const { ribbon } = presets[palette.preset];
  return (
    <Svg width="100%" height="100%" viewBox="0 0 400 200" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="qyPaper" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop stopColor="#FFD39F" stopOpacity={0.38} />
          <Stop offset="1" stopColor="#FFE8E2" stopOpacity={0} />
        </LinearGradient>
        <LinearGradient id="qyMist" x1="0%" y1="0%" x2="100%" y2="80%">
          <Stop stopColor={iris ? '#CEE5FF' : ribbon} />
          <Stop offset="1" stopColor={iris ? '#EEEBFF' : palette.surfaceSubtle} />
        </LinearGradient>
        <LinearGradient id="qyIris" x1="0%" y1="0%" x2="80%" y2="80%">
          <Stop stopColor={iris ? '#F0EFFF' : palette.surfaceSubtle} />
          <Stop offset="1" stopColor={iris ? '#D1C7FF' : ribbon} />
        </LinearGradient>
      </Defs>
      <Path fill="url(#qyPaper)" d="M0 50 Q110 98 220 42 T400 24 V200 H0Z" />
      <Path fill="url(#qyMist)" d="M0 20 C164 29 171 145 400 120 V200 H0Z" />
      <Path fill="url(#qyIris)" d="M400 51 C217 55 161 191 0 124 V200 H400Z" />
      <Path fill="none" stroke="#FFFFFF" strokeWidth={1} strokeOpacity={0.8}
        d="M0 36 C145 43 173 161 400 137 M400 70 C227 74 174 202 0 146" />
    </Svg>
  );
}

// 把 mark.svg 的图层分开，首尾均保留原图标的路径、比例与渐变。
interface ArtworkProps {
  progress: Animated.Value;
  reduceMotion: boolean;
  palette: AppSurfacePalette;
  icon: UiPreset;
}

export const LaunchArtwork = memo(function LaunchArtwork({ progress, reduceMotion, icon, palette }: ArtworkProps) {
  const { SunRays, Sun, Eyes, Spark, LeftPage, RightPage } = icon === 'iris' ? irisLayers : alternateLayers[icon];
  const appearance = presets[palette.preset];
  const iris = palette.preset === 'iris' && !palette.isDark;
  const eyesOrigin = '50% ' + (brandArtwork[icon].eyeY * 100 / 256) + '%';
  const { width, height } = useResponsiveLayout();
  const { size, lift } = launchGeometry(width, height);
  const move = createLaunchMotion(progress, reduceMotion);
  const rise = move([0, 0.11, 0.21, 0.37, 0.57, 0.76], {
    y: [0, 1.5, -lift * 0.07, -lift * 0.61, -lift - 2.4, -lift],
  });
  const sun = move([0, 0.16, 0.31, 0.47, 0.69], { y: [0, 7, 0, -4, 0] });
  const rays = move([0, 0.16, 0.24, 0.39, 0.52], {
    opacity: [1, 0, 0, 1, 1], y: [0, 6, 6, -1.5, 0],
  });
  const spark = move([0, 0.17, 0.29, 0.49, 0.68], {
    opacity: [1, 0.2, 0.42, 1, 1], scale: [1, 0.48, 0.66, 1.17, 1], rotate: [0, -10, -8, 6, 0],
  });
  const blink = move([0.04, 0.14, 0.19, 0.30], { scaleY: [1, 0.14, 0.14, 1] });
  const page = (direction: number) => move([0, 0.17, 0.32, 0.46, 0.68], {
    rotate: [0, 4.5, 2, -1.3, 0].map(angle => angle * direction),
    scaleX: [1, 0.94, 0.98, 1.018, 1],
  });
  const glow = Math.min(Math.max(width, height) * 0.82, size * 4.8);
  const pageHeight = Math.min(255, height * 0.22);
  return (
    <View style={styles.stage} pointerEvents="none">
      <Layer style={[styles.hills, { height: pageHeight },
        move([0.1, 0.34, 0.6, 0.78, 0.93], {
          opacity: [0, 0.38, 0.77, 0.8, 0.8],
          y: [pageHeight * 0.4, pageHeight * 0.16, 5, 1, 0],
        }),
      ]}>
        <View style={[full, palette.isDark && { opacity: 0.24 }]}>
          <MorningPages palette={palette} />
        </View>
      </Layer>
      <Layer style={[{ width: size, height: size }, rise]}>
        <Layer style={[styles.glow, {
          top: (size - glow) / 2, left: (size - glow) / 2, width: glow, height: glow,
        }, move([0, 0.1, 0.2, 0.36, 0.6, 1], {
          opacity: [0, 0.1, 0.23, 0.58, 1, 0.75],
          scale: [0.42, 0.42, 0.52, 0.77, 1.05, 1],
        })]}>
          <Svg width="100%" height="100%" viewBox="0 0 400 400">
            <Defs>
              <RadialGradient id="qyDawn" cx="50%" cy="50%" r="50%">
                <Stop stopColor={palette.isDark ? appearance.light : '#FFD291'} stopOpacity={palette.isDark ? 0.43 : 0.58} />
                <Stop offset="0.52" stopColor={palette.isDark ? appearance.primary : '#FFEBCA'} stopOpacity={palette.isDark ? 0.21 : 0.42} />
                <Stop offset="1" stopColor={palette.isDark ? palette.canvas : '#FFEBE6'} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx="200" cy="200" r="200" fill="url(#qyDawn)" />
          </Svg>
        </Layer>

        <Layer style={[full, sun]}>
          <Layer style={[full, rays]}><SunRays /></Layer>
          {icon !== 'classic' && icon !== 'mint' && (
            <Layer style={[full, styles.spark, spark]}><Spark /></Layer>
          )}
          <Sun />
          <Layer style={[full, { transformOrigin: eyesOrigin }, blink]}><Eyes /></Layer>
        </Layer>
        <Layer style={[full, styles.page, page(-1)]}><RightPage /></Layer>
        <Layer style={[full, styles.page, page(1)]}><LeftPage /></Layer>
        {glints.map(({ x, y, size: ratio, color, delay }) => {
          const start = 0.30 + delay;
          const side = ratio * size;
          return (
            <Layer key={color} style={[styles.glint, {
              top: size * (0.5 + y) - side / 2, left: size * (0.5 + x) - side / 2,
            }, move([start, start + 0.14, start + 0.22, start + 0.31, start + 0.48], {
              opacity: [0, 1, 1, 0.9, 0], y: [12, 3, 0, -2, -6], scale: [0.1, 1.1, 1, 0.88, 0.32],
            })]}>
              <Svg width={side} height={side} viewBox="0 0 16 16">
                <Path d="M8 0Q9 7 16 8Q9 9 8 16Q7 9 0 8Q7 7 8 0Z" fill={iris ? color : delay === 0 ? appearance.light : delay === 0.06 ? palette.warm : appearance.ribbon} />
              </Svg>
            </Layer>
          );
        })}
        <Layer style={[styles.signature, { top: size * 1.09 },
          move([0.35, 0.54, 0.75], { opacity: [0, 0.67, 1], y: [13, 3, 0] }),
        ]}>
          <Text allowFontScaling={false} style={[styles.title, { color: iris ? '#302763' : palette.ink, fontSize: size * 0.3, lineHeight: size * 0.42 }]}>晴语</Text>
          <Caption allowFontScaling={false} style={[styles.subtitle, {
            color: iris ? '#7060A5' : palette.pine, fontSize: size * 0.086, marginTop: size * 0.042,
          }, move([0.49, 0.66, 0.85], { opacity: [0, 0.67, 1], y: [5, 1, 0] })]}>LUMITALK</Caption>
        </Layer>
      </Layer>
    </View>
  );
});

const styles = StyleSheet.create({
  stage: { ...full, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  hills: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  glow: { position: 'absolute' },
  glint: { position: 'absolute' },
  spark: { transformOrigin: '77.34375% 16.796875%' },
  page: { transformOrigin: '50% 80%' },
  signature: { position: 'absolute', width: '180%', left: '-40%', alignItems: 'center' },
  title: {
    fontWeight: '700', letterSpacing: 7, paddingLeft: 7,
    fontFamily: Platform.select({
      web: '"Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", serif',
      ios: 'Songti SC',
      android: 'serif',
    }),
  },
  subtitle: { fontWeight: '600', letterSpacing: 3.5, paddingLeft: 3.5 },
});
