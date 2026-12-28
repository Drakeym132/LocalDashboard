"""Shells in the browser, while the terminal switch is on.

A shell belongs to the server and not to the page, so it goes on when the page is closed, and the next one picks it up
with what it printed meanwhile. It ends when it is closed or exits, or when the server restarts.

The shared event stream keeps only the newest value of a topic. Output has to arrive whole and in order, so each shell has
a stream of its own, which can start from any point that is still in memory. It opens with proof that it comes from the
server, because people type passwords in a terminal.
"""
import base64
import collections
import fcntl
import itertools
import os
import pwd
import select
import signal
import struct
import subprocess
import sys
import termios
import threading
import time
from pathlib import Path

SHELLS = 8
KEEP = 2*1024**2  # How much of a shell's output to remember.
PIECE = 64*1024
HEARTBEAT = 15
# Makes the terminal the new session's own, which Ctrl-C and job control need, and then becomes the shell.
# A shell passes on to all it runs which signals are ignored. Python ignores two that programs in a pipe rely on, and a
# server started in the background ignores Ctrl-C. So give each signal its usual effect again.
START = '''
import fcntl, os, signal, sys, termios
fcntl.ioctl(0, termios.TIOCSCTTY, 0)
os.umask(0o022)
for number in signal.valid_signals():
    if signal.getsignal(number) == signal.SIG_IGN:
        signal.signal(number, signal.SIG_DFL)
os.execv(sys.argv[1], ['-'+os.path.basename(sys.argv[1])])
'''


def size(data):
    cols, rows = data.get('cols'), data.get('rows')
    if type(cols) is not int or type(rows) is not int or not 2 <= cols <= 1000 or not 1 <= rows <= 1000:
        raise ValueError('Invalid request.')
    return struct.pack('HHHH', rows, cols, 0, 0)


def environment():
    """The service's environment, without what systemd says about the service."""
    drop = ('INVOCATION_ID', 'JOURNAL_STREAM', 'SYSTEMD_EXEC_PID', 'MEMORY_PRESSURE_WATCH', 'MEMORY_PRESSURE_WRITE', 'NOTIFY_SOCKET')
    return dict({key: value for key, value in os.environ.items() if key not in drop}, TERM='xterm-256color', COLORTERM='truecolor')


