// Key names and the Quake key names the engine's bind command takes (FTE keys.c).
// Bindings are stored as KeyboardEvent.code ("KeyW", "ArrowUp"), "MouseN" (0 left, 1 right,
// 2 middle, 3/4 side buttons) and "WheelUp"/"WheelDown".

const CODES = {
  ArrowRight: 'RIGHTARROW', ArrowLeft: 'LEFTARROW', ArrowUp: 'UPARROW', ArrowDown: 'DOWNARROW',
  Escape: 'ESCAPE', Enter: 'ENTER', NumpadEnter: 'KP_ENTER', Tab: 'TAB', Backspace: 'BACKSPACE', Pause: 'PAUSE',
  Space: 'SPACE', ShiftLeft: 'SHIFT', ShiftRight: 'SHIFT', ControlLeft: 'CTRL', ControlRight: 'CTRL',
  AltLeft: 'ALT', AltRight: 'ALT', CapsLock: 'CAPSLOCK', Home: 'HOME', End: 'END', PageUp: 'PGUP', PageDown: 'PGDN',
  Insert: 'INS', Delete: 'DEL',
  Numpad0: 'KP_INS', Numpad1: 'KP_END', Numpad2: 'KP_DOWNARROW', Numpad3: 'KP_PGDN', Numpad4: 'KP_LEFTARROW',
  Numpad5: 'KP_5', Numpad6: 'KP_RIGHTARROW', Numpad7: 'KP_HOME', Numpad8: 'KP_UPARROW', Numpad9: 'KP_PGUP',
  NumpadDivide: 'KP_SLASH', NumpadAdd: 'KP_PLUS', NumpadSubtract: 'KP_MINUS', NumpadMultiply: 'KP_STAR', NumpadDecimal: 'KP_DEL',
  Comma: ',', Period: '.', Slash: '/', Semicolon: 'SEMICOLON', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Equal: '=', Minus: '-', IntlBackslash: '\\',
  Mouse0: 'MOUSE1', Mouse1: 'MOUSE2', Mouse2: 'MOUSE3', Mouse3: 'MOUSE4', Mouse4: 'MOUSE5',
  WheelUp: 'MWHEELUP', WheelDown: 'MWHEELDOWN',
};
for (let i = 1; i <= 12; i++) CODES['F' + i] = 'F' + i;
for (let i = 0; i < 26; i++) CODES['Key' + String.fromCharCode(65 + i)] = String.fromCharCode(97 + i);
for (let i = 0; i < 10; i++) CODES['Digit' + i] = String(i);
// gamepad buttons, standard mapping order ('Pad0'..'Pad15') -> FTE's names (keys.c)
['GP_A', 'GP_B', 'GP_X', 'GP_Y', 'GP_LSHOULDER', 'GP_RSHOULDER', 'GP_LTRIGGER', 'GP_RTRIGGER', 'GP_BACK', 'GP_START',
  'GP_LTHUMB', 'GP_RTHUMB', 'GP_DPAD_UP', 'GP_DPAD_DOWN', 'GP_DPAD_LEFT', 'GP_DPAD_RIGHT'].forEach((n, i) => { CODES['Pad' + i] = n; });
// (Backquote is the console key: never bound)

/** The Quake key name for a binding code (for "bind <key> <command>"), or ''. */
export function quakeKey(code) {
  return CODES[code] || '';
}

/** Mouse button index (0 left, 1 right, 2 middle, ...) for "MouseN", or -1. */
export function mouseButton(code) {
  const m = /^Mouse(\d)$/.exec(code || '');
  return m ? Number(m[1]) : -1;
}

const NAMES = {
  ArrowRight: 'Right', ArrowLeft: 'Left', ArrowUp: 'Up', ArrowDown: 'Down', Escape: 'Esc',
  ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl',
  AltLeft: 'Alt', AltRight: 'Alt', Space: 'Space', Backspace: 'Backspace', Enter: 'Enter',
  Mouse0: 'Mouse L', Mouse1: 'Mouse R', Mouse2: 'Mouse M', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5',
  WheelUp: 'Wheel up', WheelDown: 'Wheel dn',
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[',
  BracketRight: ']', Backslash: '\\', Backquote: '`', Equal: '=', Minus: '-',
};

// Gamepad buttons, standard mapping ('Pad0'..'Pad16')
export const PAD_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3',
  'D-up', 'D-down', 'D-left', 'D-right', 'Home'];

// The same buttons as labelled on Nintendo pads (by position: the bottom one is B)
export const PAD_NAMES_NINTENDO = ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', 'Minus', 'Plus', 'L3', 'R3',
  'D-up', 'D-down', 'D-left', 'D-right', 'Home'];

/**
 * Is this a Nintendo-style pad, from Gamepad.id? Chrome: "Pro Controller (STANDARD GAMEPAD
 * Vendor: 057e Product: 2009)"; Firefox: "057e-2009-Pro Controller"; third-party Switch and
 * GameCube-style pads mostly report as a Pro Controller or with Nintendo's vendor id 057e.
 */
export function nintendoPad(id) {
  const s = String(id || '').toLowerCase();
  if (/xbox|xinput/.test(s)) return false;
  return /vendor:\s*057e|(^|[^0-9a-f])057e-|nintendo|pro controller|switch|gamecube|joy-con|powera/.test(s);
}

/** Gamepad button index for "PadN", or -1. */
export function padButton(code) {
  const m = /^Pad(\d+)$/.exec(code || '');
  return m ? Number(m[1]) : -1;
}

/** Short display name for a binding code. */
export function keyName(code, padKind = 'standard') {
  if (!code) return '---';
  if (padButton(code) >= 0) return (padKind === 'nintendo' ? PAD_NAMES_NINTENDO : PAD_NAMES)[padButton(code)] || code;
  if (NAMES[code]) return NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Kp ' + code.slice(6);
  return code;
}

/** Binding code for a DOM MouseEvent.button (DOM: 0 left, 1 middle, 2 right). */
export function mouseCode(domButton) {
  const n = { 0: 0, 1: 2, 2: 1, 3: 3, 4: 4 }[domButton];
  return n === undefined ? '' : 'Mouse' + n;
}

/** Can this code be bound? */
export function bindable(code) {
  return !!quakeKey(code);
}
