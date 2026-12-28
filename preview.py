"""Run the UI on a Mac or Linux machine with simulated data and no Codex calls."""
from http.server import ThreadingHTTPServer
import json
import math
import time
import webbrowser

import server
from server import Handler, STATIC, asset

PORT = 8766
HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}

GLASS = STATIC/'glass.css'
LAYERS = ('card', 'tile', 'pill', 'menu')


def save_glass(values):
    """Write the Glass tile's settings, whole numbers from 0 to 100, as the defaults in glass.css."""
    keys = {f'{layer}-{kind}' for layer in LAYERS for kind in ('frost', 'tint')}
    if (not isinstance(values, dict) or set(values) != keys
            or any(type(v) is not int or not 0 <= v <= 100 for v in values.values())):
        raise ValueError('Invalid glass settings.')
    lines = [f"  --{layer}-frost:{values[layer+'-frost']/100:g};--{layer}-tint:{values[layer+'-tint']/100:g};\n" for layer in LAYERS]
    draft = GLASS.with_suffix('.tmp')
    draft.write_text('/* Default glass settings, written by Save as default in the Glass tile. */\n:root{\n'
                     + ''.join(lines) + '}\n', encoding='utf-8')
    draft.replace(GLASS)


def hour(now):
    """An hour of [time, cpu, gpu, ram, download, upload] rows, one every 3 seconds."""
    return [[t*3, round(24 + 12*math.sin(t/40) + 7*math.sin(t/4) + 4*math.cos(t), 1),
             round(9 + 6*math.cos(t/3) + 2*math.sin(t)), round(37.5 + 3*math.sin(t/150), 1),
             round(235000 + 160000*math.sin(t/30) + 50000*math.cos(t)),
             round(68000 + 40000*math.cos(t/22) + 15000*math.sin(t))]
            for t in range(int(now//3)-1199, int(now//3)+1)]


PROCESSES = [dict(pid=pid, name=name, cpu=cpu, memory=mib*1024**2) for pid, name, cpu, mib in [
    (2101, 'sample-encoder', 14.2, 812), (1822, 'sample-database', 5.1, 1940), (940, 'python3', 1.3, 96),
    (1204, 'sample-web', .8, 410), (1, 'systemd', .1, 14), (1410, 'sample-cache', 0, 655)]]


def sample(now):
    gib = 1024**3
    interval = int(now // 3)
    history = [row[1:4] for row in hour(now)[-60:]]
    return dict(now=now, sample=now, name='Preview', os='Sample data',
                zone='America/Chicago', uptime=86400 + interval*3 % 86400,
                cpu=history[-1][0], model='Sample CPU', temp=40,
                gpu=dict(name='Sample GPU', load=history[-1][1], temp=37,
                         used=512, total=8192),
                ram=[6*gib, 16*gib], disk=[74*gib, 256*gib],
                rates=hour(now)[-1][4:], interface='demo', history=history)


class Preview(Handler):
    def valid(self):
        host = self.headers.get('Host')
        return (host in HOSTS and self.headers.get('Origin') in (None, 'http://'+host)
                and self.headers.get('Sec-Fetch-Site') in (None, 'same-origin', 'none'))

    def do_GET(self):
        if not self.valid():
            return self.reply({}, 403)
        if self.path == '/api/status':
            return self.reply(sample(time.time()))
        if self.path == '/api/history':
            return self.reply({'rows': hour(time.time())})
        if self.path == '/api/processes':
            return self.reply({field: sorted(PROCESSES, key=lambda p: p[field], reverse=True)[:5]
                               for field in ('cpu', 'memory')})
        if self.path.startswith('/api/chat/'):
            return self.reply(dict(active=None, phase='', recent=[], messages=[]))
        if self.path == '/':
            # The page uses this mark to say that chat is offline and to offer Save as default.
            page = (STATIC/'index.html').read_text(encoding='utf-8').replace('<html lang="en">', '<html lang="en" data-preview>')
            return self.reply(page.encode(), mime='text/html; charset=utf-8')
        if asset(self.path):
            return super().do_GET()
        self.reply({}, 404)

    def do_POST(self):
        if self.path == '/api/glass':
            if (not self.valid() or self.headers.get('Origin') != 'http://'+self.headers.get('Host', '')
                    or self.headers.get('Content-Type') != 'application/json' or self.headers.get('X-Dashboard') != '1'):
                return self.reply({}, 403)
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 1024:
                    return self.reply({'error': 'Invalid request size.'}, 413)
                save_glass(json.loads(self.rfile.read(length)))
                return self.reply({})
            except ValueError as exc:
                return self.reply({'error': str(exc)}, 400)
            except OSError:
                return self.reply({'error': 'Could not write glass.css.'}, 500)
        self.reply({'error':'Local preview only. Chat is available on the live server.'}, 403)


class Server(ThreadingHTTPServer):
    request_queue_size = server.Server.request_queue_size


if __name__ == '__main__':
    with Server(('127.0.0.1', PORT), Preview) as app:
        url = f'http://127.0.0.1:{PORT}'
        print(f'Preview at {url} with sample data. Press Ctrl-C to stop.', flush=True)
        webbrowser.open(url)
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass
