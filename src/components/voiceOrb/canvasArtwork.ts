import type { UiPreset, VoiceOrbStyle } from '../../domain/types';
import { orbInk } from './orbPalette';
import type { OrbPose } from './motion';

type Ctx = CanvasRenderingContext2D;
type Stops = [number, string][];
type Paint = string | CanvasGradient;
interface Frame extends OrbPose {
  preset: UiPreset;
  breath: number;
  voice: number;
  level?: number;
  energy: number;
  detail: number;
  hideGlyph: boolean;
}

const { sin, cos, PI, exp, pow, sqrt, abs, max, min } = Math,
  TAU = 2 * PI;
const clamp = (x: number) => max(0, min(x, 1));
const ease = (x: number) => x * x * (3 - 2 * x);
const bell = (x: number) => exp(-x * x);
const blend = (a: number, b: number, t: number) => a + (b - a) * t;
function alpha(c: Ctx, n: number, fn: () => void) {
  if (n < 0.001) return;
  c.save();
  c.globalAlpha *= clamp(n);
  fn();
  c.restore();
}
function stops(g: CanvasGradient, entries: Stops) {
  for (const [k, color] of entries) g.addColorStop(k, color);
  return g;
}
const lin = (c: Ctx, x1: number, y1: number, x2: number, y2: number, colors: Stops) =>
  stops(c.createLinearGradient(x1, y1, x2, y2), colors);
const rad = (c: Ctx, x1: number, y1: number, x2: number, y2: number, r: number, colors: Stops) =>
  stops(c.createRadialGradient(x1, y1, 0, x2, y2, r), colors);
function oval(c: Ctx, x: number, y: number, rx: number, ry: number, fill: Paint, tilt = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, tilt, 0, TAU);
  c.fillStyle = fill;
  c.fill();
}
function stroke(c: Ctx, p: Path2D, color: Paint, width: number) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke(p);
}
function fill(c: Ctx, p: Path2D, color: Paint) {
  c.fillStyle = color;
  c.fill(p);
}
function fog(c: Ctx, x: number, y: number, rx: number, ry: number, color: string, opacity = 1, tilt = 0) {
  if (opacity < 0.001) return;
  c.save();
  c.translate(x, y);
  c.rotate(tilt);
  c.scale(rx, ry);
  c.globalAlpha *= clamp(opacity);
  const g = rad(c, 0, 0, 0, 0, 1, [
    [0, color],
    [0.32, color + 'b2'],
    [0.65, color + '43'],
    [0.9, color + '09'],
    [1, color + '00'],
  ]);
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}
function star(c: Ctx, x: number, y: number, r: number, color: Paint, tilt = 0) {
  c.save();
  c.translate(x, y);
  c.rotate(tilt);
  c.scale(r, r);
  fill(c, new Path2D('M0 -1 Q.08 -.12 .79 0 Q.08 .12 0 1 Q-.08 .12 -.79 0 Q-.08 -.12 0 -1Z'), color);
  c.restore();
}
function pearl(c: Ctx, x: number, y: number, r: number, light: string, mid: string, edge: string) {
  const g = rad(c, x - 0.42 * r, y - 0.49 * r, x, y, r, [
    [0, '#ffffff'],
    [0.19, light],
    [0.67, mid],
    [0.93, edge],
    [1, light],
  ]);
  oval(c, x, y, r, r, g);
  oval(c, x - r * 0.32, y - r * 0.45, r * 0.24, r * 0.14, '#ffffffc9', -0.53);
}
function voice(t: number) {
  const pulse = 0.5 + 0.5 * cos(15.6 * t + 1.28 * sin(t * 4.1) + 0.58 * sin(8 * t));
  const phrase = 0.5 + 0.5 * cos(3.84 * t + 0.7 * sin(1.58 * t));
  const rest = ease(clamp((0.89 + sin(2.25 * t - 0.8) + 0.27 * cos(4.5 * t)) / 0.68));
  return 0.04 + 0.96 * (0.1 + 0.9 * rest) * (0.18 + 0.44 * pulse + 0.38 * phrase);
}
function floor(c: Ctx, y: number, w: number, bob: number, color: string) {
  fog(c, 0, y, w * (1 - 0.08 * bob), 12 - 1.6 * bob, color, 0.16 * (1 - 0.2 * bob));
  fog(c, 0, y, w * 0.66, 6.5, color, 0.09 * (1 - 0.25 * bob));
}
function dots(c: Ctx, t: number, opacity: number, width = 14) {
  alpha(c, opacity, () => {
    for (let j = -1; j <= 1; j++) {
      const a = pow(0.5 + 0.5 * sin(5 * t - j * 1.07), 3);
      oval(c, j * width, 1 - 4 * a, 3.15 + 0.68 * a, 3.15 + 0.68 * a, '#fffffff9');
    }
  });
}

