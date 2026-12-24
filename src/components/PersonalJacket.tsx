import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Rect, Text as Label } from 'react-native-svg';

interface JacketProps {
  title: string;
  color: string;
  accent?: string;
  imprint?: string;
}

/** Balance short Chinese titles without splitting a surrogate pair. */
function layoutTitle(value: string) {
  const full = value.trim().replace(/[《》]/g, '').replace(/\s+/g, ' ') || '无题';
  const glyphs = Array.from(full.split(/[：:（(—-]/)[0]?.trim() || full);
  const latin = glyphs.every((glyph) => glyph.charCodeAt(0) < 128);
  if (latin) {
    // 英文标题按词换行，避免把单词从中间硬截断
    const words = glyphs.join('').split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = '';
    for (const w of words) {
      const candidate = current ? `${current} ${w}` : w;
      if (candidate.length <= 10 || !current) {
        current = candidate.slice(0, 11);
      } else {
        lines.push(current);
        current = w.slice(0, 11);
        if (lines.length === 2) break;
      }
    }
    if (current && lines.length < 3) {
      lines.push(current);
    }
    if (words.join(' ').length > lines.join(' ').length && lines.length > 0) {
      const last = lines[lines.length - 1]!;
      lines[lines.length - 1] =
        last.length >= 10 ? `${last.slice(0, 9)}…` : `${last}…`;
    }
    return lines.length > 0 ? lines : ['Book'];
  }
  const max = 5;
  const visible = glyphs.length > 3 * max ? [...glyphs.slice(0, 3 * max - 1), '…'] : glyphs;
  const rows = Math.min(3, Math.ceil(visible.length / 4));
  const width = Math.ceil(visible.length / rows);
  return Array.from({ length: rows }, (_, i) => visible.slice(i * width, (i + 1) * width).join(''));
}

const silhouettes = [
  <G key="hills">
    <Circle cx={121} cy={165} r={31} fill="#FFB755" />
    <Path d="M-10 170 Q34 145 87 187 T198 164 V260 H-10Z" fill="#FED9A7" />
    <Path d="M-5 208 Q42 222 110 189 T190 171 V254 H-5Z" fill="#156657" />
    <Path d="M0 240 C52 186 90 218 177 194 V248 H0Z" fill="#123C39" />
    <Path d="M141 202 C118 217 122 217 113 239 M128 205 C97 216 100 222 86 239" stroke="#FDDA9A" strokeWidth="2" fill="none"/>
  </G>,
  <G key="steps">
    <Circle cx={118} cy={151} r={19} fill="#FFD171" />
    <Path d="M20 240 V188 A61 61 0 0 1 142 188 V240Z" opacity={0.23} fill="#FFE7BE" />
    <Path d="M0 226 H35 V207 H69 V188 H103 V169 H172 V240 H0Z" fill="#FFE0A8" />
    <Path d="M103 169 L172 190 V240 H0 V226 L36 238 V207 L70 219 V188 L103 199Z" fill="#1A7162" />
    <Path d="M35 226 L74 240 M69 207 L146 237 M103 188 L175 213" stroke="#123F3C" strokeWidth={3}/>
  </G>,
  <G key="garden">
    <Circle cx={101} cy={192} r={69} fill="#FFBB67"/>
    <Path d="M56 235 Q-12 175 2 144 Q63 151 56 235 M72 226 Q48 128 89 131 Q113 165 72 226 M83 228 Q89 145 163 141 Q164 183 83 228" fill="#176457" />
    <Path d="M-3 187 Q60 178 89 244 H-3Z" fill="#FFE3BF"/>
    <Path d="M79 240 Q132 169 168 182 V239Z" fill="#173D3A"/>
    <Path d="M75 231 L77 162 M66 227 L29 177 M86 230 L129 172" stroke="#F9DB9E" strokeWidth={2}/>
  </G>,
];

/** Drawn on the device. Titles and artwork never go to an external cover service. */
export const PersonalJacket = React.memo(function PersonalJacket({
  title, color, accent = '#FFEBCE', imprint,
}: JacketProps) {
  const rows = layoutTitle(title);
  const seed = Array.from(title).reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7);
  const size = rows.some(row => Array.from(row).length > 4) ? 23 : rows.length === 3 ? 26 : 30;
  const smallPrint = Array.from((imprint || '晴语文库').trim()).slice(0, 9).join('');
  return (
    <View pointerEvents="none" accessible={false} style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" viewBox="0 0 168 234" preserveAspectRatio="none">
        <Rect width={168} height={234} fill={color} />
        <Rect width={168} height={234} fill="#173337" fillOpacity={0.17} />
        {silhouettes[seed % silhouettes.length]}
        <Path d="M20 16h18v3H20z" fill={accent} />
        <Label x={20} y={35} fill="#FFF1DB" fontSize={12} fontWeight="600">{smallPrint}</Label>
        {rows.map((row, i) => (
          <Label key={i} x={18} y={(rows.length === 3 ? 66 : 77) + i * (size + 2)}
            fontSize={size} fill="#FFFBED" fontWeight="bold">{row}</Label>
        ))}
        <Rect width={7} height={234} fill="#041218" fillOpacity={0.15}/>
        <Rect x={7} width={2} height={234} fill="#FFFFFF" fillOpacity={0.2}/>
      </Svg>
    </View>
  );
});
