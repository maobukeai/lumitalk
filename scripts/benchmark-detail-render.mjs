// 本机 Chrome + playwright-core，NODE_PATH 可指向独立安装目录。不会读取用户媒体或访问外网。
// node scripts/benchmark-detail-render.mjs
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const ts = require('typescript');
const out = mkdtempSync(join(tmpdir(), 'qingyu-detail-'));
const compile = name => ts.transpileModule(
  readFileSync(new URL('../src/platform/' + name + '.web.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

async function benchmark() {
  const w = 1152, h = 768;
  function surface(width = w, height = h) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', { willReadFrequently: true });
  }
  const ref = surface();
  ref.fillStyle = 'white';
  ref.fillRect(0, 0, w, h);
  ref.fillStyle = '#111';
  const phrase = '晴语画质对照　雨后看山，湖边的树影随风摇曳。漫画影视 0123456789';
  let y = 0;
  for (const size of [14, 18, 22, 26, 32, 40, 48]) {
    ref.font = size + 'px "Microsoft YaHei", sans-serif';
    y += size + 6;
    ref.fillText(phrase + ' ' + phrase, 8, y);
  }
  ref.save();
  ref.beginPath();
  ref.rect(0, 256, w, 256);
  ref.clip();
  ref.strokeStyle = '#101010';
  for (let i = 0; i < 5; i++) {
    ref.lineWidth = [1, 1.5, 2, 3, 4][i];
    for (let j = 0; j < 17; j++) {
      const x = 230 * i + 12, cy = 265 + j * 15;
      ref.beginPath();
      ref.moveTo(x, cy);
      ref.bezierCurveTo(x + 80, cy - 90, x + 120, cy + 80, x + 205, cy - 8);
      ref.stroke();
    }
  }
  ref.restore();
  for (let i = 0; i < 4; i++) {
    const v = 512 + i * 64;
    const g = ref.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, ['#000', '#fff', '#464646', '#f2f2f2'][i]);
    g.addColorStop(1, ['#fff', '#000', '#747474', '#cecece'][i]);
    ref.fillStyle = g;
    ref.fillRect(0, v, w, 64);
  }

  // 参考图和所有失真图均为灰阶，直接使用 R 通道。8×8 无重叠窗口，SSIM 用总体方差。
  const pixels = ctx => ctx.getImageData(0, 0, w, h).data;
  const original = pixels(ref);
  function score(data, from, to, skipGradientEdges = false) {
    const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
    let error = 0, ssim = 0, blocks = 0;
    for (let y = from; y < to; y += 8) for (let x = 0; x < w; x += 8) {
      // 平滑区单独排除各条灰阶带首尾 8 行，避免带与带相接处的锐边影响结果。
      if (skipGradientEdges && (y % 64 === 0 || y % 64 === 56)) continue;
      let a = 0, b = 0, aa = 0, bb = 0, ab = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const p = ((y + j) * w + x + i) * 4;
        const r = original[p], t = data[p];
        a += r; b += t; aa += r * r; bb += t * t; ab += r * t;
        error += (r - t) ** 2;
      }
      a /= 64; b /= 64;
      const cov = ab / 64 - a * b;
      const variance = aa / 64 - a * a + bb / 64 - b * b;
      ssim += (2 * a * b + c1) * (2 * cov + c2) / ((a * a + b * b + c1) * (variance + c2));
      blocks++;
    }
    const mse = error / (64 * blocks);
    return { psnr: +(10 * Math.log10(255 ** 2 / mse)).toFixed(3), ssim: +(ssim / blocks).toFixed(5) };
  }
  const gpu = window.detailRenderer(document.createElement('canvas'));
  const gl = gpu.canvas.getContext('webgl2');
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const device = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const samples = [], preview = surface(1440, 552);
  preview.fillStyle = '#ffffff';
  preview.fillRect(0, 0, 1440, 552);
  function crop(index, title, img) {
    preview.fillStyle = '#222222';
    preview.font = 'bold 20px "Microsoft YaHei", sans-serif';
    preview.fillText(title, index * 360 + 14, 27);
    preview.drawImage(img, 0, 0, 358, 512, index * 360, 40, 358, 512);
  }
  crop(0, '高分辨率参考', ref.canvas);
  for (const scale of [1.5, 2, 3]) {
    const small = surface(w / scale, h / scale);
    small.imageSmoothingQuality = 'high';
    small.drawImage(ref.canvas, 0, 0, w / scale, h / scale);
    for (const format of ['png', 'jpeg']) {
      const image = new Image();
      image.src = small.canvas.toDataURL('image/' + format, 0.75);
      await image.decode();
      for (const [i, mode] of ['default', 'cubic', 'anime4k'].entries()) {
        const target = surface();
        if (mode === 'default') target.drawImage(image, 0, 0, w, h);
        else {
          const actual = gpu.draw(image, w, h, mode === 'anime4k');
          if (actual !== mode || gl.getError() !== gl.NO_ERROR) throw Error('Expected ' + mode + ', got ' + actual);
          target.drawImage(gpu.canvas, 0, 0);
        }
        const data = pixels(target);
        samples.push({ scale, format, mode, ...score(data, 0, h),
          text: score(data, 0, 256), smallText: score(data, 0, 40), lines: score(data, 256, 512),
          gradient: score(data, 512, h), smooth: score(data, 512, h, true) });
        if (scale === 2 && format === 'png') crop(i + 1, ['浏览器默认', 'Cubic 增强', 'Anime4K CNN'][i], target.canvas);
      }
    }
  }
  return { device, samples, image: preview.canvas.toDataURL() };
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  await page.addScriptTag({ content:
    'const weights = {}, renderer = {}; ((exports) => {' + compile('animeWeights') +
    '})(weights); ((exports, require) => {' + compile('mediaSharpen') +
    '})(renderer, () => weights); window.detailRenderer = renderer.detailRenderer;' });
  const { image, ...results } = await page.evaluate(benchmark);
  const report = { chrome: browser.version(), ...results };
  console.log(report.chrome, report.device);
  console.table(results.samples.map(({ text, smallText, lines, gradient, smooth, ...row }) =>
    ({ ...row, textSSIM: text.ssim, smallSSIM: smallText.ssim, lineSSIM: lines.ssim,
      gradientSSIM: gradient.ssim, smoothPSNR: smooth.psnr })));
  writeFileSync(join(out, 'metrics.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(out, 'comparison-2x.png'), Buffer.from(image.split(',')[1], 'base64'));
  console.log(out);
} finally {
  await browser.close();
}
