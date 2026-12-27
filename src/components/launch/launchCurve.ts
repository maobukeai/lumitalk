import { LAUNCH_MOTION_MS } from './launchTiming';

export interface LaunchTrack {
  opacity?: number[];
  y?: number[];
  scale?: number[];
  scaleX?: number[];
  scaleY?: number[];
  rotate?: number[];
}

// 相邻两段同向时共享速度，遇到停顿或转向时速度归零。
// 用调和平均限制切线，防止透明度越界或书页在回弹时多抖一次。
function slopes(times: number[], values: number[]) {
  return values.map((value, i) => {
    if (i === 0 || i === values.length - 1) return 0;
    const incoming = (value - values[i - 1]!) / (times[i]! - times[i - 1]!);
    const outgoing = (values[i + 1]! - value) / (times[i + 1]! - times[i]!);
    return incoming * outgoing > 0 ? 2 * incoming * outgoing / (incoming + outgoing) : 0;
  });
}

/** 挂载时把三次 Hermite 曲线采样一次，两端复用相同的数据，播放时无需逐帧运行 JS。 */
export function smoothLaunchTrack(times: number[], track: LaunchTrack) {
  const frames: number[] = [times[0]!];
  const result: LaunchTrack = {};
  const channels = (Object.keys(track) as (keyof LaunchTrack)[]).map(key => {
    const values = track[key]!;
    const samples = [values[0]!];
    result[key] = samples;
    return { values, samples, velocity: slopes(times, values) };
  });

  for (let i = 1; i < times.length; i++) {
    const start = times[i - 1]!;
    const span = times[i]! - start;
    const steps = Math.max(1, Math.ceil(span * LAUNCH_MOTION_MS * 60 / 1000));
    for (let j = 1; j <= steps; j++) {
      const u = j / steps;
      const v = 1 - u;
      frames.push(start + span * u);
      for (const { values, samples, velocity } of channels) {
        const from = values[i - 1]!;
        const to = values[i]!;
        samples.push(from + (to - from) * u * u * (3 - 2 * u)
          + span * u * v * (v * velocity[i - 1]! - u * velocity[i]!));
      }
    }
  }
  return { times: frames, track: result };
}
