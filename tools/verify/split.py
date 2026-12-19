"""Splitscreen test (headless): 2, 3 and 4 seats each join as a player; screenshots of each layout.
Games start through the shell's own startGame (dev/engine.html still loads the old non-module
engine build, which tools/build_engine.sh no longer leaves in dist/engine). Controllers per seat:
tools/verify/pads.py.

Also:
- a seat is held black until its player is in the game (view.c SQ_SeatReady: before, it drew a
  white half-world from no player at all), then draws (every seat ready, no seat black), and again
  around a level change;
- player 1's mouse lock (a stand-in pointer lock, nothing reaches the machine): a click locks it,
  the mouse turns player 1 only, and after player 2's pad opened and closed the pause menu (which
  lets go of the mouse and does not lock it again: a pad press may not) a click locks it again;
- the scoreboard in two seats side by side (player 2 holding its pad's Back, player 1 +showscores),
  each seat narrower than the 416 FTE padded the board to: it fits its seat and stays put (it
  scrolled back and forth on its own, sbar.c Sbar_DeathmatchOverlay; gl_vidweb.c
  sharequake_scoreboard reads where each seat drew it, frame by frame).

    "C:/Program Files/Python313/python.exe" tools/verify/split.py [--shots DIR] [--gpu]
"""
import argparse, io, os, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
from pads import START, FAKE_PADS  # noqa: E402
from boot import shot  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8793'))

# a pointer lock that works headless without touching the real cursor: the page sees
# pointerLockElement and pointerlockchange as in a browser
FAKE_LOCK = """
(() => {
  let el = null;
  Object.defineProperty(Document.prototype, 'pointerLockElement', { get() { return el; }, configurable: true });
  const change = () => setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 1);
  Element.prototype.requestPointerLock = function () { window.__lockRequests = (window.__lockRequests || 0) + 1; el = this; change(); return Promise.resolve(); };
  Document.prototype.exitPointerLock = function () { if (el) { el = null; change(); } };
})();
"""


