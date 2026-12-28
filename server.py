"""Private, single-user Linux dashboard. Listens only on a Unix socket."""
import collections
import json
import logging
import os
import platform
import re
import shutil
import signal
import socketserver
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler
from pathlib import Path

HOME = Path.home()
BASE = Path(__file__).resolve().parent
STATE = HOME / '.local/state/signallab-dashboard'
SOCKET = Path(os.environ.get('XDG_RUNTIME_DIR', f'/run/user/{os.getuid()}')) / 'dashboard.sock'
CODEX = HOME / '.local/bin/codex'
HOSTS = {'127.0.0.1:8765', 'localhost:8765'}
STATIC = BASE / 'static'
TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
         '.woff2': 'font/woff2', '.jpg': 'image/jpeg'}
PERIOD = 3
PROC = Path('/proc')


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


def cpu_counts(proc=PROC):
    counts = list(map(int, (proc/'stat').read_text().splitlines()[0].split()[1:9]))
    return sum(counts), counts[3]+counts[4]


def network():
    routes = [s.split() for s in Path('/proc/net/route').read_text().splitlines()[1:]]
    interface = next((r[0] for r in routes if r[1] == '00000000'), None)
    if interface:
        folder = Path('/sys/class/net') / interface / 'statistics'
        return interface, int((folder/'rx_bytes').read_text()), int((folder/'tx_bytes').read_text())


def temperature():
    for label in Path('/sys/class/hwmon').glob('*/temp*_label'):
        try:
            if label.read_text().startswith('Package id 0'):
                return round(int(label.with_name(label.name.replace('label', 'input')).read_text())/1000)
        except (OSError, ValueError):
            pass


def gpu_stats():
    try:
        result = subprocess.check_output(
            ['nvidia-smi', '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total',
             '--format=csv,noheader,nounits'], text=True, timeout=2, stderr=subprocess.DEVNULL)
        name, load, temp, used, total = result.splitlines()[0].split(', ')
        return dict(name=name.removeprefix('NVIDIA GeForce '), load=float(load),
                    temp=round(float(temp)), used=int(used), total=int(total))
    except (OSError, subprocess.SubprocessError, IndexError, ValueError):
        return None


def process_times(proc):
    """Map (pid, start time) to name, CPU ticks and resident bytes. Never reads command arguments."""
    found = {}
    for path in proc.glob('[0-9]*/stat'):
        try:
            # The name is in parentheses and may itself contain spaces or parentheses.
            head, _, tail = path.read_text(errors='replace').rpartition(')')
            fields = tail.split()
            found[path.parent.name, fields[19]] = (
                head.split('(', 1)[1], int(fields[11])+int(fields[12]), int(fields[21])*os.sysconf('SC_PAGE_SIZE'))
        except (OSError, IndexError, ValueError):
            pass  # The process exited while we were reading.
    return found


def top_processes(proc=PROC, wait=.5, limit=5):
    """The busiest processes by share of total CPU, and the largest by resident memory."""
    total, before = cpu_counts(proc)[0], process_times(proc)
    time.sleep(wait)
    after = process_times(proc)
    elapsed = max(1, cpu_counts(proc)[0]-total)
    rows = [dict(pid=int(key[0]), name=name, memory=memory,
                 cpu=round(100*max(0, ticks-before[key][1])/elapsed, 1) if key in before else 0)
            for key, (name, ticks, memory) in after.items()]
    return {field: sorted(rows, key=lambda row: row[field], reverse=True)[:limit] for field in ('cpu', 'memory')}


