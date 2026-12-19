// Touch splitscreen ("Touch" as a player's controller on the Splitscreen screen, as ePSXe for
// Android had): each touch seat gets a whole set of touch controls (touch.js) over its own part of
// the screen, with its own virtual pad (virtualpad.js seatPad), which config.js pins to that seat.
// Several fingers in every seat at once: each seat's layer captures its own pointers.
//
// Two players can play Facing (settings.splitLayout 'facing': one at either end of the device,
// player 2's view and controls turned 180 degrees: seatviews.js, drawn by src/engine/crt.js) or
// Same way.

import { TouchControls } from './touch.js';
import { seatPad } from './virtualpad.js';
import { seatViews } from './seatviews.js';

export class TouchSeats {
  /** hooks: as TouchControls's, plus seatLook(seat, yaw, pitch). */
  constructor(host, hooks) {
    this.host = host;
    this.hooks = hooks;
    this.seats = [];          // TouchControls per touch seat
    this.n = 0;
    this.facing = false;
  }

  get active() { return this.seats.length > 0; }

  /**
   * A splitscreen game: devices per seat ('touch', 'kbm', 'padN'); facing: the Facing layout;
   * orient: two seats side by side ('landscape'), stacked ('portrait') or by the screen's shape ('auto').
   */
  start(devices, facing, orient = 'auto') {
    this.stop();
    this.n = devices.length;
    this.orient = this.n === 2 && devices.includes('touch') ? orient : 'auto';
    this.facing = !!facing && this.n === 2 && devices.includes('touch');
    this.kbm = devices.includes('kbm');           // (a mouse player too: main.js still locks the mouse)
    devices.forEach((d, seat) => {
      if (d !== 'touch') return;
      const tc = new TouchControls(this.host, { ...this.hooks, look: (y, p) => this.hooks.seatLook(seat, y, p) },
        { seat, pad: seatPad(seat), view: () => this.view(seat) });
      this.seats.push(tc);
      tc.start();
    });
  }

  stop() {
    for (const tc of this.seats) { tc.stop(); tc.canvas.remove(); }
    this.seats = [];
    this.facing = false;
    this.kbm = false;
    this.orient = 'auto';
  }

  /** A seat's part of the game area (seatviews.js), as FTE splits the canvas. */
  view(seat) {
    const r = this.host.getBoundingClientRect();
    return seatViews(this.n, r.width || 1, r.height || 1, this.facing, this.orient)[seat];
  }
}
