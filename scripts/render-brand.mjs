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

// Desktop rounded-corner RGBA icons for Tauri (Windows 11 / macOS squircle feel)
const desktopIconsDir = fileURLToPath(new URL('../desktop/src-tauri/icons/', import.meta.url));
function renderDesktopRoundedPng(size) {
  const pad = 32;
  const box = 1024 - pad * 2;
  const rx = 216;
  const scale = 3.04;
  const inset = 512 - 128 * scale;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
    <defs>
      <linearGradient id="creamDesk" x1="0" y1="0" x2=".35" y2="1">
        <stop stop-color="#FFEDCC"/><stop offset=".6" stop-color="#FFFAEF"/><stop offset="1" stop-color="#E5F6EE"/>
      </linearGradient>
      <clipPath id="squircle">
        <rect x="${pad}" y="${pad}" width="${box}" height="${box}" rx="${rx}" ry="${rx}"/>
      </clipPath>
    </defs>
    <g clip-path="url(#squircle)">
      <rect x="${pad}" y="${pad}" width="${box}" height="${box}" fill="url(#creamDesk)"/>
      <g transform="translate(${inset} ${inset}) scale(${scale})">${mark}</g>
    </g>
    <rect x="${pad + 3}" y="${pad + 3}" width="${box - 6}" height="${box - 6}" rx="${rx - 3}" ry="${rx - 3}"
      fill="none" stroke="#FFFFFF" stroke-opacity="0.72" stroke-width="6"/>
    <rect x="${pad + 1}" y="${pad + 1}" width="${box - 2}" height="${box - 2}" rx="${rx - 1}" ry="${rx - 1}"
      fill="none" stroke="#49301F" stroke-opacity="0.14" stroke-width="4"/>
  </svg>`;
  return new Resvg(svg).render().asPng();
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
