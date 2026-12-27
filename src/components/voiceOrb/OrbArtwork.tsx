import { memo, useEffect, useMemo } from 'react';
import { Animated, Easing, Image, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';
import type { OrbArtworkProps } from './types';
import type { UiPreset } from '../../domain/types';
import { orbInk, orbStops } from './orbPalette';

// Keep all artwork in the same 212-point coordinate system as the canvas.
const box = (width: number, height = width, x = 0, y = 0) => ({
  position: 'absolute' as const,
  left: '50%' as const,
  top: '50%' as const,
  width,
  height,
  marginLeft: x - width / 2,
  marginTop: y - height / 2,
});
const stage = box(392, 276);
const tau = 2 * Math.PI;
type Clock = Animated.Value | undefined;
type Signal = Animated.AnimatedInterpolation<number> | undefined;
type SceneProps = Pick<OrbArtworkProps, 'orbStyle' | 'mode' | 'hideGlyph' | 'preset'> & {
  clock: Clock;
  meter: Clock;
};

// One periodic native animation drives every layer. Curves are sampled only
// when a scene is created, never on a frame or on a microphone level update.
function curve(clock: Clock, sample: (phase: number) => number, count = 48) {
  if (!clock) return sample(0);
  const inputRange = Array.from({ length: count + 1 }, (_, i) => i / count);
  return clock.interpolate({ inputRange, outputRange: inputRange.map(sample) });
}

function turn(clock: Clock, center: number, amplitude: number, cycles = 1) {
  if (!clock) return center + 'deg';
  const inputRange = Array.from({ length: 25 }, (_, i) => i / 24);
  return clock.interpolate({
    inputRange,
    outputRange: inputRange.map(t => (center + amplitude * Math.sin(tau * t * cycles)) + 'deg'),
  });
}

function level(signal: Signal, low: number, high: number, still = low) {
  return signal?.interpolate({ inputRange: [0, 1], outputRange: [low, high] }) ?? still;
}

function amplify(motion: ReturnType<typeof curve>, energy: Signal, low: number, high: number) {
  return energy ? Animated.multiply(motion, level(energy, low, high)) : motion;
}

export default function OrbArtwork({ diameter, animated, audioLevel, mode, orbStyle, preset, hideGlyph }: OrbArtworkProps) {
  const moving = animated && mode !== 'paused' && mode !== 'muted' && mode !== 'reviewed';
  const live = moving && (mode === 'listening' || mode === 'speaking') && Number.isFinite(audioLevel);
  const clock = useMemo(() => moving ? new Animated.Value(0) : undefined, [moving]);
  const meter = useMemo(() => live ? new Animated.Value(0) : undefined, [live]);
  useEffect(() => {
    if (!clock) return;
    const animation = Animated.loop(Animated.timing(clock, {
      toValue: 1, duration: 9600, easing: Easing.linear, isInteraction: false, useNativeDriver: true,
    }));
    animation.start();
    return () => animation.stop();
  }, [clock]);
  useEffect(() => {
    if (!meter || audioLevel === undefined) return;
    const ramp = Animated.timing(meter, {
      toValue: Math.max(0, Math.min(1, audioLevel)), duration: 95,
      easing: Easing.out(Easing.quad), isInteraction: false, useNativeDriver: true,
    });
    ramp.start();
    return () => ramp.stop();
  }, [meter, audioLevel]);

  return (
    <View pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants"
      style={{ width: diameter * 1.85, height: diameter * 1.31 }}>
      <View style={[stage, { transform: [{ scale: diameter / 212 }] }]}>
        <Scene {...{ clock, meter, mode, orbStyle, preset, hideGlyph }} />
      </View>
    </View>
  );
}

const Scene = memo(function Scene({ clock, meter, mode, orbStyle, preset, hideGlyph }: SceneProps) {
  const active = mode === 'listening' || mode === 'speaking';
  const waiting = mode === 'thinking' || mode === 'connecting';
  const tide = orbStyle === 'tide';
  const sunny = orbStyle === 'sunny';
  const energy = meter?.interpolate({
    inputRange: [0, 1], outputRange: [0, mode === 'listening' ? .84 : 1],
  }) ?? (active ? clock?.interpolate({
    inputRange: Array.from({ length: 97 }, (_, i) => i / 96),
    outputRange: Array.from({ length: 97 }, (_, i) => {
      const t = tau * i / 96;
      return .42 + .23 * Math.sin(23 * t) + .22 * Math.cos(6 * t) + .12 * Math.sin(15 * t);
    }),
  }) : undefined);
  const breath = (t: number) => Math.sin(tau * 2 * t);
  const color = tide ? orbInk(preset, '#56cbb1') : '#ffc569';
  const shadow = orbStyle === 'sunset' ? '#ce7029' : orbInk(preset, '#348774');
  return (
    <>
      <Svg width={392} height={276} viewBox="-196 -138 392 276">
        <Defs>
          <RadialGradient id="glow">
            <Stop stopColor={color} stopOpacity={.24} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="floor">
            <Stop stopColor={shadow} stopOpacity={.22} />
            <Stop offset="1" stopColor={shadow} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Ellipse rx={164} ry={132} fill="url(#glow)" />
        <Ellipse cy={110} rx={sunny ? 100 : 86} ry={10} fill="url(#floor)" />
      </Svg>
      <Animated.View style={[stage, { transform: [
        { translateY: curve(clock, t => (sunny ? -6 : -2) - 4.6 * breath(t)) },
        { scale: amplify(curve(clock, t => (waiting ? .97 : 1) + .014 * breath(t)), energy, 1, 1.035) },
      ] }]}>
        {active && !tide && <Echo clock={clock} inward={mode === 'listening'} sunny={sunny} />}
        {sunny ? <Sunny preset={preset} clock={clock} mode={mode} energy={energy} /> : (
          <>
            {tide
              ? <Tide preset={preset} clock={clock} energy={energy} />
              : <Sunset preset={preset} clock={clock} waiting={waiting} />}
            {!hideGlyph && (waiting
              ? <Dots clock={clock} />
              : <VoiceMark clock={clock} tide={tide} energy={energy} />)}
          </>
        )}
      </Animated.View>
    </>
  );
});

function Echo({ clock, inward, sunny }: { clock: Clock; inward: boolean; sunny: boolean }) {
  const path = sunny
    ? 'M-93 -17 Q-96 0 -93 17 M93 -17 Q96 0 93 17'
    : 'M-70 -61 A93 93 0 0 0 -70 61 M70 -61 A93 93 0 0 1 70 61';
  return [0, .5].map(offset => {
    const phase = (t: number) => (5 * t + offset + .27) % 1;
    return (
      <Animated.View key={offset} style={[box(200), {
        opacity: curve(clock, t => (sunny ? .76 : .34) * Math.sin(Math.PI * phase(t)) ** 2, 100),
        transform: [{ scale: curve(clock, t => 1 + (sunny ? .48 : .28) * (inward ? 1 - phase(t) : phase(t)), 100) }],
      }]}>
        <Svg viewBox="-100 -100 200 200">
          <Path d={path} fill="none" stroke={inward ? '#48b997' : '#ff9d42'} strokeWidth={sunny ? 3.3 : 1.2} strokeLinecap="round" />
        </Svg>
      </Animated.View>
    );
  });
}

function Dots({ clock, sunny = false }: { clock: Clock; sunny?: boolean }) {
  return [0, 1, 2].map(i => (
    <Animated.View key={i} style={[box(7, 7, sunny ? 79 + 13 * i : (i - 1) * 14, sunny ? -43 - 4 * i : 1), {
      borderRadius: 4, backgroundColor: sunny ? '#ee9941' : '#fff',
      transform: [{ translateY: curve(clock, t => -5 * (.5 + .5 * Math.sin(8 * tau * t - i)) ** 2, 80) }],
    }]} />
  ));
}

function VoiceMark({ clock, tide, energy }: { clock: Clock; tide: boolean; energy: Signal }) {
  if (tide) {
    return (
      <Animated.View style={[box(80, 40), { transform: [
        { scaleY: amplify(curve(clock, t => 1 + .15 * Math.sin(5 * tau * t)), energy, .68, 1.92) },
        { translateX: curve(clock, t => 2.4 * Math.sin(4 * tau * t)) },
      ] }]}>
        <Svg viewBox="-40 -20 80 40">
          <Path d="M-36 0 Q-31 2 -26 0 C-14 -10 -14 12 -7 12 C0 12 0 -12 7 -12 C14 -12 14 10 26 0 Q31 -2 36 0"
            fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" />
        </Svg>
      </Animated.View>
    );
  }
  return [13, 22, 35, 25, 14].map((height, i) => (
    <Animated.View key={i} style={[box(6.7, height, (i - 2) * 13.1), {
      borderRadius: 4, backgroundColor: '#fffef9',
      transform: [
        { scaleY: amplify(curve(clock, t => 1 + (.11 + .04 * Math.abs(i - 2)) *
          Math.sin((energy ? 9 : 4) * tau * t - i)), energy, 8 / height, 1.45) },
      ],
    }]} />
  ));
}

// Android SVG radial gradients cannot offset their focal point. Only the
// material fills are baked. The moving parts remain independent native views.
function Sunset({ clock, waiting, preset }: { clock: Clock; waiting: boolean; preset: UiPreset }) {
  const rotation = turn(clock, waiting ? -23 : -16, 4);
  const ring = (front: boolean) => {
    const arc = front ? 'M-144 6 A144 47 0 0 0 144 6' : 'M-144 6 A144 47 0 0 1 144 6';
    return (
      <Animated.View style={[box(310, 132), { opacity: front ? 1 : .72, transform: [{ rotate: rotation }] }]}>
        <Svg viewBox="-155 -66 310 132">
          <Defs>
            <LinearGradient id="band" x1="0%" x2="100%" y1="0%" y2="0%">
              <Stop stopColor="#ed8942" /><Stop offset={.36} stopColor="#ffbf73" />
              <Stop offset={.56} stopColor="#fff3ce" /><Stop offset={.82} stopColor={orbInk(preset, '#81d7b9')} />
              <Stop offset="1" stopColor={orbInk(preset, '#238d7b')} />
            </LinearGradient>
          </Defs>
          <Path d={arc} stroke="url(#band)" strokeWidth={9} strokeOpacity={.19} fill="none" />
          <Path d={arc} stroke="url(#band)" strokeWidth={3.6} fill="none" />
          <Path d={arc} stroke="#fffffbbb" strokeWidth={1.05} fill="none" />
        </Svg>
      </Animated.View>
    );
  };
  return (
    <>
      {ring(false)}
      <Image source={require('../../../assets/voice-orb/sunset.png')} style={box(172)} fadeDuration={0} />
      {ring(true)}
      <Animated.View style={[stage, { transform: [{ rotate: rotation }] }]}>
        {[false, true].map(gold => {
          const angle = (t: number) => .48 - tau * t * (waiting ? 2 : 1) + (gold ? Math.PI : 0);
          return (
            <Animated.View key={String(gold)} style={[box(gold ? 8 : 13), {
              opacity: curve(clock, t => Math.min(1, Math.max(0, (Math.sin(angle(t)) + .86) * 10)), 96),
              transform: [
                { translateX: curve(clock, t => 144 * Math.cos(angle(t)), 96) },
                { translateY: curve(clock, t => 6 + 47 * Math.sin(angle(t)), 96) },
              ],
            }]}>
              <Pearl preset={preset} gold={gold} />
            </Animated.View>
          );
        })}
      </Animated.View>
      <Sparkles clock={clock} />
    </>
  );
}

function Pearl({ gold, preset }: { gold: boolean; preset: UiPreset }) {
  const id = gold ? 'amber' : 'mint';
  return (
    <Svg viewBox="0 0 16 16">
      <Defs>
        <RadialGradient id={id} cx="35%" cy="28%" r="73%">
          <Stop stopColor="#fff" /><Stop offset={.5} stopColor={gold ? '#ffda93' : orbInk(preset, '#69d9ba')} />
          <Stop offset="1" stopColor={gold ? '#ea8435' : orbInk(preset, '#138873')} />
        </RadialGradient>
      </Defs>
      <Circle cx={8} cy={8} r={7.8} fill={'url(#' + id + ')'} />
      <Circle cx={5} cy={4} r={1.7} fill="#ffffffcc" />
    </Svg>
  );
}

function Sparkles({ clock, sunny }: { clock: Clock; sunny?: boolean }) {
  return (
    <Animated.View style={[box(244, 162), {
      opacity: curve(clock, t => .77 + .23 * Math.sin(3 * tau * t)),
      transform: [{ translateY: curve(clock, t => 3 * Math.cos(2 * tau * t)) }],
    }]}>
      <Svg viewBox="-122 -81 244 162">
        <Path d={sunny
          ? 'M-108 -38Q-107 -31 -102 -30Q-107 -29 -108 -22Q-109 -29 -114 -30Q-109 -31 -108 -38 M107 -21Q108 -14 114 -13Q108 -12 107 -5Q106 -12 100 -13Q106 -14 107 -21'
          : 'M-103 -61L-102 -58L-99 -57L-102 -56L-103 -53L-104 -56L-107 -57L-104 -58Z M97 -75L98 -72L101 -71L98 -70L97 -67L96 -70L93 -71L96 -72Z'}
          fill="#fba23a" />
      </Svg>
    </Animated.View>
  );
}

function TideCore({ preset }: { preset: UiPreset }) {
  const [shadow, core, light, foam, sheen] = orbStops[preset];
  return (
    <View style={box(170)}>
      <Svg width="100%" height="100%" viewBox="0 0 170 170">
        <Defs>
          <LinearGradient id="water" x1="34%" y1="0%" x2="58%" y2="100%">
            <Stop stopColor={sheen} /><Stop offset={0.2} stopColor={foam} />
            <Stop offset={0.46} stopColor={light} /><Stop offset={0.64} stopColor={core} />
            <Stop offset={0.86} stopColor={foam} /><Stop offset={1} stopColor={sheen} />
          </LinearGradient>
          <RadialGradient id="depth" cx="46%" cy="52%" r="51%">
            <Stop stopColor={shadow} stopOpacity={0.92} />
            <Stop offset={0.45} stopColor={core} stopOpacity={0.84} />
            <Stop offset={1} stopColor={light} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="amber" cx="86%" cy="19%" r="46%">
            <Stop stopColor="#FFF6DB" /><Stop offset={0.4} stopColor="#FFCA89" stopOpacity={0.86} />
            <Stop offset={1} stopColor="#FFAB67" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="halo" cx="43%" cy="47%" r="57%">
            <Stop stopColor={sheen} stopOpacity={0} />
            <Stop offset={0.77} stopColor={sheen} stopOpacity={0} />
            <Stop offset={1} stopColor={sheen} stopOpacity={0.74} />
          </RadialGradient>
        </Defs>
        {['water', 'depth', 'amber', 'halo'].map(id => (
          <Circle key={id} cx={85} cy={85} r={85} fill={`url(#${id})`} />
        ))}
        <Path d="M11 58Q33 2 96 6" stroke="white" opacity={0.72} fill="none" strokeWidth={2.5} strokeLinecap="round" />
        <Ellipse cx={48} cy={25} rx={12} ry={4} transform="rotate(-28 48 25)" fill="white" opacity={0.81} />
        <Circle cx={129} cy={31} r={2} fill="white" />
        <Circle cx={32} cy={49} r={1.6} fill="white" />
      </Svg>
    </View>
  );
}

function Tide({ clock, energy, preset }: { clock: Clock; energy: Signal; preset: UiPreset }) {
  return (
    <>
      <Animated.View style={[box(360, 100), { transform: [
        { scaleY: amplify(curve(clock, t => .8 + .36 * Math.sin(3 * tau * t)), energy, 1, 1.65) },
        { rotate: turn(clock, 0, 2.8, 2) },
      ] }]}>
        <Svg viewBox="-180 -50 360 100">
          <Defs>
            <LinearGradient id="current" x1="0%" x2="100%" y1="0%" y2="0%">
              <Stop stopColor={orbInk(preset, '#27b697')} stopOpacity={0} />
              <Stop offset={.17} stopColor={orbInk(preset, '#2fb39e')} />
              <Stop offset={.78} stopColor="#ecaa59" />
              <Stop offset="1" stopColor="#ffb466" stopOpacity={0} />
            </LinearGradient>
          </Defs>
          {Array.from({ length: 11 }, (_, i) => {
            const h = i - 5;
            return <Path key={i} d={`M-178 0 C-143 ${-18 + 2 * h} -111 ${38 + 6 * h} -51 ${-4 - 4 * h} L51 ${4 + 4 * h} C111 ${-44 - 6 * h} 132 ${20 - 2 * h} 178 0`}
              stroke="url(#current)" strokeOpacity={i === 5 ? 1 : .37} fill="none" strokeWidth={i === 5 ? 1.6 : .8} />;
          })}
        </Svg>
      </Animated.View>
      <Animated.View style={[box(198), { transform: [{ rotate: turn(clock, 36, 65) }] }]}>
        <Svg viewBox="-99 -99 198 198">
          <Ellipse rx={94} ry={89} fill="none" stroke={orbInk(preset, '#6cccb9')} strokeWidth={1} opacity={.48} />
        </Svg>
        <View style={box(10, 10, 94)}><Pearl preset={preset} gold /></View>
        <View style={box(8, 8, -94)}><Pearl preset={preset} gold={false} /></View>
      </Animated.View>
      <Animated.View style={[box(168), { overflow: 'hidden', borderRadius: 84, transform: [
        { scaleX: curve(clock, t => 1 + .027 * Math.sin(3 * tau * t)) },
        { scaleY: curve(clock, t => 1 - .029 * Math.sin(3 * tau * t)) },
        { rotate: turn(clock, 0, 5, 2) },
      ] }]}>
        {preset === 'classic'
          ? <Image source={require('../../../assets/voice-orb/tide.png')} style={box(170)} fadeDuration={0} />
          : <TideCore preset={preset} />}
        {[0, 1, 2].map(i => (
          <Animated.View key={i} style={[box(264, 150, 0, 44 + 10 * i), { transform: [
            { translateX: curve(clock, t => 43 * Math.sin(tau * (i === 1 ? -2 : 2) * t + 2.15 * i)) },
            { translateY: level(energy, 2, -8) },
          ] }]}>
            <Svg viewBox="-132 -75 264 150">
              <Defs>
                <LinearGradient id={'foam' + i} x1="0%" x2="10%" y1="0%" y2="100%">
                  <Stop stopColor={i === 2 ? '#fbffc8' : orbInk(preset, '#86ffe1')} stopOpacity={.6} />
                  <Stop offset={.49} stopColor={i === 1 ? orbInk(preset, '#77f3dd') : orbInk(preset, '#c8ffde')} stopOpacity={.5} />
                  <Stop offset="1" stopColor="#fff6d8" stopOpacity={.95} />
                </LinearGradient>
              </Defs>
              <Path d="M-132 -39Q-110 -6 -68 -35T0 -35T68 -35T136 -35V75H-132Z"
                fill={'url(#foam' + i + ')'} stroke="#edfff96f" strokeWidth={1} />
            </Svg>
          </Animated.View>
        ))}
      </Animated.View>
    </>
  );
}

// 沿用 Web 语音球的对称书页路径和渐变，纸张、书脊与封面各自保留层次。
const SunnyBook = memo(function SunnyBook({ preset }: { preset: UiPreset }) {
  if (preset === 'classic') {
    return <Image source={require('../../../assets/voice-orb/book.png')} fadeDuration={0} style={{ width: 198, height: 86 }} />;
  }
  const [shade, core, light, foam] = orbStops[preset];
  return (
    <Svg width={198} height={86} viewBox="-99 -25 198 86">
      <Defs>
        <LinearGradient id="bookTone" x1="0%" y1="70%" x2="100%" y2="14%">
          <Stop stopColor={shade} /><Stop offset=".22" stopColor={core} />
          <Stop offset=".74" stopColor={light} /><Stop offset="1" stopColor={foam} />
        </LinearGradient>
        <LinearGradient id="bookDepth" x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop stopColor="#FFFFFF" stopOpacity={0.52} /><Stop offset=".36" stopColor={light} stopOpacity={0} />
          <Stop offset="1" stopColor={shade} stopOpacity={0.62} />
        </LinearGradient>
      </Defs>
      {[-1, 1].map(side => (
        <G key={side} scaleX={side}>
          <Path d="M0 5 Q25 -21 79 -22 Q85 -22 85 -16 L82 14 Q38 19 0 52Z" fill="#FFF9E8" />
          <Path d="M0 7 C24 -11 64 -21 86 -19 Q88 -19 88 -15 L83 23 L0 46Z" fill="#FFE7AC" />
          <Path d={bookCoverPath} fill="url(#bookTone)" />
          <Path d={bookCoverPath} fill="url(#bookDepth)" opacity={side > 0 ? 1 : 0.72} />
          <Path d="M3 12Q44 -11 87 -13" stroke={foam} fill="none" strokeWidth={1.2} opacity={0.65} />
        </G>
      ))}
    </Svg>
  );
});

const bookCoverPath = 'M0 10 C20 -5 57 -16 86 -16 Q97 -16 96 -5 L92 31 Q91.6 38 83 38 Q43 37 7 57 Q3 59 0 58Z';

function Sunny({ clock, mode, energy, preset }: Pick<SceneProps, 'clock' | 'mode' | 'preset'> & { energy: Signal }) {
  const listening = mode === 'listening';
  const speaking = mode === 'speaking';
  const waiting = mode === 'thinking' || mode === 'connecting';
  const blink = clock?.interpolate({
    inputRange: [0, .26, .27, .28, .66, .67, .68, .91, .92, .93, 1],
    outputRange: [1, 1, .21, 1, 1, .21, 1, 1, .21, 1, 1],
  }) ?? 1;
  return (
    <>
      {!listening && !speaking && !waiting && <Sparkles clock={clock} sunny />}
      <Animated.View style={[box(230, 230, listening ? -7 : waiting ? 3 : 0, waiting ? 4 : -1), {
        transform: [
          { rotate: turn(clock, listening ? -10 : waiting ? 8 : 0, speaking ? 3 : 1.6, speaking ? 5 : 2) },
          { translateY: level(energy, 0, -3) },
        ],
      }]}>
        <Animated.View style={[box(164, 224), { transform: [
          { scale: amplify(curve(clock, t => 1 + .022 * Math.sin(4 * tau * t)), energy, 1, 1.04) },
        ] }]}>
          <Svg viewBox="-82 -112 164 224">
            <Defs>
              <LinearGradient id="ray" x1="0%" y1="0%" x2="50%" y2="100%">
                <Stop stopColor="#ffcf60" /><Stop offset="1" stopColor="#ff8135" />
              </LinearGradient>
            </Defs>
            <Path d="M-61 -78L-53 -68M0 -98V-86M61 -78L53 -68"
              fill="none" stroke="url(#ray)" strokeWidth={9.4} strokeLinecap="round" />
          </Svg>
        </Animated.View>
        <Image source={require('../../../assets/voice-orb/sunny.png')} style={box(150)} fadeDuration={0} />
        <View style={box(115, 64, listening ? -4 : waiting ? 7 : 0, waiting ? -12 : -6)}>
          <Animated.View style={[box(78, 24, 0, listening ? -5 : -3), { transform: [{ scaleY: blink }] }]}>
            <Svg viewBox="-39 -12 78 24">
              <Defs>
                <LinearGradient id="ink" x1="0%" x2="0%" y1="0%" y2="100%">
                  <Stop stopColor="#462b22" /><Stop offset="1" stopColor="#824521" />
                </LinearGradient>
              </Defs>
              <Ellipse cx={-27} rx={5.8} ry={10.3} fill="url(#ink)" />
              <Ellipse cx={27} rx={5.8} ry={10.3} fill="url(#ink)" />
              <Circle cx={-28.7} cy={-4.2} r={1.6} fill="#ffffffcb" />
              <Circle cx={25.3} cy={-4.2} r={1.6} fill="#ffffffcb" />
            </Svg>
          </Animated.View>
          <Animated.View style={[box(32, 24, 0, 14), { transform: [
            { scaleX: waiting ? .58 : listening ? 1.15 : 1 },
            { scaleY: speaking ? level(energy, .34, 1.08, .85) : waiting ? .65 : 1 },
          ] }]}>
            <Svg viewBox="-16 -12 32 24">
              {speaking ? (
                <>
                  <Path d="M-12 -6Q-13 -9 -9 -8 Q0 -5 9 -8Q13 -9 12 -6 C8 11 -8 11 -12 -6" fill="#593321" />
                  <Path d="M-5 3Q0 1 5 3Q0 7 -5 3" fill="#ff9976" />
                </>
              ) : <Path d="M-10 -6C-5 2 5 2 10 -6" fill="none" stroke="#593321" strokeWidth={4} strokeLinecap="round" />}
            </Svg>
          </Animated.View>
        </View>
      </Animated.View>
      {waiting && <Dots clock={clock} sunny />}
      <Animated.View style={[box(198, 86, 0, 57), { transform: [
          { rotate: turn(clock, listening ? -1.25 : 0, 1.4, 2) },
          { scaleX: curve(clock, t => (waiting ? .98 : 1) + .018 * Math.sin(2 * tau * t)) },
        ] }]}>
        <SunnyBook preset={preset} />
      </Animated.View>
    </>
  );
}
