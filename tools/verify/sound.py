"""Sound options test (headless): Options > Sound takes effect, in the menus and in a game, at once
and after a restart, measured in the engine's cvars and in the audio the page actually puts out.

    "C:/Program Files/Python313/python.exe" tools/verify/sound.py

The page's WebAudio is tapped: every node connected to a context's speakers goes through an
AnalyserNode first (the engine's OpenAL contexts and the menus' own), so a check reads the loudness
(RMS) of what each context plays. Checks: the title's demos follow Sound volume and Music volume
(they did not: the settings reached the engine in a game only); Shareware music off takes the
LibreQuake tracks out of the running title and the music stops, on brings it back; in a shareware
game sound effects and music follow their sliders on their own, music comes back after 0, and the
pause menu's changes apply; Menu sounds on plays the menu's sounds at the Sound volume, off plays none;
after a reload the title starts at the saved volumes.
"""
import os, re, sys, threading, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch, new_page  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8902'))

# every connection to a context's destination through an analyser; the menus' context (sound.js) marked
TAP = r'''(() => {
  const taps = new Map();
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dst, ...rest) {
    this.__to = dst;
    if (dst instanceof AudioDestinationNode) {
      let a = taps.get(dst.context);
      if (!a) { a = dst.context.createAnalyser(); a.fftSize = 2048; connect.call(a, dst); taps.set(dst.context, a); }
      return connect.call(this, a, ...rest);
    }
    return connect.call(this, dst, ...rest);
  };
  const AC = window.AudioContext;
  window.AudioContext = function (...a) {
    const c = new AC(...a);
    c.__menu = /shell\/sound\.js/.test(new Error().stack || '');
    return c;
  };
  window.AudioContext.prototype = AC.prototype;
  // the gain each menu sound starts at (sound.js: source -> gain -> speakers)
  window.__menuGains = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) {
    if (this.context.__menu) { let g = 1, n = this.__to; while (n instanceof GainNode) { g *= n.gain.value; n = n.__to; } window.__menuGains.push(g); }
    return start.apply(this, a);
  };
  const buf = new Float32Array(2048);
  window.__rms = (menu) => {
    let m = 0;
    for (const [c, a] of taps) {
      if (c.state !== 'running' || !!c.__menu !== !!menu) continue;
      a.getFloatTimeDomainData(buf);
      let s = 0;
      for (const x of buf) s += x * x;
      m = Math.max(m, Math.sqrt(s / buf.length));
    }
    return m;
  };
})()'''

SET = "(o) => import('/src/shell/settings.js').then((m) => m.update(o))"


