// The touch controls' output: virtual standard gamepads that navigator.getGamepads() lists after
// the real pads. FTE polls them like any other pad (src/engine/config.js binds pads), so touch needs
// nothing in the engine, and a real pad keeps working beside them.
//
// virtualPad: the one-player controls' pad (after the real pads, at index 3 or later; FTE gives it
// player 1 on its first press). seatPad(n): a splitscreen seat's own pad (touch splitscreen,
// src/input/touchseats.js), at index 4 + n, which config.js pins to seat n (in_deviceids gamepad n
// gp<4+n>): each seat's controls drive only that seat. (FTE's web port has 8 pad slots: gl_vidweb.c.)

const PAD_INDEX = 3;
const SEAT_INDEX = 4;
export const BUTTON = { jump: 0, prev: 4, next: 5, fire: 7, scores: 8, guide: 16 };
export const seatPadIndex = (seat) => SEAT_INDEX + seat;

const live = new Set();          // the pads that are on
const realGetGamepads = navigator.getGamepads ? navigator.getGamepads.bind(navigator) : () => [];
navigator.getGamepads = () => {
  const list = [...realGetGamepads()];
  for (const vp of live) {
    const at = vp.seat === null ? Math.max(PAD_INDEX, list.length) : vp.pad.index;
    list[at] = vp.pad;
  }
  return list;
};

class VirtualPad {
  constructor(seat) { this.seat = seat; this.pad = null; }
  get on() { return !!this.pad; }
  start() {
    if (this.pad) return;
    const seat = this.seat;
    this.pad = {
      index: seat === null ? PAD_INDEX : seatPadIndex(seat), connected: true, mapping: 'standard', timestamp: 0,
      id: seat === null ? 'ShareQuake touch controls (STANDARD GAMEPAD)' : `ShareQuake touch controls, player ${seat + 1} (STANDARD GAMEPAD)`,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })),
    };
    live.add(this);
    // FTE gives a pad its player on its first button press (and a seat's pad counts as in use
    // once pressed, so a spare real pad never takes its seat: gl_vidweb.c J_SplitscreenSeat):
    // press the guide button once (it is bound to nothing: config.js)
    this.wake();
  }
  stop() { this.pad = null; live.delete(this); }
  /** A guide button tap (bound to nothing). */
  wake() { this.tap(BUTTON.guide, 100); }
  /** Sticks, -1..1: lx, ly (move: right, back), rx, ry (turn right, look down). */
  axes(lx, ly, rx, ry) {
    if (!this.pad) return;
    this.pad.axes = [lx, ly, rx, ry].map((v) => Math.max(-1, Math.min(1, v || 0)));
    this.pad.timestamp++;
  }
  button(b, on) {
    const pad = this.pad;
    if (!pad || pad.buttons[b].pressed === !!on) return;
    pad.buttons[b].pressed = !!on;
    pad.buttons[b].value = on ? 1 : 0;
    pad.timestamp++;
  }
  /** A tap: down now, up a moment later (weapon picks, intermission taps). */
  tap(b, ms = 120) { this.button(b, true); setTimeout(() => this.button(b, false), ms); }
}

export const virtualPad = new VirtualPad(null);
const seats = [];
/** Splitscreen seat n's own pad (n 0..3). */
export const seatPad = (n) => (seats[n] ??= new VirtualPad(n));
