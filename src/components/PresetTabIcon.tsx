import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { AppSurfacePalette } from '../theme/tokens';
import { tint } from '../theme/presets';

type Tab = 'index' | 'store' | 'knowledge' | 'care';

// 所有图标共用同一套轮廓，保留原来的功能识别。选中时才点亮第二种颜色。
export function PresetTabIcon({ tab, palette: p, active }: {
  tab: Tab; palette: AppSurfacePalette; active: boolean;
}) {
  const color = active ? p.pine : p.navInactive;
  const strokeWidth = active ? 2 : 1.8;
  const fill = active ? tint(p.pine, 0.18) : 'none';
  const accent = active ? p.warm : color;
  const round = p.preset === 'coral' || p.preset === 'mint';
  return (
    <Svg width={17} height={17} viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      {tab === 'index' && <>
        <Rect x="8" y="2.5" width="8" height="12" rx={round ? 4 : 3.2} fill={fill} />
        <Path d="M4.5 10.5a7.5 7.5 0 0 0 15 0M12 18v3.5M9 21.5h6" />
        {active && (p.preset === 'iris' || p.preset === 'twilight'
          ? <Path stroke="none" fill={accent} d="M20 0Q20.5 4 24 4.5Q20.5 5 20 9Q19.5 5 16 4.5Q19.5 4 20 0Z" />
          : <Circle cx="20" cy="4.5" r="2.3" stroke="none" fill={accent} />)}
      </>}
      {tab === 'store' && <>
        <Circle cx="12" cy="12" r="9.4" fill={fill} />
        <Path d="M6.8 17.2l3-7.4 7.4-3-3 7.4z" fill={active ? p.surface : 'none'} />
        {active && <Path stroke="none" fill={accent} d="M9.7 9.7L18 6l-3.7 8.3Z" />}
      </>}
      {tab === 'knowledge' && <>
        <Path d="M12 6Q7.5 2.8 2 4.5V19Q7.5 17.3 12 20.5Q16.5 17.3 22 19V4.5Q16.5 2.8 12 6ZM12 6v14" fill={fill} />
        {active && <Path d="M16 4h3v8l-1.5-1.2L16 12Z" fill={accent} stroke="none" />}
      </>}
      {tab === 'care' && <>
        <Circle cx="12" cy="7.1" r="4.4" fill={fill} />
        <Path d={round ? 'M3.7 21a8.3 7 0 0 1 16.6 0' : 'M4 21v-1q0-5.4 8-5.4t8 5.4v1'} fill={fill} />
        {active && <Path d="M10.5 7.8q1.5 1.7 3 0" stroke={accent} strokeWidth={1.6} />}
      </>}
    </Svg>
  );
}
