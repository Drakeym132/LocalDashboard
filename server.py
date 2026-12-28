"""Private, single-user Linux dashboard. Listens only on a Unix socket."""
import inspect
import json
import logging
import os
import re
import socketserver
import threading
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from services.chat import Chat
from services.events import Events
from services.monitor import Linux, Monitor
from services.settings import Settings

BASE = Path(__file__).resolve().parent
STATE = Path.home() / '.local/state/signallab-dashboard'
SOCKET = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'dashboard.sock'
HOSTS = {'127.0.0.1:8765', 'localhost:8765'}
STATIC = BASE / 'static'
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
         '.woff2': 'font/woff2', '.jpg': 'image/jpeg'}


def asset(path):
    """The file under static/ that a request path names, with its type, or None.

    Each name holds only letters, digits, hyphens and underscores, and only the last has a dot,
    so a path can't climb out of the folder or reach a hidden file.
    """
    if path == '/':
        path = '/index.html'
    if re.fullmatch(r'(/[A-Za-z0-9_-]+)+\.[a-z0-9]+', path):
        file = STATIC / path[1:]
        if file.suffix in TYPES and file.is_file():
            return file, TYPES[file.suffix]


class App:
    """The services and their routes. preview.py passes its own source of readings, chat and extra services."""
    def __init__(self, state, source, chat=Chat, extra=()):
        state.mkdir(parents=True, exist_ok=True)
        self.events = events = Events()
        self.monitor = Monitor(events, source)
        # Chat takes every .json file in its folder for a chat, so settings have a folder of their own.
        self.services = [events, self.monitor, chat(state, events), Settings(state/'config', events), *extra]
        self.routes = [(re.compile(route), action) for service in self.services for route, action in service.routes.items()]

    def start(self):
        for service in self.services:
            for worker in getattr(service, 'workers', ()):
                threading.Thread(target=worker, daemon=True).start()

    def find(self, method, path):
        """The function that answers a request and the groups in its path, or None."""
        for route, action in self.routes:
            match = route.fullmatch(f'{method} {path}')
            if match:
                return action, [group or '' for group in match.groups()]


class Handler(BaseHTTPRequestHandler):
    # Keep connections open between requests. Each new one is another channel through the SSH tunnel.
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):
        pass

    def handle(self):
        try:
            super().handle()
        except ConnectionError:
            pass  # The page was closed.

    def begin(self, status, mime, *headers):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'private, max-age=86400' if mime in ('font/woff2', 'image/jpeg') else 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        for header in headers:
            self.send_header(*header)
        self.end_headers()

    def reply(self, data, status=200, mime='application/json'):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.begin(status, mime, ('Content-Length', str(len(body))))
        # The socket's timeout covers a whole write, so send large files in pieces.
        for start in range(0, len(body), 65536):
            self.wfile.write(body[start:start+65536])

    def refuse(self, status, data=None):
        """Answer without having read the request's body, which must not be taken for the next request."""
        body = json.dumps(data or {}).encode()
        self.begin(status, 'application/json', ('Content-Length', str(len(body))), ('Connection', 'close'))
        self.wfile.write(body)

    def stream(self, pieces):
        """Send text as it comes, until the page goes away. The socket's timeout still limits each write."""
        try:
            self.begin(200, 'text/event-stream', ('Connection', 'close'))
            for piece in pieces:
                self.wfile.write(piece.encode())
        finally:
            pieces.close()

    def valid(self):
        host = self.headers.get('Host')
        if host not in self.server.hosts or self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none'):
            return False
        return self.headers.get('Origin') in (None, 'http://'+host)

    def answer(self, action, args):
        try:
            result = action(*args)
        except (ValueError, AttributeError, TypeError) as exc:
            return self.reply({'error': str(exc) or 'Invalid request.'}, 400)
        except Exception:
            logging.exception('%s failed', self.path)
            return self.reply({'error': 'The server could not complete this request.'}, 500)
        if inspect.isgenerator(result):
            return self.stream(result)
        if isinstance(result, tuple):
            return self.reply(result[0], mime=result[1])
        self.reply(result)

    def do_GET(self):
        if not self.valid() or 'Content-Length' in self.headers or 'Transfer-Encoding' in self.headers:
            return self.refuse(403)
        found = self.server.app.find('GET', self.path)
        if found:
            return self.answer(*found)
        found = asset(self.path)
        if found:
            return self.reply(found[0].read_bytes(), mime=found[1])
        self.reply({}, 404)

    def do_POST(self):
        if (not self.valid() or self.headers.get('Origin') != 'http://'+self.headers.get('Host','')
                or self.headers.get('Content-Type') != 'application/json' or self.headers.get('X-Dashboard') != '1'
                or 'Transfer-Encoding' in self.headers):
            return self.refuse(403)
        length = self.headers.get('Content-Length', '')
        if not re.fullmatch('[0-9]{1,5}', length) or not 0 < int(length) <= 65536:
            return self.refuse(413, {'error': 'Invalid request size.'})
        body = self.rfile.read(int(length))
        found = self.server.app.find('POST', self.path)
        if not found:
            return self.reply({}, 404)
        try:
            data = json.loads(body)
        except ValueError:
            data = None
        if not isinstance(data, dict):
            return self.reply({'error': 'Invalid request.'}, 400)
        self.answer(found[0], [data])


class Connections(socketserver.ThreadingMixIn):
    """How the server, and the preview's, take connections."""
    daemon_threads = True
    # The page asks for its scripts all at once. Python's usual queue of 5 would turn some of them away.
    request_queue_size = 128

    def get_request(self):
        sock, addr = super().get_request()
        # This also closes connections that are kept open but idle.
        sock.settimeout(10)
        return sock, addr


class Server(Connections, socketserver.UnixStreamServer):
    def __init__(self, path, app):
        self.app, self.hosts = app, HOSTS
        super().__init__(path, Handler)


if __name__ == '__main__':
    os.umask(0o077)
    app = App(STATE, Linux())
    app.start()
    SOCKET.unlink(missing_ok=True)
    with Server(str(SOCKET), app) as server:
        server.serve_forever()
