// Engine instances. The WASM module is compiled once; every game starts a fresh instance on a fresh
// canvas (as ShareDoom's), so an old game never leaks into a new one. Module.stop (prejs.js) ends an
// instance for good: its frame loop, its event listeners, its audio contexts.

import createShareQuake from '../../dist/engine/sharequake.js';
import { fileUrl } from '../offline/files.js';
import { installCrt } from './crt.js';

const WASM_URL = fileUrl('dist/engine/sharequake.wasm').href;     // (?v=<hash> in the published site)
let compiled = null;

function compile() {
  if (!compiled) {
    const plain = () => fetch(WASM_URL).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b));
    // (a server or app WebView that sends .wasm without application/wasm fails streaming compilation)
    compiled = WebAssembly.compileStreaming ? WebAssembly.compileStreaming(fetch(WASM_URL)).catch(plain) : plain();
    compiled.catch(() => { compiled = null; });
  }
  return compiled;
}

// Listeners the engine's runtime puts on document, window and the like (Emscripten's Browser.init,
// OpenAL's audio resume, FTE's navigator.xr devicechange: anonymous, so Module.stop cannot take them off) are noted here, by the script that
// adds them, and taken off when the engine stops. Each one closes over the whole instance, its
// memory included: left behind, a 32-bit browser (Supermium on Windows XP) had no room for the next.
let listening = null;
function noteListeners() {
  if (noteListeners.done) return;
  noteListeners.done = true;
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (listening && (this === document || !(this instanceof Node)) && /sharequake\.js/.test(new Error().stack || '')) listening.push([this, type, fn, opts]);
    return add.call(this, type, fn, opts);
  };
}

/** Start compiling early (page load), so the first game starts at once. */
export const preloadEngine = () => compile();

export class Engine {
  /**
   * @param {object} o
   * @param {HTMLElement} o.host                 where the canvas goes
   * @param {Record<string, Promise<ArrayBuffer>|ArrayBuffer>} o.files   game path -> bytes (src/content/loader.js)
   * @param {string[]} [o.args]                  engine command line
   * @param {(line: string) => void} [o.onLog]   console output
   * @param {() => void} [o.onQuit]              the game asked to quit (the quit command)
   * @param {(map: string, cmd: string) => boolean} [o.needMap]   a level change reached a map the
   *                                             game has not got: true if the shell fetches it
   *                                             (addFile) and reruns cmd
   * @param {boolean} [o.relay]                  online: the room server relays the game over the
   *                                             broker's WebSocket instead of WebRTC (ftejslib.js),
   *                                             and the game keeps running while the page is hidden
   *                                             (others play on it: a host's server, a client's place)
   */
  static async start(o) {
    const module = await compile();
    const canvas = document.createElement('canvas');
    canvas.className = 'engine-canvas';
    canvas.tabIndex = -1;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    o.host.querySelectorAll('.engine-canvas').forEach((c) => c.remove());
    o.host.append(canvas);

    const eng = new Engine();
    eng.canvas = canvas;
    noteListeners();
    listening = eng.listeners = [];
    eng.log = [];
    eng.running = true;
    const log = (t) => {
      eng.log.push(t);
      if (eng.log.length > 500) eng.log.shift();
      o.onLog?.(t);
    };
    eng.mod = await createShareQuake({
      canvas,
      files: o.files,
      arguments: o.args || [],
      print: log,
      printErr: log,
      setStatus: () => {},
      relay: !!o.relay,
      background: !!o.relay,       // (online: the game goes on in a hidden page, ftejslib.js FTEC.next)
      needMap: o.needMap,
      sqMaxWidth: o.maxWidth || 0,      // (light video: src/engine/gpu.js)
      mayregisterscemes: false,         // (no "open web+qw links" offer: rooms join by their own links)
      close: () => { eng.stop(); o.onQuit?.(); },          // (FTE's quit: instead of closing the window)
      instantiateWasm(imports, receive) {
        // (a 32-bit browser, Supermium on Windows XP, may not find room for this instance's memory
        // until the last game's instance is collected: a few tries, a moment apart)
        const go = (tries) => WebAssembly.instantiate(module, imports).then((inst) => receive(inst, module), (e) => {
          if (!(e instanceof RangeError) || tries <= 0) throw e;
          return new Promise((ok) => setTimeout(ok, 700)).then(() => go(tries - 1));
        });
        go(8);
        return {};
      },
    });
    return eng;
  }

  /** Run console commands (queued for the next frame). */
  command(text) { if (this.running) this.mod.command(text); }

  /** The touch controls' swipe look: degrees onto the view (yaw + right, pitch + down). */
  touchLook(yaw, pitch) { if (this.running) this.mod._sharequake_touch_look?.(yaw, pitch); }
  /** The same for a splitscreen seat (touch splitscreen: src/input/touchseats.js). */
  seatTouchLook(seat, yaw, pitch) { if (this.running) this.mod._sharequake_seat_touch_look?.(seat, yaw, pitch); }

  /** A seat's stat (STAT_ITEMS, ammo, health: gl_vidweb.c sharequake_stat), or null if the engine cannot say. */
  stat(seat, n) {
    const f = this.running && this.mod?._sharequake_stat;
    return f ? f(seat, n) : null;
  }
  /** A seat's text (gl_vidweb.c sharequake_seat_text): 0 its player's skin, 1 its view model; '' if none. */
  seatText(seat, which) {
    const f = this.running && this.mod?._sharequake_seat_text;
    let s = '';
    for (let i = 0, c; f && i < 64 && (c = f(seat, which, i)); i++) s += String.fromCharCode(c);
    return s;
  }

  /** Add a file while the game runs (a map fetched as a level change reached it). */
  addFile(path, bytes) { if (this.running && !this.mod.hasFile(path)) this.mod.addFile(path, bytes); }
  /** Take a file out while the game runs (music turned off); fs_flush makes the engine see it gone. */
  removeFile(path) { if (this.running && this.mod.hasFile(path)) this.mod.removeFile?.(path); }

  /** While the shell's menu is open, the engine leaves keys, mouse and touch alone. */
  set inputOff(on) { if (this.mod) this.mod.inputOff = !!on; }

  /** The CRT filter (crt.js crtConfig), or null for off: from the engine's next frame. */
  setCrt(cfg) {
    if (!this.running) return;
    if (cfg) installCrt(this.mod);
    this.mod.sqCrtCfg = cfg;
  }
  /** False once the filter found it cannot draw with this WebGL (it is then off). */
  get crtGL() { return !this.mod?.sqCrtNoGL; }

  /** A file the engine wrote (saves, configs, generated nav meshes), or null. */
  readFile(path) { return this.running ? this.mod.readFile(path) : null; }

  stop() {
    if (!this.running) return;
    this.running = false;
    try { this.mod?.stop(); } catch (e) { /* already gone */ }
    for (const [target, type, fn, opts] of this.listeners || []) target.removeEventListener(type, fn, opts);
    if (listening === this.listeners) listening = null;
    this.listeners = [];
    this.canvas.remove();
  }
}
