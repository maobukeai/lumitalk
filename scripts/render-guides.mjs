import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Original study-guide jackets. Keep these distinct from the covers of imported editions.
const titles = [
  ['nvc', '非暴力|沟通', '#FFE0AF', '#173B37', '#F57B4D', '#2A907A'],
  ['crucial', '关键对话', '#193D52', '#FCF4DE', '#F6AA42', '#88D2BE'],
  ['pyramid', '金字塔|原理', '#ECDACC', '#391E40', '#B8573E', '#63528C'],
  ['fast-slow', '思考，|快与慢', '#C6DCFE', '#1C3373', '#EC6752', '#4767CD'],
  ['courage', '被讨厌的|勇气', '#703347', '#FFEFD5', '#F5A05D', '#D66654'],
  ['inferiority', '自卑与|超越', '#FFE080', '#173B39', '#EB5C35', '#388383'],
  ['impromptu', '即兴演讲', '#135E50', '#FFF4D3', '#F5B763', '#76CBB0'],
  ['cognitive', '认知觉醒', '#E3E3C7', '#1E4151', '#F2864A', '#468592'],
  ['friends', '人性的|弱点', '#372E56', '#FFEED6', '#FC987D', '#8784D7'],
  ['never-split', '掌控谈话', '#F48455', '#372A39', '#FFE8B9', '#833D52'],
  ['intimate', '亲密关系', '#EBD9FF', '#533567', '#E86364', '#896CCD'],
  ['love-languages', '爱的五种|语言', '#A03A3D', '#FFECDC', '#FFB863', '#ED7772'],
];

