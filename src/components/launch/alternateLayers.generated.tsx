// 由 npm run brand 从 assets/brand/presets 生成，请勿手动修改。
import Svg, { Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

function classicSunRays() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G fill="none" stroke="#FFA03E" strokeWidth="15" strokeLinecap="round">
      <Path d="M128 13V26 M59 34L67 46 M197 34L189 46"/>
      </G>
    </Svg>
  );
}

function classicSpark() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
    </Svg>
  );
}

function classicSun() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyclassicsun" x1="0%" y1="0%" x2="38%" y2="100%"><Stop stopColor="#FFB949"/><Stop offset=".58" stopColor="#FF8D43"/><Stop offset="1" stopColor="#FF633E"/></LinearGradient>
      </Defs>
      <G><Path fill="url(#qyclassicsun)" d="M44 129C44 80 80 47 128 47S212 80 212 129C178 130 149 143 128 162C107 143 78 130 44 129Z"/>
      
      <Path d="M116 119Q128 132 140 119" fill="none" stroke="#49301F" strokeWidth="8.5" strokeLinecap="round"/>
      </G>
    </Svg>
  );
}

function classicEyes() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path d="M97 95V107M159 95V107" fill="none" stroke="#49301F" strokeWidth="13" strokeLinecap="round"/>
    </Svg>
  );
}

function classicRightPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyclassicink" x1="65%" y1="0%" x2="30%" y2="100%"><Stop stopColor="#087F6C"/><Stop offset="1" stopColor="#0C4945"/></LinearGradient>
      </Defs>
      <Path fill="url(#qyclassicink)" d="M233 141C194 141 158 156 136 177V232C164 216 191 209 229 209C236 209 241 205 242 198L246 156C247 147 242 141 233 141Z"/>
    </Svg>
  );
}

function classicLeftPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyclassicleaf" x1="10%" y1="10%" x2="85%" y2="90%"><Stop stopColor="#22B391"/><Stop offset="1" stopColor="#077362"/></LinearGradient>
      </Defs>
      <Path fill="url(#qyclassicleaf)" d="M120 177C98 156 62 141 23 141C14 141 9 147 10 156L14 198C15 205 20 209 27 209C33 209 38 209 43 210L42 237C42 244 48 247 54 243L89 218Q106 223 120 232Z"/>
    </Svg>
  );
}

const classic = { SunRays: classicSunRays, Spark: classicSpark, Sun: classicSun, Eyes: classicEyes, RightPage: classicRightPage, LeftPage: classicLeftPage };

function mintSunRays() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G><Path stroke="#FFAE44" strokeWidth="15.5" strokeLinecap="round" d="M128 10V23 M61 32L70 44 M195 32L186 44"/></G>
    </Svg>
  );
}

function mintSpark() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
    </Svg>
  );
}

function mintSun() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qymintsun" x1="37%" y1="1%" x2="55%" y2="91%"><Stop offset="0" stopColor="#FFE178"/><Stop offset="0.5" stopColor="#FFBD56"/><Stop offset="1" stopColor="#FF8154"/></LinearGradient>
        <RadialGradient id="qymintsunlight" cx="34%" cy="8%" r="68%"><Stop stopColor="#FFFEC2" stopOpacity={0.44}/><Stop offset="1" stopColor="#FFFEC2" stopOpacity={0}/></RadialGradient>
      </Defs>
      <G>
      <Path d="M47 122C48 77 83 44 128 44C173 44 208 77 209 122Q167 128 132 157Q128 160 124 157Q89 128 47 122Z" fill="url(#qymintsun)"/>
      <Path d="M47 122C48 77 83 44 128 44C173 44 208 77 209 122Q167 128 132 157Q128 160 124 157Q89 128 47 122Z" fill="url(#qymintsunlight)"/>
      
      <G transform="translate(128 98)">
      
      <G stroke="#51312A" strokeLinecap="round" fill="none">
      
      <Path strokeWidth="8.5" d="M-12 18.5C-6 27 6 27 12 18.5"/>
      </G>
      </G></G>
    </Svg>
  );
}

