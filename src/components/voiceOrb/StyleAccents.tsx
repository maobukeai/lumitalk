import { memo } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { UiPreset } from '../../domain/types';
import { presets } from '../../theme/presets';

// 装饰仅放在语音球外沿，避免覆盖波形或被误解为通话状态。
export const StyleAccents = memo(function StyleAccents({ preset }: { preset: UiPreset }) {
  const color = presets[preset];
  const sparkle = 'M27 24Q27.8 30 33 31Q27.8 32 27 38Q26.2 32 21 31Q26.2 30 27 24Z';
  if (preset === 'classic') return null;
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%"
      viewBox="0 0 160 152" fill="none">
      {preset === 'iris' && <>
        <Path d={sparkle} fill={color.light} opacity={0.68} />
        <Circle cx="18" cy="41" r="1.6" fill={color.light} opacity={0.5} />
        <Path d="M131 41Q132 46 136 47Q132 48 131 53Q130 48 126 47Q130 46 131 41Z" fill={color.warm} opacity={0.75} />
        <Circle cx="138" cy="35" r="1.5" fill={color.warm} opacity={0.62} />
        <Circle cx="29" cy="98" r="2" fill={color.ribbon} />
      </>}
      {preset === 'twilight' && <>
        <Path d="M32 22a10 10 0 1 0 9 15 10 10 0 0 1-9-15Z" fill={color.night.warm} />
        <Path d="M127 21l1.6 6.2L135 29l-6.4 1.8L127 37l-1.6-6.2L119 29l6.4-1.8Z" fill={color.ribbon} />
        <Circle cx="140" cy="40" r="1.75" fill={color.night.warm} />
        <Circle cx="16" cy="51" r="1.4" fill={color.ribbon} />
        <Circle cx="34" cy="112" r="1.5" fill={color.night.warm} />
        <Path d="M125 95l1.1 4 3.9 1-3.9 1-1.1 4-1.1-4-4-1 4-1Z" fill={color.ribbon} opacity={0.7} />
      </>}
      {preset === 'mint' && <>
        <Path d="M32 39Q20 40 19 25Q34 27 32 39Z" fill={color.light} opacity={0.72} />
        <Path d="M34 38Q32 29 41 28Q41 36 34 38Z" fill={color.ribbon} />
        <Path d="M127 48Q127 36 140 35Q138 47 127 48Z" fill={color.light} opacity={0.56} />
        <Circle cx="124" cy="28" r="2.2" fill={color.ribbon} />
        <Circle cx="26" cy="108" r="2.7" stroke={color.light} strokeWidth="1" opacity={0.5} />
      </>}
      {preset === 'sky' && <>
        <Path d="M12 42Q12 37 18 37C20 27 32 28 33 37Q40 37 40 42Z" fill={color.ribbon} opacity={0.7} />
        <Path d="M115 25q5-3 9 3 2-7 8-7M131 36q4-2 7 2 2-5 6-5" stroke={color.light} strokeLinecap="round" strokeWidth="1.8" opacity={0.72} />
      </>}
      {preset === 'coral' && <>
        <Path d="M29 40C23 35 21 31 25 26Q31 26 29 40Z M31 39Q31 30 39 30Q43 36 31 39Z" fill={color.light} opacity={0.68} />
        <Path d="M130 48Q128 37 141 34C145 41 136 47 130 48Z" fill={color.ribbon} opacity={0.78} />
        <Circle cx="19" cy="46" r="1.45" fill={color.light} />
        <Circle cx="123" cy="29" r="2" fill={color.warm} opacity={0.6} />
      </>}
    </Svg>
  );
});
