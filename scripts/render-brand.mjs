import { PNG } from 'pngjs';
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../assets/brand/', import.meta.url));
const desktopIconsDir = fileURLToPath(new URL('../desktop/src-tauri/icons/', import.meta.url));
const contents = svg => svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
const source = readFileSync(dir + 'mark.svg', 'utf8').replaceAll('\r\n', '\n');
const mark = contents(source);
const mono = contents(readFileSync(dir + 'monochrome.svg', 'utf8'));

// 开屏复用原图各层。构建时只转换本图使用的 SVG 子集，启动时无需请求或解析 XML。
function launchArtwork(art = mark, variant = '', tags = new Set()) {
  const layers = art.trim().split(/<!-- (\w+) -->/);
  const names = ['SunRays', 'Spark', 'Sun', 'Eyes', 'RightPage', 'LeftPage'];
  if (layers.length !== names.length * 2 + 1 || layers[0] || names.some((name, i) => layers[2 * i + 1] !== name)) {
    throw new Error('mark.svg 开屏图层名称或顺序有变，请同步更新 LaunchArtwork。');
  }
  const components = names.map((name, i) => {
    const jsx = layers[2 * i + 2]
      .replace(/<(\/?)([a-zA-Z]+)\b/g, (_, slash, tag) => {
        const component = tag[0].toUpperCase() + tag.slice(1);
        tags.add(component);
        return '<' + slash + component;
      })
      .replace(/\b(stop|stroke)-([a-z])/g, (_, prefix, c) => prefix + c.toUpperCase())
      .replace(/(opacity|stopOpacity)="([\d.]+)"/g, (_, prop, value) => `${prop}={${Number(value)}}`)
      .trimEnd().replace(/\n/g, '\n    ');
    return `${variant ? 'function ' + variant + name : 'export function ' + name}() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 256 256">${jsx}
    </Svg>
  );
}`;
  });
  if (variant) {
    const fields = names.map(name => name + ': ' + variant + name);
    return components.join('\n\n') + '\n\nconst ' + variant + ' = { ' + fields.join(', ') + ' };';
  }
  return `// 由 npm run brand 从 assets/brand/mark.svg 生成，请勿手动修改。
import Svg, { ${[...tags].sort().join(', ')} } from 'react-native-svg';

${components.join('\n\n')}
`;
}

// 图标定稿使用 256 的坐标系。桌面端只在完整图标外层裁圆角，系统商店自行加蒙版。
const backdrop = `<defs>
  <linearGradient id="tile" x1=".31" y1="0" x2=".78" y2="1">
    <stop stop-color="#FFFBFF"/><stop offset=".5" stop-color="#F7F5FF"/><stop offset="1" stop-color="#EAE6FF"/>
  </linearGradient>
  <radialGradient id="ice" cx=".05" cy=".12" r=".8">
    <stop stop-color="#FFFFFF" stop-opacity=".97"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/>
  </radialGradient>
</defs>
<path d="M0 0H256V256H0Z" fill="url(#tile)"/>
<path d="M0 0H256V256H0Z" fill="url(#ice)"/>`;
function center(body, scale) {
  const inset = 128 * (1 - scale);
  return `<g transform="translate(${inset} ${inset}) scale(${scale})">${body}</g>`;
}
const artScale = 0.815;
const icon = backdrop + center(mark, artScale);
function png(size, body, opaque = false) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 256 256">${body}</svg>`;
  const image = new Resvg(svg).render();
  if (!opaque) return image.asPng();
  return rgb(image);
}

function rgb(image) {
  return PNG.sync.write({ width: image.width, height: image.height, data: image.pixels }, { colorType: 2 });
}

writeFileSync(new URL('../src/components/launch/markLayers.generated.tsx', import.meta.url), launchArtwork());
writeFileSync(new URL('../public/qingyu.svg', import.meta.url), source);
writeFileSync(new URL('../public/apple-touch-icon.png', import.meta.url), png(180, icon, true));
writeFileSync(dir + 'icon.png', png(1024, icon, true));
writeFileSync(dir + 'play.png', png(512, icon));
// Android 自适应画布的外圈留给视差和不同形状的遮罩，前景与单色版使用相同的安全边距。
const adaptiveScale = artScale * 72 / 108;
writeFileSync(dir + 'adaptive.png', png(1024, center(mark, adaptiveScale)));
writeFileSync(dir + 'adaptive-background.png', png(1024, backdrop, true));
writeFileSync(dir + 'monochrome.png', png(432, center(mono, adaptiveScale)));
writeFileSync(dir + 'signature.png', png(384, mark));
writeFileSync(dir + 'splash.png', png(768, center(mark, 3.35 / 4)));
writeFileSync(dir + 'favicon.png', png(96, mark));