def seat_means(page, seats):
    """Mean brightness of each seat's view (its upper part: the status bar left out)."""
    import base64
    from PIL import Image, ImageStat
    cdp = page.context.new_cdp_session(page)
    img = Image.open(io.BytesIO(base64.b64decode(cdp.send('Page.captureScreenshot', {'format': 'png'})['data']))).convert('L')
    cdp.detach()
    w, h = img.size
    rects = [(0, 0, w, h // 2), (0, h // 2, w, h)] if seats == 2 else \
        [(0, 0, w // 2, h // 2), (w // 2, 0, w, h // 2), (0, h // 2, w // 2, h), (w // 2, h // 2, w, h)][:seats]
    out = []
    for x0, y0, x1, y1 in rects:
        out.append(ImageStat.Stat(img.crop((x0, y0, x1, y0 + (y1 - y0) * 2 // 3))).mean[0])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []
    with sync_playwright() as p:
        b = launch(p, gpu=a.gpu)
        for seats in (2, 3, 4):
            page = new_page(b, viewport={'width': 960, 'height': 600})
            log = []
            page.on('console', lambda m: log.append(m.text))
            page.goto(f'http://127.0.0.1:{PORT}/index.html')
            t0 = time.time()
            while time.time() - t0 < 60 and page.evaluate('!(window.__shell && window.__shell.state === "title" && window.__shell.S)'):
                page.wait_for_timeout(300)
            log.clear()
            page.evaluate(START, [[f'P{i + 1}' for i in range(seats)], ['kbm', 'pad0', 'pad1', 'pad2']])
            joined = lambda: sum(('joined the server' in l or 'entered the game' in l) or 'entered the game' in l for l in log)
            t0 = time.time()
            while time.time() - t0 < 60 and joined() < seats:
                page.wait_for_timeout(500)
            page.wait_for_timeout(2500)
            ok = joined() >= seats
            # no outside servers: a local game never registers with a WebRTC broker by itself
            listening = [l for l in log if 'istening on' in l]
            print(('PASS ' if ok else 'FAIL ') + f'{seats} seats: {joined()} players joined')
            print(('PASS ' if not listening else 'FAIL ') + f'{seats} seats: no broker registration' + (f'  ({listening[0]})' if listening else ''))
            ok = ok and not listening
            # each extra seat held black until its player was in, then drawn
            mod = '__shell.engine.mod'
            ready = page.evaluate(f'[...Array({seats}).keys()].map(s => {mod}._sharequake_seat_ready(s))')
            blanked = page.evaluate(f'[...Array({seats}).keys()].map(s => {mod}._sharequake_seat_blanked(s))')
            means = seat_means(page, seats)
            good = all(ready[1:]) and all(b > 0 for b in blanked[1:]) and all(m > 4 for m in means)
            print(('PASS ' if good else 'FAIL ') + f'{seats} seats: held black until in (frames {blanked[1:]}), then drawn (ready {ready[1:]}, brightness ' +
                  ', '.join(f'{m:.0f}' for m in means) + ')')
            ok = ok and good
            if seats == 2:
                # a level change: every seat comes back a moment before its player
                before = blanked[1]
                log.clear()
                page.evaluate("__shell.engine.command('changelevel lqdm2')")
                t0 = time.time()
                while time.time() - t0 < 60 and joined() < seats:
                    page.wait_for_timeout(500)
                page.wait_for_timeout(2500)
                after = page.evaluate(f'{mod}._sharequake_seat_blanked(1)')
                again = page.evaluate(f'{mod}._sharequake_seat_ready(1)')
                means = seat_means(page, seats)
                good = joined() >= seats and after > before and again and all(m > 4 for m in means)
                print(('PASS ' if good else 'FAIL ') + f'level change: player 2 held black ({after - before} frames), then drawn (brightness ' +
                      ', '.join(f'{m:.0f}' for m in means) + ')')
                ok = ok and good
            if not ok:
                fails.append(seats)
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(page, os.path.join(a.shots, f'split{seats}.png'))
            page.close()

        # ---- player 1's mouse lock, with player 2 on a pad ----
        ctx = b.new_context(viewport={'width': 960, 'height': 600})
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))   # (fullscreen, keyboard lock)
        ctx.add_init_script(FAKE_PADS)
        ctx.add_init_script(FAKE_LOCK)
        page = ctx.new_page()
        log = []
        page.on('console', lambda m: log.append(m.text))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        t0 = time.time()
        while time.time() - t0 < 60 and page.evaluate('!(window.__shell && window.__shell.state === "title" && window.__shell.S)'):
            page.wait_for_timeout(300)
        page.evaluate('__padConnect(0)')
        log.clear()
        page.evaluate(START, [['P1', 'P2'], ['kbm', 'pad0', 'pad1', 'pad2']])
        t0 = time.time()
        while time.time() - t0 < 60 and sum(('joined the server' in l or 'entered the game' in l) for l in log) < 2:
            page.wait_for_timeout(500)
        page.wait_for_timeout(1500)
        locked = lambda: page.evaluate('document.pointerLockElement === __shell.engine.canvas')
        menu = lambda: page.evaluate('document.body.classList.contains("menu-open")')
        yaw = lambda s: page.evaluate(f'__shell.engine.mod._sharequake_seat_angle({s}, 1)')

        def look():
            before = [yaw(0), yaw(1)]
            for _ in range(10):
                page.evaluate('__shell.engine.canvas.dispatchEvent(new MouseEvent("mousemove", { movementX: 25, movementY: 0, bubbles: true }))')
                page.wait_for_timeout(40)
            page.wait_for_timeout(300)
            return [abs((yaw(s) - before[s] + 180) % 360 - 180) for s in (0, 1)]

        def pad(btn):
            page.evaluate(f'__padSet(0, {{buttons: {{{btn}: true}}}})')
            page.wait_for_timeout(400)
            page.evaluate('__padSet(0, {})')
            page.wait_for_timeout(500)

        def lock_check(name, good, info=''):
            nonlocal ok_lock
            print(('PASS ' if good else 'FAIL ') + name + (f'  ({info})' if info else ''))
            ok_lock = ok_lock and good

        ok_lock = True
        page.mouse.click(480, 150)
        page.wait_for_timeout(500)
        lock_check('a click on the game locks the mouse', locked())
        d = look()
        lock_check('the mouse turns player 1 only', d[0] > 5 and d[1] < 1, f'p1 {d[0]:.0f}, p2 {d[1]:.0f}')
        pad(9)
        lock_check("player 2's Start: pause menu, mouse let go", menu() and not locked())
        pad(0)
        lock_check("player 2's A: Resume (the mouse stays free: a pad press may not lock it)", not menu() and not locked())
        page.mouse.click(480, 150)
        page.wait_for_timeout(500)
        lock_check('a click on the game locks the mouse again', locked(), f'{page.evaluate("window.__lockRequests || 0")} lock requests')
        d = look()
        lock_check('the mouse turns player 1 only, again', d[0] > 5 and d[1] < 1, f'p1 {d[0]:.0f}, p2 {d[1]:.0f}')
        if not ok_lock:
            fails.append('lock')
        ctx.close()

        # ---- the scoreboard in narrow side-by-side seats (a 1.625 window: seats about 390 wide) ----
        ctx = b.new_context(viewport={'width': 1040, 'height': 640})
        ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
        ctx.add_init_script(FAKE_PADS)
        ctx.add_init_script(FAKE_LOCK)
        page = ctx.new_page()
        log = []
        page.on('console', lambda m: log.append(m.text))
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        t0 = time.time()
        while time.time() - t0 < 60 and page.evaluate('!(window.__shell && window.__shell.state === "title" && window.__shell.S)'):
            page.wait_for_timeout(300)
        page.evaluate('__padConnect(0)')
        log.clear()
        page.evaluate(START, [['P1', 'P2'], ['kbm', 'pad0', 'pad1', 'pad2']])
        t0 = time.time()
        while time.time() - t0 < 60 and sum(('joined the server' in l or 'entered the game' in l) for l in log) < 2:
            page.wait_for_timeout(500)
        page.wait_for_timeout(1500)
        page.evaluate('__padSet(0, {buttons: {8: true}})')     # player 2 holds Back (Scores)
        page.evaluate("__shell.engine.command('+showscores')")  # player 1's Tab
        page.wait_for_timeout(500)
        # every frame for 4 s (FTE's scroll went round every 3.25 s): seat width, board width, its left edge
        rows = page.evaluate("""() => new Promise((res) => { const m = __shell.engine.mod, out = [], t0 = performance.now();
          const f = () => { out.push([0, 1].map((s) => [0, 2, 3, 5].map((k) => m._sharequake_scoreboard ? m._sharequake_scoreboard(s, k) : -1)));
            if (performance.now() - t0 < 4000) requestAnimationFrame(f); else res(out); }; f(); })""")
        page.evaluate('__padSet(0, {})')
        page.evaluate("__shell.engine.command('-showscores')")
        if a.shots:
            shot(page, os.path.join(a.shots, 'split-scores.png'))
        ok_sb = True
        for seat in (0, 1):
            seen = [r[seat] for r in rows if r[seat][3] > 0]
            widths = sorted({(g, w) for g, w, _, _ in seen})
            xs = sorted({x for _, _, x, _ in seen})
            good = len(seen) > 10 and all(w <= g for g, w in widths) and len(xs) == 1 and xs[0] >= 0
            print(('PASS ' if good else 'FAIL ') + f'player {seat + 1}\'s scoreboard fits its seat and stays put  ' +
                  f'({len(seen)} frames; seat/board widths {widths}; left edge {xs[0] if len(xs) == 1 else xs})')
            ok_sb = ok_sb and good
        if not ok_sb:
            fails.append('scoreboard')
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
