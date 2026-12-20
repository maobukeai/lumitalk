import { PNG } from 'pngjs';
import { Resvg } from '@resvg/resvg-js';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../assets/brand/', import.meta.url));
const source = readFileSync(dir + 'mark.svg', 'utf8');
const mark = source.slice(source.indexOf('>') + 1, source.lastIndexOf('</svg>'));
const bg = `<defs>
  <linearGradient id="cream" x2=".35" y2="1">
    <stop stop-color="#FFEDCC"/><stop offset=".6" stop-color="#FFFAEF"/><stop offset="1" stop-color="#E5F6EE"/>
  </linearGradient>
</defs>
<path d="M0 0H1024V1024H0Z" fill="url(#cream)"/>`;
function render(name, size, scale, background = '', mono = false, withAlpha = false) {
  const inset = 512 - 128 * scale;
  const glyph = mono
    ? `<mask id="cut">${mark.replace(/url\(#[a-z]+\)|#FFA03E/g, '#FFF').replace(/#49301F/g, '#000')}</mask>
       <rect width="256" height="256" fill="black" mask="url(#cut)"/>`
    : mark;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    ${background}<g transform="translate(${inset} ${inset}) scale(${scale})">${glyph}</g>
  </svg>`;
  const image = new Resvg(svg).render();
  // Export the square store artwork as RGB. Keep alpha on every mask and foreground.
  const png = background && !withAlpha
    ? PNG.sync.write({ width: size, height: size, data: image.pixels }, { colorType: 2 })
    : image.asPng();
  writeFileSync(dir + name + '.png', png);
}
render('icon', 1024, 3.22, bg);
render('play', 512, 3.22, bg, false, true);
render('adaptive', 1024, 2.42);
render('monochrome', 432, 2.42, '', true);
render('signature', 384, 4);
render('splash', 768, 3.35);
render('favicon', 96, 3.98);

const banner = new Resvg(readFileSync(dir + 'feature.zh-CN.svg', 'utf8')).render();
writeFileSync(dir + 'feature.zh-CN.png', PNG.sync.write(
  { width: banner.width, height: banner.height, data: banner.pixels }, { colorType: 2 }
));
