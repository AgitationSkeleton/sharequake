// The touch controls' output: a virtual standard gamepad that navigator.getGamepads() lists after
// the real pads. FTE polls it like any other pad (src/engine/config.js binds pads), so touch needs
// nothing in the engine, and a real pad keeps working beside it.

const PAD_INDEX = 3;
export const BUTTON = { jump: 0, prev: 4, next: 5, fire: 7, scores: 8, guide: 16 };

let pad = null;
const realGetGamepads = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
navigator.getGamepads = () => {
  const list = [...realGetGamepads()];
  if (pad) list[Math.max(PAD_INDEX, list.length)] = pad;
  return list;
};

export const virtualPad = {
  get on() { return !!pad; },
  start() {
    if (pad) return;
    pad = {
      index: PAD_INDEX, id: 'ShareQuake touch controls (STANDARD GAMEPAD)', connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })),
    };
    // FTE gives a pad its player on its first button press: press the guide button once (it is
    // bound to nothing: config.js)
    this.button(BUTTON.guide, true);
    setTimeout(() => this.button(BUTTON.guide, false), 100);
  },
  stop() { pad = null; },
  /** Sticks, -1..1: lx, ly (move: right, back), rx, ry (turn right, look down). */
  axes(lx, ly, rx, ry) {
    if (!pad) return;
    pad.axes = [lx, ly, rx, ry].map((v) => Math.max(-1, Math.min(1, v || 0)));
    pad.timestamp++;
  },
  button(b, on) {
    if (!pad || pad.buttons[b].pressed === !!on) return;
    pad.buttons[b].pressed = !!on;
    pad.buttons[b].value = on ? 1 : 0;
    pad.timestamp++;
  },
  /** A tap: down now, up a moment later (weapon picks, intermission taps). */
  tap(b) { this.button(b, true); setTimeout(() => this.button(b, false), 120); },
};
