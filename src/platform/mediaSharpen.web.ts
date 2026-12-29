import { animeLayers } from './animeWeights.web';

// A single triangle covers the viewport. Textures and intermediate buffers are
// top-down. Flip only when writing to the visible canvas.
const vertex = `#version 300 es
out vec2 pos;
void main() {
  pos = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;
const common = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 pos;
out vec4 color;
uniform sampler2D original;
uniform vec2 px;
`;

// Nine bilinear fetches reconstruct the separable cubic kernel. Clip excess
// contrast to the immediate neighbourhood to avoid halos around hard subtitles.
const resample = common + `
uniform bool reduce;
void main() {
  vec2 uv = vec2(pos.x, 1.0-pos.y);
  if (reduce) {
    vec2 d = 0.27 * fwidth(uv);
    color = 0.25 * (texture(original, uv+d) + texture(original, uv-d) +
      texture(original, uv+vec2(d.x,-d.y)) + texture(original, uv+vec2(-d.x,d.y)));
    return;
  }
  vec2 grid = uv/px - 0.5;
  vec2 f = fract(grid);
  vec2 a = 1.0-f;
  vec2 w0 = -0.68 * f*a*a;
  vec2 w3 = -0.68 * a*f*f;
  vec2 w2 = f*f*(3.0-2.0*f) + 0.68*a*a*f;
  vec2 wm = 1.0-w0-w3;
  vec2 start = floor(grid)+0.5;
  vec2 l = (start-1.0)*px;
  vec2 m = (start+w2/wm)*px;
  vec2 h = (start+2.0)*px;
  vec4 c = texture(original,m);
  vec4 top = texture(original,vec2(m.x,l.y));
  vec4 left = texture(original,vec2(l.x,m.y));
  vec4 right = texture(original,vec2(h.x,m.y));
  vec4 bottom = texture(original,vec2(m.x,h.y));
  vec4 cubic = (texture(original,l)*w0.x+top*wm.x+texture(original,vec2(h.x,l.y))*w3.x)*w0.y
    + (left*w0.x+c*wm.x+right*w3.x)*wm.y
    + (texture(original,vec2(l.x,h.y))*w0.x+bottom*wm.x+texture(original,h)*w3.x)*w3.y;
  vec3 lo = min(c.rgb,min(min(top.rgb,bottom.rgb),min(left.rgb,right.rgb)));
  vec3 hi = max(c.rgb,max(max(top.rgb,bottom.rgb),max(left.rgb,right.rgb)));
  const vec3 y = vec3(0.2126,0.7152,0.0722);
  float edge = dot(hi-lo,y);
  float detail = dot(c.rgb-0.25*(top+bottom+left+right).rgb,y);
  float gain = 0.17*smoothstep(0.02,0.12,edge)*(1.0-smoothstep(0.25,0.65,edge));
  color = vec4(clamp(cubic.rgb+clamp(detail*gain,-0.025,0.025), lo, hi),c.a);
}`;

const reconstruct = common + `
uniform sampler2D residual;
void main() {
  vec2 uv = vec2(pos.x,1.0-pos.y);
  vec2 coord = uv/px;
  ivec2 cell = ivec2(fract(coord)*2.0);
  float delta = texelFetch(residual,ivec2(coord),0)[cell.y*2+cell.x];
  vec4 base = texture(original, uv);
  color = vec4(base.rgb + 0.84*clamp(delta,-0.22,0.22),base.a);
}`;

