// node scripts/benchmark-android-detail.mjs <directory containing the extracted Android QA captures>
// Measurements use only the central image, excluding the device's status and mode labels.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const folder = process.argv[2] || '.';
function gray(file, width, height) {
  return execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
    '-v', 'error', '-i', join(folder, file), '-filter:v',
    `crop=${width}:${height}:(iw-ow)/2:(ih-oh)/2,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-',
  ], { windowsHide: true, maxBuffer: 3_000_000 });
}

// Root-mean-square of the discrete Laplacian, not a perceptual quality score.
function edgeEnergy(img, width) {
  let n = 0, energy = 0;
  for (let i = width + 1; i < img.length - width - 1; i++) {
    if (i % width === 0 || i % width === width - 1) continue;
    const diff = img[i] * 4 - img[i + 1] - img[i - 1] - img[i - width] - img[i + width];
    energy += diff * diff;
    n++;
  }
  return +Math.sqrt(energy / n).toFixed(3);
}

function difference(a, b) {
  let changed = 0, sum = 0, max = 0;
  for (let i = 0; i < a.length; i++) {
    const delta = Math.abs(a[i] - b[i]);
    if (delta) changed++;
    sum += delta;
    max = Math.max(max, delta);
  }
  return { changed, mae: +(sum / a.length).toFixed(4), max };
}

function cadence(file) {
  const present = readFileSync(join(folder, file), 'utf8').trim().split(/\r?\n/).slice(1)
    .map(line => Number(line.trim().split(/\s+/)[1]))
    .filter(t => Number.isSafeInteger(t) && t > 0);
  const gaps = present.slice(1).map((t, i) => (t - present[i]) / 1e6).sort((a, b) => a - b);
  if (!gaps.length) throw Error('Missing SurfaceFlinger data for ' + file);
  return {
    frames: present.length,
    fps: +(gaps.length * 1e9 / (present.at(-1) - present[0])).toFixed(2),
    p95Ms: +gaps[Math.floor(gaps.length * 0.95)].toFixed(2),
    maxMs: +gaps.at(-1).toFixed(2),
    over80Ms: gaps.filter(gap => gap > 80).length,
  };
}

const data = {};
for (const name of ['comic', 'movie', 'drama']) {
  const width = 680, height = name === 'movie' ? 352 : 1010;
  const image = key => gray(name + '-' + key + '.png', width, height);
  const off = image('off'), on = image('on');
  data[name] = {
    width, height, off: edgeEnergy(off, width), on: edgeEnergy(on, width),
    difference: difference(off, on), repeat: difference(on, image('repeat')),
  };
  if (name !== 'comic') {
    data[name].cadence = { off: cadence(name + '-off.lat'), on: cadence(name + '-on.lat') };
  }
}
console.log(JSON.stringify(data, null, 2));
