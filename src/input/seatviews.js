// Where each splitscreen seat is on the screen: FTE's own split (client/view.c SCR_VRectForPlayer),
// and the "Facing" layout (touch splitscreen, two players at either end of a phone or tablet, as
// ePSXe for Android): player 2's view is turned 180 degrees so the two face each other.
//
// Facing is drawn by the present pass (src/engine/crt.js, FACING): the engine still draws both
// seats the usual way, and the pass turns player 2's part of the picture. Side by side (a
// landscape screen) player 2's half turns where it is; stacked (a portrait screen: a phone held
// upright, a player at either end) the halves also swap, so the turned one is at the top, the far
// end. Touch splitscreen's Orientation (settings.splitOrient) can choose either whatever the shape.

/**
 * FTE's grid for n seats on a w x h picture: [columns, rows] (view.c SCR_VRectForPlayer). orient
 * (touch splitscreen's Orientation, two seats): 'landscape' side by side, 'portrait' stacked,
 * whatever the picture's shape (the engine's sharequake_split_orient); else ('auto') by its shape.
 */
export function seatGrid(n, w, h, orient = 'auto') {
  if (n === 2 && orient === 'landscape') return [2, 1];
  if (n === 2 && orient === 'portrait') return [1, 2];
  let c = 1, r = 1;
  while (c * r < n) {
    if (w / (c * 16) > h / (r * 10)) c++;
    else r++;
  }
  return [c, r];
}

/**
 * Each seat's part of the screen as shown, in the picture's top-down fractions:
 * [{ x, y, w, h, turned }] (turned: drawn 180 degrees round, Facing).
 */
export function seatViews(n, w, h, facing = false, orient = 'auto') {
  const [c, r] = seatGrid(n, w, h, orient);
  const views = Array.from({ length: n }, (_, i) => ({ x: (i % c) / c, y: Math.floor(i / c) / r, w: 1 / c, h: 1 / r, turned: false }));
  if (facing && n === 2) {
    views[1].turned = true;
    if (r === 2) { views[1].y = 0; views[0].y = 0.5; }       // (stacked: player 2 at the top)
  }
  return views;
}

/**
 * The present pass's map for Facing (crt.js): inside rect (x0, y0, x1, y1, top-down fractions of
 * the picture shown) the source is a - uv; elsewhere uv + b. Null when nothing turns.
 */
export function facingMap(n, w, h, orient = 'auto') {
  if (n !== 2) return null;
  const [, r] = seatGrid(n, w, h, orient);
  return r === 2
    ? { rect: [0, 0, 1, 0.5], a: [1, 1], b: [0, -0.5] }          // top shows player 2 turned; bottom player 1
    : { rect: [0.5, 0, 1, 1], a: [1.5, 1], b: [0, 0] };          // right half (player 2) turned in place
}
