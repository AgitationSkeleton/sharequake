"""High Scores and the screensaver (headless, against a local room server: wrangler dev).

    "C:/Program Files/Python313/python.exe" tools/verify/scores_saver.py [--shots DIR] [--gpu]

Checks: a named player's finished skirmish (a short time limit) goes to the server and shows on
Main menu > High Scores; a single-player level ended with a cheat is not sent; the screensaver
watches a bot match as a spectator, captions the map, takes no input, and Esc then Quit Game
ends it.
"""
import argparse, os, subprocess, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..'))
from browser import launch  # noqa: E402
from boot import shot  # noqa: E402
from shell import wait  # noqa: E402
import devserver  # noqa: E402

PORT = int(os.environ.get('SHAREQUAKE_TEST_PORT', '8808'))
SPORT = 8812
WRANGLER = os.environ.get('WRANGLER_JS', os.path.join(ROOT, 'server', 'node_modules', 'wrangler', 'bin', 'wrangler.js'))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--shots')
    ap.add_argument('--gpu', action='store_true')
    a = ap.parse_args()
    state = os.path.join(os.environ.get('TEMP', '.'), f'sq-scores-{os.getpid()}')
    srv_proc = subprocess.Popen(['node', WRANGLER, 'dev', '--port', str(SPORT), '--ip', '127.0.0.1', '--persist-to', state],
                                cwd=os.path.join(ROOT, 'server'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    fails = []

    def check(name, ok, info=''):
        print(('PASS ' if ok else 'FAIL ') + name + (f'  ({info})' if info else ''))
        if not ok:
            fails.append(name)

    try:
        for _ in range(120):
            try:
                if urllib.request.urlopen(f'http://127.0.0.1:{SPORT}/health', timeout=2).status == 200:
                    break
            except Exception:
                time.sleep(0.5)
        web = devserver.serve(PORT)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        with sync_playwright() as p:
            b = launch(p, gpu=a.gpu)
            ctx = b.new_context(viewport={'width': 960, 'height': 600})
            ctx.add_init_script(path=os.path.join(HERE, 'nolock.js'))
            ctx.add_init_script("localStorage.setItem('sharequake:settings', JSON.stringify({playerName: 'Tester'}))")
            page = ctx.new_page()
            log = []
            page.on('console', lambda m: log.append(m.text))
            page.goto(f'http://127.0.0.1:{PORT}/index.html')
            wait(page, lambda: page.evaluate('window.__shell && window.__shell.state === "title" && !!window.__shell.S'), 60)
            start = lambda spec: page.evaluate(f"import('/src/shell/main.js').then(m => m.startGame({spec}))")

            # a skirmish of 6 seconds against two bots
            start("""{ game: 'dm', maps: ['lqdm2'], args: ['+set','deathmatch','1','+set','teamplay','0','+set','timelimit','0.1',
                '+set','qw_bot_quota','2','+set','qw_bot_quota_mode','0','+set','qw_bot_nav_autogen','0','+map','lqdm2'] }""")
            ok = wait(page, lambda: page.evaluate('window.__shell.records.log.replies.length') > 0, 60)
            replies = page.evaluate('window.__shell.records.log.replies')
            check('a finished skirmish goes to the server', ok and replies and replies[0].get('ok'), str(replies)[:120])

            # a cheated single-player level is not sent: the records see "cheats=1" and stop there
            n = len(page.evaluate('window.__shell.records.log.posted'))
            page.evaluate("""(() => { const r = window.__shell.records; r.start({ game: 'shareware', args: ['+skill','1','+map','e1m1'] });
                r.line('[sq] levelstart'); })()""")
            page.wait_for_timeout(1500)
            page.evaluate("window.__shell.records.line('[sq] levelend map=e1m1.bsp time=60.00 kills=5/10 secrets=0/2 skill=1 dm=0 coop=0 teamplay=0 cheats=1 deaths=0 me=0 frags=0:0')")
            page.wait_for_timeout(500)
            check('a cheated level is not sent', len(page.evaluate('window.__shell.records.log.posted')) == n)

            # the screensaver
            page.evaluate('window.__shell.startSaver()')
            ok = wait(page, lambda: page.evaluate('window.__shell.state === "game" && !!window.__shell.saver'), 60)
            cap = wait(page, lambda: page.evaluate('(document.getElementById("saverinfo") || {}).dataset?.text || ""'), 60)
            check('the screensaver plays a bot match with a caption', ok and cap, page.evaluate('(document.getElementById("saverinfo") || {}).dataset?.text || ""'))
            check('... watched, not played (no input reaches the engine)', page.evaluate('window.__shell.engine.mod.inputOff === true'))
            page.wait_for_timeout(5000)
            import tempfile
            from PIL import Image, ImageChops, ImageStat
            tmp = tempfile.mkdtemp()
            v0, v1 = os.path.join(tmp, 'v0.png'), os.path.join(tmp, 'v1.png')
            shot(page, v0); page.wait_for_timeout(3000); shot(page, v1)
            moved = ImageStat.Stat(ImageChops.difference(Image.open(v0).convert('L'), Image.open(v1).convert('L'))).mean[0]
            import shutil; shutil.rmtree(tmp, ignore_errors=True)
            check('... the camera follows the bots (the view changes)', moved > 3, f'{moved:.1f}')
            if a.shots:
                shot(page, os.path.join(a.shots, 'saver.png'))
            page.keyboard.press('Escape')
            page.wait_for_timeout(500)
            labels = page.evaluate('[...document.querySelectorAll("#menu .item .ltext")].map(e => e.dataset.text)')
            check('Esc pauses it', 'Quit Game' in labels, ', '.join(labels))
            page.wait_for_timeout(700)
            check('... and the game pauses (the watcher may pause)', any('paused the game' in l for l in log) and not any('may not pause' in l for l in log),
                  next((l for l in log if 'pause' in l.lower()), 'no pause line'))
            page.evaluate("[...document.querySelectorAll('#menu .item')].find(e => e.textContent === '' && e.querySelector('.ltext')?.dataset.text === 'Quit Game')?.click()")
            wait(page, lambda: page.evaluate('window.__shell.state') == 'title', 30)
            check('Quit Game ends it', page.evaluate('window.__shell.state === "title" && !window.__shell.saver'))

            # Main menu > High Scores > Deathmatch lists the skirmish
            page.evaluate("import('/src/shell/screens-scores.js').then(m => window.__shell.menu.push(m.scoresScreen(window.__shell)))")
            page.wait_for_timeout(300)
            page.evaluate("(() => { const s = window.__shell.menu.screen; s.state.table = 'dm'; s.panels()[0].items[0].set('dm'); })()")
            listed = wait(page, lambda: page.evaluate('(window.__shell.menu.screen.state.rows || []).some(r => r.name === "Tester")'), 15)
            check('High Scores lists it', listed, str(page.evaluate('window.__shell.menu.screen.state.rows'))[:120])
            if a.shots:
                os.makedirs(a.shots, exist_ok=True)
                shot(page, os.path.join(a.shots, 'scores.png'))


            b.close()
    finally:
        srv_proc.terminate()
    print('ALL PASS' if not fails else f'{len(fails)} FAILED')
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
