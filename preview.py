"""Run the UI on a Mac or Linux machine with simulated data and no Codex calls."""
from http.server import ThreadingHTTPServer
import math
import time
import webbrowser

from server import Handler, ASSETS, BASE

PORT = 8766
HOSTS = {f'127.0.0.1:{PORT}', f'localhost:{PORT}'}


def sample(now):
    gib = 1024**3
    interval = int(now // 3)
    history = [[round(22 + 12*math.sin(t/4) + 4*math.cos(t), 1),
                round(9 + 6*math.cos(t/3) + 2*math.sin(t)), 37.5]
               for t in range(interval-59, interval+1)]
    return dict(now=now, sample=now, name='Preview', os='Sample data',
                zone='America/Chicago', uptime=86400 + interval*3 % 86400,
                cpu=history[-1][0], model='Sample CPU', temp=40,
                gpu=dict(name='Sample GPU', load=history[-1][1], temp=37,
                         used=512, total=8192),
                ram=[6*gib, 16*gib], disk=[74*gib, 256*gib],
                rates=[235000, 48000], interface='demo', history=history)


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
