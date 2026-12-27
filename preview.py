"""Run the UI on a Mac or Linux machine with simulated data and no Codex calls."""
from http.server import ThreadingHTTPServer
import math
import time
import webbrowser

from server import Handler, ASSETS, BASE

PORT = 8766
HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}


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
            page = (BASE/'static'/ASSETS['/'][0]).read_text(encoding='utf-8')
            page = page.replace('SignalLab</h1>', 'SignalLab · Preview</h1>')
            page = page.replace('Ask Codex anything…', 'Preview only · Codex is offline')
            return self.reply(page.encode(), mime=ASSETS['/'][1])
        if self.path in ASSETS:
            return super().do_GET()
        self.reply({}, 404)

    def do_POST(self):
        self.reply({'error':'Local preview only. Chat is available on the live server.'}, 403)


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', PORT), Preview) as app:
        url = f'http://127.0.0.1:{PORT}'
        print(f'Preview at {url} with sample data. Press Ctrl-C to stop.', flush=True)
        webbrowser.open(url)
        try:
            app.serve_forever()
        except KeyboardInterrupt:
            pass