def main():
    srv = devserver.serve(PORT)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    with sync_playwright() as p:
        b = launch(p)
        page = new_page(b, viewport={'width': 960, 'height': 600})
        page.add_init_script(TAP)
        log, errors = [], []
        page.on('console', lambda m: log.append(m.text))
        page.on('pageerror', lambda e: errors.append(str(e)))
        ev = page.evaluate
        state = lambda: ev('window.__shell && window.__shell.state')

        def cvar(name):
            n = len(log)
            ev(f'window.__shell.engine.command("{name}")')
            pat = re.compile(r'"%s" is "([^"]*)"' % re.escape(name))
            for _ in range(30):
                for l in log[n:]:
                    m = pat.search(l)
                    if m:
                        return m.group(1)
                page.wait_for_timeout(100)
            return None

        def vols():
            return [cvar('volume'), cvar('musicvolume')]

        def loud(sec=4, menu=False, avg=False):
            """The loudest (or the average) RMS over sec seconds, sampled every 100 ms."""
            v = []
            for _ in range(int(sec * 10)):
                v.append(ev('(m) => window.__rms(m)', menu))
                page.wait_for_timeout(100)
            return round(sum(v) / len(v) if avg else max(v), 4)

        def heard(level, timeout=20):
            """Waits for the engine's audio to reach level (music starts once its track is decoded)."""
            return wait(page, lambda: ev('(m) => window.__rms(m)', False) > level, timeout)
        MUSIC = 0.003          # (LibreQuake's tracks at full Music volume come out around 0.01-0.04 RMS)

        def setting(**o):
            ev(SET, o)
            page.wait_for_timeout(2500)          # (the config reruns after 150 ms; music fades out in about a second)

        def title():
            wait(page, lambda: state() == 'title' and ev('!!window.__shell.S'), 90)
            page.wait_for_timeout(6000)          # (the demo reel under way: its sounds and music)

        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        ev("localStorage.removeItem('sharequake:settings')")
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        title()

        # ---- the title: the demos follow the sliders ----
        check('title: the default volumes in the engine', vols() == ['0.70', '0.60'], str(vols()))
        r = loud()
        check('title: the demos are heard', r > 0.01, r)
        setting(sfxVolume=0, musicVolume=0)
        check('title: both sliders at 0 reach the engine', vols() == ['0.00', '0.00'], str(vols()))
        r = loud()
        check('title: both at 0, silence', r < 0.001, r)
        setting(sfxVolume=0, musicVolume=10)
        check('title: music alone is heard (and comes back after 0)', vols() == ['0.00', '1.00'] and heard(MUSIC), str(vols()))
        # Shareware music off: the tracks leave the running title, the music stops; on: back
        setting(lqMusic=False)
        gone = ev("['id1/music/track02.ogg','id1/music/track03.ogg','id1/music/track04.ogg','id1/music/track05.ogg','id1/music/track06.ogg'].every((f) => !window.__shell.engine.mod.hasFile(f))")
        r = loud()
        check('title: Shareware music off, the tracks out and no music', gone and r < 0.001, f'gone {gone}, rms {r}')
        setting(lqMusic=True)
        check('title: Shareware music on, the music again', heard(MUSIC))
        setting(sfxVolume=10, musicVolume=0)
        r = loud()
        check('title: sound effects alone are heard', vols() == ['1.00', '0.00'] and r > 0.01, f'{vols()} {r}')

        # ---- Menu sounds: at the Sound volume when on, none when off ----
        def menu_moves():
            """Six menu moves: [the loudest RMS of the menus' sounds, the gains they started at]."""
            ev('window.__menuGains.length = 0')
            m = 0
            for _ in range(6):
                page.keyboard.press('ArrowDown')
                for _ in range(3):
                    m = max(m, ev('(m) => window.__rms(m)', True))
                    page.wait_for_timeout(50)
            return round(m, 4), sorted({round(g, 3) for g in ev('window.__menuGains')})
        setting(uiSounds=True, sfxVolume=10)
        loud_on, g10 = menu_moves()
        setting(sfxVolume=3)
        quiet_on, g3 = menu_moves()
        setting(uiSounds=False, sfxVolume=10)
        off, goff = menu_moves()
        check('menu sounds on: heard, at the Sound volume (gain 0.7 at 10, 0.21 at 3)', loud_on > 0.005 and quiet_on > 0 and g10 == [0.7] and g3 == [0.21], f'rms {loud_on} / {quiet_on}, gains {g10} / {g3}')
        check('menu sounds off: none', off < 0.0005 and not goff, f'{off} {goff}')
        setting(uiSounds=True)

        # ---- a shareware game: each slider on its own, live, and in the pause menu ----
        n = len(log)
        ev("import('/src/shell/main.js').then((m) => m.startGame({ game: 'shareware', args: ['+map', 'e1m1'] }))")
        wait(page, lambda: state() == 'game' and any('entered the game' in l for l in log[n:]), 90)
        page.wait_for_timeout(4000)
        setting(sfxVolume=0, musicVolume=10)
        check('game: music alone', vols() == ['0.00', '1.00'] and heard(MUSIC), str(vols()))
        setting(musicVolume=0)
        r = loud()
        check('game: both at 0, silence', vols() == ['0.00', '0.00'] and r < 0.001, f'{vols()} {r}')
        setting(musicVolume=10)
        check('game: music back after 0', heard(MUSIC))
        def blip(sec=3):
            """A sound effect played over and over (the console's play): its loudest RMS."""
            m = 0
            for _ in range(int(sec * 2)):
                ev('window.__shell.engine.command("play misc/talk.wav")')
                for _ in range(5):
                    m = max(m, ev('(m) => window.__rms(m)', False))
                    page.wait_for_timeout(100)
            return round(m, 4)
        setting(sfxVolume=10, musicVolume=0)
        page.wait_for_timeout(1500)              # (the music faded out)
        r10 = blip()
        setting(sfxVolume=3)
        r3 = blip()
        setting(sfxVolume=0)
        r0 = blip()
        check('game: sound effects follow Sound volume (10, 3, 0)', vols()[1] == '0.00' and r10 > 0.01 and r3 < r10 * 0.6 and r0 < 0.001, f'{r10} {r3} {r0}')
        ev('window.__shell.pause()')
        page.wait_for_timeout(500)
        setting(sfxVolume=0, musicVolume=10)
        ok = heard(MUSIC)
        r = loud(6, avg=True)
        check('pause menu: the change applies (music alone)', vols() == ['0.00', '1.00'] and ok, f'{vols()} {r}')
        setting(musicVolume=2)
        r2 = loud(6, avg=True)
        check('pause menu: a lower Music volume is quieter', 0 < r2 < r * 0.5, f'average {r2} at 2 vs {r} at 10')
        setting(lqMusic=False)
        r = loud()
        check('shareware game: Shareware music off stops it', r < 0.001, r)
        setting(lqMusic=True, musicVolume=10)
        check('shareware game: Shareware music on, it plays again', heard(MUSIC))

        # ---- after a restart: the saved volumes ----
        setting(sfxVolume=4, musicVolume=0)
        page.goto(f'http://127.0.0.1:{PORT}/index.html')
        title()
        check('restart: the title starts at the saved volumes', vols() == ['0.40', '0.00'], str(vols()))
        check('no page errors', not errors, errors[0][:200] if errors else '')
        b.close()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


def wait(page, f, timeout):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if f():
                return True
        except Exception:
            pass
        page.wait_for_timeout(300)
    return False


if __name__ == '__main__':
    main()
