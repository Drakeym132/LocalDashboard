"""Run the dashboard on a Mac or Linux machine with simulated readings and no Codex calls.

This is the real server on a TCP port, so a new service or route needs nothing here unless it needs sample data.
"""
import argparse
import base64
import itertools
from http.server import HTTPServer
import math
import secrets
import socket
import sys
import threading
import time
import webbrowser

from server import BASE, STATIC, App, Connections, Handler
from services.chat import Chat
from services.login import STEP, six

PORT = 8766

GLASS = STATIC/'glass.css'
LAYERS = ('card', 'tile', 'pill', 'menu')


def save_glass(values):
    """Write the glass settings, whole numbers from 0 to 100, as the defaults in glass.css."""
    keys = {f'{layer}-{kind}' for layer in LAYERS for kind in ('frost', 'tint')}
    if (not isinstance(values, dict) or set(values) != keys
            or any(type(v) is not int or not 0 <= v <= 100 for v in values.values())):
        raise ValueError('Invalid glass settings.')
    lines = [f"  --{layer}-frost:{values[layer+'-frost']/100:g};--{layer}-tint:{values[layer+'-tint']/100:g};\n" for layer in LAYERS]
    draft = GLASS.with_suffix('.tmp')
    draft.write_text('/* Default glass settings, written by Save in the Appearance card. */\n:root{\n'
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


SAMPLES = {'readme.txt': 'Sample files for the preview.\n', 'reports/numbers.csv': 'day,count\n1,20\n2,35\n',
           'Files/notes.txt': 'With the file-writes switch on, this folder can be changed.\n'}


class Sample:
    """Stands in for services.monitor.Linux."""
    def past(self):
        return hour(time.time())[:-1]

    def read(self):
        now, gib = time.time(), 1024**3
        _, cpu, gpu, ram, *rates = hour(now)[-1]
        return dict(sample=now, name='Preview', os='Sample data',
                    zone='America/Chicago', uptime=86400 + int(now) % 86400,
                    cpu=cpu, model='Sample CPU', temp=40,
                    gpu=dict(name='Sample GPU', load=gpu, temp=37, used=512, total=8192, fan=39),
                    ram=[round(ram/100*16*gib), 16*gib], disk=[74*gib, 256*gib], rates=rates, interface='demo')

    def processes(self):
        return {field: sorted(PROCESSES, key=lambda p: p[field], reverse=True)[:5] for field in ('cpu', 'memory')}


class SampleUnits:
    """Stands in for services.units.Systemd."""
    ENTRIES = 520
    UNITS = {'user': [('dashboard.service', 'Private server dashboard', 'active', 'running'), ('sample-backup.service', 'Nightly backup', 'failed', 'failed'),
                      ('sample-sync.service', 'Folder sync', 'inactive', 'dead')],
             'system': [('sample-web.service', 'Sample web server', 'active', 'running'), ('sample-database.service', 'Sample database', 'active', 'running'),
                        ('sample-setup.service', 'Prepare the disks', 'active', 'exited'), ('sample-print.service', 'Printing', 'inactive', 'dead')]}

    def units(self, scope):
        return [dict(zip(('name', 'title', 'state', 'detail'), unit)) for unit in self.UNITS[scope]]

    def show(self, scope, name):
        unit = next((unit for unit in self.units(scope) if unit['name'] == name), None)
        if not unit:
            return {}
        running = unit['detail'] == 'running'
        return dict(Description=unit['title'], ActiveState=unit['state'], SubState=unit['detail'], UnitFileState='enabled', NRestarts='0',
                    MainPID='2101' if running else '0', MemoryCurrent=str(48*1024**2) if running else '[not set]',
                    StateChangeTimestamp=f'@{int(time.time())-7200}', Result='exit-code' if unit['state'] == 'failed' else 'success')

    def entry(self, number):
        priority, text = [(6, 'Handled a request in 12 ms'), (6, 'Saved 3 changes'), (4, 'The disk is slow to answer'), (6, 'Handled a request in 9 ms'),
                          (3, 'Could not reach example.org: timed out'), (7, 'Checked for work, found none')][number % 6]
        return dict(cursor=f'n={number}', time=time.time()-3*(self.ENTRIES-number), text=f'{text} (entry {number})', source='sample', pid='2101', priority=priority)

    def log(self, scope, name, level, before, count):
        last = int(before[2:]) if before else self.ENTRIES if name != 'sample-sync.service' else 0
        rows = [self.entry(number) for number in range(last)]
        return [row for row in rows if level == 'all' or row['priority'] <= 4][-count:]

    def follow(self, scope, name, level, after):
        for number in itertools.count(int(after[2:])+1 if after else self.ENTRIES):
            time.sleep(3)
            row = dict(self.entry(number), time=time.time())
            yield [row] if name == 'dashboard.service' and (level == 'all' or row['priority'] <= 4) else []


class SampleFans:
    """Stands in for services.fans.Hwmon. The fans turn as fast as they are told, and speed up and slow down like real ones."""
    FANS = [('x53/1', 'pump', 'Pump', 2700, 90), ('nct6798/1', 'fan', 'Fan 1', 1450, 48), ('nct6798/2', 'fan', 'Fan 2', 1800, 55), ('nct6798/5', 'fan', 'Fan 5', 1300, 0)]

    def __init__(self):
        self.set = {}

    def read(self):
        now, fans = time.time(), []
        for key, kind, name, most, usual in self.FANS:
            duty = self.set.get(key, usual and round(usual+4*math.sin(now/25+most)) if kind == 'fan' else usual)
            fans.append(dict(id=key, chip=key.split('/')[0], kind=kind, name=name, rpm=round(most*duty/100+(8*math.sin(now) if duty else 0)), duty=duty,
                             mode='fixed' if key in self.set else 'automatic' if kind == 'fan' else 'own' if duty < 100 else 'full', settable=True))
        return fans, {'CPU': 40, 'Coolant': round(27+2*math.sin(now/60))}

    def state(self, key):
        return [None, None]

    def hold(self, key, duty):
        self.set[key] = duty

    def release(self, key, state):
        self.set.pop(key, None)


class OfflineChat(Chat):
    def start(self, key, prompt):
        raise ValueError('Local preview only. Chat is available on the live server.')


class Extras:
    """What only the preview serves: saving the glass, from the Appearance card's menu."""
    def __init__(self):
        self.routes = {'POST /api/glass': self.glass}

    def glass(self, values):
        save_glass(values)
        return {}


class PreviewApp(App):
    def __init__(self, state, extra=()):
        # The Files card shows a small folder of samples. The switches are off here too.
        home = state/'home'
        if not home.exists():
            for name, text in SAMPLES.items():
                (home/name).parent.mkdir(parents=True, exist_ok=True)
                (home/name).write_text(text)
        super().__init__(state, state/'launch', Sample(), OfflineChat, [Extras(), *extra],
                         files=dict(root=home, changes=home/'Files', trash=state/'trash'), units=SampleUnits(), fans=SampleFans())

    def page(self):
        # The page uses this mark to say that chat is offline and to offer saving the glass from the Appearance card's menu.
        return super().page().replace(b'<html lang="en">', b'<html lang="en" data-preview>')


def password(app):
    """Give the preview a password of its own, which lasts until the next start, and show codes for it when Return is pressed."""
    chosen = '-'.join(secrets.token_hex(2) for _ in range(4))
    kept, secret, _ = app.auth.login.draft(chosen)
    app.auth.login.create(kept)
    print(f'To try signing in by password, sign out in the Access card.\n  Password: {chosen}\n'
          f'  Code: press Return here for one, or add this key to an authenticator app: {base64.b32encode(secret).decode()}', flush=True)
    def codes():
        for _ in sys.stdin:
            # The next code, if the one for now has been used.
            step = int(time.time()//STEP)
            print(six(secret, step+(app.auth.login.read().get('used') == step)), flush=True)
    threading.Thread(target=codes, daemon=True).start()


class Server(Connections, HTTPServer):
    ways = ('token', 'password')

    def __init__(self, port, app):
        super().__init__(('127.0.0.1', port), Handler)
        self.app = app

    def get_request(self):
        sock, addr = super().get_request()
        # A reply's headers and body are separate writes. On a kept connection the second would wait to be sent.
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        return sock, addr


if __name__ == '__main__':
    options = argparse.ArgumentParser(description='Run the dashboard with sample data.')
    options.add_argument('--port', type=int, default=PORT)
    options.add_argument('--no-open', action='store_true', help="don't open a browser")
    options = options.parse_args()
    # Git ignores state/. Each port has its own, so that two previews don't share a layout.
    app = PreviewApp(BASE/'state'/f'preview-{options.port}')
    with Server(options.port, app) as server:
        app.start()
        # The link signs one browser in, and works once. Starting the preview again ends its session.
        # By name, since passkeys don't work at an address without one.
        url = f'http://localhost:{options.port}/signin.html#{app.auth.launch()[1]}'
        print(f'Preview with sample data. Sign in with {url}', flush=True)
        password(app)
        print('Press Ctrl-C to stop.', flush=True)
        if not options.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
