import io
import json
import re
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch
import server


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
        self.chat = server.Chat(self.folder)

    def wait(self):
        deadline = time.monotonic() + 3
        while self.chat.view('')['active'] and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertIsNone(self.chat.view('')['active'])

    @patch('server.subprocess.Popen', side_effect=FakeCodex)
    def test_chat(self, popen):
        prompt = '--option ; echo hi'
        key = self.chat.start('',prompt)
        self.wait()
        args = popen.call_args.args[0]
        self.assertNotIn(prompt, args)
        self.assertIn('read-only', args)
        self.assertEqual(args[-1], '-')
        reloaded = server.Chat(self.folder)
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

    def test_preview(self):
        from preview import Preview, sample
        data = sample(1700000000)
        self.assertEqual(data['name'], 'Preview')
        self.assertEqual(len(data['history']), 60)
        self.assertEqual(data['cpu'], data['history'][-1][0])
        request = object.__new__(Preview)
        request.headers = {'Host': '127.0.0.1:8766'}
        self.assertTrue(request.valid())
        request.path = '/api/send'
        with patch.object(request, 'reply') as reply:
            request.do_POST()
            self.assertEqual(reply.call_args.args[1], 403)

    def test_save_glass(self):
        import preview
        target = self.folder/'glass.css'
        values = {f'{layer}-{kind}': 50 for layer in preview.LAYERS for kind in ('frost', 'tint')}
        request = object.__new__(preview.Preview)
        request.path = '/api/glass'
        def post(data, **headers):
            body = json.dumps(data).encode()
            request.rfile = io.BytesIO(body)
            request.headers = {'Host':'127.0.0.1:8766', 'Origin':'http://127.0.0.1:8766', 'X-Dashboard':'1',
                               'Content-Type':'application/json', 'Content-Length':str(len(body)), **headers}
            with patch.object(request, 'reply') as reply:
                request.do_POST()
            return (reply.call_args.args + (200,))[1]
        with patch.object(preview, 'GLASS', target):
            self.assertEqual(post(values, Origin='http://example.com'), 403)
            for bad in ([], {}, {**values, 'card-frost':101}, {**values, 'card-frost':'1;}'}, {**values, 'extra':1}):
                self.assertEqual(post(bad), 400)
            self.assertFalse(target.exists())
            self.assertEqual(post({**values, 'tile-frost':85}), 200)
        self.assertIn('--tile-frost:0.85;', target.read_text())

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
        import preview
        with preview.Server(('127.0.0.1', 0), preview.Preview) as app:
            port = app.server_address[1]
            threading.Thread(target=app.serve_forever, daemon=True).start()
            replies = []
            def fetch():
                try:
                    with socket.create_connection(('127.0.0.1', port), timeout=5) as sock:
                        sock.sendall(f'GET /shell/ui.js HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\r\n'.encode())
                        replies.append(sock.recv(12))
                except OSError as exc:
                    replies.append(exc)
            with patch.object(preview, 'HOSTS', {f'127.0.0.1:{port}'}):
                threads = [threading.Thread(target=fetch) for _ in range(40)]
                for thread in threads:
                    thread.start()
                for thread in threads:
                    thread.join()
            app.shutdown()
        self.assertEqual(replies, [b'HTTP/1.0 200']*40)

    def test_imports(self):
        """Every module a script imports is one the server will serve."""
        scripts = sorted(server.STATIC.rglob('*.js'))
        self.assertGreater(len(scripts), 10)
        for script in scripts:
            for path in re.findall(r"""^import .*?['"](.+?)['"]$""", script.read_text(encoding='utf-8'), re.M):
                self.assertIsNotNone(server.asset(path), f'{script.name} imports {path}')

    def test_preview_page(self):
        import preview
        request = object.__new__(preview.Preview)
        request.headers = {'Host': '127.0.0.1:8766'}
        request.path = '/'
        with patch.object(request, 'reply') as reply:
            request.do_GET()
        self.assertIn(b'<html lang="en" data-preview>', reply.call_args.args[0])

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
        with patch('server.time.sleep', side_effect=lambda _: load(1200, 150)):
            top = server.top_processes(self.folder)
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
        request.headers = {'Host':'example.org:8765'}
        self.assertFalse(request.valid())
        request.headers = {'Host':'localhost:8765','Sec-Fetch-Site':'cross-site'}
        self.assertFalse(request.valid())

    @unittest.skipUnless(Path('/proc/stat').exists(), 'Linux procfs required')
    @patch('server.gpu_stats', return_value=None)
    def test_monitor_without_gpu(self, _):
        monitor = server.Monitor()
        monitor.sample()
        self.assertIsNone(monitor.latest['gpu'])
        self.assertEqual(len(monitor.hour[0]), 6)
        self.assertGreater(monitor.latest['ram'][1], 0)
        self.assertGreater(monitor.latest['disk'][1], 0)
        self.assertTrue(0 <= monitor.latest['cpu'] <= 100)


if __name__ == '__main__':
    unittest.main()
