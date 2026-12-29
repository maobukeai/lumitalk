// Run with Node and a local FFmpeg build with libx264, libvmaf and ssim.
// Input and output stay in memory. No app data, downloads or external media.
import { spawnSync } from 'node:child_process';

const fps = 24;
const seconds = 2;
const target = '1920:1080';
const reference = ['-f', 'lavfi', '-i', `testsrc2=size=1920x1080:rate=${fps}:duration=${seconds}`];

function run(args, input) {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-nostats', ...args], {
    input, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr.toString());
  return r;
}

function encode(size, crf) {
  return run([
    ...reference, '-map', '0:v', '-vf', `scale=${size}:flags=lanczos,setsar=1`,
    '-c:v', 'libx264', '-crf', String(crf), '-preset', 'medium', '-threads', '4',
    '-pix_fmt', 'yuv420p', '-an', '-f', 'nut', 'pipe:1',
  ]).stdout;
}

function compare(input, filter) {
  const align = `settb=1/${fps},setpts=N`;
  const graph = [
    `[0:v]${filter},setsar=1,${align}[test]`,
    `[1:v]${align},split=2[r1][r2]`,
    '[test][r1]ssim=shortest=1[measured]',
    '[measured][r2]libvmaf=model=version=vmaf_v0.6.1neg:n_threads=4:shortest=1[out]',
  ].join(';');
  const r = run([
    '-i', 'pipe:0', ...reference, '-filter_complex', graph, '-map', '[out]',
    '-an', '-progress', 'pipe:1', '-f', 'null', '-',
  ], input);
  const log = r.stderr.toString();
  const frames = Number([...r.stdout.toString().matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]);
  const ssim = Number(log.match(/SSIM Y:([\d.]+)/)?.[1]);
  const vmaf = Number(log.match(/VMAF score:\s*([\d.]+)/)?.[1]);
  if (frames !== fps * seconds || !Number.isFinite(ssim + vmaf)) {
    throw new Error('Missing frames or metrics.\n' + log);
  }
  return { frames, ssimY: ssim, vmafNeg: vmaf };
}

console.log(run(['-version']).stdout.toString().split(/\r?\n/)[0]);
for (const [size, crf, filters] of [
  [target, 18, ['native']],
  [target, 36, ['native']],
  ['1280:720', 18, ['bilinear', 'bicubic', 'lanczos', 'lanczos+sharpen']],
  ['1280:720', 32, ['lanczos']],
  ['960:540', 18, ['lanczos']],
]) {
  const input = encode(size, crf);
  for (const name of filters) {
    const [scale, sharpen] = name.split('+');
    const filter = scale === 'native' ? 'null' :
      `scale=${target}:flags=${scale}` + (sharpen ? ',unsharp=5:5:0.35:5:5:0' : '');
    console.log(JSON.stringify({
      size, crf, filter: name, nutBytes: input.length, ...compare(input, filter),
    }));
  }
}
