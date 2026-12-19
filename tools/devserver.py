"""Local dev server: the repository at /, the local game data at /data/ (never committed).

    "C:/Program Files/Python313/python.exe" tools/devserver.py [port]

Listens on 127.0.0.1 only. /data/ maps to ../../data beside the repository (or $SHAREQUAKE_DATA).
/fetch?url=<url> is the room server's pass-through for sources with no CORS that must not be rehosted
(Quaddicted's files: Prodigy SE, the Mods tab's), with its Range requests (server/src/fetch.js). Only
PASS_THROUGH prefixes. Unlike the real one, this keeps a copy of each archive in
build/content-cache/proxy-<sha1 of the url> (the owner's machine, never the site), so the tests do
not download big archives again on every run.
"""
import functools, hashlib, http.server, os, re, shutil, sys, urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.environ.get('SHAREQUAKE_DATA', os.path.normpath(os.path.join(ROOT, '..', '..', 'data')))


PASS_THROUGH = ('https://www.quaddicted.com/files/',)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.wasm': 'application/wasm', '.js': 'text/javascript', '.mjs': 'text/javascript'}

    def do_GET(self):
        if self.path.startswith('/fetch?'):
            url = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get('url', [''])[0]
            if not url.startswith(PASS_THROUGH):
                self.send_error(403, 'not a pass-through source')
                return
            try:
                path = proxy_copy(url)
            except Exception as e:
                self.send_error(502, str(e))
                return
            size = os.path.getsize(path)
            m = re.fullmatch(r'bytes=(\d+)-(\d*)', self.headers.get('Range', '') or '')
            a, b = (int(m.group(1)), min(size - 1, int(m.group(2)) if m.group(2) else size - 1)) if m else (0, size - 1)
            if a > b:
                self.send_error(416)
                return
            self.send_response(206 if m else 200)
            self.send_header('Content-Type', 'application/zip')
            self.send_header('Content-Length', str(b - a + 1))
            if m:
                self.send_header('Content-Range', f'bytes {a}-{b}/{size}')
            self.end_headers()
            with open(path, 'rb') as f:
                f.seek(a)
                left = b - a + 1
                try:
                    while left:
                        chunk = f.read(min(left, 1 << 20))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        left -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass                      # (the page took what it needed and closed)
            return
        super().do_GET()

    def translate_path(self, path):
        p = path.split('?', 1)[0].split('#', 1)[0]
        if p.startswith('/data/'):
            rel = urllib.parse.unquote(p[len('/data/'):])
            full = os.path.normpath(os.path.join(DATA, rel))
            return full if full.startswith(DATA) else DATA
        return super().translate_path(path)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *a):
        pass


PROXY_CACHE = os.path.join(ROOT, 'build', 'content-cache')


def proxy_copy(url):
    """The archive at url, from the dev cache or downloaded into it once."""
    import urllib.request
    path = os.path.join(PROXY_CACHE, 'proxy-' + hashlib.sha1(url.encode()).hexdigest())
    if not os.path.exists(path):
        os.makedirs(PROXY_CACHE, exist_ok=True)
        tmp = path + f'.part{os.getpid()}-{id(url)}'
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'ShareQuake dev'}), timeout=120) as r, open(tmp, 'wb') as f:
            shutil.copyfileobj(r, f, 1 << 20)
        os.replace(tmp, path)
    return path


class Server(http.server.ThreadingHTTPServer):
    # A browser opens many connections at once for the page's modules; the default backlog of 5 made
    # Windows refuse the rest (net::ERR_CONNECTION_REFUSED, a black page).
    request_queue_size = 128
    daemon_threads = True


def serve(port):
    srv = Server(('127.0.0.1', port), functools.partial(Handler, directory=ROOT))
    return srv


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8792
    print(f'http://127.0.0.1:{port}/dev/engine.html  (data: {DATA})')
    serve(port).serve_forever()