function mintEyes() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G transform="translate(128 98)"><G stroke="#51312A" strokeLinecap="round" fill="none"><Path strokeWidth="13.5" d="M-31 -5.8V5.8 M31 -5.8V5.8"/></G></G>
    </Svg>
  );
}

function mintRightPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qymintsecond" x1="54%" y1="0%" x2="22%" y2="82%"><Stop offset="0" stopColor="#73E9E2"/><Stop offset="1" stopColor="#17B9BC"/></LinearGradient>
        <LinearGradient id="qymintright" x1="83%" y1="3%" x2="21%" y2="99%"><Stop offset="0" stopColor="#30BCBA"/><Stop offset="0.5" stopColor="#007877"/><Stop offset="1" stopColor="#004852"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qymintsecond)" d="M134 229Q174 205 222 201L229.5 141Q231 128 218 129C187 132 151 150 134 170Z"/>
      <Path fill="#D3FAE7" d="M134 198L232 154Q236 141 223 142C188 143 155 160 134 177Z"/>
      <Path fill="url(#qymintright)" d="M134 184C157 164 204 148 235 149Q250 149 247 165L241 196C240 205 235 209 224 209C191 209 161 218 137 232Q134 234 134 230Z"/>
      <Path fill="#fff" opacity={0.17} d="M247 162Q248 149 235 149C204 148 157 164 134 184C161 165 207 152 234 152Q246 152 247 162Z"/>
      </G>
    </Svg>
  );
}

function mintLeftPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qymintfirst" x1="18%" y1="0%" x2="77%" y2="70%"><Stop offset="0" stopColor="#90EABF"/><Stop offset="1" stopColor="#4AD7A4"/></LinearGradient>
        <LinearGradient id="qymintleft" x1="13%" y1="4%" x2="80%" y2="100%"><Stop offset="0" stopColor="#4DDAAA"/><Stop offset="0.5" stopColor="#13AE99"/><Stop offset="1" stopColor="#057676"/></LinearGradient>
        <LinearGradient id="qymintedge" x1="14%" y1="85%" x2="94%" y2="24%"><Stop offset="0" stopColor="#13AE99"/><Stop offset="1" stopColor="#004852"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qymintfirst)" d="M122 229Q82 205 34 201L26.5 141Q25 128 38 129C69 132 105 150 122 170Z"/>
      <Path fill="#D3FAE7" d="M122 198L24 154Q20 141 33 142C68 143 101 160 122 177Z"/>
      <Path fill="url(#qymintedge)" d="M48 203L95 221L55 243Q42 249 44 235Z"/>
      <Path fill="url(#qymintleft)" d="M122 184C99 164 52 148 21 149Q6 149 9 165L15 196C16 205 21 209 32 209C65 209 95 218 119 232Q122 234 122 230Z"/>
      <Path fill="#fff" opacity={0.17} d="M9 162Q8 149 21 149C52 148 99 164 122 184C95 165 49 152 22 152Q10 152 9 162Z"/>
      </G>
    </Svg>
  );
}

const mint = { SunRays: mintSunRays, Spark: mintSpark, Sun: mintSun, Eyes: mintEyes, RightPage: mintRightPage, LeftPage: mintLeftPage };

function skySunRays() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G><Path stroke="#FFB03C" strokeWidth="14" strokeLinecap="round" d="M66 32L74 44 M124 11L125 24"/></G>
    </Svg>
  );
}

function skySpark() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path transform="translate(198 43) scale(1.05)" fill="#FFB03C" d="M0-20C2-20 2.6-17.8 3.3-15.2C5.3-7.6 8-5.2 15.8-3.1C18-2.5 20-2 20 0C20 2 18 2.5 15.8 3.1C8 5.2 5.3 7.6 3.3 15.2C2.6 17.8 2 20 0 20S-2.6 17.8-3.3 15.2C-5.3 7.6-8 5.2-15.8 3.1C-18 2.5-20 2-20 0C-20-2-18-2.5-15.8-3.1C-8-5.2-5.3-7.6-3.3-15.2C-2.6-17.8-2-20 0-20Z"/>
    </Svg>
  );
}