function art(i, dark, a, b, paper) {
  const disk = (x, y, r, color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;
  const path = (d, c) => `<path d="${d}" fill="${c}"/>`;
  const trace = (d, c, w = 4) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`;
  const loop = (n, f) => Array.from({length:n}, (_,k) => f(k)).join('');
  switch (i) {
    case 0: return disk(279,316,77,a) + path('M0 405Q92 318 172 384T420 363V600H0Z',b) +
      path('M0 483Q53 466 132 489T267 458Q351 402 420 426V600H0Z',dark) +
      path('M84 330Q154 339 182 369L255 342L208 382L246 404Q193 399 173 388Z', '#FFFAE8') +
      trace('M177 374L153 366M177 374L236 351',paper,3);
    case 1: return path('M65 155H244Q298 155 298 210V267Q298 317 245 317H175L99 367L111 315Q65 309 65 269Z', b) +
      path('M188 274H331Q382 274 382 325V395Q382 442 338 446L351 497L280 446H188Q141 446 141 395V325Q141 274 188 274Z',a) +
      path('M141 317Q145 274 188 274H298Q291 317 245 317Z',dark) +
      loop(3,k=>disk(211+48*k,360,10,paper));
    case 2: return disk(115,335,70,a) + path('M-15 507L224 244L454 507Z',b) +
      path('M224 244L312 507H454Z',dark) + loop(6,k=> trace(`M${-15+36*k} ${507-40*k}h${327-49*k}`,paper,6))+
      path('M0 507H420V600H0Z',a);
    case 3: return loop(8,k => path(`M${-88+k*55} 508l108 -229h23L${-60+k*55} 508Z`,b))+
      disk(289,306,80,a) + trace('M87 413L360 413',dark,12);
    case 4: return disk(222,339,87,a) + path('M0 359L102 333L221 442L320 395L420 436V600H0Z',b) +
      path('M0 458L139 484Q280 387 420 370V600H0Z','#321E39') +
      trace('M42 306Q62 293 82 306Q102 287 122 302M284 238Q296 225 314 238Q328 223 339 233',dark,5);
    case 5: return disk(325,297,65,a) + path('M0 520H94V475H161V430H228V385H295V340H420V600H0Z',b) +
      path('M0 522L347 522L420 453V600H0Z',dark) +
      trace('M90 388L197 281L196 341M197 281L139 281',dark,10);
    case 6: return loop(17,k => {
      const h = 33 + 170*Math.sin(k*.65)**2;
      return trace(`M${57+20*k} ${330-h/2}v${h}`,k%3===0?a:b,13);
    }) + disk(300,472,25,a);
    case 7: return loop(6,k=>`<circle cx="217" cy="342" r="${34+22*k}" stroke="${b}" stroke-width="4" fill="none"/>`) +
      path('M32 341Q213 176 391 341Q213 515 32 341Z',dark)+disk(217,341,66,a)+disk(217,341,31,paper);
    case 8: return disk(115,395,82,a)+disk(322,395,82,b)+path('M217 249L310 395L217 521L124 395Z',dark)+
      disk(217,395,47,paper)+disk(217,395,21,b);
    case 9: return path('M0 232Q200 122 420 328V388Q188 187 0 300Z',b)+
      path('M0 393Q218 202 420 270V337Q224 279 0 469Z',a)+
      trace('M0 507Q206 301 420 454',dark,11)+disk(312,223,52,dark);
    case 10:return loop(6,k=>`<ellipse cx="158" cy="344" rx="${55+k*12}" ry="${75+k*14}" transform="rotate(-28 158 344)" stroke="${a}" fill="none" stroke-width="6"/>
      <ellipse cx="271" cy="344" rx="${55+k*12}" ry="${75+k*14}" transform="rotate(28 271 344)" stroke="${b}" fill="none" stroke-width="6"/>`) +
      disk(217,373,27,dark);
    default: return loop(5,k=>`<ellipse cx="210" cy="310" rx="54" ry="92" fill="${k%2?a:b}" transform="rotate(${72*k} 210 391)"/>`)+
      disk(210,391,37,dark);
  }
}

const dir = fileURLToPath(new URL('../assets/guides/', import.meta.url));
mkdirSync(dir, {recursive:true});
for (const [i, [id, title, paper, ink, a, b]] of titles.entries()) {
  const headline = title.split('|').map((line,k) => `<text x="46" y="${132+75*k}" font-size="${line.length>3?71:75}" font-weight="700" letter-spacing="2">${line}</text>`).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="600">
    <defs><linearGradient id="fold">
      <stop stop-opacity=".16"/><stop offset=".013" stop-opacity=".02"/>
      <stop offset=".038" stop-opacity=".16"/><stop offset=".05" stop-color="white" stop-opacity=".16"/>
      <stop offset=".08" stop-opacity="0"/><stop offset="1" stop-opacity="0"/>
    </linearGradient></defs>
    <rect width="420" height="600" fill="${paper}"/>
    <g font-family="Microsoft YaHei, Noto Sans CJK SC, PingFang SC, sans-serif" fill="${ink}">
      <text x="51" y="49" font-size="19" letter-spacing="4">晴语精读</text>
      <text x="349" y="49" font-size="21" font-weight="700">${String(i+1).padStart(2,'0')}</text>
      ${headline}
      ${art(i,ink,a,b,paper)}
      <text x="49" y="566" fill="${[0,2,5].includes(i)?paper:ink}" font-family="Arial,sans-serif" font-size="16" letter-spacing="4.1" font-weight="700">LUMITALK</text>
    </g>
    <rect width="420" height="600" fill="url(#fold)"/>
  </svg>`;
  const rendered = new Resvg(svg, {font: {loadSystemFonts:true}}).render();
  writeFileSync(dir + id + '.png', rendered.asPng());
}

/* Generate the static require() calls Metro needs from the same palette.
 * The book remains identifiable before the native image decoder finishes. */
const entries = titles.map(([id, title, paper, ink, accent]) => {
  const name = JSON.stringify(title.replaceAll('|', ''));
  const lines = JSON.stringify(title.replaceAll('|', '\n'));
  return `  ${name}: {
    title: ${lines}, paper: '${paper}', ink: '${ink}', accent: '${accent}',
    image: require('../../assets/guides/${id}.png'),
  },`;
});
writeFileSync(new URL('../src/components/guideJackets.ts', import.meta.url), `// Generated by scripts/render-guides.mjs. Update the cover designs there.
import type { ImageSourcePropType } from 'react-native';

export interface GuideJacket {
  title: string;
  paper: string;
  ink: string;
  accent: string;
  image: ImageSourcePropType;
}

export const jackets: Readonly<Record<string, GuideJacket>> = {
${entries.join('\n')}
};
`);
