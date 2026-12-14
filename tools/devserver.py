"""Local dev server: the repository at /, the local game data at /data/ (never committed).

    "C:/Program Files/Python313/python.exe" tools/devserver.py [port]

Listens on 127.0.0.1 only. /data/ maps to ../../data beside the repository (or $SHAREQUAKE_DATA).
/fetch?url=<url> is the room server's pass-through for sources with no CORS that must not be rehosted
(Prodigy SE from Quaddicted): fetched on request, never stored. Only PASS_THROUGH prefixes.
"""
import functools, http.server, os, sys, urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.environ.get('SHAREQUAKE_DATA', os.path.normpath(os.path.join(ROOT, '..', '..', 'data')))


PASS_THROUGH = ('https://www.quaddicted.com/files/',)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.wasm': 'application/wasm', '.js': 'text/javascript', '.mjs': 'text/javascript'}

    def do_GET(self):
        if self.path.startswith('/fetch?'):
            import urllib.request
            url = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get('url', [''])[0]
            if not url.startswith(PASS_THROUGH):
                self.send_error(403, 'not a pass-through source')
                return
            try:
                body = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'ShareQuake dev'}), timeout=60).read()
            except Exception as e:
                self.send_error(502, str(e))
                return
            self.send_response(200)
            self.send_header('Content-Type', 'application/octet-stream')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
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
