// Injected into every test page before any page script runs.
// Headless Chromium on Windows still clips the REAL cursor when a page takes
// pointer lock, so tests must never lock the pointer, the keyboard, or go
// fullscreen. The page sees calls succeed; nothing reaches the OS.
(() => {
  const ok = () => Promise.resolve();
  const lock = function () { window.__lockRequests = (window.__lockRequests || 0) + 1; return ok(); };
  // (the prefixed ones too; tests may put fakes of their own over these: consolepause.py, split.py)
  const pin = (o, k, v) => { try { Object.defineProperty(o, k, { value: v, writable: true, configurable: true }); } catch (e) { /* not there */ } };
  for (const k of ['requestPointerLock', 'webkitRequestPointerLock', 'mozRequestPointerLock']) pin(Element.prototype, k, lock);
  for (const k of ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen', 'mozRequestFullScreen']) pin(Element.prototype, k, ok);
  if (navigator.keyboard) pin(navigator.keyboard, 'lock', ok);
  // the real machine's gamepads stay out of tests (tests with fake pads put theirs over this one)
  pin(Navigator.prototype, 'getGamepads', function () { return [null, null, null, null]; });
  for (const t of ['gamepadconnected', 'gamepaddisconnected']) window.addEventListener(t, (e) => { if (e.isTrusted) e.stopImmediatePropagation(); }, true);
  window.__testNoLock = true;
})();