class Monitor:
    def __init__(self):
        self.latest = {}
        self.previous = (time.monotonic(), cpu_counts(), network())
        self.history = collections.deque(maxlen=60)
        self.hour = collections.deque(maxlen=3600//PERIOD)  # [time, cpu, gpu, ram, download, upload]
        cpu = re.search(r'model name\s*:\s*(.*)', Path('/proc/cpuinfo').read_text())
        self.model = cpu[1].split(' @')[0].replace('11th Gen Intel(R) Core(TM) ', 'Intel ') if cpu else platform.machine()
        try:
            self.zone = Path('/etc/timezone').read_text().strip()
        except OSError:
            self.zone = str(Path('/etc/localtime').resolve()).split('zoneinfo/')[-1]

    def sample(self):
        last, (old_total, old_idle), previous = self.previous
        now, counts, net = time.monotonic(), cpu_counts(), network()
        self.previous = (now, counts, net)
        total, idle = counts
        cpu = round(100 * max(0, 1 - (idle-old_idle)/max(1, total-old_total)), 1)
        rates = None
        if net and previous and net[0] == previous[0]:
            rates = [round(max(0, net[i]-previous[i])/(now-last)) for i in (1, 2)]
        mem = {s.split(':')[0]: int(s.split()[1])*1024 for s in Path('/proc/meminfo').read_text().splitlines()}
        ram = [mem['MemTotal']-mem['MemAvailable'], mem['MemTotal']]
        disk = shutil.disk_usage('/')
        gpu = gpu_stats()
        self.history.append([cpu, gpu['load'] if gpu else None, round(100*ram[0]/ram[1], 3)])
        stamp = time.time()
        self.hour.append([round(stamp), *self.history[-1], *(rates or (None, None))])
        self.latest = dict(sample=stamp, name=platform.node(), zone=self.zone, os=platform.freedesktop_os_release()['PRETTY_NAME'],
                           uptime=int(float(Path('/proc/uptime').read_text().split()[0])),
                           cpu=cpu, model=self.model, temp=temperature(), gpu=gpu, ram=ram,
                           disk=[disk.used, disk.total], rates=rates, interface=net[0] if net else None,
                           history=list(self.history))

    def run(self):
        time.sleep(.25)
        while True:
            try:
                self.sample()
            except Exception:
                logging.exception('Sampling failed')
            time.sleep(PERIOD)


def codex_args(thread):
    args = [str(CODEX), '--no-daemon', '-a', 'never', 'exec', '--json', '--skip-git-repo-check',
            '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only']
    if thread:
        args += ['resume', str(uuid.UUID(thread))]
    else:
        args += ['--no-subagents']
    return args + ['-']


class Chat:
    """Only IDs issued by this instance can select a saved Codex conversation."""
    def __init__(self, directory):
        self.directory = directory
        self.lock = threading.RLock()
        self.active = None
        self.proc = None
        self.phase = ''
        self.chats = {}
        for p in directory.glob('*.json'):
            data = json.loads(p.read_text())
            self.chats[p.stem] = data

    def save(self, key):
        tmp = self.directory / (key+'.tmp')
        tmp.write_text(json.dumps(self.chats[key]))
        tmp.replace(self.directory / (key+'.json'))

    def view(self, key):
        with self.lock:
            recent = sorted(self.chats.items(), key=lambda pair: pair[1]['updated'], reverse=True)
            return dict(active=self.active, phase=self.phase,
                        recent=[dict(id=k, title=d['messages'][0]['text'][:72], updated=d['updated']) for k,d in recent],
                        messages=list(self.chats.get(key, {}).get('messages', [])))

    def start(self, key, prompt):
        with self.lock:
            if self.active:
                raise ValueError('Another request is running.')
            if key and key not in self.chats:
                raise ValueError('Chat unavailable. Start a new chat.')
            if not key:
                key = uuid.uuid4().hex
                self.chats[key] = {'thread': None, 'messages': []}
            chat = self.chats[key]
            chat['updated'] = time.time()
            chat['messages'].append(dict(role='user', text=prompt))
            self.save(key)
            self.active, self.phase = key, 'Thinking'
            threading.Thread(target=self.run, args=(key, prompt), daemon=True).start()
            return key

    def stop(self, key, reason='Stopped'):
        with self.lock:
            if not key or self.active != key:
                return
            self.phase = reason
            if self.proc and self.proc.poll() is None:
                os.killpg(self.proc.pid, signal.SIGKILL)

    def run(self, key, prompt):
        chat = self.chats[key]
        timer = threading.Timer(600, self.stop, args=(key,'Timed out'))
        failure = 'Codex could not complete this request. Check codex login status on the server.'
        try:
            with self.lock:
                if self.phase == 'Stopped':
                    return
                self.proc = proc = subprocess.Popen(codex_args(chat['thread']), cwd=HOME,
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    start_new_session=True, text=True)
            timer.start()
            answered = False
            with proc:
                proc.stdin.write(prompt)
                proc.stdin.close()
                for line in proc.stdout:
                    event = json.loads(line)
                    item = event.get('item', {})
                    with self.lock:
                        if event['type'] == 'thread.started':
                            chat['thread'] = str(uuid.UUID(event['thread_id']))
                            self.save(key)
                        elif event['type'] == 'item.started' and item.get('type') == 'command_execution':
                            self.phase = 'Inspecting server'
                        elif event['type'] == 'item.completed':
                            self.phase = 'Thinking'
                            if item.get('type') == 'agent_message' and item.get('text'):
                                chat['messages'].append(dict(role='assistant', text=item['text']))
                                answered = True
                        elif event['type'] == 'turn.failed':
                            failure = event.get('error', {}).get('message', failure)[:500]
            if proc.returncode == 0 and answered:
                failure = None
            elif proc.returncode:
                logging.warning('Codex exited with status %d', proc.returncode)
        except Exception:
            logging.exception('Codex invocation failed')
        finally:
            timer.cancel()
            with self.lock:
                if self.phase in ('Stopped','Timed out'):
                    failure = self.phase
                if failure:
                    chat['messages'].append(dict(role='notice', text=failure))
                self.active = self.proc = None
                self.phase = ''
                self.save(key)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, data, status=200, mime='application/json'):
        body = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'private, max-age=86400' if mime in ('font/woff2', 'image/jpeg') else 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        # The socket's timeout covers a whole write, so send large files in pieces.
        for start in range(0, len(body), 65536):
            self.wfile.write(body[start:start+65536])

    def valid(self):
        host = self.headers.get('Host')
        if host not in HOSTS or self.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none'):
            return False
        return self.headers.get('Origin') in (None, 'http://'+host)

    def do_GET(self):
        if not self.valid():
            return self.reply({}, 403)
        found = asset(self.path)
        if found:
            return self.reply(found[0].read_bytes(), mime=found[1])
        if self.path == '/api/status':
            return self.reply(dict(monitor.latest, now=time.time()))
        if self.path == '/api/history':
            return self.reply({'rows': list(monitor.hour)})
        if self.path == '/api/processes':
            return self.reply(top_processes())
        if re.fullmatch(r'/api/chat/(?:[a-f0-9]{32})?', self.path):
            return self.reply(chat.view(self.path.split('/')[-1]))
        self.reply({}, 404)

    def do_POST(self):
        if (not self.valid() or self.headers.get('Origin') != 'http://'+self.headers.get('Host','')
                or self.headers.get('Content-Type') != 'application/json' or self.headers.get('X-Dashboard') != '1'):
            return self.reply({}, 403)
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 65536:
                return self.reply({'error':'Invalid request size.'}, 413)
            data = json.loads(self.rfile.read(length))
            key = data.get('id')
            if not isinstance(key, str):
                raise ValueError()
            if self.path == '/api/send':
                prompt = data.get('prompt', '').strip()
                if not 0 < len(prompt) <= 12000 or '\0' in prompt:
                    return self.reply({'error':'Enter 1 to 12,000 characters.'}, 400)
                return self.reply({'id':chat.start(key, prompt)})
            if self.path == '/api/stop':
                chat.stop(key)
                return self.reply({})
            self.reply({}, 404)
        except (ValueError, AttributeError, TypeError) as exc:
            self.reply({'error':str(exc) or 'Invalid request.'}, 400)


class Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True
    # The page asks for its scripts all at once. Python's usual queue of 5 would turn some of them away.
    request_queue_size = 128

    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(10)
        return sock, addr


if __name__ == '__main__':
    os.umask(0o077)
    STATE.mkdir(parents=True, exist_ok=True)
    chat = Chat(STATE)
    monitor = Monitor()
    threading.Thread(target=monitor.run, daemon=True).start()
    SOCKET.unlink(missing_ok=True)
    with Server(str(SOCKET), Handler) as server:
        server.serve_forever()
