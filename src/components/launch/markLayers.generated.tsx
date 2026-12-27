// 由 npm run brand 从 assets/brand/mark.svg 生成，请勿手动修改。
import Svg, { Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

export function SunRays() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path stroke="#FFAB54" strokeWidth="14" strokeLinecap="round" d="M66 32L74 44 M124 11L125 24"/>
    </Svg>
  );
}

export function Spark() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path transform="translate(198 43) scale(1.05)" fill="#FFAB54" d="M0-20C2-20 2.6-17.8 3.3-15.2C5.3-7.6 8-5.2 15.8-3.1C18-2.5 20-2 20 0C20 2 18 2.5 15.8 3.1C8 5.2 5.3 7.6 3.3 15.2C2.6 17.8 2 20 0 20S-2.6 17.8-3.3 15.2C-5.3 7.6-8 5.2-15.8 3.1C-18 2.5-20 2-20 0C-20-2-18-2.5-15.8-3.1C-8-5.2-5.3-7.6-3.3-15.2C-2.6-17.8-2-20 0-20Z"/>
    </Svg>
  );
}

export function Sun() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qysun" x1="37%" y1="1%" x2="55%" y2="91%">
          <Stop offset="0" stopColor="#FFE28C"/>
          <Stop offset="0.5" stopColor="#FFB35F"/>
          <Stop offset="1" stopColor="#FF7774"/>
        </LinearGradient>
        <RadialGradient id="qysunlight" cx="34%" cy="8%" r="68%">
          <Stop stopColor="#FFFEC2" stopOpacity={0.44}/>
          <Stop offset="1" stopColor="#FFFEC2" stopOpacity={0}/>
        </RadialGradient>
        <RadialGradient id="qycheek" cx="50%" cy="50%" r="49%">
          <Stop stopColor="#FF7774" stopOpacity={0.24}/>
          <Stop offset="1" stopColor="#FF7774" stopOpacity={0}/>
        </RadialGradient>
      </Defs>
      <Path d="M48 128C48 84 84 46 128 46S208 84 208 128C208 172 172 208 128 208S48 172 48 128Z" fill="url(#qysun)"/>
      <Path d="M48 128C48 84 84 46 128 46S208 84 208 128C208 172 172 208 128 208S48 172 48 128Z" fill="url(#qysunlight)"/>
      <Path d="M58 108C63 75 93 52 123 52" strokeLinecap="round" stroke="white" strokeWidth="4" fill="none" opacity={0.32}/>
      <G fill="url(#qycheek)">
        <Ellipse cx="80" cy="116" rx="16" ry="9"/>
        <Ellipse cx="176" cy="116" rx="16" ry="9"/>
      </G>
      <Path d="M116 118.5C122 127 134 127 140 118.5" stroke="#5D3031" strokeLinecap="round" strokeWidth="8.5" fill="none"/>
    </Svg>
  );
}

export function Eyes() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path d="M97 94.2V105.8M159 94.2V105.8" stroke="#5D3031" strokeLinecap="round" strokeWidth="13.5" fill="none"/>
    </Svg>
  );
}

export function RightPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyfirst" x1="18%" y1="0%" x2="77%" y2="70%">
          <Stop offset="0" stopColor="#B4DCFF"/>
          <Stop offset="1" stopColor="#7AC1FC"/>
        </LinearGradient>
        <LinearGradient id="qysecond" x1="54%" y1="0%" x2="22%" y2="82%">
          <Stop offset="0" stopColor="#C2ACFF"/>
          <Stop offset="1" stopColor="#9B77FF"/>
        </LinearGradient>
        <LinearGradient id="qyright" x1="83%" y1="3%" x2="21%" y2="99%">
          <Stop offset="0" stopColor="#A78AFE"/>
          <Stop offset="0.5" stopColor="#8151EF"/>
          <Stop offset="1" stopColor="#4E2DB4"/>
        </LinearGradient>
      </Defs>
      <Path fill="url(#qysecond)" d="M126 219L121 180C135 154 167 130 207 118Q221 114 219 129L210 181Z"/>
      <Path fill="url(#qyfirst)" d="M129 213L126 172C109 150 79 133 46 127Q33 124 34 139L42 191Z"/>
      <Path fill="#DBDFFF" d="M128 227L38 194L24 152Q20 138 33 139C71 142 105 159 126 184C147 156 184 137 217 133Q233 131 229 147L217 189Z"/>
      <Path fill="url(#qyright)" d="M121 232L123 197C145 170 192 148 234 142C246 140 251 147 248 160L239 194Q236 206 222 207C185 210 157 221 138 230Q129 235 121 232Z"/>
      <Path fill="#fff" opacity={0.17} d="M126 194C145 170 192 148 234 142Q246 140 248 149Q245 143 235 145C197 152 149 176 126 202Z"/>
    </Svg>
  );
}

export function LeftPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyedge" x1="14%" y1="85%" x2="94%" y2="24%">
          <Stop offset="0" stopColor="#7189FF"/>
          <Stop offset="1" stopColor="#4E2DB4"/>
        </LinearGradient>
        <LinearGradient id="qyleft" x1="13%" y1="4%" x2="80%" y2="100%">
          <Stop offset="0" stopColor="#9BD6FF"/>
          <Stop offset="0.5" stopColor="#7189FF"/>
          <Stop offset="1" stopColor="#4D4CE3"/>
        </LinearGradient>
      </Defs>
      <Path fill="url(#qyedge)" d="M51 206L97 220L58 242Q45 249 47 235Z"/>
      <Path fill="url(#qyleft)" d="M131 233Q128 217 126 193C107 169 60 150 19 147Q3 146 8 164L17 196Q20 206 32 207C75 211 99 221 119 231Q124 234 131 233Z"/>
      <Path fill="#fff" opacity={0.16} d="M8 161Q4 146 19 147C60 150 107 169 126 193L126 198C101 172 54 153 20 150Q8 150 8 161Z"/>
    </Svg>
  );
}
