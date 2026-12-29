// 需要本机 Chrome、带 libx264 的 FFmpeg、typescript 及 playwright-core（可通过 NODE_PATH 提供）。
// node scripts/benchmark-video-detail.mjs
// 只测同帧重建质量。逐帧定位和读回 GPU 会阻塞渲染，不可用来估算播放帧率。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const ts = require('typescript');
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const out = mkdtempSync(join(tmpdir(), 'qingyu-video-detail-'));
const fps = 24, count = 48, crf = 24;
const compile = name => ts.transpileModule(
  readFileSync(new URL('../src/platform/' + name + '.web.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;

// 逐帧生成无损高清输入。运动、色带、线条和中文字幕全部由固定帧号决定。
function makeReferences({ width: w, height: h, count }) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  const label = (text, x, y, size, color) => {
    c.fillStyle = color;
    c.textAlign = 'center';
    c.font = size + 'px "Microsoft YaHei", sans-serif';
    c.fillText(text, x, y);
  };
  const frames = [];
  for (let frame = 0; frame < count; frame++) {
    const t = frame / count, phase = 2 * Math.PI * t;
    const bg = c.createLinearGradient(0, 56, 0, h - 144);
    bg.addColorStop(0, '#7db8d2');
    bg.addColorStop(0.52, '#fff1d1');
    bg.addColorStop(1, '#75b6a8');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      c.fillStyle = ['#bdd0b7', '#8bbba5', '#4b948a', '#2c686b'][i];
      c.beginPath();
      c.moveTo(0, h);
      for (let x = 0; x <= w; x += 2) {
        const p = x + t * (100 + 64 * i);
        c.lineTo(x, h * (0.32 + i * 0.087) + 28 * Math.sin(p / 51) + 44 * Math.cos(p / 97 + i));
      }
      c.lineTo(w, h);
      c.fill();
    }
    for (let i = 0; i < 44; i++) {
      const y = h * 0.56 + i * ((h * 0.44 - 144) / 44);
      c.strokeStyle = i % 3 ? '#204451' : '#85bcb3';
      c.lineWidth = 1 + (i % 5) * 0.4;
      c.beginPath();
      for (let x = 0; x <= w; x += 4) c.lineTo(x, y + 7 * Math.sin(x / 26 + phase + i * 0.1));
      c.stroke();
    }
    c.save();
    c.translate(w * (0.17 + 0.66 * t), h * 0.43 + 27 * Math.sin(phase));
    c.rotate(phase);
    c.fillStyle = '#fff3d0';
    c.beginPath();
    c.arc(0, 0, 111, 0, 2 * Math.PI);
    c.fill();
    c.strokeStyle = '#25262b';
    for (let i = 0; i < 48; i++) {
      c.rotate(Math.PI / 24);
      c.lineWidth = 1 + i % 4;
      c.beginPath();
      c.moveTo(0, 22);
      c.lineTo(0, 100);
      c.stroke();
    }
    c.restore();
    c.fillStyle = '#152433';
    c.fillRect(0, 0, w, 56);
    c.fillRect(0, h - 144, w, 144);
    // 帧号嵌在顶部 56 行内。只用作对齐，评分时排除该区域。
    for (let bit = 0; bit < 8; bit++) {
      c.fillStyle = (frame + 1) & (1 << bit) ? '#fff' : '#000';
      c.fillRect(16 + bit * 24, 12, 24, 24);
    }
    label('晴语  ·  动态视频测试  ' + String(frame + 1).padStart(2, '0'), w / 2, 36, 21, '#eee');
    label(t < 0.5 ? '微风拂过湖面' : '雨过山色新', w / 2, h - 81, 40, '#fff');
    label('细看水面的倒影  ' + String(frame + 1).padStart(2, '0'), w / 2 + 12 * Math.sin(phase), h - 34, 24, '#ffdaa3');
    frames.push(canvas.toDataURL('image/png'));
  }
  // 保留传给 FFmpeg 的同一批 PNG，避免重画时出现字体或光栅化差异。
  window.referencePngs = frames;
  return frames.map(url => url.split(',')[1]);
}

function encode(file, { width, height }, frames) {
  const filter = 'scale=' + width / 2 + ':' + height / 2 +
    ':flags=lanczos:in_range=full:out_range=tv:out_color_matrix=bt709,setsar=1,format=yuv420p';
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps),
    '-c:v', 'png', '-i', 'pipe:0', '-map', '0:v:0', '-an', '-vf', filter,
    '-c:v', 'libx264', '-crf', String(crf), '-preset', 'medium', '-threads', '2',
    '-g', String(fps), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_range', 'tv',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', file,
  ];
  execFileSync(ffmpeg, args, {
    windowsHide: true, timeout: 120_000, input: Buffer.concat(frames.map(data => Buffer.from(data, 'base64'))),
  });
}

