import http.client
import io
import json
import logging
import os
import re
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
import launch
import preview
import server
from services.auth import Auth
from services.chat import Chat
from services.events import Events
from services.monitor import Linux, Monitor, top_processes
from services.settings import Settings
from services.switches import Switches


class FakeCodex:
    def __init__(self, args, **kwargs):
        self.args = args
        self.stdin = io.StringIO()
        self.returncode = 0
        self.stdout = map(json.dumps, [
            {'type':'thread.started','thread_id':'00000000-0000-4000-8000-000000000001'},
            {'type':'item.completed','item':{'type':'command_execution','text':'private command output'}},
            {'type':'item.completed','item':{'type':'agent_message','text':'test reply'}}])
    def __enter__(self):
        return self
    def __exit__(self, *args):
        pass


class DashboardTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.chat = Chat(self.folder, Events())

    def wait(self):
        deadline = time.monotonic() + 3
        while self.chat.view('')['active'] and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertIsNone(self.chat.view('')['active'])

    @patch('services.chat.subprocess.Popen', side_effect=FakeCodex)
    def test_chat(self, popen):
        prompt = '--option ; echo hi'
        key = self.chat.start('',prompt)
        self.wait()
        args = popen.call_args.args[0]
        self.assertNotIn(prompt, args)
        self.assertIn('read-only', args)
        self.assertEqual(args[-1], '-')
        reloaded = Chat(self.folder, Events())
        self.assertEqual(reloaded.view(key)['messages'], [
            {'role':'user','text':prompt}, {'role':'assistant','text':'test reply'}])
        self.chat = reloaded
        self.chat.start(key,'follow-up')
        self.wait()
        args = popen.call_args.args[0]
        self.assertIn('resume', args)
        self.assertIn('read-only', args)
        self.assertNotIn('--no-subagents', args)
        self.assertEqual(len(self.chat.view(key)['messages']),4)

    def serve(self, *extra):
        """A preview server on a free port, with its workers off, and a session on it. Returns its app."""
        app = preview.PreviewApp(self.folder/'state', extra)
        site = preview.Server(0, app)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        self.port = site.server_port
        self.session = 'Bearer '+app.auth.sign_in(app.auth.launch()[1])
        return app

    def connect(self):
        link = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        self.addCleanup(link.close)
        return link

    def ask(self, link, path, data=None, **headers):
        """GET a path, or POST data to it as the page does. Returns the status and the body."""
        headers = {'Authorization': self.session, **headers}
        if data is None:
            link.request('GET', path, headers=headers)
        else:
            link.request('POST', path, data if isinstance(data, bytes) else json.dumps(data),
                         {'Origin':f'http://127.0.0.1:{self.port}', 'X-Dashboard':'1', 'Content-Type':'application/json', **headers})
        answer = link.getresponse()
        return answer.status, answer.read()

    def listen(self, topics):
        link = self.connect()
        link.request('GET', '/api/events/'+topics, headers={'Authorization': self.session})
        answer = link.getresponse()
        self.assertEqual(answer.getheader('Content-Type'), 'text/event-stream')
        def following():
            while True:
                line = answer.readline()
                if line.startswith(b'data: '):
                    return json.loads(line[6:])
        return link, answer, following

    def test_preview(self):
        app = self.serve()
        link = self.connect()
        app.monitor.sample()
        data = json.loads(self.ask(link, '/api/status')[1])
        self.assertEqual(data['name'], 'Preview')
        self.assertEqual(len(data['history']), 60)
        self.assertEqual(data['cpu'], data['history'][-1][0])
        self.assertGreaterEqual(data['now'], data['sample'])
        self.assertEqual(len(json.loads(self.ask(link, '/api/history')[1])['rows']), 1200)
        self.assertIn(b'<html lang="en" data-preview>', self.ask(link, '/')[1])
        status, body = self.ask(link, '/api/send', {'id':'', 'prompt':'hello'})
        self.assertEqual(status, 400)
        self.assertIn(b'Local preview only', body)

    def test_save_glass(self):
        self.serve()
        link, target = self.connect(), self.folder/'glass.css'
        values = {f'{layer}-{kind}': 50 for layer in preview.LAYERS for kind in ('frost', 'tint')}
        with patch.object(preview, 'GLASS', target):
            self.assertEqual(self.ask(link, '/api/glass', values, Origin='http://example.com')[0], 403)
            for bad in ([], {}, {**values, 'card-frost':101}, {**values, 'card-frost':'1;}'}, {**values, 'extra':1}):
                self.assertEqual(self.ask(link, '/api/glass', bad)[0], 400)
            self.assertFalse(target.exists())
            self.assertEqual(self.ask(link, '/api/glass', {**values, 'tile-frost':85})[0], 200)
        self.assertIn('--tile-frost:0.85;', target.read_text())

    def test_keep_alive(self):
        """One connection serves many requests, and is closed when a request's body was not read."""
        self.serve()
        link = self.connect()
        self.assertEqual(self.ask(link, '/shell/ui.js')[0], 200)
        sock = link.sock
        self.assertEqual(self.ask(link, '/missing')[0], 404)
        self.assertEqual(self.ask(link, '/api/settings', {'hours':'24'})[0], 200)
        self.assertEqual(self.ask(link, '/api/missing', {})[0], 404)
        self.assertEqual(self.ask(link, '/api/settings', b'not json')[0], 400)
        self.assertIs(link.sock, sock)
        # A body that holds a request of its own, sent by another site, must not be answered.
        inner = f'GET /api/settings HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nAuthorization: {self.session}\r\n\r\n'
        for headers in ('Origin: http://example.com\r\n', 'Transfer-Encoding: chunked\r\n'):
            for method in ('GET', 'POST', 'PUT'):
                with socket.create_connection(('127.0.0.1', self.port), timeout=5) as raw:
                    raw.sendall(f'{method} /api/settings HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nAuthorization: {self.session}\r\n{headers}'
                                f'Content-Length: {len(inner)}\r\n\r\n{inner}'.encode())
                    received = b''
                    try:
                        while piece := raw.recv(8192):
                            received += piece
                    except ConnectionResetError:
                        pass
                self.assertEqual(received.count(b'HTTP/1.1 '), 1, (method, headers))
                self.assertNotIn(b' 200 ', received)
        self.assertEqual(self.ask(self.connect(), '/api/settings', b'x'*65537)[0], 413)

    def test_sign_in_required(self):
        """Without the session, nothing under /api/ answers. The page's own files do, since they hold nothing private."""
        app = self.serve()
        link = self.connect()
        paths, posts = ['/api/chat/', '/api/events/status', '/api/missing', '/api/session'], ['/api/missing']
        for service in app.services:
            for route in service.routes:
                method, path = route.split(' ')
                if '(' not in path:
                    (paths if method == 'GET' else posts).append(path)
        self.assertGreater(len(paths)+len(posts), 10)
        secret = self.session.split(' ')[1]
        for header in ('', 'Bearer ', 'Bearer undefined', 'Bearer '+'x'*43, secret, 'Basic '+secret, self.session+'x', 'Bearer \xff'):
            for path in paths:
                self.assertEqual(self.ask(link, path, Authorization=header)[0], 403, (path, header))
        self.assertEqual(self.ask(link, '/api/status', Authorization='', Cookie=f'dashboard-{self.port}={secret}; session={secret}')[0], 403)
        for path in posts:
            self.assertEqual(self.ask(self.connect(), path, {'hours':'24'}, Authorization='')[0], 403, path)
        self.assertEqual(json.loads(self.ask(link, '/api/settings')[1])['revision'], 0)
        for path in ('/', '/signin.html', '/shell/main.js'):
            self.assertEqual(self.ask(link, path, Authorization='')[0], 200, path)
        class Stray:
            routes = {'GET /files': None}
        with self.assertRaises(ValueError):
            preview.PreviewApp(self.folder/'stray', [Stray()])

    def test_sign_in(self):
        app = self.serve()
        link = self.connect()
        key, token = app.auth.launch()
        def trade(token, **headers):
            link.request('POST', '/api/session', json.dumps({'token':token}), {'Origin':f'http://127.0.0.1:{self.port}',
                         'X-Dashboard':'1', 'Content-Type':'application/json', **headers})
            answer = link.getresponse()
            self.assertIsNone(answer.getheader('Set-Cookie'))
            return answer.status, json.loads(answer.read()).get('session')
        def works(session):
            return self.ask(link, '/api/status', Authorization=f'Bearer {session}')[0] == 200
        self.assertEqual(self.ask(link, '/api/status')[0], 403)  # The new launch ended the session from before.
        for bad in ('', 'x'*43, None, 7, '\ud800'):
            self.assertEqual(trade(bad), (403, None))
        self.assertEqual(trade(token, Origin='http://example.com'), (403, None))
        status, session = trade(token)
        self.assertEqual(status, 200)
        self.assertTrue(works(session))
        self.assertEqual(trade(token), (403, None))  # It works once.
        self.assertTrue(works(session))
        # The file is private, and holds no secret that could be used.
        file = app.auth.file
        self.assertEqual(file.stat().st_mode & 0o777, 0o600)
        for secret in (token, session):
            self.assertNotIn(secret, file.read_text())
        self.assertTrue(Auth(file).signed_in(f'Bearer {session}'))  # A restart of the server keeps the session.
        # The end of an earlier launch, noticed late, leaves this one alone. Its own end stops the session.
        app.auth.finish('earlier')
        self.assertTrue(works(session))
        app.auth.finish(key)
        self.assertFalse(works(session))
        self.assertEqual(trade(token), (403, None))
        file.write_text('broken')
        self.assertFalse(works(session))

    def test_launch(self):
        """launch.py's launch lasts as long as its connection, and streams stop with it."""
        app = self.serve()
        ours, theirs = os.pipe()
        lines = io.StringIO()
        source = open(ours)
        self.addCleanup(source.close)
        thread = threading.Thread(target=launch.hold, args=(app.auth, source, lines))
        thread.start()
        deadline = time.monotonic()+3
        while '\n' not in lines.getvalue() and time.monotonic() < deadline:
            time.sleep(.01)
        word, token = lines.getvalue().split()
        self.assertEqual(word, 'dashboard-ready')
        self.assertRegex(token, '^[A-Za-z0-9_-]{43}$')
        self.session = 'Bearer '+app.auth.sign_in(token)
        app.events.publish('status', {'n':1})
        _, answer, following = self.listen('status')
        self.assertEqual(following()['data'], {'n':1})
        os.close(theirs)
        thread.join(3)
        app.events.publish('status', {'n':2})
        self.assertNotIn(b'"n"', answer.read())
        self.assertEqual(self.ask(self.connect(), '/api/status')[0], 403)

    def test_switches(self):
        """A guarded route refuses until its switch is turned on in the file, and only true turns it on."""
        ran = []
        class Risky:
            routes = {}
        risky = Risky()
        folder = self.folder/'state/config'
        switches = Switches(folder)
        risky.routes = {'POST /api/risky': switches.guard('terminal', lambda data: ran.append(1) or {})}
        self.serve(risky)
        link, file = self.connect(), folder/'switches.json'
        self.assertEqual(set(json.loads(self.ask(link, '/api/switches')[1]).values()), {False})
        for text in (file.read_text(), '{"terminal":"true"}', '{"terminal":1}', '{"file-writes":true}', '[]', 'broken', ''):
            file.write_text(text)
            self.assertEqual(self.ask(link, '/api/risky', {})[0], 403, text)
        file.unlink()
        self.assertEqual(self.ask(link, '/api/risky', {})[0], 403)
        self.assertEqual(ran, [])
        file.write_text('{"terminal":true}')
        self.assertEqual(self.ask(link, '/api/risky', {})[0], 200)
        self.assertEqual(self.ask(self.connect(), '/api/risky', {}, Authorization='')[0], 403)
        self.assertEqual(ran, [1])
        with self.assertRaises(ValueError):
            switches.guard('missing', print)

    def test_failure(self):
        """An error in a service is answered and logged, and its message is not sent."""
        app = self.serve()
        link = self.connect()
        with self.assertLogs(level=logging.ERROR):
            with patch.object(app.events, 'publish', side_effect=OSError('private path')):
                status, body = self.ask(link, '/api/settings', {'hours':'24'})
        self.assertEqual(status, 500)
        self.assertNotIn(b'private', body)

    def test_events(self):
        app = self.serve()
        events = app.events
        events.publish('status', {'n':1})
        events.publish('other', {})
        link, answer, following = self.listen('processes,status')
        first = following()
        self.assertEqual((first['topic'], first['data']), ('status', {'n':1}))
        self.assertLess(abs(first['now']-time.time()), 5)
        self.assertTrue(events.watched('processes'))
        self.assertFalse(events.watched('other'))
        events.publish('processes', None)
        self.assertEqual(following()['topic'], 'processes')
        # Once the page goes away, the next write finds out and the topic has no watcher.
        answer.close()
        link.close()
        deadline = time.monotonic()+3
        while events.watched('processes') and time.monotonic() < deadline:
            events.publish('status', {})
            time.sleep(.02)
        self.assertFalse(events.watched('processes'))

    def test_heartbeat(self):
        with patch('services.events.HEARTBEAT', .01):
            stream = Events().stream('status')
            self.assertEqual(next(stream), ':\n\n')
            stream.close()

    def test_settings(self):
        self.serve()
        link = self.connect()
        _, _, following = self.listen('settings')
        self.assertEqual(following()['data'], {'revision':0, 'values':{}})
        tiles = [{'app':'chat', 'w':12, 'h':3}]
        self.assertEqual(self.ask(link, '/api/settings', {'tiles':tiles, 'theme':'dark'})[0], 200)
        self.assertEqual(following()['data'], {'revision':1, 'values':{'tiles':tiles, 'theme':'dark'}})
        self.ask(link, '/api/settings', {'theme':None})
        for bad in ({'other':'x'}, {'tiles':'x'}, {'glass':{'card-frost':101}}, {'glassAt':[1]}, {'glassOpen':1}, {'theme':1}, {'theme':'light', 'hours':[]}):
            self.assertEqual(self.ask(link, '/api/settings', bad)[0], 400, bad)
        kept = {'revision':2, 'values':{'tiles':tiles}}
        self.assertEqual(json.loads(self.ask(link, '/api/settings')[1]), kept)
        self.assertEqual(Settings(self.folder/'state/config', Events()).view(), kept)
        # The settings file must not be taken for a chat.
        self.assertEqual(Chat(self.folder/'state', Events()).chats, {})

    def test_processes_on_demand(self):
        """Processes are read only while a page is watching, and an old ranking is not kept."""
        events = Events()
        source = preview.Sample()
        monitor = Monitor(events, source)
        with patch.object(source, 'processes', return_value={}) as read, patch('services.monitor.PROCESS_PERIOD', .02):
            threading.Thread(target=monitor.rank, daemon=True).start()
            time.sleep(.1)
            read.assert_not_called()
            stream = events.stream('processes')
            self.assertIn('"topic":"processes"', next(stream))
            stream.close()
            time.sleep(.1)
            self.assertNotIn('processes', events.latest)
            count = read.call_count
            time.sleep(.1)
            self.assertEqual(read.call_count, count)

    def test_slow_download(self):
        """A steady but slow reader gets the whole file, even when it takes longer than the timeout."""
        body = b'x'*1_000_000
        ours, theirs = socket.socketpair()
        self.addCleanup(ours.close)
        self.addCleanup(theirs.close)
        ours.settimeout(.4)
        theirs.settimeout(5)
        request = object.__new__(server.Handler)
        request.request_version, request.requestline = 'HTTP/1.0', ''
        request.wfile = server.socketserver._SocketWriter(ours)
        failed = []
        def send():
            try:
                request.reply(body, mime='image/jpeg')
            except OSError as exc:
                failed.append(exc)
            ours.shutdown(socket.SHUT_WR)
        thread = threading.Thread(target=send)
        thread.start()
        received = b''
        while piece := theirs.recv(8192):
            received += piece
            time.sleep(.01)
        thread.join()
        self.assertEqual(failed, [])
        self.assertEqual(received.split(b'\r\n\r\n', 1)[1], body)

    def test_assets(self):
        for path in ('/', '/shell/main.js', '/apps/chat/index.js', '/bubble-glass.css', '/inter.woff2'):
            self.assertIsNotNone(server.asset(path), path)
        for path in ('/../server.py', '/shell/../../server.py', '/%2e%2e/server.py', '/.gitignore', '/shell',
                     '/shell/', '//shell/main.js', '/shell/main.js?v=1', '/shell/missing.js', '/glass.tmp', ''):
            self.assertIsNone(server.asset(path), path)
        with patch.object(server, 'STATIC', self.folder):
            (self.folder/'notes.txt').write_text('private')
            (self.folder/'page.html').write_text('public')
            self.assertIsNone(server.asset('/notes.txt'))
            self.assertEqual(server.asset('/page.html'), (self.folder/'page.html', 'text/html; charset=utf-8'))

    def test_burst(self):
        """Requests that arrive together are all answered, as when a page loads its scripts."""
        self.serve()
        replies = []
        def fetch():
            try:
                with socket.create_connection(('127.0.0.1', self.port), timeout=5) as sock:
                    sock.sendall(f'GET /shell/ui.js HTTP/1.0\r\nHost: 127.0.0.1:{self.port}\r\nAuthorization: {self.session}\r\n\r\n'.encode())
                    replies.append(sock.recv(12))
            except OSError as exc:
                replies.append(exc)
        threads = [threading.Thread(target=fetch) for _ in range(40)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(replies, [b'HTTP/1.1 200']*40)

    def test_imports(self):
        """Every module a script imports is one the server will serve."""
        scripts = sorted(server.STATIC.rglob('*.js'))
        self.assertGreater(len(scripts), 10)
        for script in scripts:
            for path in re.findall(r"""^import .*?['"](.+?)['"]$""", script.read_text(encoding='utf-8'), re.M):
                self.assertIsNotNone(server.asset(path), f'{script.name} imports {path}')

    def test_top_processes(self):
        def write(pid, name, ticks, pages):
            (self.folder/pid).mkdir(exist_ok=True)
            fields = ['S'] + ['0']*10 + [str(ticks), '0'] + ['0']*6 + ['55', '0', str(pages)]
            (self.folder/pid/'stat').write_text(f'{pid} ({name}) ' + ' '.join(fields))
        def load(total, busy):
            (self.folder/'stat').write_text(f'cpu {total} 0 0 0 0 0 0 0\n')
            write('10', 'odd) (name', busy, 1)
            write('20', 'large', 5, 900)
        load(1000, 100)
        with patch('services.monitor.time.sleep', side_effect=lambda _: load(1200, 150)):
            top = top_processes(self.folder)
        self.assertEqual([p['name'] for p in top['cpu']], ['odd) (name', 'large'])
        self.assertEqual(top['cpu'][0]['cpu'], 25)
        self.assertEqual(top['memory'][0]['pid'], 20)
        self.assertEqual(set(top['cpu'][0]), {'pid', 'name', 'cpu', 'memory'})

    def test_unknown_thread(self):
        with self.assertRaises(ValueError):
            self.chat.start('../other','hello')

    def test_origin(self):
        request = object.__new__(server.Handler)
        request.headers = {'Host':'127.0.0.1:8765','Origin':'http://127.0.0.1:8765'}
        self.assertTrue(request.valid())
        request.headers['Origin'] = 'https://example.org'
        self.assertFalse(request.valid())
        for host in ('example.org:8765', '127.0.0.1.example.org:8765', '127x0.0.1:8765', '127.0.0.1', '127.0.0.1:8765@example.org', '', None):
            request.headers = {'Host':host}
            self.assertFalse(request.valid(), host)
        # Another port on the same machine is another site.
        request.headers = {'Host':'127.0.0.1:8765','Origin':'http://127.0.0.1:9999'}
        self.assertFalse(request.valid())
        request.headers = {'Host':'localhost:8765','Sec-Fetch-Site':'cross-site'}
        self.assertFalse(request.valid())

    @unittest.skipUnless(Path('/proc/stat').exists(), 'Linux procfs required')
    @patch('services.monitor.gpu_stats', return_value=None)
    def test_monitor_without_gpu(self, _):
        monitor = Monitor(Events(), Linux())
        monitor.sample()
        self.assertIsNone(monitor.latest['gpu'])
        self.assertEqual(len(monitor.hour[0]), 6)
        self.assertGreater(monitor.latest['ram'][1], 0)
        self.assertGreater(monitor.latest['disk'][1], 0)
        self.assertTrue(0 <= monitor.latest['cpu'] <= 100)


if __name__ == '__main__':
    unittest.main()
