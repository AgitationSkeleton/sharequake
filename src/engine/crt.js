// The CRT filter (ShareDoom's src/engine/crt.js, for FTE's full-resolution picture): one WebGL pass
// inside the engine's own context.
//
// Why this way: FTE draws the 3D view, the HUD, the console and splitscreen seats straight into the
// canvas, at its full resolution. FTE's own r_postprocshader only takes the 3D view (the 2D is drawn
// after it), so the whole picture is filtered here instead: while the filter is on, the engine's
// default framebuffer is an offscreen one of ours (every bindFramebuffer(null) FTE makes lands on
// it), and at the end of each frame (GLVID_SwapBuffers, engine/engine/web/gl_vidweb.c) the finished
// picture goes to the canvas through the shader. No second canvas, no copy through the page; the
// canvas, its size and the input stay as they are. Off, nothing is redirected or compiled and the
// engine draws to the canvas as before.
//
// Per pixel: 1 texture fetch (scanlines, curvature, mask), 2 with glow. Glow adds a few tiny passes
// (the frame shrunk to about 60 rows, then blurred).

import { facingMap } from '../input/seatviews.js';

/** The options: [id, label] lists (Options > Video). */
export const CRT_PRESETS = [['off', 'Off'], ['scan', 'Scanlines'], ['crt', 'CRT'], ['glow', 'CRT + glow']];
export const CRT_LEVELS = [['off', 'Off'], ['low', 'Low'], ['med', 'Medium'], ['high', 'High']];
export const CRT_CURVES = [['off', 'Off'], ['light', 'Light'], ['strong', 'Strong']];
export const CRT_MASKS = [['off', 'Off'], ['aperture', 'Aperture'], ['slot', 'Slot']];
export const CRT_GLOWS = [['off', 'Off'], ['low', 'Low'], ['high', 'High']];

/** What each preset sets (the detail settings start from these). */
export const CRT_PRESET_VALUES = {
  scan: { crtScan: 'med', crtCurve: 'off', crtMask: 'off', crtGlow: 'off' },
  crt: { crtScan: 'med', crtCurve: 'light', crtMask: 'aperture', crtGlow: 'off' },
  glow: { crtScan: 'med', crtCurve: 'light', crtMask: 'aperture', crtGlow: 'low' },
};

const SCAN = { off: 0, low: 0.35, med: 0.6, high: 0.85 };
// barrel amount x, y; border (fraction of the picture); corner radius (fraction of its height); vignette
const CURVE = {
  light: { k: [0.025, 0.035], border: 0.02, radius: 0.025, vig: 0.12 },
  strong: { k: [0.05, 0.07], border: 0.04, radius: 0.06, vig: 0.22 },
};
const MASK = { off: 0, aperture: 1, slot: 2 };
const GLOW = { off: 0, low: 0.45, high: 0.9 };

// Scanlines: 240 over the picture, a 320x240-era screen (Doom's are its 200 rows). Quake's picture
// is not cut down to them: each pixel keeps its own colour and the line's beam darkens it, so the
// HUD and console text stay sharp. Under 3 pixels a line the lines fade out, as ShareDoom's.
const LINES = 240;
const GLOW_ROWS = 60;           // (ShareDoom's: a quarter of the lines)

/**
 * The shader settings from shell settings, or null when off.
 * (s: crtPreset, crtScan, crtCurve, crtMask, crtGlow)
 */