function skySun() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyskysun" x1="37%" y1="1%" x2="55%" y2="91%"><Stop offset="0" stopColor="#FFDF77"/><Stop offset="0.5" stopColor="#FFB747"/><Stop offset="1" stopColor="#FF8052"/></LinearGradient>
        <RadialGradient id="qyskysunlight" cx="34%" cy="8%" r="68%"><Stop stopColor="#FFFEC2" stopOpacity={0.44}/><Stop offset="1" stopColor="#FFFEC2" stopOpacity={0}/></RadialGradient>
        <RadialGradient id="qyskycheek" cx="50%" cy="50%" r="49%"><Stop stopColor="#FF8052" stopOpacity={0.24}/><Stop offset="1" stopColor="#FF8052" stopOpacity={0}/></RadialGradient>
      </Defs>
      <G>
      <Path d="M48 128C48 84 84 46 128 46S208 84 208 128C208 172 172 208 128 208S48 172 48 128Z" fill="url(#qyskysun)"/>
      <Path d="M48 128C48 84 84 46 128 46S208 84 208 128C208 172 172 208 128 208S48 172 48 128Z" fill="url(#qyskysunlight)"/>
      <Path d="M58 108C63 75 93 52 123 52" strokeLinecap="round" stroke="white" strokeWidth="4" fill="none" opacity={0.32}/>
      <G transform="translate(128 100)">
      <G fill="url(#qyskycheek)"><Ellipse cx="-48" cy="16" rx="16" ry="9"/><Ellipse cx="48" cy="16" rx="16" ry="9"/></G>
      <G stroke="#563329" strokeLinecap="round" fill="none">
      
      <Path strokeWidth="8.5" d="M-12 18.5C-6 27 6 27 12 18.5"/>
      </G>
      </G></G>
    </Svg>
  );
}

function skyEyes() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G transform="translate(128 100)"><G stroke="#563329" strokeLinecap="round" fill="none"><Path strokeWidth="13.5" d="M-31 -5.8V5.8 M31 -5.8V5.8"/></G></G>
    </Svg>
  );
}

function skyRightPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyskyfirst" x1="18%" y1="0%" x2="77%" y2="70%"><Stop offset="0" stopColor="#8BE6FC"/><Stop offset="1" stopColor="#47BFFF"/></LinearGradient>
        <LinearGradient id="qyskysecond" x1="54%" y1="0%" x2="22%" y2="82%"><Stop offset="0" stopColor="#71BDFF"/><Stop offset="1" stopColor="#508FFF"/></LinearGradient>
        <LinearGradient id="qyskyright" x1="83%" y1="3%" x2="21%" y2="99%"><Stop offset="0" stopColor="#508EFF"/><Stop offset="0.5" stopColor="#4457EB"/><Stop offset="1" stopColor="#272F98"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qyskysecond)" d="M126 219L121 180C135 154 167 130 207 118Q221 114 219 129L210 181Z"/>
      <Path fill="url(#qyskyfirst)" d="M129 213L126 172C109 150 79 133 46 127Q33 124 34 139L42 191Z"/>
      <Path fill="#BDE9FF" d="M128 227L38 194L24 152Q20 138 33 139C71 142 105 159 126 184C147 156 184 137 217 133Q233 131 229 147L217 189Z"/>
      <Path fill="url(#qyskyright)" d="M121 232L123 197C145 170 192 148 234 142C246 140 251 147 248 160L239 194Q236 206 222 207C185 210 157 221 138 230Q129 235 121 232Z"/>
      <Path fill="#fff" opacity={0.17} d="M126 194C145 170 192 148 234 142Q246 140 248 149Q245 143 235 145C197 152 149 176 126 202Z"/>
      </G>
    </Svg>
  );
}

function skyLeftPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qyskyleft" x1="13%" y1="4%" x2="80%" y2="100%"><Stop offset="0" stopColor="#58D6FB"/><Stop offset="0.5" stopColor="#308DF8"/><Stop offset="1" stopColor="#3459D8"/></LinearGradient>
        <LinearGradient id="qyskyedge" x1="14%" y1="85%" x2="94%" y2="24%"><Stop offset="0" stopColor="#308DF8"/><Stop offset="1" stopColor="#272F98"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qyskyedge)" d="M51 206L97 220L58 242Q45 249 47 235Z"/>
      <Path fill="url(#qyskyleft)" d="M131 233Q128 217 126 193C107 169 60 150 19 147Q3 146 8 164L17 196Q20 206 32 207C75 211 99 221 119 231Q124 234 131 233Z"/>
      <Path fill="#fff" opacity={0.16} d="M8 161Q4 146 19 147C60 150 107 169 126 193L126 198C101 172 54 153 20 150Q8 150 8 161Z"/>
      </G>
    </Svg>
  );
}

