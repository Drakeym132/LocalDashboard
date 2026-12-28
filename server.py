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

from services.auth import Auth
from services.chat import Chat
from services.events import Events
from services.monitor import Linux, Monitor
from services.settings import Settings
from services.switches import SwitchedOff, Switches

BASE = Path(__file__).resolve().parent
STATE = Path.home() / '.local/state/signallab-dashboard'
RUNTIME = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}'))
SOCKET = RUNTIME / 'dashboard.sock'
LAUNCH = RUNTIME / 'dashboard.launch'
# The launcher forwards a different port each time. Checking the name keeps out sites that point theirs at 127.0.0.1.
HOST = re.compile(r'(127\.0\.0\.1|localhost):[0-9]{1,5}')
STATIC = BASE / 'static'
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
         '.woff2': 'font/woff2', '.jpg': 'image/jpeg'}


def asset(path):
    """The file under static/ that a request path names, with its type, or None.

    These are served without signing in, because a browser can't send a header for a script or a style. Keep anything
    private out of static/.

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
    """The services and their routes. preview.py passes its own source of readings, chat and extra services.

    Every route needs the session from signing in. One that could change the server also goes through switches.guard.
    """
    def __init__(self, state, launch, source, chat=Chat, extra=()):
        state.mkdir(parents=True, exist_ok=True)
        self.auth = Auth(launch)
        self.switches = Switches(state/'config')
        self.events = events = Events()
        self.monitor = Monitor(events, source)
        # Chat takes every .json file in its folder for a chat, so settings have a folder of their own.
        self.services = [events, self.monitor, chat(state, events), Settings(state/'config', events),
                         self.switches, *extra]
        self.routes = [(re.compile(route), action) for service in self.services for route, action in service.routes.items()]
        # Only paths under /api/ are looked up here, and all of them need a session.
        if not all(re.match('(GET|POST) /api/', route.pattern) for route, _ in self.routes):
            raise ValueError('A route must be under /api/.')

    def page(self):
        return (STATIC/'index.html').read_bytes()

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
                # The launch may have ended since the last one.
                if not self.signed_in():
                    break
                self.wfile.write(piece.encode())
        finally:
            pieces.close()

    def valid(self):
        host = self.headers.get('Host')
        if not HOST.fullmatch(host or '') or self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none'):
            return False
        return self.headers.get('Origin') in (None, 'http://'+host)

    def signed_in(self):
        return self.server.app.auth.signed_in(self.headers.get('Authorization'))

    def sign_in(self, data):
        session = self.server.app.auth.sign_in(data.get('token'))
        if not session:
            return self.reply({'error': 'This sign-in link was already used.'}, 403)
        self.reply({'session': session})

    def answer(self, action, args):
        try:
            result = action(*args)
        except SwitchedOff as exc:
            return self.reply({'error': str(exc)}, 403)
        except (ValueError, AttributeError, TypeError) as exc:
            return self.reply({'error': str(exc) or 'Invalid request.'}, 400)
        except Exception:
            logging.exception('%s failed', self.path)
            return self.reply({'error': 'The server could not complete this request.'}, 500)
        if inspect.isgenerator(result):
            return self.stream(result)
        self.reply(result)

    def do_GET(self):
        if not self.valid() or 'Content-Length' in self.headers or 'Transfer-Encoding' in self.headers:
            return self.refuse(403)
        if self.path.startswith('/api/'):
            if not self.signed_in():
                return self.reply({'error': 'Sign in first.'}, 403)
            found = self.server.app.find('GET', self.path)
            return self.answer(*found) if found else self.reply({}, 404)
        if self.path == '/':
            return self.reply(self.server.app.page(), mime=TYPES['.html'])
        found = asset(self.path)
        if found:
            return self.reply(found[0].read_bytes(), mime=found[1])
        self.reply({}, 404)

    def do_POST(self):
        if (not self.valid() or self.headers.get('Origin') != 'http://'+self.headers.get('Host','')
                or self.headers.get('Content-Type') != 'application/json' or self.headers.get('X-Dashboard') != '1'
                or 'Transfer-Encoding' in self.headers):
            return self.refuse(403)
        signing_in = self.path == '/api/session'
        if not signing_in and not self.signed_in():
            return self.refuse(403, {'error': 'Sign in first.'})
        length = self.headers.get('Content-Length', '')
        if not re.fullmatch('[0-9]{1,5}', length) or not 0 < int(length) <= 65536:
            return self.refuse(413, {'error': 'Invalid request size.'})
        body = self.rfile.read(int(length))
        found = self.server.app.find('POST', self.path)
        if not found and not signing_in:
            return self.reply({}, 404)
        try:
            data = json.loads(body)
        except ValueError:
            data = None
        if not isinstance(data, dict):
            return self.reply({'error': 'Invalid request.'}, 400)
        if signing_in:
            return self.sign_in(data)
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
        self.app = app
        super().__init__(path, Handler)


if __name__ == '__main__':
    os.umask(0o077)
    app = App(STATE, LAUNCH, Linux())
    app.start()
    SOCKET.unlink(missing_ok=True)
    with Server(str(SOCKET), app) as server:
        server.serve_forever()