export function crtConfig(s) {
  if (!s || s.crtPreset === 'off') return null;
  return {
    scan: SCAN[s.crtScan] ?? 0,
    curve: CURVE[s.crtCurve] || null,
    mask: MASK[s.crtMask] || 0,
    glow: GLOW[s.crtGlow] ?? 0,
  };
}

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() { v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0.0, 1.0); }`;

// The picture. Defines: SCAN, CURVE, MASK (1 aperture grille, 2 slot mask), GLOW, FACING (touch
// splitscreen's Facing layout, src/input/seatviews.js: player 2's part of the picture turned round).
const FRAG = `
// colours in mediump (twice as fast on many phone GPUs); positions need highp
precision mediump float;
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define HP highp
#else
#define HP mediump
#endif
uniform sampler2D u_src;
uniform sampler2D u_glow;
uniform HP float u_lines;    // scanlines over the picture
uniform float u_scan;        // scanline strength
uniform HP vec4 u_curve;     // barrel x, y; border; vignette
uniform HP vec3 u_edge;      // half picture in pixels (x, y); corner radius in pixels
uniform HP float u_bevel;    // bevel width in pixels
uniform float u_mask;        // mask strength
uniform float u_glowAmt;
uniform HP vec4 u_turnRect;  // FACING: where the turned seat is shown (x0, y0, x1, y1, top-down)
uniform HP vec4 u_turnMap;   // FACING: its source is a - uv (xy); elsewhere uv + b (zw)
varying HP vec2 v_uv;

void main() {
  HP vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);     // (top-down, as ShareDoom's: the bevel is lit from above)
#ifdef CURVE
  HP vec2 q = (uv * 2.0 - 1.0) * (1.0 + u_curve.z);
  q *= 1.0 + u_curve.xy * (q.yx * q.yx);
  uv = q * 0.5 + 0.5;
  // signed distance to the rounded picture edge, in pixels
  HP vec2 e = (abs(q) - 1.0) * u_edge.xy + u_edge.z;   // (> 0 on both axes: a corner's rounding)
  HP float em = max(e.x, e.y);
  uv = clamp(uv, 0.0, 1.0);
#endif
  HP vec2 suv = uv;                            // (the screen's own place: scanlines stay put)
#ifdef FACING
  if (uv.x >= u_turnRect.x && uv.x < u_turnRect.z && uv.y >= u_turnRect.y && uv.y < u_turnRect.w) uv = u_turnMap.xy - uv;
  else uv += u_turnMap.zw;
#endif
  HP vec2 tc = vec2(uv.x, 1.0 - uv.y);         // (the frame's own rows: bottom-up)
  vec3 col = texture2D(u_src, tc).rgb;
#ifdef SCAN
  // a beam per line, wider where it is brighter
  float f = fract(suv.y * u_lines) - 0.5;
  float w = mix(0.28, 0.46, dot(col, vec3(0.3, 0.59, 0.11)));
  float beam = clamp(1.0 - f * f / (8.0 * w * w), 0.0, 1.0);   // (1 - x^2/8)^4: a Gaussian without exp()
  beam *= beam; beam *= beam;
  col *= mix(1.0, beam * 1.4, u_scan);
#endif
#if MASK > 0
  HP float px = mod(floor(gl_FragCoord.x), 3.0);
  vec3 m = clamp(1.0 - abs(vec3(px) - vec3(0.0, 1.0, 2.0)), 0.0, 1.0);
#if MASK == 2
  HP float py = mod(floor(gl_FragCoord.y) + 2.0 * mod(floor(gl_FragCoord.x / 3.0), 2.0), 4.0);
  m *= step(0.5, py);
#endif
  col *= mix(vec3(1.0 - u_mask), vec3(1.0), m) / (1.0 - u_mask * 0.6);
#endif
#ifdef GLOW
  vec3 g = texture2D(u_glow, tc).rgb;
  col += u_glowAmt * g * (0.4 + g);
#endif
#ifdef CURVE
  vec2 v = q * q;
  col *= 1.0 - u_curve.w * dot(v, v);               // vignette
  if (em > 0.0) {                                   // (only near the edge: the rest skips this)
    // signed distance to the rounded edge in pixels; outside, the bevel: the tube's glass lip, lit from above
    HP float d = length(max(e, 0.0)) - u_edge.z;
    float inside = clamp(0.5 - d, 0.0, 1.0);
    float lip = clamp(1.0 - d / u_bevel, 0.0, 1.0);
    float light = 0.55 - 0.35 * sign(q.y) * min(abs(q.y), 1.0) * (abs(q.y) > abs(q.x) ? 1.0 : 0.3);
    col = col * inside + (1.0 - inside) * vec3(0.16, 0.15, 0.14) * lip * lip * light;
  }