const sky = { SunRays: skySunRays, Spark: skySpark, Sun: skySun, Eyes: skyEyes, RightPage: skyRightPage, LeftPage: skyLeftPage };

function coralSunRays() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G><Path transform="translate(156 21) scale(0.55)" fill="#FFB669" d="M0-20C2-20 2.6-17.8 3.3-15.2C5.3-7.6 8-5.2 15.8-3.1C18-2.5 20-2 20 0C20 2 18 2.5 15.8 3.1C8 5.2 5.3 7.6 3.3 15.2C2.6 17.8 2 20 0 20S-2.6 17.8-3.3 15.2C-5.3 7.6-8 5.2-15.8 3.1C-18 2.5-20 2-20 0C-20-2-18-2.5-15.8-3.1C-8-5.2-5.3-7.6-3.3-15.2C-2.6-17.8-2-20 0-20Z"/></G>
    </Svg>
  );
}

function coralSpark() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path transform="translate(198 43) scale(1.2)" fill="#FFA861" d="M0-20C2-20 2.6-17.8 3.3-15.2C5.3-7.6 8-5.2 15.8-3.1C18-2.5 20-2 20 0C20 2 18 2.5 15.8 3.1C8 5.2 5.3 7.6 3.3 15.2C2.6 17.8 2 20 0 20S-2.6 17.8-3.3 15.2C-5.3 7.6-8 5.2-15.8 3.1C-18 2.5-20 2-20 0C-20-2-18-2.5-15.8-3.1C-8-5.2-5.3-7.6-3.3-15.2C-2.6-17.8-2-20 0-20Z"/>
    </Svg>
  );
}

function coralSun() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qycoralsun" x1="37%" y1="1%" x2="55%" y2="91%"><Stop offset="0" stopColor="#FFE196"/><Stop offset="0.5" stopColor="#FFB669"/><Stop offset="1" stopColor="#FF8267"/></LinearGradient>
        <RadialGradient id="qycoralsunlight" cx="34%" cy="8%" r="68%"><Stop stopColor="#FFFEC2" stopOpacity={0.44}/><Stop offset="1" stopColor="#FFFEC2" stopOpacity={0}/></RadialGradient>
        <RadialGradient id="qycoralcheek" cx="50%" cy="50%" r="49%"><Stop stopColor="#FF8267" stopOpacity={0.24}/><Stop offset="1" stopColor="#FF8267" stopOpacity={0}/></RadialGradient>
      </Defs>
      <G>
      <Path d="M39 135a86 86 0 1 1 172 0Q201 198 128 201Q62 195 39 135Z" fill="url(#qycoralsun)"/>
      <Path d="M39 135a86 86 0 1 1 172 0Q201 198 128 201Q62 195 39 135Z" fill="url(#qycoralsunlight)"/>
      
      <G transform="translate(125 107)">
      <G fill="url(#qycoralcheek)"><Ellipse cx="-48" cy="16" rx="16" ry="9"/><Ellipse cx="48" cy="16" rx="16" ry="9"/></G>
      <G stroke="#622D2F" strokeLinecap="round" fill="none">
      
      <Path strokeWidth="8.5" d="M-12 18.5C-6 27 6 27 12 18.5"/>
      </G>
      </G></G>
    </Svg>
  );
}

function coralEyes() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G transform="translate(125 107)"><G stroke="#622D2F" strokeLinecap="round" fill="none"><Path strokeWidth="13.5" d="M-31 -5.8V5.8 M31 -5.8V5.8"/></G></G>
    </Svg>
  );
}

function coralRightPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qycoralsecond" x1="54%" y1="0%" x2="22%" y2="82%"><Stop offset="0" stopColor="#FF8DA8"/><Stop offset="1" stopColor="#E44674"/></LinearGradient>
        <LinearGradient id="qycoralright" x1="83%" y1="3%" x2="21%" y2="99%"><Stop offset="0" stopColor="#FF8A86"/><Stop offset="0.5" stopColor="#F34261"/><Stop offset="1" stopColor="#B81955"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qycoralsecond)" d="M94 204C132 193 151 128 217 116Q231 113 229 127L217 175Q161 216 94 204Z"/>
      <Path fill="#FFEBDC" opacity={0.9} d="M109 223C145 190 170 140 225 132Q240 130 237 146L221 161Q163 190 146 214Z"/>
      <Path fill="url(#qycoralright)" d="M56 203C150 234 154 150 235 141Q252 139 247 156C229 217 185 236 126 232Q70 231 56 203Z"/>
      </G>
    </Svg>
  );
}

function coralLeftPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qycoralfirst" x1="18%" y1="0%" x2="77%" y2="70%"><Stop offset="0" stopColor="#FFC494"/><Stop offset="1" stopColor="#FF9967"/></LinearGradient>
        <LinearGradient id="qycoralleft" x1="13%" y1="4%" x2="80%" y2="100%"><Stop offset="0" stopColor="#FFBA81"/><Stop offset="0.5" stopColor="#FF765F"/><Stop offset="1" stopColor="#E8325B"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qycoralfirst)" d="M146 215C131 169 96 145 47 134Q32 131 34 144L37 166L84 185Z"/>
      <Path fill="#FFEBDC" d="M140 219Q93 148 32 143Q19 142 21 158L44 188Z"/>
      <Path fill="url(#qycoralleft)" d="M10 164Q6 149 21 150C94 152 118 220 189 221Q161 236 125 234Q106 233 91 229Q86 228 80 231L52 243Q40 248 43 235L47 216Q48 212 44 209Q20 193 10 164Z"/>
      <Path fill="#fff" opacity={0.36} d="M10 164Q6 149 21 150C94 152 118 220 189 221C111 221 85 155 21 153Q9 153 10 164Z"/>
      </G>
    </Svg>
  );
}

const coral = { SunRays: coralSunRays, Spark: coralSpark, Sun: coralSun, Eyes: coralEyes, RightPage: coralRightPage, LeftPage: coralLeftPage };

function twilightSunRays() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G><Path transform="translate(156 21) scale(0.55)" fill="#FFFBEE" d="M0-20C2-20 2.6-17.8 3.3-15.2C5.3-7.6 8-5.2 15.8-3.1C18-2.5 20-2 20 0C20 2 18 2.5 15.8 3.1C8 5.2 5.3 7.6 3.3 15.2C2.6 17.8 2 20 0 20S-2.6 17.8-3.3 15.2C-5.3 7.6-8 5.2-15.8 3.1C-18 2.5-20 2-20 0C-20-2-18-2.5-15.8-3.1C-8-5.2-5.3-7.6-3.3-15.2C-2.6-17.8-2-20 0-20Z"/></G>
    </Svg>
  );
}

function twilightSpark() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Path transform="translate(198 43) scale(1.2)" fill="#FFF4B0" d="M0-20C2-20 2.6-17.8 3.3-15.2C5.3-7.6 8-5.2 15.8-3.1C18-2.5 20-2 20 0C20 2 18 2.5 15.8 3.1C8 5.2 5.3 7.6 3.3 15.2C2.6 17.8 2 20 0 20S-2.6 17.8-3.3 15.2C-5.3 7.6-8 5.2-15.8 3.1C-18 2.5-20 2-20 0C-20-2-18-2.5-15.8-3.1C-8-5.2-5.3-7.6-3.3-15.2C-2.6-17.8-2-20 0-20Z"/>
    </Svg>
  );
}

