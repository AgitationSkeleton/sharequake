// Injected into a test page (online.py): window.__hide(true) makes the page behave as a hidden
// one does in a real browser (another tab in front, a minimised or covered window), which headless
// Chromium never is: document.hidden and visibilityState say so, visibilitychange fires, animation
// frames stop (the ones asked for wait until the page shows again) and the page's own timers run at
// most once a second. A worker's timers are left alone, as browsers leave them.
(() => {
  const realRaf = window.requestAnimationFrame.bind(window), realCancel = window.cancelAnimationFrame.bind(window);
  const realTimeout = window.setTimeout.bind(window);
  const held = new Map(), live = new Map();
  let n = 0, hidden = false;
  Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  const ask = (id, cb) => live.set(id, realRaf((t) => {
    live.delete(id);
    if (hidden) held.set(id, cb); else cb(t);
  }));
  window.requestAnimationFrame = (cb) => {
    const id = ++n;
    if (hidden) held.set(id, cb); else ask(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    held.delete(id);
    if (live.has(id)) { realCancel(live.get(id)); live.delete(id); }
  };
  window.setTimeout = (f, ms, ...rest) => realTimeout(f, hidden ? Math.max(1000, ms || 0) : ms, ...rest);
  window.__hide = (on) => {
    hidden = !!on;
    document.dispatchEvent(new Event('visibilitychange'));
    if (!hidden) {
      const waiting = [...held];
      held.clear();
      for (const [id, cb] of waiting) ask(id, cb);
    }
  };
})();