class Shell:
    def __init__(self, number, window):
        self.number = number
        self.changed = threading.Condition()
        self.output = bytearray()
        self.first = 0  # The position in all of the shell's output of the first byte still kept.
        self.seen = 0  # The position up to which some page has been sent the output.
        self.code = None
        self.typing = threading.Lock()
        account = pwd.getpwuid(os.getuid())
        path = account.pw_shell if os.access(account.pw_shell, os.X_OK) else '/bin/sh'
        self.master, terminal = os.openpty()
        try:
            fcntl.ioctl(terminal, termios.TIOCSWINSZ, window)
            os.set_blocking(self.master, False)
            self.process = subprocess.Popen([sys.executable, '-I', '-c', START, path], stdin=terminal, stdout=terminal, stderr=terminal,
                                            cwd=Path.home(), env=environment(), start_new_session=True)
        except BaseException:
            os.close(self.master)
            raise
        finally:
            os.close(terminal)
        threading.Thread(target=self.collect, daemon=True).start()

    def collect(self):
        """Read all the shell prints, whether or not a page is there, so that it never has to wait for one."""
        limit = None
        while True:
            ready = select.select([self.master], [], [], 1)[0]
            try:
                piece = os.read(self.master, PIECE) if ready else None
            except BlockingIOError:
                continue
            except OSError:  # How Linux says that nothing has the terminal open any more.
                piece = b''
            if piece:
                with self.changed:
                    self.output += piece
                    if len(self.output) > KEEP:
                        # Start at a line, so that no color or movement code is cut in two. Drop some extra, to do so less often.
                        cut = self.output.find(b'\n', len(self.output)-KEEP*3//4)+1 or len(self.output)-KEEP*3//4
                        del self.output[:cut]
                        self.first += cut
                    self.changed.notify_all()
            if limit is None and self.process.poll() is not None:
                limit = time.monotonic()+1
            # Something left in the background can hold the terminal open, and even print, after the shell has gone.
            if piece == b'' or limit and (not piece or time.monotonic() > limit):
                break
        with self.typing:
            os.close(self.master)  # Hangs up on whatever still has it open.
            self.master = None
        code = self.process.wait()
        with self.changed:
            self.code = code
            self.changed.notify_all()

    def write(self, data):
        with self.typing:
            limit = time.monotonic()+5
            while data:
                if self.master is None:
                    raise ValueError('This shell has ended.')
                if not select.select([], [self.master], [], max(0, limit-time.monotonic()))[1]:
                    raise ValueError('The shell is not taking input.')
                try:
                    data = data[os.write(self.master, data[:1024]):]
                except BlockingIOError:
                    continue
                except OSError:
                    raise ValueError('This shell has ended.') from None

    def resize(self, window):
        with self.typing:
            if self.master is not None:
                fcntl.ioctl(self.master, termios.TIOCSWINSZ, window)

    def end(self):
        """Hang up, as closing a terminal window does, and insist if that isn't enough."""
        def send(number):
            try:
                if self.process.poll() is None:
                    os.killpg(self.process.pid, number)
            except ProcessLookupError:
                pass
        send(signal.SIGHUP)
        timer = threading.Timer(2, send, [signal.SIGKILL])
        timer.daemon = True
        timer.start()


class Terminal:
    def __init__(self, switches, auth):
        self.switches = switches
        self.auth = auth
        self.shells = collections.OrderedDict()
        self.numbers = itertools.count(1)
        self.lock = threading.Lock()
        def guard(action):
            return switches.guard('terminal', action)
        self.routes = {'GET /api/terminal': guard(self.view), 'POST /api/terminal/open': guard(self.open),
                       'POST /api/terminal/type': guard(self.type), 'POST /api/terminal/resize': guard(self.resize),
                       'POST /api/terminal/close': guard(self.close),
                       'GET /api/terminal/([0-9]{1,9})/([0-9]{1,18})/([A-Za-z0-9_-]{20,64})': guard(self.stream)}

    def find(self, number):
        with self.lock:
            shell = self.shells.get(number) if type(number) is int else None
        if not shell:
            raise ValueError('This shell is no longer open.')
        return shell

    def view(self):
        with self.lock:
            return {'shells': [number for number, shell in self.shells.items() if shell.code is None]}

    def open(self, data):
        window = size(data)
        with self.lock:
            # Shells that ended while no page was watching.
            for number in [number for number, shell in self.shells.items() if shell.code is not None]:
                del self.shells[number]
            if len(self.shells) >= SHELLS:
                raise ValueError(f'There are already {SHELLS} shells open. Close one first.')
            number = next(self.numbers)
            try:
                self.shells[number] = Shell(number, window)
            except OSError:
                raise ValueError('The server could not start a shell.') from None
        return {'shell': number}

    def type(self, data):
        text = data.get('text')
        if not isinstance(text, str):
            raise ValueError('Invalid request.')
        self.find(data.get('shell')).write(text.encode(errors='replace'))
        return {}

    def resize(self, data):
        self.find(data.get('shell')).resize(size(data))
        return {}

    def close(self, data):
        shell = self.find(data.get('shell'))
        with self.lock:
            self.shells.pop(shell.number, None)
        shell.end()
        return {}

    def stream(self, number, start, nonce):
        shell = self.find(int(number))
        return self.follow(shell, int(start), self.auth.prove(f'terminal/{number}/{start}/{nonce}'))

    def follow(self, shell, at, proof):
        """A shell's output from a position on. Each event gives the position after it, to pick up from."""
        yield f'data: {{"proof":"{proof}"}}\n\n'
        fresh = False
        while True:
            with shell.changed:
                shell.changed.wait_for(lambda: shell.first+len(shell.output) != at or shell.code is not None, HEARTBEAT)
                # What the page last saw may have been dropped, or be from before a restart. Then it starts afresh with what is left.
                if not shell.first <= at <= shell.first+len(shell.output):
                    at, fresh = shell.first, True
                # Programs ask the terminal things, such as where the cursor is. Only the first page to see a question may
                # answer it, or the answer to one from long ago would turn up as typing.
                old = at < shell.seen
                end = min(at+PIECE, shell.seen) if old else at+PIECE
                piece = bytes(shell.output[at-shell.first:end-shell.first])
                shell.seen = max(shell.seen, at+len(piece))
                code = shell.code
            if not self.switches.view()['terminal']:
                return
            if piece:
                at += len(piece)
                yield (f'data: {{"at":{at},"old":{str(old).lower()},"fresh":{str(fresh).lower()},'
                       f'"output":"{base64.b64encode(piece).decode()}"}}\n\n')
                fresh = False
            elif code is not None:
                yield f'data: {{"ended":{code}}}\n\n'
                return
            else:
                yield ':\n\n'