function twilightSun() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qytwilightsun" x1="37%" y1="1%" x2="55%" y2="91%"><Stop offset="0" stopColor="#FFF9BB"/><Stop offset="0.5" stopColor="#FFD971"/><Stop offset="1" stopColor="#FF935C"/></LinearGradient>
        <RadialGradient id="qytwilightsunlight" cx="34%" cy="8%" r="68%"><Stop stopColor="#FFFEC2" stopOpacity={0.44}/><Stop offset="1" stopColor="#FFFEC2" stopOpacity={0}/></RadialGradient>
        <RadialGradient id="qytwilightcheek" cx="50%" cy="50%" r="49%"><Stop stopColor="#FF935C" stopOpacity={0.24}/><Stop offset="1" stopColor="#FF935C" stopOpacity={0}/></RadialGradient>
      </Defs>
      <G>
      <Path d="M39 135a86 86 0 1 1 172 0Q201 198 128 201Q62 195 39 135Z" fill="url(#qytwilightsun)"/>
      <Path d="M39 135a86 86 0 1 1 172 0Q201 198 128 201Q62 195 39 135Z" fill="url(#qytwilightsunlight)"/>
      
      <G transform="translate(125 107)">
      <G fill="url(#qytwilightcheek)"><Ellipse cx="-48" cy="16" rx="16" ry="9"/><Ellipse cx="48" cy="16" rx="16" ry="9"/></G>
      <G stroke="#5B302C" strokeLinecap="round" fill="none">
      
      <Path strokeWidth="8.5" d="M-12 18.5C-6 27 6 27 12 18.5"/>
      </G>
      </G></G>
    </Svg>
  );
}

function twilightEyes() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <G transform="translate(125 107)"><G stroke="#5B302C" strokeLinecap="round" fill="none"><Path strokeWidth="13.5" d="M-31 -5.8V5.8 M31 -5.8V5.8"/></G></G>
    </Svg>
  );
}

function twilightRightPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qytwilightsecond" x1="54%" y1="0%" x2="22%" y2="82%"><Stop offset="0" stopColor="#DBCFFF"/><Stop offset="1" stopColor="#9A74FF"/></LinearGradient>
        <LinearGradient id="qytwilightright" x1="83%" y1="3%" x2="21%" y2="99%"><Stop offset="0" stopColor="#FFFFFF"/><Stop offset="0.5" stopColor="#D7E1FF"/><Stop offset="1" stopColor="#7979F4"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qytwilightsecond)" d="M94 204C132 193 151 128 217 116Q231 113 229 127L217 175Q161 216 94 204Z"/>
      <Path fill="#F9FAFF" opacity={0.9} d="M109 223C145 190 170 140 225 132Q240 130 237 146L221 161Q163 190 146 214Z"/>
      <Path fill="url(#qytwilightright)" d="M56 203C150 234 154 150 235 141Q252 139 247 156C229 217 185 236 126 232Q70 231 56 203Z"/>
      </G>
    </Svg>
  );
}

function twilightLeftPage() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">
      <Defs>
        <LinearGradient id="qytwilightfirst" x1="18%" y1="0%" x2="77%" y2="70%"><Stop offset="0" stopColor="#8BA6FF"/><Stop offset="1" stopColor="#4D72FE"/></LinearGradient>
        <LinearGradient id="qytwilightleft" x1="13%" y1="4%" x2="80%" y2="100%"><Stop offset="0" stopColor="#FFFEF6"/><Stop offset="0.5" stopColor="#F5F8FF"/><Stop offset="1" stopColor="#91B5FF"/></LinearGradient>
      </Defs>
      <G>
      <Path fill="url(#qytwilightfirst)" d="M146 215C131 169 96 145 47 134Q32 131 34 144L37 166L84 185Z"/>
      <Path fill="#F9FAFF" d="M140 219Q93 148 32 143Q19 142 21 158L44 188Z"/>
      <Path fill="url(#qytwilightleft)" d="M10 164Q6 149 21 150C94 152 118 220 189 221Q161 236 125 234Q106 233 91 229Q86 228 80 231L52 243Q40 248 43 235L47 216Q48 212 44 209Q20 193 10 164Z"/>
      <Path fill="#fff" opacity={0.36} d="M10 164Q6 149 21 150C94 152 118 220 189 221C111 221 85 155 21 153Q9 153 10 164Z"/>
      </G>
    </Svg>
  );
}

const twilight = { SunRays: twilightSunRays, Spark: twilightSpark, Sun: twilightSun, Eyes: twilightEyes, RightPage: twilightRightPage, LeftPage: twilightLeftPage };

export const alternateLayers = { classic, mint, sky, coral, twilight };