#endif
  gl_FragColor = vec4(col, 1.0);
}`;

// Glow passes: the frame shrunk (4 linear taps: a 4x4 box at most), then blurred (5 taps).
const DOWN = `
precision mediump float;
uniform sampler2D u_src;
uniform vec2 u_step;     // tap offset in source uv
varying vec2 v_uv;
void main() {
  vec2 uv = v_uv;
  vec3 c = texture2D(u_src, uv + u_step * vec2(-1.0, -1.0)).rgb + texture2D(u_src, uv + u_step * vec2(1.0, -1.0)).rgb
         + texture2D(u_src, uv + u_step * vec2(-1.0, 1.0)).rgb + texture2D(u_src, uv + u_step * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(c * 0.25, 1.0);
}`;
const BLUR = `
precision mediump float;
uniform sampler2D u_src;
uniform vec2 u_step;
varying vec2 v_uv;
void main() {
  vec2 uv = v_uv;
  vec3 c = texture2D(u_src, uv).rgb * 0.2
         + (texture2D(u_src, uv + u_step * vec2(-1.2, -0.6)).rgb + texture2D(u_src, uv + u_step * vec2(1.2, 0.6)).rgb
          + texture2D(u_src, uv + u_step * vec2(-0.6, 1.2)).rgb + texture2D(u_src, uv + u_step * vec2(0.6, -1.2)).rgb) * 0.2;
  gl_FragColor = vec4(c, 1.0);
}`;

function compile(gl, defines, frag) {
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('CRT shader: ' + gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, defines + frag));
  gl.bindAttribLocation(p, 0, 'a_pos');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('CRT program: ' + gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name;
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

// capabilities the passes turn off (FTE's backend caches its GL state: every one is put back)
const CAPS = ['BLEND', 'DEPTH_TEST', 'CULL_FACE', 'SCISSOR_TEST', 'STENCIL_TEST', 'POLYGON_OFFSET_FILL', 'SAMPLE_ALPHA_TO_COVERAGE'];

/**
 * Give an engine module the filter's hooks: mod.sqCrtBegin (each frame, before the engine's) and
 * mod.sqCrtFrame (GLVID_SwapBuffers). mod.sqCrtCfg (crtConfig) picks what they draw; mod.ctx is
 * the engine's WebGL context (Emscripten's Browser.createContext puts it there).
 */
export function installCrt(mod) {
  if (mod.sqCrtFrame) return;
  let st = null;          // this context's objects
  const info = mod.sqCrtInfo = { on: false, frames: 0, lines: 0, w: 0, h: 0 };    // (tests)

  const setup = (gl) => {
    const gl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    if (!gl.createVertexArray) throw new Error('CRT: no vertex array objects');   // (Emscripten adds OES_vertex_array_object's on WebGL 1)
    st = { gl, gl2, progs: new Map(), buf: gl.createBuffer(), vao: gl.createVertexArray(), glow: [],
      fb: gl.createFramebuffer(), tex: gl.createTexture(), depth: gl.createRenderbuffer(), w: 0, h: 0, redirect: false };
    const old = gl.getParameter(gl.ARRAY_BUFFER_BINDING), oldVao = gl.getParameter(0x85B5);    // VERTEX_ARRAY_BINDING
    gl.bindVertexArray(st.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, st.buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);   // one triangle over the view
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(oldVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, old);
    // the engine's default framebuffer, while the filter is on: every bind of null lands on ours
    const real = st.bind = gl.bindFramebuffer.bind(gl);
    gl.bindFramebuffer = (target, fb) => real(target, fb || (st.redirect ? st.fb : null));
  };

  const prog = (key, defines, frag) => {
    if (!st.progs.has(key)) st.progs.set(key, compile(st.gl, defines, frag));
    return st.progs.get(key);
  };

  const texParams = (gl) => {
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  };

  // the offscreen frame at the canvas's size (colour without alpha, as the canvas; depth and stencil)
  const size = (gl, w, h) => {
    if (st.w === w && st.h === h) return;
    st.w = w; st.h = h;
    const tex = gl.getParameter(gl.TEXTURE_BINDING_2D), rb = gl.getParameter(gl.RENDERBUFFER_BINDING), fb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, st.gl2 ? gl.RGB8 : gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    texParams(gl);
    gl.bindRenderbuffer(gl.RENDERBUFFER, st.depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, st.gl2 ? gl.DEPTH24_STENCIL8 : gl.DEPTH_STENCIL, w, h);
    st.bind(gl.FRAMEBUFFER, st.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, st.tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, st.depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      // (a WebGL 1 that cannot render to RGB: RGBA)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('CRT: framebuffer incomplete');
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    st.bind(gl.FRAMEBUFFER, fb);
  };

  // a glow buffer: a small linear-filtered texture with its framebuffer
  const target = (i, w, h) => {
    const gl = st.gl;
    let t = st.glow[i];
    if (t && t.w === w && t.h === h) return t;
    if (!t) t = st.glow[i] = { tex: gl.createTexture(), fb: gl.createFramebuffer() };
    t.w = w; t.h = h;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    texParams(gl);
    st.bind(gl.FRAMEBUFFER, t.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
    return t;
  };

  const fail = (e) => {
    console.warn(e);
    mod.sqCrtCfg = null;          // (a driver that cannot: the engine draws as before)
    mod.sqCrtNoGL = true;
    if (st?.redirect) { st.redirect = false; if (st.gl.getParameter(st.gl.FRAMEBUFFER_BINDING) === st.fb) st.bind(st.gl.FRAMEBUFFER, null); }
    info.on = false;
  };

  // Before each engine frame: the offscreen frame on (at the canvas's current size) or off.
  mod.sqCrtBegin = () => {
    const gl = mod.ctx;
    const on = !!mod.sqCrtCfg && !!gl;
    if (!on && !st?.redirect) return;
    try {
      if (on && (!st || st.gl !== gl)) setup(gl);
      const cur = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      if (on) {
        size(gl, gl.drawingBufferWidth, gl.drawingBufferHeight);
        if (!cur) st.bind(gl.FRAMEBUFFER, st.fb);
      } else if (cur === st.fb) {
        st.bind(gl.FRAMEBUFFER, null);      // off: the engine draws to the canvas again
      }
      st.redirect = on;
      info.on = on;
    } catch (e) { fail(e); }
  };

  // The engine finished a frame: the filter draws it to the canvas.
  mod.sqCrtFrame = () => {
    const cfg = mod.sqCrtCfg, gl = mod.ctx;
    if (!cfg || !st || !st.redirect || st.gl !== gl) return;
    const W = st.w, H = st.h;
    try {
      // what the passes change, to put back for the engine
      const saved = {
        fb: gl.getParameter(gl.FRAMEBUFFER_BINDING), program: gl.getParameter(gl.CURRENT_PROGRAM),
        viewport: gl.getParameter(gl.VIEWPORT), active: gl.getParameter(gl.ACTIVE_TEXTURE),
        buf: gl.getParameter(gl.ARRAY_BUFFER_BINDING), vao: gl.getParameter(0x85B5),
        mask: gl.getParameter(gl.COLOR_WRITEMASK), caps: CAPS.map((c) => gl.isEnabled(gl[c])),
      };
      const units = [0, 1].map((i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        const s = st.gl2 ? gl.getParameter(gl.SAMPLER_BINDING) : null;
        if (s) gl.bindSampler(i, null);
        return { tex: gl.getParameter(gl.TEXTURE_BINDING_2D), sampler: s };
      });
      CAPS.forEach((c, i) => { if (saved.caps[i]) gl.disable(gl[c]); });
      gl.colorMask(true, true, true, true);
      gl.bindVertexArray(st.vao);

      const glow = cfg.glow > 0;
      if (glow) {
        // shrunk by 4 at a time to about GLOW_ROWS rows, then blurred
        gl.activeTexture(gl.TEXTURE0);
        let src = st.tex, sw = W, sh = H, i = 0;
        const gh = Math.min(GLOW_ROWS, H), gw = Math.max(1, Math.round(gh * W / H));
        const down = prog('down', '', DOWN);
        gl.useProgram(down.p);
        gl.uniform1i(down.u.u_src, 0);
        do {
          const last = sh <= gh * 4;
          const tw = last ? gw : Math.ceil(sw / 4), th = last ? gh : Math.ceil(sh / 4);
          const t = target(i++, tw, th);
          gl.bindTexture(gl.TEXTURE_2D, src);
          // taps a quarter of the shrink apart (one texel for a shrink by 4), each blending 2x2 texels
          gl.uniform2f(down.u.u_step, sw / tw / 4 / sw, sh / th / 4 / sh);
          st.bind(gl.FRAMEBUFFER, t.fb);
          gl.viewport(0, 0, tw, th);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          src = t.tex; sw = tw; sh = th;
          if (last) break;
        } while (i < 8);
        const b = target(i, gw, gh);
        const blur = prog('blur', '', BLUR);
        gl.useProgram(blur.p);
        gl.uniform1i(blur.u.u_src, 0);
        gl.uniform2f(blur.u.u_step, 1 / gw, 1 / gh);
        gl.bindTexture(gl.TEXTURE_2D, src);
        st.bind(gl.FRAMEBUFFER, b.fb);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, b.tex);
      }

      const turn = cfg.facing ? facingMap(cfg.facing, W, H, cfg.orient) : null;
      const key = `s${cfg.scan > 0 ? 1 : 0}c${cfg.curve ? 1 : 0}m${cfg.mask}g${glow ? 1 : 0}f${turn ? 1 : 0}`;
      const defs = (cfg.scan > 0 ? '#define SCAN\n' : '') + (cfg.curve ? '#define CURVE\n' : '') + `#define MASK ${cfg.mask}\n` + (glow ? '#define GLOW\n' : '')
        + (turn ? '#define FACING\n' : '');
      const pr = prog(key, defs, FRAG);
      const u = pr.u;
      gl.useProgram(pr.p);
      st.bind(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, st.tex);
      gl.uniform1i(u.u_src, 0);
      const perLine = H / LINES;
      gl.uniform1f(u.u_lines, LINES);
      if (u.u_scan) gl.uniform1f(u.u_scan, cfg.scan * Math.min(1, Math.max(0, (perLine - 1.5) / 1.5)));
      if (cfg.curve) {
        const c = cfg.curve, inner = 1 + c.border;
        gl.uniform4f(u.u_curve, c.k[0], c.k[1], c.border, c.vig);
        gl.uniform3f(u.u_edge, W / 2 / inner, H / 2 / inner, c.radius * H);
        gl.uniform1f(u.u_bevel, Math.max(2, c.border * H * 0.6));
      }
      if (u.u_mask) gl.uniform1f(u.u_mask, 0.3);
      if (glow) { gl.uniform1i(u.u_glow, 1); gl.uniform1f(u.u_glowAmt, cfg.glow); }
      if (turn) { gl.uniform4f(u.u_turnRect, ...turn.rect); gl.uniform4f(u.u_turnMap, ...turn.a, ...turn.b); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      info.frames++; info.lines = LINES; info.w = W; info.h = H; info.facing = turn;

      // the engine's state back as it left it (its next frame draws offscreen again)
      gl.bindVertexArray(saved.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, saved.buf);
      units.forEach((t, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, t.tex);
        if (t.sampler) gl.bindSampler(i, t.sampler);
      });
      gl.activeTexture(saved.active);
      CAPS.forEach((c, i) => { if (saved.caps[i]) gl.enable(gl[c]); });
      const m = saved.mask;
      gl.colorMask(m[0], m[1], m[2], m[3]);
      gl.useProgram(saved.program);
      gl.viewport(saved.viewport[0], saved.viewport[1], saved.viewport[2], saved.viewport[3]);
      st.bind(gl.FRAMEBUFFER, saved.fb || st.fb);
    } catch (e) { fail(e); }
  };
}