function compile(gl: WebGL2RenderingContext, source: string) {
  const program = gl.createProgram();
  if (!program) throw Error('No WebGL program');
  for (const type of [gl.VERTEX_SHADER, gl.FRAGMENT_SHADER]) {
    const shader = gl.createShader(type);
    if (!shader) throw Error('No WebGL shader');
    gl.shaderSource(shader, type === gl.VERTEX_SHADER ? vertex : source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw Error('GPU cannot compile detail filter');
  }
  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'original'), 0);
  gl.uniform1i(gl.getUniformLocation(program, 'residual'), 1);
  const px = gl.getUniformLocation(program, 'px');
  const reduce = gl.getUniformLocation(program, 'reduce');
  return (w: number, h: number, down = false) => {
    gl.useProgram(program);
    gl.uniform2f(px, 1 / w, 1 / h);
    if (reduce) gl.uniform1i(reduce, down ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

export function detailRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true,
  });
  if (!gl) throw Error('Hardware WebGL 2 unavailable');
  const max = Math.min(8192, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
  const normal = compile(gl, resample);
  const texture = (filter: number) => {
    const tex = gl.createTexture();
    if (!tex) throw Error('Texture unavailable');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    return tex;
  };
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const input = texture(gl.LINEAR);
  const makeNetwork = () => {
    if (!gl.getExtension('EXT_color_buffer_float')) return null;
    const layers = animeLayers.map(layer => compile(gl, common + `
      vec4 sampleOffset(vec2 d) { return texture(original,pos+px*d); }
      ${layer}
      void main() { color = hook(); }`));
    const output = compile(gl, reconstruct);
    const buffers = [0, 1].map(() => {
      const frame = gl.createFramebuffer();
      if (!frame) throw Error('Framebuffer unavailable');
      return { tex: texture(gl.NEAREST), frame };
    });
    let width = 0;
    let height = 0;
    return (w: number, h: number) => {
      if (width !== w || height !== h) {
        for (const { tex, frame } of buffers) {
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Unsupported half float');
        }
        width = w;
        height = h;
      }
      let prev = input;
      gl.viewport(0, 0, w, h);
      layers.forEach((layer, i) => {
        const dst = buffers[i % 2]!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.frame);
        gl.bindTexture(gl.TEXTURE_2D, prev);
        layer(w, h);
        prev = dst.tex;
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, prev);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.viewport(0, 0, canvas.width, canvas.height);
      output(w, h);
    };
  };
  let cnn: ReturnType<typeof makeNetwork> | undefined;
  let checked = false;
  return {
    canvas,
    lost: () => gl.isContextLost(),
    draw(source: HTMLImageElement | HTMLVideoElement, width: number, height: number, anime: boolean) {
      const w = 'videoWidth' in source ? source.videoWidth : source.naturalWidth;
      const h = 'videoHeight' in source ? source.videoHeight : source.naturalHeight;
      if (w < 1 || h < 1 || Math.max(w,h,width,height) > max || gl.isContextLost()) return false;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      const down = width < w * 0.96;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, down ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      if (down) gl.generateMipmap(gl.TEXTURE_2D);
      const neural = anime && width > w * 1.2 && height > h * 1.2 && w*h <= 1_600_000;
      if (neural && cnn === undefined) {
        try { cnn = makeNetwork(); } catch { cnn = null; }
      }
      if (neural && cnn) {
        try {
          cnn(w,h);
          if (!checked && gl.getError() !== gl.NO_ERROR) throw Error('Unable to draw');
          checked = true;
          return 'anime4k';
        } catch { cnn = null; }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, input);
      gl.viewport(0, 0, width, height);
      normal(w,h,down);
      if (!checked && gl.getError() !== gl.NO_ERROR) return false;
      checked = true;
      return 'cubic';
    },
  };
}

let pages: ReturnType<typeof detailRenderer> | undefined;
let release: ReturnType<typeof setTimeout> | undefined;

/** One shared GPU context. Copy only the final composite into each visible page. */
export function drawEnhancedImage(image: HTMLImageElement, canvas: HTMLCanvasElement, width: number, height: number) {
  try {
    if (!pages || pages.lost()) pages = detailRenderer(document.createElement('canvas'));
    clearTimeout(release);
    release = setTimeout(() => { pages = undefined; }, 15_000);
    const result = pages.draw(image, width, height, true);
    if (!result) return false;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(pages.canvas, 0, 0);
    canvas.dataset.detailFilter = result;
    return true;
  } catch {
    return false;
  }
}