// All three designs use a common 212-unit reference diameter, centered on the canvas.
export function drawOrb(
  c: Ctx,
  style: VoiceOrbStyle,
  t: number,
  pose: OrbPose,
  level: number | undefined,
  hideGlyph: boolean,
  compact: boolean,
  preset: UiPreset = 'classic',
) {
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const { listen, speak } = pose;
  const amplitude = level ?? voice(t);
  const m: Frame = {
    ...pose,
    preset,
    level,
    hideGlyph,
    detail: compact ? 0.62 : 1,
    breath: sin((TAU * t) / 4.8),
    voice: amplitude,
    energy: (listen * 0.72 + speak) * amplitude,
  };
  if (style === 'tide') drawTide(c, t, m);
  else if (style === 'sunny') drawSunny(c, t, m);
  else drawSunset(c, t, m);
  c.restore();
}
// Project the tilted ring in two passes so the far arc disappears behind the sphere.
function drawSunset(c: Ctx, t: number, m: Frame) {
  const ink = (c: string) => orbInk(m.preset, c);
  const { breath: b, listen: l, think: k, speak: s, energy: e, detail: d } = m;
  const bob = 0.85 * b + 0.16 * sin(2.5 * t + 0.67) + 0.55 * e;
  const y = -2 - 4.5 * bob;
  const scale = 1 + 0.014 * b + 0.036 * e - 0.025 * k;
  fog(c, 11, 10, 180, 135, '#ffb368', 0.17 + 0.065 * e);
  fog(c, -40, -24, 135, 119, '#ffcf73', 0.14);
  fog(c, 77, -45, 100, 80, ink('#68cbb7'), 0.065 + 0.075 * l, -0.2);
  floor(c, 109, 83, bob, '#cf7029');
  c.save();
  c.translate(0, y);
  c.scale(scale, scale);
  const lens = 1080,
    rx = 143 + 4.5 * e + 1.6 * b;
  const tilt = -0.29 + 0.069 * sin(0.94 * t - 0.5) - 0.12 * k + 0.03 * l;
  const pitch = 0.32 + 0.035 * sin(0.93 * t + 0.4) + 0.056 * k + 0.015 * s;
  const ry = rx * pitch,
    rz = rx * sqrt(1 - pitch * pitch);
  const point = (u: number, dist = 0): [number, number, number] => {
    const q = 1 + dist / rx,
      z = q * rz * sin(u),
      mag = lens / (lens - z);
    return [q * rx * cos(u) * mag, q * ry * sin(u) * mag, mag];
  };
  const offset = Math.asin(rz / lens);
  const angle = 0.53 - 0.81 * t + 0.13 * sin(1.12 * t);
  const ball = new Path2D();
  ball.arc(0, 0, 84.5, 0, TAU);
  function band(start: number, end: number, displace: number, subdiv = 92) {
    const p = new Path2D();
    for (let j = 0; j <= subdiv; j++) {
      const u = blend(start, end, j / subdiv),
        [x, y] = point(u, displace);
      if (!j) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
    return p;
  }
  function plane(foreground: boolean) {
    c.save();
    c.rotate(tilt);
    const start = foreground ? offset : PI - offset,
      end = foreground ? PI - offset : TAU + offset;
    const g = lin(
      c,
      -149,
      0,
      149,
      0,
      foreground
        ? [
            [0, '#e78140'],
            [0.16, '#ffa04b'],
            [0.39, '#ffd391'],
            [0.56, '#fff3ce'],
            [0.73, ink('#a3e7ce')],
            [0.91, ink('#43b79e')],
            [1, ink('#258d7b')],
          ]
        : [
            [0, '#f3a963'],
            [0.43, '#ffe0ac'],
            [0.69, ink('#94d8bf')],
            [1, ink('#28977e')],
          ],
    );
    const p = band(start, end, 0),
      outer = band(start, end, 3.2),
      inside = band(start, end, -3.4);
    if (foreground) {
      c.save();
      c.clip(ball);
      c.translate(1.5, 6);
      stroke(c, p, '#b2512610', 10);
      stroke(c, p, '#af462324', 4);
      c.restore();
    }
    alpha(c, (foreground ? 0.2 : 0.13) * d, () => stroke(c, p, g, 9));
    alpha(c, foreground ? 0.91 : 0.7, () => stroke(c, p, g, 3.55));
    alpha(c, foreground ? 0.97 : 0.8, () => stroke(c, p, '#fffffbbb', 1.03));
    if (d > 0.25) {
      alpha(c, (foreground ? 0.55 : 0.32) * d, () => stroke(c, outer, g, 1.06));
      alpha(c, (foreground ? 0.38 : 0.29) * d, () => stroke(c, inside, g, 0.78));
    }
    function satellite(u: number, r: number, green: boolean, op: number) {
      const v = ((u % TAU) + TAU) % TAU;
      if ((v >= PI - offset || v < offset) === foreground) return;
      const [x, y, z] = point(u),
        size = r * z;
      alpha(c, op, () => {
        const [tx, ty] = point(u + 0.65);
        const trail = lin(c, tx, ty, x, y, [
          [0, '#fffdec00'],
          [0.67, '#fff7d799'],
          [1, '#fffef3'],
        ]);
        stroke(c, band(u, u + 0.65, 0, 28), trail, 2.3);
        fog(c, x, y, size * 3.3, size * 3.3, green ? ink('#64efc6') : '#ffb558', 0.42);
        fog(c, x - 0.5, y - 1, size * 1.8, size * 1.8, '#fffffc', 0.85);
        pearl(
          c,
          x,
          y,
          size,
          green ? ink('#dbfff4') : '#fffbdc',
          green ? ink('#58cba8') : '#ffb449',
          green ? ink('#158871') : '#e2692d',
        );
      });
    }
    satellite(angle, 6 + 0.5 * l + 0.6 * k, true, 1);
    satellite(angle + PI, 3.6 + 1.4 * k, false, 0.95);
    c.restore();
  }
  function ripple(inbound: boolean, strength: number) {
    if (strength < 0.01) return;
    const tint = inbound ? ink('#25aa8c') : '#fb893f';
    const grad = lin(c, 0, -74, 0, 74, [
      [0, tint + '00'],
      [0.29, tint + 'c4'],
      [0.5, tint],
      [0.71, tint + 'c4'],
      [1, tint + '00'],
    ]);
    for (let j = 0; j < 2; j++) {
      const phase = (t / (inbound ? 2.18 : 1.74) + j * 0.5) % 1;
      const v = inbound ? 1 - phase : phase;
      const r = 87 + v * 30;
      const p = new Path2D();
      p.arc(0, 0, r, -1.04, 1.04);
      p.moveTo(-r * cos(1.04), r * sin(1.04));
      p.arc(0, 0, r, PI - 1.04, PI + 1.04);
      alpha(c, sin(PI * phase) ** 2 * (0.39 + 0.18 * e) * strength * d, () => {
        stroke(c, p, grad, 1.15);
        alpha(c, 0.13, () => stroke(c, p, grad, 6.6));
      });
    }
  }
  ripple(true, l);
  ripple(false, s);
  plane(false);
  fill(
    c,
    ball,
    rad(c, -27, -34, 0, 0, 85, [
      [0, '#fff6dd'],
      [0.2, '#ffe3ae'],
      [0.44, '#ffac5b'],
      [0.72, '#f76837'],
      [0.88, '#ff9555'],
      [0.98, '#ffdc9b'],
      [1, '#fff7da'],
    ]),
  );
  c.save();
  c.clip(ball);
  fog(c, 18 + 11 * sin(t * 0.97), -6, 91, 68, '#f65828', 0.68 + 0.15 * s, -0.46);
  fog(c, -38, 32, 61, 56, '#ff9938', 0.8);
  fog(c, 51, 42, 65, 47, '#fd5363', 0.44 + 0.25 * e, -0.31);
  fog(c, -36, -51, 89, 35, '#fffde3', 0.7, -0.54);
  fog(c, 39, -76, 57, 43, '#ffefa4', 0.78);
  fog(c, -10, -9, 54, 39, '#da4312', 0.23 + 0.16 * e);
  fog(c, 17, 83, 90, 29, '#ffecac', 1, -0.14);
  fog(c, -51, 61, 48, 20, '#fffacc', 0.81, 0.56);
  fog(c, -79, 5, 14, 53, '#fff5cb', 0.61, 0.04);
  fog(c, 82, 9, 18, 57, '#ffe690', 0.58, 0.19);
  fog(c, -54 + 7 * sin(t * 0.9), -56, 37, 14, '#ffffff', 0.78, -0.69);
  fog(c, 46, 50, 42, 14, '#ffd977', 0.73, -0.73);
  fill(
    c,
    ball,
    rad(c, 0, 0, 0, 0, 85, [
      [0, '#fffede00'],
      [0.84, '#fffede00'],
      [0.96, '#fff5ce36'],
      [0.994, '#fff5ca8a'],
      [1, '#fff9e877'],
    ]),
  );
  c.rotate(0.073 * sin(0.94 * t));
  fill(
    c,
    new Path2D('M-68 -28 C-65 -42 -50 -61 -31 -67 C-25 -69 -24 -65 -30 -63 C-45 -57 -61 -42 -68 -28Z'),
    '#ffffffc9',
  );
  oval(c, -19, -69, 3.25, 1.72, '#ffffffcd', -0.2);
  fill(c, new Path2D('M17 77 Q44 72 63 46 Q45 75 17 77Z'), '#fff9ddda');
  c.restore();
  stroke(
    c,
    ball,
    lin(c, -10, -85, 17, 85, [
      [0, '#fffcde'],
      [0.38, '#fff8ca9c'],
      [0.75, '#ffb5668f'],
      [1, '#fff3b9'],
    ]),
    1.02,
  );
  if (!m.hideGlyph)
    alpha(c, 1 - ease(k), () => {
      const v = [12, 22, 35, 25, 14];
      for (let i = 0; i < 5; i++) {
        const x = (i - 2) * 13.1;
        const energy = (l * 0.84 + s) * (m.level ?? voice(t - (i - 2) * 0.062));
        const size = 6.65;
        const h = blend(
          v[i]! + (2 * sin(2.37 * t - i * 0.93) + 1.9 * b),
          8 + [17, 30, 41, 30, 17][i]! * energy + 5 * sin(4.5 * t + i) * (m.level == null ? 1 : m.level),
          clamp(l + s),
        );
        const dy = (max(size, h) - size) * 0.5;
        const p = new Path2D();
        p.moveTo(x, -dy);
        p.lineTo(x, dy + 0.03);
        stroke(c, p, '#bc442511', size + 2);
        stroke(c, p, '#fffef9', size);
      }
    });
  if (!m.hideGlyph) dots(c, t, ease(k));
  plane(true);
  alpha(c, d, () => {
    for (const [x, yy, r, j] of [
      [-103, -57, 3.9, 0.47],
      [97, -72, 3.3, 2],
      [-102, 71, 2, 3.1],
      [114, 30, 2.8, 1.2],
    ] as const) {
      const twinkle = 0.6 + 0.34 * sin(t * 2.02 + j * 3);
      star(c, x, yy + 2 * sin(0.87 * t + j), r * (1 + 0.29 * e) * twinkle, '#f3ae5a', 0.13);
    }
  });
  c.restore();
}
// The surface, caustic highlights and outer ripples share a moving contour.
function drawTide(c: Ctx, t: number, m: Frame) {
  const ink = (c: string) => orbInk(m.preset, c);
  const { breath: b, listen: l, think: k, speak: s, energy: e, detail: d } = m;
  const bob = 0.68 * b + 0.32 * cos(t * 1.88 + 0.6) + 0.24 * e;
  const u = t * 1.44,
    phase = 0.92 * t - 0.37 * sin(0.79 * t);
  const size = 84 + 1.65 * b + 3.5 * e - 4 * k;
  fog(c, 0, 3, 169, 130, ink('#42d0bb'), 0.13);
  fog(c, 63, -13, 97, 115, '#ffd28d', 0.13, -0.18);
  floor(c, 107, 93, bob, ink('#348e7b'));
  c.save();
  c.translate(0, -2 - bob * 3.2);
  const center = new Path2D(),
    caustic = new Path2D(),
    haze = new Path2D();
  const outer = (q: number) =>
    size +
    ((2.15 + e * 2.9) * sin(3 * q + u) +
      2 * cos(q * 2 - 0.79 * u) +
      1.3 * sin(q * 5 - 0.68 * u + 0.64) +
      0.75 * cos(4 * q + 1.91 * u));
  for (let j = 0; j <= 160; j++) {
    const q = (TAU * j) / 160,
      r = outer(q);
    const trace = (p: Path2D, dr: number) => {
      const rad = r + dr;
      p.lineTo(cos(q) * rad, sin(q) * rad);
    };
    trace(center, 0);
    trace(caustic, -4.2 - 2.5 * sin(4 * q + 1.22 * u));
    trace(haze, 6.2 + 2.7 * cos(3 * q - u * 0.6) + e * 2.7);
  }
  center.closePath();
  caustic.closePath();
  haze.closePath();
  const light = lin(c, -84, -40, 75, 60, [
    [0, ink('#309f9d')],
    [0.23, ink('#a2eedd')],
    [0.55, '#fafffa'],
    [0.87, '#ffcb80'],
    [1, '#e8a764'],
  ]);
  alpha(c, 0.34 * d, () => stroke(c, haze, light, 1));
  function wave(j: number) {
    const p = new Path2D(),
      n = j / 12,
      hemi = j % 2 ? 1 : -1;
    for (let x = -179; x <= 179; x += 3) {
      const env = bell((abs(x) - 104) / 49),
        side = x < 0 ? -1 : 1;
      const r = (abs(x) - 80) / 102;
      const crest =
        (10 + 7 * l + 16 * e) *
        (sin(0.045 * x - u * 1.28 + 1.94 * n) * (1 - s - l) +
          l * sin(0.049 * abs(x) + u * 1.72 + 1.94 * n + side * 0.3) +
          s * sin(0.049 * abs(x) - u * 2.01 + 1.94 * n + side * 0.3)) *
        (1 - 0.34 * n);
      const fan = (24 + 12 * e) * cos(x * 0.029 + 1.07 * phase + 0.9 * side) * (n - 0.51);
      const lift = 5 * sin(3.5 * r + 3 * n - 1.65 * u) * hemi;
      const y = env * (crest + fan + lift) + 0.4 * side - 1.2;
      p.lineTo(x, y);
    }
    return p;
  }
  const wash = lin(c, -178, 0, 178, 0, [
    [0, ink('#27b69700')],
    [0.09, ink('#55bfae')],
    [0.32, ink('#26a18a')],
    [0.57, ink('#a3eae4')],
    [0.74, '#edaf5e'],
    [0.89, '#ffb466'],
    [1, '#f0904700'],
  ]);
  alpha(c, (0.9 - 0.53 * k) * d, () => {
    for (let j = 0; j < 13; j += d < 1 ? 3 : 1) {
      alpha(c, j === 6 ? 0.97 : 0.15 + 0.25 * sin((PI * j) / 12), () =>
        stroke(c, wave(j), wash, j === 6 ? 1.5 : 0.75),
      );
    }
  });
  const base = lin(c, 24, -87, -14, 88, [
    [0, ink('#ebfff7')],
    [0.17, ink('#acf3d8')],
    [0.48, ink('#2bb69b')],
    [0.72, ink('#067c80')],
    [0.91, ink('#19aa9f')],
    [1, ink('#c3f3db')],
  ]);
  fill(c, center, base);
  c.save();
  c.clip(center);
  fog(c, -36, -43, 64, 74, '#f7fff2', 0.69, 0.3);
  fog(c, 45, -43, 66, 67, '#ffe6b9', 0.96 - 0.27 * l);
  fog(c, 67, -17, 43, 57, '#ffbd83', 0.76, -0.39);
  fog(c, -10, -3, 78, 67, ink('#067d84'), 0.93 + 0.06 * l);
  fog(c, 10, 25, 70, 68, ink('#067687'), 0.62 + 0.27 * e);
  fog(c, -80, 11, 27, 78, ink('#61d9da'), 0.82);
  function current(j: number, time: number) {
    const path = new Path2D();
    const amplitude = 13 + 5 * e + 4 * s + 2 * sin(time + j);
    for (let x = -100; x <= 100; x += 2) {
      const v = x / 84,
        curvature = (0.4 + j * 0.22) * v * v;
      const y =
        9 +
        j * 10 +
        amplitude * sin(0.037 * x + 2.14 * j - time * 1.05) +
        6.3 * sin(v * 3.4 + time - 0.7 * j) -
        24 * curvature;
      path.lineTo(x, y);
    }
    return path;
  }
  const layers: Stops[] = [
    [
      [0, ink('#d3fff58f')],
      [0.28, ink('#3ee2c688')],
      [0.72, ink('#34bdcb19')],
      [1, ink('#00827b00')],
    ],
    [
      [0, ink('#6cf1d7ec')],
      [0.42, ink('#4ac1c2a0')],
      [0.68, ink('#07738840')],
      [1, ink('#1aacc400')],
    ],
    [
      [0, '#ede8a9b8'],
      [0.46, ink('#9aedd5db')],
      [0.78, ink('#74e2cd39')],
      [1, '#ffe29644'],
    ],
    [
      [0, '#fcffceab'],
      [0.5, ink('#e0ffe78e')],
      [0.78, '#ffd48e66'],
      [1, '#fff5da82'],
    ],
  ];
  for (let j = 0; j < 4; j++) {
    const p = current(j, phase),
      q = new Path2D(p);
    q.lineTo(100, 100);
    q.lineTo(-100, 100);
    q.closePath();
    fill(c, q, lin(c, -11, 3 + j * 9, 12, 82, layers[j]!));
    const rim = lin(c, -85, 0, 85, 0, [
      [0, ink('#eafffa6e')],
      [0.34, '#fffef30f'],
      [0.68, ink('#eafff484')],
      [1, '#fbfff401'],
    ]);
    stroke(c, p, rim, 1.05);
    alpha(c, d * 0.39, () => {
      for (let v = 1; v <= (d < 1 ? 1 : 5); v++) {
        stroke(c, current(j + 0.044 * v, phase + 0.06 * v), rim, 0.58);
      }
    });
  }
  fog(c, -68, 48, 39, 19, ink('#67eedc'), 0.94, 0.88);
  fog(c, 25, 77, 73, 17, '#f9ffd9', 0.8, -0.27);
  fog(c, 73, 37, 39, 18, '#ffdc91', 0.77, -1.02);
  fog(c, -16, -76, 60, 23, '#ffffff', 0.68, -0.22);
  fog(c, 0, -2, 65, 38, ink('#00565e'), 0.46 + 0.15 * s + 0.12 * l);
  fill(
    c,
    center,
    rad(c, 0, 0, 0, 0, 90, [
      [0, '#ffffff00'],
      [0.77, '#ffffff00'],
      [0.91, '#f8ffff60'],
      [1, '#ffffffda'],
    ]),
  );
  stroke(
    c,
    caustic,
    lin(c, -52, -71, 51, 67, [
      [0, '#ffffffdc'],
      [0.28, '#ffffff16'],
      [0.6, '#ffffff28'],
      [0.78, ink('#efffff8e')],
      [1, '#fffaea3a'],
    ]),
    1.35,
  );
  c.save();
  c.rotate(0.096 * sin(phase));
  fog(c, -42, -54, 26, 9, '#ffffff', 0.78, -0.62);
  oval(c, -42, -55, 11, 2.3, '#ffffffb9', -0.58);
  oval(c, -27, -62, 2.1, 1.15, '#ffffffff', -0.37);
  c.restore();
  alpha(c, d, () => {
    for (let j = 0; j < (d < 1 ? 5 : 21); j++) {
      const drift = t * 0.6 + j * 1.902;
      const x = (52 + 21 * sin(j * 82.8)) * cos(j * 34.5) + 3 * sin(drift);
      const y = (45 + 27 * cos(j * 22)) * sin(j * 34.5) + 6.2 * cos(drift);
      if (abs(x) < 43 && abs(y) < 27) continue;
      const r = 0.57 + 0.84 * (0.5 + 0.5 * sin(2 * drift + j));
      oval(c, x, y, r, r, '#ffffff98');
    }
  });
  c.restore();
  stroke(
    c,
    center,
    lin(c, -82, 0, 82, 0, [
      [0, ink('#5db9b4af')],
      [0.2, ink('#e0fcf9ed')],
      [0.46, '#fffef8'],
      [0.77, '#fffcd999'],
      [1, '#f6c67d9e'],
    ]),
    1.08,
  );
  if (!m.hideGlyph)
    alpha(c, 1 - ease(k), () => {
      const line = new Path2D();
      const travel = (l + s) * 1.84 * sin(3.16 * t) + 0.35 * sin(1.48 * t);
      for (let x = -36; x <= 36; x += 0.5) {
        const amp = 12.5 + 3.2 * sin(3.1 * t + 0.1 * x) + 5.8 * l + 13.8 * e;
        line.lineTo(x, -amp * bell(x / 20) * sin(0.232 * x - travel));
      }
      stroke(c, line, ink('#06665e20'), 6);
      stroke(c, line, '#ffffff', 3.8);
    });
  if (!m.hideGlyph) dots(c, t, ease(k));
  alpha(c, d, () => {
    for (let j = 0; j < 2; j++) {
      const q = (j ? PI : 0) + 0.56 + 0.75 * sin(t * 0.95) + 0.54 * sin(0.67 * t);
      const r = outer(q) + 7.4 + 2.7 * cos(3 * q - u * 0.6) + e * 2.7;
      const x = r * cos(q),
        y = r * sin(q),
        s = 3.95 + 0.62 * sin(t * 3 + j) + (1 - j);
      fog(c, x, y, 11, 11, j ? ink('#4abca4') : '#f3ba63', 0.3);
      pearl(c, x, y, s, '#fffff9', j ? ink('#70ddc5') : '#ffd587', j ? ink('#36a994') : '#eb9e59');
    }
  });
  c.restore();
}
// Tilt and blink independently of the book. The mouth follows the output meter.
function drawSunny(c: Ctx, t: number, m: Frame) {
  const ink = (c: string) => orbInk(m.preset, c);
  const { breath: b, listen: l, think: k, speak: s, energy: e, detail: d } = m;
  const bob = 0.81 * b + 0.19 * sin(2.6 * t) + 0.39 * e;
  const tilt =
    -0.027 * cos(0.94 * t) + l * (-0.175 + 0.028 * sin(2 * t)) + 0.13 * k + 0.046 * s * sin(t * 3.4);
  const lift = -6 - 4.8 * bob + 5 * k - 3 * l - 3 * s;
  const amber = '#fba23a';
  fog(c, 0, -23, 145, 120, '#ffc661', 0.19);
  fog(c, 0, 54, 134, 67, ink('#44c4a0'), 0.085);
  floor(c, 111, 103, bob, ink('#337763'));
  c.save();
  c.translate(0, lift);
  function echo(side: number) {
    c.save();
    c.scale(side, 1);
    c.translate(0, 5);
    for (let n = 0; n < 3; n++) {
      const phase = (t / 1.71 + n / 3) % 1;
      const progress = l > 0.5 ? 1 - phase : phase;
      const amp = sin(phase * PI);
      const radius = 93 + progress * 47;
      alpha(c, amp * amp * (0.69 * l + 0.82 * s) * d, () => {
        const p = new Path2D();
        p.arc(0, 0, radius, -0.132 - 0.055 * amp, 0.132 + 0.055 * amp);
        stroke(c, p, l > 0.5 ? ink('#48b997') : amber, 2 + 1.5 * amp + 2.6 * e);
      });
    }
    c.restore();
  }
  echo(-1);
  echo(1);
  alpha(c, d * (1 - 0.9 * (l + s)), () => {
    for (const [x, y, r, j] of [
      [-108, -30, 6.8, 1],
      [107, -13, 8.2, 2],
      [-90, -49, 2.9, 3],
      [92, -32, 3.3, 2],
    ] as const) {
      if (x > 0 && k > 0.9) continue;
      alpha(c, x > 0 ? 1 - k : 1, () =>
        star(
          c,
          x,
          y + 3 * cos(t * 1.62 + j),
          r * (0.86 + 0.16 * sin(2.5 * t + j)),
          amber,
          0.16 * sin(t + j),
        ),
      );
    }
  });
  c.save();
  c.translate(-7 * l + 3 * k, -0.8 - 1.9 * e);
  c.rotate(tilt);
  c.scale(1 + e * 0.016, 1 + b * 0.012 + e * 0.029);
  for (let n = -1; n <= 1; n++) {
    c.save();
    c.rotate(n * (0.65 + 0.036 * sin(t * 2.05) + 0.05 * e));
    const length = 11 + 1.65 * sin(2.94 * t + n) + e * 5 - 3 * k;
    const y = -86.2 - 2 * b - 1.3 * cos(t * 2.94 + n);
    const line = new Path2D();
    line.moveTo(0, y);
    line.lineTo(0, y - length);
    stroke(
      c,
      line,
      lin(c, -4, y - length - 2, 5, y + 1, [
        [0, '#ffcc5c'],
        [0.52, '#ffac30'],
        [1, '#ff8135'],
      ]),
      9.4,
    );
    c.restore();
  }
  const face = new Path2D();
  face.ellipse(0, 0, 74, 73, 0, 0, TAU);
  fill(
    c,
    face,
    rad(c, -21, -37, 0, 0, 74, [
      [0, '#ffedaa'],
      [0.34, '#ffcd5e'],
      [0.66, '#ffac3f'],
      [0.9, '#ff8136'],
      [1, '#ffb554'],
    ]),
  );
  c.save();
  c.clip(face);
  fog(c, 27, 29, 90, 62, '#ff5a30', 0.8);
  fog(c, 23, -41, 63, 51, '#ffb535', 0.93);
  fog(c, -41, -37, 35, 24, '#fff2bb', 0.74, -0.7);
  fog(c, -43, -52, 29, 9, '#ffffe4', 0.59, -0.76);
  c.save();
  c.rotate(-0.65);
  oval(c, 0, -62, 10, 3, '#fff9d893', 0);
  oval(c, 17, -61, 2.4, 1.8, '#fffbe289');
  c.restore();
  fog(c, 0, 52, 86, 40, '#b8401d', 0.44);
  const eyeTime = t % 4.71;
  const blink = max(
    bell((eyeTime - 2.74) / 0.078),
    bell((eyeTime - 4.32) / 0.074) * ease(sin(t * 0.78) * 2),
  );
  const look = 0.9 * sin(0.98 * t) - 4 * l + 7 * k;
  c.translate(look, -6 - 1.7 * b - 6 * k);
  const smileInk = '#593321';
  for (let side of [-1, 1]) {
    const x = side * 27;
    fog(c, side * 43, 13, 17, 10, '#ff5240', 0.64 + 0.13 * e, 0.16 * side);
    fog(c, side * 42, 12, 10, 5, '#ff7b60', 0.69);
    oval(c, side * 43, 12.4, 7.2, 3.55, '#ff886375', 0.16 * side);
    c.save();
    c.translate(x, -3 - l * 2.2);
    const shut = clamp(blink + 0.21 * s * e);
    const open = (1 - shut) * (10 + 0.8 * l);
    const eye = new Path2D();
    eye.ellipse(0, 0, 5.8 + shut * 0.69, 2.1 + open * 0.82, 0, 0, TAU);
    fill(
      c,
      eye,
      lin(c, 0, -10, 1, 10, [
        [0, '#462b22'],
        [0.56, '#533022'],
        [1, '#824521'],
      ]),
    );
    alpha(c, 1 - shut, () => oval(c, -1.7, -open * 0.42, 1.5, 1.6, '#ffffffcb'));
    c.restore();
  }
  const oo = s * (0.07 + 0.93 * m.voice);
  const mw = 10 + 1.5 * l - 4.8 * k + 0.75 * s * cos(t * 9),
    y = 8 + 0.66 * l;
  const mh = 5.8 + 1.7 * l - 4 * k;
  const smile = new Path2D();
  smile.moveTo(-mw, y);
  smile.bezierCurveTo(
    -mw * 0.51,
    y + mh * (1.36 - 1.61 * oo),
    mw * 0.51,
    y + mh * (1.36 - 1.61 * oo),
    mw,
    y,
  );
  smile.bezierCurveTo(
    mw * 0.64,
    y + mh * 1.36 + oo * 12.6,
    -mw * 0.64,
    y + mh * 1.36 + oo * 12.6,
    -mw,
    y,
  );
  smile.closePath();
  fill(c, smile, smileInk);
  stroke(c, smile, smileInk, 4.02);
  if (oo > 0.22) {
    c.save();
    c.clip(smile);
    oval(c, 0, y + mh + oo * 10, 7, 4.9 * oo, '#ff9976');
    c.restore();
  }
  c.restore();
  c.restore();
  alpha(c, k, () => {
    for (let j = 0; j < 3; j++) {
      const bounce = pow(0.5 + 0.5 * cos(t * 5.8 - j), 2);
      const x = 79 + 13.2 * j,
        y = -43 - 3.8 * j - 5.3 * bounce,
        r = 3.54 + 0.76 * bounce;
      oval(c, x, y, r, r, '#ee9941');
    }
  });
  c.save();
  c.translate(0, 39 + 1.6 * sin(t * 1.35 + 0.5) - 1.7 * b + 2 * e);
  c.rotate(0.024 * sin(1.2 * t) - 0.022 * l);
  const spread = 1 + 0.018 * b - 0.023 * k;
  c.scale(spread, 1);
  fog(c, 0, -5, 95, 32, '#af3f1a', 0.29);
  function halfBook(left: boolean) {
    c.save();
    c.scale(left ? -1 : 1, 1);
    c.transform(1, (-0.014 + 0.02 * sin(t * 1.35)) * (left ? 1 : -1), 0, 1, 0, 0);
    const page = new Path2D('M0 5 Q25 -21 79 -22 Q85 -22 85 -16 L82 14 Q38 19 0 52Z');
    fill(
      c,
      page,
      lin(c, 0, -4, 87, -11, [
        [0, '#f5c778'],
        [0.18, '#ffefc4'],
        [0.39, '#fffcec'],
        [0.77, '#fffefa'],
        [1, '#ffdc98'],
      ]),
    );
    const fold = new Path2D('M0 7 C24 -11 64 -21 86 -19 Q88 -19 88 -15 L83 23 L0 46Z');
    fill(
      c,
      fold,
      lin(c, 39, -15, 44, 12, [
        [0, '#ffdf9c'],
        [0.11, '#fff7d4'],
        [0.26, '#fff9e6'],
        [1, '#ead299'],
      ]),
    );
    const cover = new Path2D(
      'M0 10 C20 -5 57 -16 86 -16 Q97 -16 96 -5 L92 31 Q91.6 38 83 38 Q43 37 7 57 Q3 59 0 58Z',
    );
    const shade = lin(
      c,
      0,
      21,
      96,
      -1,
      left
        ? [
            [0, ink('#066b60')],
            [0.11, ink('#0b9279')],
            [0.36, ink('#10ac89')],
            [0.69, ink('#31c398')],
            [0.95, ink('#56cea6')],
            [1, ink('#8ce7c5')],
          ]
        : [
            [0, ink('#096557')],
            [0.17, ink('#0c917a')],
            [0.56, ink('#12a58c')],
            [0.88, ink('#12a28d')],
            [1, ink('#39ccb1')],
          ],
    );
    fill(c, cover, shade);
    c.save();
    c.clip(cover);
    fill(
      c,
      cover,
      lin(c, 60, -13, 65, 47, [
        [0, ink('#b9fff090')],
        [0.18, ink('#53e7b632')],
        [0.55, ink('#00635427')],
        [0.94, ink('#004f4a9f')],
        [1, ink('#03605272')],
      ]),
    );
    fog(c, left ? 73 : 64, -9, 46, 23, ink('#ceffe6'), left ? 0.4 : 0.16, -0.31);
    fog(c, 6, 43, 10, 43, ink('#003c35'), 0.24);
    stroke(c, new Path2D('M0 12 Q36 -12 89 -14'), ink('#c7fff39c'), 1.5);
    stroke(c, new Path2D('M3 58 Q42 36 82 37 Q92 37 92 28'), ink('#025d51ad'), 2.4);
    c.restore();
    if (left) {
      const tab = new Path2D('M54 -12 Q64 -14 70 -15 L70 11 Q70 14 67 12 L62 8 L56 15 Q54 16 54 14Z');
      c.save();
      c.translate(-0.6, 1.8);
      fill(c, tab, ink('#17584b33'));
      c.restore();
      fill(
        c,
        tab,
        lin(c, 63, -14, 62, 13, [
          [0, '#fff4ab'],
          [0.25, '#ffcd59'],
          [1, '#ff942b'],
        ]),
      );
    }
    c.restore();
  }
  halfBook(true);
  halfBook(false);
  const spine = new Path2D('M0 9.5 V57');
  stroke(c, spine, ink('#04534980'), 1.3);
  c.restore();
  c.restore();
}