async function measure({ width: w, height: h, fps, count, mp4 }) {
  const surface = (width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas.getContext('2d', { willReadFrequently: true });
  };
  const ref = surface(w, h), target = surface(w, h), marker = surface(w / 2, h / 2);
  const preview = surface(1440, 416);
  preview.fillStyle = '#fff';
  preview.fillRect(0, 0, 1440, 416);
  function crop(column, name, canvas) {
    preview.font = 'bold 20px "Microsoft YaHei", sans-serif';
    preview.fillStyle = '#152433';
    const left = column * 360 + 2;
    preview.fillText(name, left + 10, 30);
    preview.drawImage(canvas, w / 2 - 178, Math.round(h * 0.43) - 112, 356, 224, left, 44, 356, 224);
    preview.drawImage(canvas, w / 2 - 178, h - 144, 356, 144, left, 270, 356, 144);
  }
  const gpu = window.detailRenderer(document.createElement('canvas'));
  const gl = gpu.canvas.getContext('webgl2');
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const device = gl.getParameter(debug ? debug.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  video.preload = 'auto';
  document.body.append(video);
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(mp4), ch => ch.charCodeAt(0))], { type: 'video/mp4' }));
  const wait = event => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Video timeout: ' + event)), 12_000);
    video.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
    video.onerror = () => { clearTimeout(timer); reject(Error(video.error?.message || 'Video decode failed')); };
  });
  async function seek(frame) {
    let decoded;
    for (const offset of [0.25, 0.08, 0.45]) {
      const done = wait('seeked');
      video.currentTime = (frame + offset) / fps;
      await done;
      marker.drawImage(video, 0, 0);
      const bits = marker.getImageData(0, 12, 108, 1).data;
      decoded = 0;
      for (let bit = 0; bit < 8; bit++) {
        if (bits[(14 + bit * 12) * 4] >= 128) decoded |= 1 << bit;
      }
      if (decoded === frame + 1 && video.paused) return;
    }
    throw Error('Frame mismatch: expected ' + (frame + 1) + ', decoded ' + decoded);
  }

  // 以 BT.709 亮度计算全序列 PSNR、非重叠 8×8 窗口 SSIM（总体方差）。
  // 相邻帧残差变化 = |(输出本帧 - 参考本帧) - (输出上帧 - 参考上帧)|，按像素平均。
  function luma(ctx) {
    const rgba = ctx.getImageData(0, 56, w, h - 56).data;
    const y = new Float32Array(rgba.length / 4);
    for (let i = 0, p = 0; i < y.length; i++, p += 4) {
      y[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
    }
    return y;
  }
  const modes = ['default', 'cubic', 'anime4k'];
  const stats = modes.map(() => ({ sse: 0, ssim: 0, caption: 0, change: 0, differences: new Float32Array(w * (h - 56)) }));
  const pixels = w * (h - 56), blocks = pixels / 64, captionBlocks = w * 144 / 64;
  const c1 = (0.01 * 255) ** 2, c2 = (0.03 * 255) ** 2;
  function compare(a, b, stat, frame) {
    for (let y = 0; y < h - 56; y += 8) for (let x = 0; x < w; x += 8) {
      let u = 0, v = 0, uu = 0, vv = 0, uv = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const p = (y + j) * w + x + i;
        const r = a[p], t = b[p], diff = t - r;
        u += r; v += t; uu += r * r; vv += t * t; uv += r * t;
        stat.sse += diff * diff;
        if (frame > 0) stat.change += Math.abs(diff - stat.differences[p]);
        stat.differences[p] = diff;
      }
      u /= 64; v /= 64;
      const score = (2 * u * v + c1) * (2 * (uv / 64 - u * v) + c2) /
        ((u * u + v * v + c1) * (uu / 64 - u * u + vv / 64 - v * v + c2));
      stat.ssim += score;
      if (y >= h - 56 - 144) stat.caption += score;
    }
  }
  try {
    const loaded = wait('loadeddata');
    video.src = url;
    await loaded;
    if (video.videoWidth !== w / 2 || video.videoHeight !== h / 2 || Math.round(video.duration * fps) !== count) {
      throw Error('Unexpected stream dimensions or duration');
    }
    for (let frame = 0; frame < count; frame++) {
      const image = new Image();
      image.src = window.referencePngs[frame];
      await image.decode();
      ref.drawImage(image, 0, 0);
      const reference = luma(ref);
      if (frame === count / 2) crop(0, '高清参考', ref.canvas);
      await seek(frame);
      for (const [index, mode] of modes.entries()) {
        if (mode === 'default') target.drawImage(video, 0, 0, w, h);
        else {
          const actual = gpu.draw(video, w, h, mode === 'anime4k');
          if (actual !== mode || gl.getError() !== gl.NO_ERROR) throw Error('Expected ' + mode + ', got ' + actual);
          target.drawImage(gpu.canvas, 0, 0);
        }
        compare(reference, luma(target), stats[index], frame);
        if (frame === count / 2) crop(index + 1, ['浏览器默认', 'Cubic 增强', 'Anime4K CNN'][index], target.canvas);
      }
    }
    return {
      device, alignedFrames: count, preview: preview.canvas.toDataURL(),
      samples: stats.map((s, index) => ({
        mode: modes[index], psnr: +(10 * Math.log10(255 ** 2 * count * pixels / s.sse)).toFixed(3),
        ssim: +(s.ssim / (count * blocks)).toFixed(5),
        captionSSIM: +(s.caption / (count * captionBlocks)).toFixed(5),
        temporalMAE: +(s.change / ((count - 1) * pixels)).toFixed(4),
      })),
    };
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
}

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu'] });
try {
  const report = {
    chrome: browser.version(), ffmpeg: execFileSync(ffmpeg, ['-version'], { encoding: 'utf8', windowsHide: true }).split(/\r?\n/)[0],
    fps, count, crf, codec: 'libx264 yuv420p BT.709', scale: 2, previewFrame: count / 2 + 1, results: [],
  };
  console.log(out);
  for (const [orientation, width, height] of [['landscape', 1280, 720], ['portrait', 720, 1280]]) {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.addScriptTag({ content:
      'const weights = {}, renderer = {}; ((exports) => {' + compile('animeWeights') +
      '})(weights); ((exports, require) => {' + compile('mediaSharpen') +
      '})(renderer, () => weights); window.detailRenderer = renderer.detailRenderer;' });
    const config = { width, height, fps, count };
    const frames = await page.evaluate(makeReferences, config);
    const file = join(out, orientation + '.mp4');
    encode(file, config, frames);
    const { preview, ...result } = await page.evaluate(measure, { ...config, mp4: readFileSync(file).toString('base64') });
    writeFileSync(join(out, orientation + '-comparison.png'), Buffer.from(preview.split(',')[1], 'base64'));
    report.results.push({ orientation, width, height, ...result });
    console.log(orientation, result.device, result.alignedFrames, 'aligned frames');
    console.table(result.samples);
    await page.close();
  }
  writeFileSync(join(out, 'metrics.json'), JSON.stringify(report, null, 2));
} finally {
  await browser.close();
}