// 每个备选图标的 SVG 由背景与居中的六层透明图形组成。所有平台从同一份母版生成。
// Android 桌面主题图标仅使用透明度。用同一份图标轮廓镂空五官和书页间隙。
function themedSilhouette(art) {
  const [, rays, star, sun, eyes, right, left] = art.split(/<!-- \w+ -->/);
  const solid = (shape, color, gap) => {
    const body = shape.replace(/<defs>[\s\S]*?<\/defs>/g, '')
      .replace(/\s(?:fill|stroke)="(?!none)[^"]+"/g, attr => attr.replace(/"[^"]+"/, '"' + color + '"'));
    return gap ? `<g fill="${color}" stroke="${color}" stroke-width="19" stroke-linejoin="round">${body}</g>` : body;
  };
  const face = sun.replace(/<defs>[\s\S]*?<\/defs>/g, '').match(/<path\s+[^>]*?\bd="([^"]+)"/)?.[1];
  if (!face) throw Error('启动图缺少太阳轮廓');
  return `<defs><mask id="themed" maskUnits="userSpaceOnUse" x="0" y="0" width="256" height="256">
    <g fill="white">${solid(rays + star, 'white')}<path d="${face}" /></g>
    ${solid(eyes, 'black')}
    <path d="M116 119Q127 132 140 119" stroke="black" stroke-width="9" stroke-linecap="round" fill="none" />
    ${solid(right + left, 'black', true)}
    <g fill="white">${solid(right, 'white')}</g>
    ${solid(left, 'black', true)}
    <g fill="white">${solid(left, 'white')}</g>
  </mask></defs><rect width="256" height="256" mask="url(#themed)" fill="black"/> `;
}

const styleSpecs = JSON.parse(readFileSync(new URL('../src/theme/presetData.json', import.meta.url), 'utf8'));
const variants = Object.keys(styleSpecs).filter(key => key !== 'iris');
const publicIcons = fileURLToPath(new URL('../public/styles/', import.meta.url));
mkdirSync(publicIcons, { recursive: true });
const altTags = new Set();
const altComponents = variants.map(variant => {
  const svg = contents(readFileSync(dir + 'presets/' + variant + '.svg', 'utf8').replaceAll('\r\n', '\n'));
  const parts = svg.match(/^([\s\S]*?)<g transform="translate\([^)]+\) scale\(([\d.]+)\)">([\s\S]+)<\/g>\s*$/);
  if (!parts) throw new Error(variant + ' 图标缺少独立背景或主体');
  const [, background, scale, art] = parts;
  const folder = dir + 'presets/' + variant + '/';
  mkdirSync(folder, { recursive: true });
  writeFileSync(folder + 'icon.png', png(1024, svg, true));
  writeFileSync(folder + 'adaptive.png', png(432, center(art, Number(scale) * 72 / 108)));
  writeFileSync(folder + 'background.png', png(432, background, true));
  writeFileSync(folder + 'monochrome.png', png(432, center(themedSilhouette(art), Number(scale) * 72 / 108)));
  writeFileSync(folder + 'signature.png', png(384, art));
  // 与 Expo 的 Android xxxhdpi 系统启动图保持 288dp 画布和 146dp 图形框。
  writeFileSync(folder + 'splash.png', png(1152, center(art, 146 / 288 * 3.35 / 4)));
  writeFileSync(publicIcons + variant + '.png', png(180, svg, true));
  writeFileSync(publicIcons + variant + '.svg', source.replace(mark, art));
  return launchArtwork(art, variant, altTags);
});
writeFileSync(new URL('../src/components/launch/alternateLayers.generated.tsx', import.meta.url),
  `// 由 npm run brand 从 assets/brand/presets 生成，请勿手动修改。
import Svg, { ${[...altTags].sort().join(', ')} } from 'react-native-svg';

${altComponents.join('\n\n')}

export const alternateLayers = { ${variants.join(', ')} };
`);

const feature = readFileSync(dir + 'feature.zh-CN.svg', 'utf8')
  .replace('href="mark.svg"', `href="data:image/svg+xml;base64,${Buffer.from(source).toString('base64')}"`);
const banner = new Resvg(feature).render();
writeFileSync(dir + 'feature.zh-CN.png', rgb(banner));

function renderDesktopRoundedPng(size) {
  return png(size, `<defs>
    <clipPath id="squircle"><rect x="8" y="8" width="240" height="240" rx="56.64"/></clipPath>
  </defs>
  <g clip-path="url(#squircle)">${center(icon, 240 / 256)}</g>
  <rect x="8.7" y="8.7" width="238.6" height="238.6" rx="55.94" fill="none"
    stroke="#FFFFFF" stroke-opacity=".72" stroke-width="1.4"/>
  <rect x="8.25" y="8.25" width="239.5" height="239.5" rx="56.39" fill="none"
    stroke="#3D347F" stroke-opacity=".16" stroke-width=".5"/>`);
}

function buildIcoFromPngs(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(frames.length, 4);
  const dirEntries = [];
  let offset = 6 + frames.length * 16;
  for (const { size, data } of frames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...dirEntries, ...frames.map((f) => f.data)]);
}

writeFileSync(desktopIconsDir + '32x32.png', renderDesktopRoundedPng(32));
writeFileSync(desktopIconsDir + '128x128.png', renderDesktopRoundedPng(128));
writeFileSync(desktopIconsDir + 'icon.png', renderDesktopRoundedPng(512));
const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoFrames = icoSizes.map((size) => ({ size, data: renderDesktopRoundedPng(size) }));
writeFileSync(desktopIconsDir + 'icon.ico', buildIcoFromPngs(icoFrames));
