"""Private, single-user Linux dashboard. Listens only on a Unix socket."""
import inspect
import json
import logging
import os
import re
import socket
import socketserver
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler
from pathlib import Path

from services.auth import Auth
from services.chat import Chat
from services.events import Events
from services.fans import Fans
from services.files import Files
from services.monitor import Linux, Monitor
from services.settings import Settings
from services.switches import SwitchedOff, Switches
from services.terminal import Terminal
from services.units import Systemd, Units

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


# The page runs only its own files. A downloaded file runs nothing and is kept from the page's storage, whatever it holds.
PAGE = "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
# xterm.js writes its styles into the page. Scripts stay as restricted as they are without it.
TERMINAL = PAGE+"; style-src 'self' 'unsafe-inline'"
DOWNLOAD = "default-src 'none'; frame-ancestors 'none'; sandbox"
PIECE = 65536


def span(header, size):
    """The first and last byte a Range header asks for. None means all of the file, and False that it asks past the end."""
    match = re.fullmatch(r'bytes=([0-9]{0,18})-([0-9]{0,18})', header or '')
    if not match or match[0] == 'bytes=-':
        return None
    first, last = match.groups()
    if not first:
        first, last = max(0, size-int(last)), size-1
    else:
        first, last = int(first), min(int(last or size), size-1)
        if match[2] and int(match[2]) < first:
            return None
    return (first, last) if first <= last else False


def own_folders(state):
    """What the dashboard runs from: its code, where the launcher looks for that, its state, and the repository it is updated from."""
    try:
        remotes = re.findall(r'^\s*url\s*=\s*(/.+?)\s*$', (BASE/'.git/config').read_text(), re.M)
    except OSError:
        remotes = []
    return [BASE, Path.home()/'dashboard', state, *remotes]


class App:
    """The services and their routes. preview.py passes its own source of readings and of services, chat and extra services.

    Every route needs the session from signing in. One that could change the server also goes through switches.guard.
    """
    def __init__(self, state, launch, source, chat=Chat, extra=(), files=None, units=None, fans=None):
        state.mkdir(parents=True, exist_ok=True)
        self.auth = Auth(launch)
        self.switches = Switches(state/'config')
        self.files = Files(state/'config', self.auth, self.switches, **(files or dict(protect=own_folders(state))))
        self.events = events = Events()
        self.monitor = Monitor(events, source)
        # Chat takes every .json file in its folder for a chat, so settings have a folder of their own.
        self.services = [self.auth, events, self.monitor, chat(state, events), Settings(state/'config', events),
                         self.switches, self.files, Terminal(self.switches, self.auth), Units(events, units or Systemd()),
                         Fans(state/'config', events, self.switches, fans), *extra]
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

    def begin(self, status, mime, *headers, policy=PAGE):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'private, max-age=86400' if mime in ('font/woff2', 'image/jpeg') and policy == PAGE else 'no-store')
        self.send_header('Content-Security-Policy', policy)
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        for header in headers:
            self.send_header(*header)
        self.end_headers()

    def reply(self, data, status=200, mime='application/json', policy=PAGE):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.begin(status, mime, ('Content-Length', str(len(body))), policy=policy)
        # The socket's timeout covers a whole write, so send large files in pieces.
        for start in range(0, len(body), PIECE):
            self.wfile.write(body[start:start+PIECE])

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

    def download(self, name):
        """Send the file a link names, or the part of it a browser asks for to pick up where it stopped."""
        found = self.server.app.files.follow(name)
        if not found:
            return self.reply({'error': 'This link no longer works.'}, 404)
        file, title, info, mime = found
        with file:
            size, tag = info.st_size, f'"{info.st_mtime_ns:x}-{info.st_size:x}"'
            # A part of a file that has changed since must not be joined to the rest.
            part = span(self.headers.get('Range'), size) if self.headers.get('If-Range') in (None, tag) else None
            if part is False:
                return self.begin(416, mime, ('Content-Length', '0'), ('Content-Range', f'bytes */{size}'), policy=DOWNLOAD)
            first, last = part or (0, size-1)
            left = last-first+1
            self.begin(206 if part else 200, mime, ('Content-Length', str(left)), ('ETag', tag), ('Accept-Ranges', 'bytes'),
                       *([('Content-Range', f'bytes {first}-{last}/{size}')] if part else []),
                       ('Cross-Origin-Resource-Policy', 'same-origin'),
                       # Always a download when opened by itself. An image in the page shows all the same.
                       ('Content-Disposition', "attachment; filename*=UTF-8''"+urllib.parse.quote(os.fsencode(title), safe='')),
                       policy=DOWNLOAD)
            file.seek(first)
            count = 0
            while left:
                piece = file.read(min(PIECE, left))
                count += 1
                # Stop if the file got shorter, or, looking every 4 MiB, if the launch has ended.
                if not piece or count % 64 == 0 and not self.server.app.files.valid(name):
                    self.close_connection = True
                    return
                self.wfile.write(piece)
                left -= len(piece)

    def upload(self, key):
        """Write a request's body to the file it was announced for, a piece at a time."""
        length = self.headers.get('Content-Length', '')
        left = int(length) if re.fullmatch('[0-9]{1,15}', length) else -1
        try:
            with self.server.app.files.receive(key, left) as file:
                count = 0
                while left:
                    piece = self.rfile.read(min(PIECE, left))
                    count += 1
                    if not piece or count % 64 == 0 and not self.signed_in():
                        raise ConnectionError
                    file.write(piece)
                    left -= len(piece)
        except SwitchedOff as exc:
            return self.refuse(403, {'error': str(exc)})
        except ValueError as exc:
            return self.refuse(400, {'error': str(exc)})
        except (ConnectionError, TimeoutError, socket.timeout):
            self.close_connection = True  # The page went away, or the launch ended.
            return
        except OSError:
            logging.exception('An upload failed')
            return self.refuse(500, {'error': 'The server could not save this file.'})
        self.reply({})

    def valid(self):
        host = self.headers.get('Host')
        if not HOST.fullmatch(host or '') or self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none'):
            return False
        return self.headers.get('Origin') in (None, 'http://'+host)

    def signed_in(self):
        return self.server.app.auth.signed_in(self.headers.get('Authorization'))

    def sign_in(self, data):
        secrets = self.server.app.auth.sign_in(data.get('token'))
        if not secrets:
            return self.reply({'error': 'This sign-in link was already used.'}, 403)
        self.reply(secrets)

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
        if self.path.startswith('/download/'):
            return self.download(self.path[10:])
        if self.path == '/':
            policy = TERMINAL if self.server.app.switches.view()['terminal'] else PAGE
            return self.reply(self.server.app.page(), mime=TYPES['.html'], policy=policy)
        found = asset(self.path)
        if found:
            return self.reply(found[0].read_bytes(), mime=found[1])
        self.reply({}, 404)

    def do_POST(self):
        uploading = self.path.startswith('/api/files/upload/')
        if (not self.valid() or self.headers.get('Origin') != 'http://'+self.headers.get('Host','')
                or self.headers.get('Content-Type') != ('application/octet-stream' if uploading else 'application/json')
                or self.headers.get('X-Dashboard') != '1'
                or 'Transfer-Encoding' in self.headers):
            return self.refuse(403)
        signing_in = self.path == '/api/session'
        if not signing_in and not self.signed_in():
            return self.refuse(403, {'error': 'Sign in first.'})
        if uploading:
            return self.upload(self.path[18:])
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
