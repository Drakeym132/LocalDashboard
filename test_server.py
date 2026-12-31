import hmac
import http.client
import base64
import hashlib
import io
import json
import logging
import os
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import tracemalloc
import unittest
import urllib.parse
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import launch
import login
import preview
import server
from services.auth import Auth
from services.chat import Chat
from services.events import Events
from services.monitor import Linux, Monitor, top_processes
from services.files import Files
from services.login import ASKED, FREE, LASTS, STEP, UNKNOWN, WRONG, Login, device, six
from services.settings import Settings
from services.switches import SwitchedOff, Switches
from services import fans, monitor, passkeys, terminal, units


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


class Passkey:
    """A passkey and the browser that uses it, for one site."""
    def __init__(self, site):
        self.site, self.id = site, passkeys.pack(os.urandom(20))
        self.folder = tempfile.TemporaryDirectory()
        self.run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'key')
        self.point = self.run('ec', '-in', 'key', '-pubout', '-outform', 'DER')[-64:]

    def run(self, *args, data=None):
        return subprocess.run(['openssl', *args], cwd=self.folder.name, input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True).stdout

    def answer(self, kind, challenge, origin, site, flags, count, more=b''):
        client = json.dumps(dict(type=kind, challenge=challenge, origin=origin or self.site, crossOrigin=False)).encode()
        name = site or urllib.parse.urlsplit(self.site).hostname
        data = hashlib.sha256(name.encode()).digest()+bytes([flags])+count.to_bytes(4, 'big')+more
        return dict(id=self.id, client=passkeys.pack(client), data=passkeys.pack(data)), data+hashlib.sha256(client).digest()

    def make(self, challenge, origin='', site='', flags=0x45, kind='webauthn.create'):
        name = passkeys.unpack(self.id)
        more = bytes(16)+len(name).to_bytes(2, 'big')+name+passkeys.COSE[0]+self.point[:32]+passkeys.COSE[1]+self.point[32:]
        return self.answer(kind, challenge, origin, site, flags, 0, more)[0]

    def use(self, challenge, origin='', site='', flags=5, count=0, kind='webauthn.get'):
        found, signed = self.answer(kind, challenge, origin, site, flags, count)
        return dict(found, signature=passkeys.pack(self.run('dgst', '-sha256', '-sign', 'key', data=signed)))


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
        self.enter(app)
        return app

    def enter(self, app):
        """Start a launch and sign in with it. This thread then counts as answering for that session."""
        self.session = 'Bearer '+app.auth.sign_in(app.auth.launch()[1])['session']
        self.assertTrue(app.auth.signed_in(self.session))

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
        self.assertIn(b'<html lang="en" data-login data-preview>', self.ask(link, '/')[1])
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
        # What proves the server to the page is not let in, and differs for every question.
        proof = json.loads(file.read_text())['proof']
        self.assertFalse(works(proof))
        self.assertTrue(app.auth.signed_in(f'Bearer {session}'))
        self.assertEqual(app.auth.prove('a'), hmac.new(proof.encode(), b'a', 'sha256').hexdigest())
        self.assertNotEqual(app.auth.prove('a'), app.auth.prove('b'))
        self.assertTrue(Auth(file).signed_in(f'Bearer {session}'))  # A restart of the server keeps the session.
        # The end of an earlier launch, noticed late, leaves this one alone. Its own end stops the session.
        app.auth.finish('earlier')
        self.assertTrue(works(session))
        app.auth.finish(key)
        self.assertFalse(works(session))
        self.assertEqual(trade(token), (403, None))
        file.write_text('broken')
        self.assertFalse(works(session))

    def test_proof(self):
        """Only the server that signed a page in can answer its question, and it answers nobody else."""
        app = self.serve()
        link = self.connect()
        secret = json.loads(app.auth.file.read_text())['proof']
        question = 'proof/'+'q'*36
        status, body = self.ask(link, '/api/'+question)
        self.assertEqual((status, json.loads(body)), (200, {'proof':hmac.new(secret.encode(), question.encode(), 'sha256').hexdigest()}))
        self.assertNotIn(secret.encode(), body)
        self.assertNotEqual(self.ask(link, '/api/proof/'+'r'*36)[1], body)
        self.assertEqual(self.ask(link, '/api/'+question, Authorization='Bearer wrong')[0], 403)
        # What it answers here can't be used to pose as the terminal's stream.
        for path in ('/api/proof/', '/api/proof/short', '/api/proof/terminal/1/0/'+'n'*36, '/api/proof/'+'q'*65):
            self.assertEqual(self.ask(link, path)[0], 404, path)
        # Signing in again changes the secret.
        self.enter(app)
        self.assertNotEqual(self.ask(link, '/api/'+question)[1], body)

    PASSWORD = 'a long enough password'

    def password(self, app, **changes):
        """Give an app a password without going through login.py. Returns what an authenticator app does: a function that gives codes."""
        kept, secret, self.recovery = app.auth.login.draft(self.PASSWORD)
        app.auth.login.create(dict(kept, **changes))
        return lambda later=0: six(secret, int(time.time()//STEP)+later)

    def test_codes(self):
        """The examples in RFC 6238, cut to six digits."""
        for moment, code in ((59, '287082'), (1111111109, '081804'), (1234567890, '005924'), (20000000000, '353130')):
            self.assertEqual(six(b'12345678901234567890', moment//30), code)

    def test_login(self):
        app = self.serve()
        link, page = self.connect(), {'User-Agent':'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15'}
        def enter(password, code, **headers):
            status, body = self.ask(link, '/api/session', {'password':password, 'code':code}, Authorization='', **{**page, **headers})
            return status, json.loads(body)
        self.assertEqual(enter(self.PASSWORD, '000000')[0], 403)  # There is no password yet.
        code = self.password(app)
        app.auth.login.tries.clear()
        for password, digits in ((self.PASSWORD, 'x'), ('another password', code()), (None, code()), (self.PASSWORD, None)):
            self.assertEqual(enter(password, digits), (403, {'error':WRONG}))
        app.auth.login.tries.clear()
        self.assertEqual(enter(self.PASSWORD, code(), Origin='http://example.com')[0], 403)
        now = code()
        status, first = enter(self.PASSWORD, now[:3]+' '+now[3:])
        self.assertEqual((status, set(first)), (200, {'session', 'proof'}))
        self.assertEqual(enter(self.PASSWORD, now), (403, {'error':WRONG}))  # A code works once,
        self.assertEqual(enter(self.PASSWORD, code(-1))[0], 403)  # and rules out earlier ones.
        status, second = enter(self.PASSWORD, self.recovery[0].lower())
        self.assertEqual(status, 200)
        self.assertEqual(enter(self.PASSWORD, self.recovery[0])[0], 403)
        # Two devices are signed in at once, beside the launch, and each has its own proof.
        question, answers = '/api/proof/'+'q'*36, set()
        for one in (first, second):
            answers.add(self.ask(link, question, Authorization='Bearer '+one['session'])[1])
        answers.add(self.ask(link, question)[1])
        self.assertEqual(len(answers), 3)
        # The file is private, and nothing in it lets anyone in.
        kept = app.auth.login.file
        self.assertEqual(kept.stat().st_mode & 0o777, 0o600)
        for secret in (self.PASSWORD, first['session'], *self.recovery, *(text.replace('-', '') for text in self.recovery)):
            self.assertNotIn(secret, kept.read_text())
        # A new launch ends the last one and leaves the devices alone.
        app.auth.launch()
        self.assertEqual(self.ask(link, '/api/status')[0], 403)
        self.session = 'Bearer '+first['session']
        self.assertEqual(self.ask(link, '/api/status')[0], 200)
        self.assertTrue(Login(kept).device(next(iter(app.auth.login.devices()))))  # A restart keeps them.
        # They end after a month, or at once with a new password.
        with patch('services.login.time.time', return_value=time.time()+LASTS):
            self.assertFalse(app.auth.signed_in(self.session))
        self.assertTrue(app.auth.signed_in(self.session))
        self.password(app)
        self.assertFalse(app.auth.signed_in(self.session))
        self.assertEqual(app.auth.login.devices(), {})

    def test_login_key_locked(self):
        """The authenticator's key can't be read from the file, only worked out with the password."""
        app = self.serve()
        kept, secret, _ = app.auth.login.draft(self.PASSWORD)
        self.assertNotIn(secret.hex(), json.dumps(kept))
        self.assertNotEqual(kept['secret'], app.auth.login.draft(self.PASSWORD)[0]['secret'])
        with self.assertRaises(ValueError):
            app.auth.login.draft('x'*9)
        app.auth.login.draft('x'*10)

    def test_login_limited(self):
        """Wrong tries have to wait longer and longer. Even the right password must, and another address need not."""
        app = self.serve()
        code, clock = self.password(app), [1000.]
        store = app.auth.login
        with patch('services.login.time.monotonic', side_effect=lambda: clock[0]), patch('services.login.stretch', wraps=lambda password, salt: password.encode()) as stretch:
            kept, secret, _ = store.draft(self.PASSWORD)
            store.create(kept)
            right = lambda: six(secret, int(time.time()//STEP))
            def attempt(password, who='10.0.0.2'):
                try:
                    store.check(password, right(), who)
                    return 'in'
                except ValueError as exc:
                    return str(exc)
            for _ in range(FREE):
                self.assertEqual(attempt('wrong'), WRONG)
            count = stretch.call_count
            self.assertIn('Wait 31 seconds', attempt(self.PASSWORD))
            self.assertEqual(stretch.call_count, count)  # A refusal costs the server nothing.
            for wait in (30, 60, 120, 240, 480, 900, 900):
                clock[0] += wait-1
                self.assertIn('Wait', attempt('wrong'))
                clock[0] += 1.1
                self.assertEqual(attempt('wrong'), WRONG)
            self.assertEqual(attempt(self.PASSWORD, '10.0.0.3'), 'in')
            # Many at once are counted as well as one after another.
            told = []
            threads = [threading.Thread(target=lambda: told.append(attempt('wrong', '10.0.0.4'))) for _ in range(20)]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
            self.assertEqual(told.count(WRONG), FREE)

    def test_access(self):
        """Being signed in is not enough to turn a switch on. Turning one off and signing out take nothing more."""
        app = self.serve()
        link = self.connect()
        def view():
            return json.loads(self.ask(link, '/api/access')[1])
        def switch(name, on, **more):
            return self.ask(link, '/api/access/switch', dict(name=name, on=on, **more))[0]
        self.assertEqual((view()['login'], [one['name'] for one in view()['devices']]), (False, ['SSH launcher']))
        self.assertEqual(switch('fan-control', True, password='', code=''), 400)
        code = self.password(app)
        self.assertEqual(switch('fan-control', True), 400)
        self.assertEqual(switch('fan-control', True, password=self.PASSWORD, code='000'), 400)
        self.assertEqual(switch('fan-control', True, password='another password', code=code()), 400)
        self.assertEqual(set(app.switches.view().values()), {False})
        now = code()
        self.assertEqual(switch('fan-control', True, password=self.PASSWORD, code=now), 200)
        self.assertEqual(switch('terminal', True, password=self.PASSWORD, code=now), 400)
        self.assertEqual([name for name, on in app.switches.view().items() if on], ['fan-control'])
        self.assertEqual(switch('fan-control', False), 200)
        for name, on in (('missing', False), (None, False), ([], False), ('terminal', 1), ('terminal', 'true')):
            self.assertEqual(switch(name, on, password=self.PASSWORD, code=code(1)), 400)
        self.assertEqual(set(app.switches.view().values()), {False})
        # Sign a device in and out again.
        made = app.auth.login.sign_in(self.PASSWORD, self.recovery[0], 'x', 'Safari on iPhone')['session']
        self.assertEqual([(one['name'], one['here']) for one in view()['devices']], [('SSH launcher', True), ('Safari on iPhone', False)])
        self.assertNotIn(made, json.dumps(view()))
        name = view()['devices'][1]['id']
        self.assertEqual(self.ask(link, '/api/access/signout', {'id':name})[0], 200)
        self.assertEqual(self.ask(link, '/api/access/signout', {'id':name})[0], 400)
        self.assertEqual(self.ask(link, '/api/status', Authorization='Bearer '+made)[0], 403)
        self.assertEqual(self.ask(link, '/api/access/signout', {'id':'launch'})[0], 200)
        self.assertEqual(self.ask(link, '/api/access')[0], 403)

    def test_passkeys(self):
        app = self.serve()
        link, code = self.connect(), self.password(app)
        host, there = f'localhost:{self.port}', {'Origin':f'http://localhost:{self.port}', 'Host':f'localhost:{self.port}'}
        def post(path, data, **headers):
            status, body = self.ask(link, path, data, **{**there, **headers})
            return status, json.loads(body)
        def access(path, **data):
            return post('/api/access/'+path, data)
        key = Passkey('http://'+host)
        self.assertNotIn(b'data-passkeys', self.ask(link, '/signin.html')[1])
        # Making one takes the password and a code, and not at an address without a name.
        self.assertEqual(access('passkey/ask')[0], 400)
        self.assertEqual(self.ask(link, '/api/access/passkey/ask', {'password':self.PASSWORD, 'code':code()})[0], 400)
        self.assertEqual(access('passkey/add', passkey=key.make('x'*75))[0], 400)
        status, asked = access('passkey/ask', password=self.PASSWORD, code=code())
        self.assertEqual((status, asked['known'], len(asked['user'])), (200, [], 22))
        sign_in = post('/api/session', {'passkey':True}, Authorization='')[1]['challenge']
        for wrong in (key.make(sign_in), key.make(asked['challenge'], flags=0x41), key.make(asked['challenge'], origin='http://example.com'),
                      key.make(asked['challenge'], kind='webauthn.get'), dict(key.make(asked['challenge']), id='x'*43), {}, None, [], 'x', {'client':5}):
            self.assertEqual(access('passkey/add', passkey=wrong)[0], 400, wrong)
        self.assertEqual(access('passkey/add', passkey=key.make(asked['challenge']))[0], 200)
        self.assertEqual(access('passkey/add', passkey=Passkey('http://'+host).make(asked['challenge']))[0], 400)  # Each challenge works once.
        self.assertIn(b'data-passkeys', self.ask(link, '/signin.html')[1])
        shown = access('signout', id='x')[0], json.loads(self.ask(link, '/api/access', **there)[1])['passkeys']
        self.assertEqual((shown[0], [set(one) for one in shown[1]]), (400, [{'id', 'name', 'made', 'seen'}]))

        # Signing in.
        def ask():
            return post('/api/session', {'passkey':True}, Authorization='')[1]['challenge']
        def enter(found, **headers):
            return post('/api/session', {'passkey':found}, Authorization='', **headers)
        good = key.use(ask())
        for wrong in (key.use(ask(), flags=1), key.use(ask(), origin='http://example.com'), key.use(ask(), site='example.com'), key.use(ask(), kind='webauthn.create'),
                      key.use('x'*75), key.use(ask()[:-2]+'xx'), Passkey('http://'+host).use(ask()), dict(good, client=key.use(ask())['client']),
                      dict(good, signature=key.use(ask())['signature']), dict(good, signature=''), dict(good, id=[]), dict(good, data='!'), {}, None, False, [good], 'x'):
            self.assertEqual(enter(wrong), (403, {'error':UNKNOWN}), wrong)
        forged = Passkey('http://'+host)
        forged.id = key.id
        self.assertEqual(enter(forged.use(ask()))[0], 403)
        self.assertEqual(enter(good, Host=f'127.0.0.1:{self.port}', Origin=f'http://127.0.0.1:{self.port}')[0], 403)
        status, found = enter(good)
        self.assertEqual((status, set(found)), (200, {'session', 'proof'}))
        self.assertEqual(enter(good)[0], 403)  # What was signed works once.
        old = ask()
        with patch('services.login.time.time', return_value=time.time()+ASKED+1):
            self.assertEqual(enter(key.use(old))[0], 403)
        self.assertEqual(enter(key.use(old))[0], 200)
        # One that counts can't go back.
        self.assertEqual(enter(key.use(ask(), count=5))[0], 200)
        for count, status in ((5, 403), (4, 403), (0, 403), (6, 200)):
            self.assertEqual(enter(key.use(ask(), count=count))[0], status, count)

        # Turning on a switch takes a challenge for that switch, from that browser.
        def challenge(name):
            return access('challenge', name=name)[1]['challenge']
        count = iter(range(7, 99))
        def switch(name, challenge):
            return access('switch', name=name, on=True, passkey=key.use(challenge, count=next(count)))[0]
        self.assertEqual(access('challenge', name='missing')[0], 400)
        self.assertEqual(switch('terminal', ask()), 400)
        self.assertEqual(switch('terminal', challenge('fan-control')), 400)
        mine, other = challenge('terminal'), 'Bearer '+found['session']
        self.assertEqual(post('/api/access/switch', {'name':'terminal', 'on':True, 'passkey':key.use(mine, count=next(count))}, Authorization=other)[0], 400)
        self.assertEqual(enter(key.use(mine, count=next(count)))[0], 403)
        self.assertEqual(set(app.switches.view().values()), {False})
        self.assertEqual(switch('fan-control', challenge('fan-control')), 200)
        self.assertEqual([name for name, on in app.switches.view().items() if on], ['fan-control'])

        # Without a session none of this answers.
        for path in ('challenge', 'passkey/ask', 'passkey/add', 'passkey/remove'):
            self.assertEqual(self.ask(self.connect(), '/api/access/'+path, {}, Authorization='')[0], 403)
        # Removed, it no longer signs in. A new password removes them all.
        name = shown[1][0]['id']
        self.assertEqual(access('passkey/remove', id=name)[0], 200)
        self.assertEqual(access('passkey/remove', id=name)[0], 400)
        self.assertEqual(enter(key.use(ask(), count=99))[0], 403)
        app.auth.login.add_passkey(key.make(app.auth.login.challenge('x')), 'x', 'http://'+host, 'Test')
        self.assertEqual(enter(key.use(ask()))[0], 200)
        self.password(app)
        self.assertEqual(enter(key.use(ask()))[0], 403)

    def test_passkeys_after_update(self):
        """A password from before there were passkeys can have them too."""
        app = self.serve()
        self.password(app)
        store = app.auth.login
        kept = store.read()
        del kept['passkeys']
        store.create(kept)
        self.assertEqual(store.passkeys(), {})
        key = Passkey('https://signal.local:8443')
        with self.assertRaises(ValueError):
            store.passkey(key.use(store.challenge('x')), 'x', 'https://signal.local:8443')
        store.add_passkey(key.make(store.challenge('x')), 'x', 'https://signal.local:8443', 'Test')
        store.passkey(key.use(store.challenge('x')), 'x', 'https://signal.local:8443')
        for site in ('https://signal.local:9999', 'https://other.local:8443', 'http://signal.local:8443', ''):
            with self.assertRaises(ValueError, msg=site):
                store.passkey(key.use(store.challenge('x')), 'x', site)

    def test_no_passkeys_through_tunnel(self):
        app = self.serve()
        self.password(app)
        with patch.object(preview.Server, 'ways', server.Server.ways):
            for passkey in (True, {}):
                self.assertEqual(self.ask(self.connect(), '/api/session', {'passkey':passkey}, Authorization='')[0], 403)

    def test_device_names(self):
        for agent, name in (('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605 (KHTML, like Gecko) Version/19.0 Mobile Safari/604.1', 'Safari on iPhone'),
                            ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', 'Chrome on Linux'),
                            ('Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0', 'Edge on Windows'), ('curl/8', 'Unknown browser'), (None, 'Unknown browser')):
            self.assertEqual(device(agent), name)

    def network(self):
        """The dashboard as it is on the home network, but only for this machine. Returns its app and an encrypted connection to it."""
        app = preview.PreviewApp(self.folder/'state')
        login.certify(self.folder/'state/network')
        real = server.Network
        with patch.object(server, 'Network', lambda port, *rest: real(0, *rest, address='127.0.0.1')):
            site = server.network(self.folder/'state', app)
        threading.Thread(target=site.serve_forever, daemon=True).start()
        self.addCleanup(site.server_close)
        self.addCleanup(site.shutdown)
        self.port = site.server_address[1]
        trust = ssl.create_default_context(cafile=str(self.folder/'state/network/root.pem'))
        link = http.client.HTTPSConnection('localhost', self.port, timeout=5, context=trust)
        self.addCleanup(link.close)
        return app, link

    def test_network(self):
        """Encrypted, with a certificate that a device which trusts the root accepts, and open to a password alone."""
        self.assertIsNone(server.network(self.folder/'state', None))
        app, link = self.network()
        folder = self.folder/'state/network'
        self.assertEqual({file.name for file in folder.iterdir()}, {'key.pem', 'cert.pem', 'root.pem', 'network.json'})  # The root's key is gone.
        self.assertEqual((folder/'key.pem').stat().st_mode & 0o777, 0o600)
        self.session, here = '', {'Origin':f'https://localhost:{self.port}'}
        self.assertIn(b' data-login', self.ask(link, '/signin.html')[1])
        self.assertIn(b' data-login', self.ask(link, '/')[1])
        self.assertEqual(self.ask(link, '/api/status')[0], 403)
        # The launcher's token is only for the tunnel.
        self.assertEqual(self.ask(link, '/api/session', {'token':app.auth.launch()[1]}, **here)[0], 403)
        code = self.password(app)
        for origin in (f'http://localhost:{self.port}', 'https://localhost:1', 'https://example.com', ''):
            self.assertEqual(self.ask(link, '/api/session', {'password':self.PASSWORD, 'code':code()}, Origin=origin)[0], 403, origin)
        status, body = self.ask(link, '/api/session', {'password':self.PASSWORD, 'code':code()}, **here)
        self.assertEqual(status, 200)
        self.session = 'Bearer '+json.loads(body)['session']
        self.assertEqual(self.ask(link, '/api/access')[0], 200)
        # Signing out ends a stream that is open.
        app.events.publish('status', {'n':1})
        link.request('GET', '/api/events/status', headers={'Authorization':self.session})
        answer = link.getresponse()
        self.assertIn(b'"n"', answer.readline())
        app.auth.login.forget(next(iter(app.auth.login.devices().values()))['id'])
        app.events.publish('status', {'n':2})
        self.assertNotIn(b'"n"', answer.read())
        # Something that doesn't encrypt gets nothing, and doesn't stop the server.
        with socket.create_connection(('127.0.0.1', self.port), timeout=5) as raw:
            raw.sendall(f'GET / HTTP/1.1\r\nHost: localhost:{self.port}\r\n\r\n'.encode())
            try:
                self.assertNotIn(b'SignalLab', raw.recv(8192))
            except ConnectionError:
                pass
        with self.assertRaises(ssl.SSLError):
            http.client.HTTPSConnection('localhost', self.port, timeout=5, context=ssl.create_default_context()).request('GET', '/')
        link.close()
        self.assertEqual(self.ask(link, '/signin.html')[0], 200)

    def test_network_names(self):
        site = object.__new__(server.Network)
        site.names, site.server_address = {'signal.local', 'signal'}, ('0.0.0.0', 8443)
        for host in ('signal.local:8443', 'Signal:8443', '192.168.1.20:8443'):
            self.assertTrue(site.allows(host), host)
        for host in ('example.com:8443', 'signal.local.example.com:8443', 'signal.local', 'signal.local:80', '192.168.1.20', '1:8443', ':8443', '', '192.168.1.20:8443@example.com'):
            self.assertFalse(site.allows(host), host)
        for address, near in (('192.168.1.7', True), ('10.0.0.7', True), ('172.31.0.7', True), ('127.0.0.1', True), ('8.8.8.8', False), ('172.32.0.1', False), ('100.64.0.1', False)):
            self.assertEqual(site.verify_request(None, (address, 5)), near, address)

    def test_tunnel_takes_no_password(self):
        """Another program could take over the tunnel's address and show the same form."""
        app = self.serve()
        code = self.password(app)
        with patch.object(preview.Server, 'ways', server.Server.ways):
            self.assertEqual(self.ask(self.connect(), '/api/session', {'password':self.PASSWORD, 'code':code()}, Authorization='')[0], 403)
            self.assertNotIn(b'data-login', self.ask(self.connect(), '/signin.html')[1])
            self.assertEqual(self.ask(self.connect(), '/api/session', {'token':app.auth.launch()[1]}, Authorization='')[0], 200)

    def test_setup(self):
        """login.py keeps nothing until the authenticator app has shown a right code."""
        state, said = self.folder/'fresh', io.StringIO()
        store = Login(state/'config/login.json')
        def code(prompt, wrong=[True]):
            self.assertFalse(store.ready())
            key = re.search('secret=([A-Z2-7]{32})', said.getvalue())[1]
            digits = six(base64.b32decode(key), int(time.time()//STEP))
            return 'nonsense' if wrong and wrong.pop() else digits[:3]+' '+digits[3:]
        typed = iter(['short', self.PASSWORD, 'something else', self.PASSWORD, self.PASSWORD])
        umask = os.umask(0o077)
        self.addCleanup(os.umask, umask)
        with patch('login.print', lambda *args, **_: said.write(' '.join(map(str, args))+'\n'), create=True), \
                patch('builtins.input', code), patch.object(login.getpass, 'getpass', lambda prompt: next(typed)), \
                patch.object(login.choose, '__defaults__', (code, lambda prompt: next(typed))):
            login.main(['--state', str(state)])
            self.assertTrue(store.ready())
            self.assertTrue((state/'network/cert.pem').exists())
            self.assertIn(':8443', said.getvalue())
            spare = re.findall('[A-Z2-7]{5}-[A-Z2-7]{5}', said.getvalue())
            self.assertEqual(len(spare), 8)
            store.sign_in(self.PASSWORD, spare[3], 'x', 'Test')
            before = (state/'network/cert.pem').read_bytes()
            login.main(['certificate', '--state', str(state)])
            self.assertNotEqual((state/'network/cert.pem').read_bytes(), before)
            self.assertEqual(len(store.devices()), 1)
            login.main(['off', '--state', str(state)])
            self.assertFalse(store.ready())
            self.assertIsNone(server.network(state, None))
            with self.assertRaises(SystemExit):
                login.main(['certificate', '--state', str(state)])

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
        self.session = 'Bearer '+app.auth.sign_in(token)['session']
        app.events.publish('status', {'n':1})
        _, answer, following = self.listen('status')
        self.assertEqual(following()['data'], {'n':1})
        os.close(theirs)
        thread.join(3)
        app.events.publish('status', {'n':2})
        self.assertNotIn(b'"n"', answer.read())
        self.assertEqual(self.ask(self.connect(), '/api/status')[0], 403)

    def tree(self):
        """A preview whose Files service shows a small folder, with things beside it that must stay out of reach."""
        app = self.serve()
        root = self.folder/'home'
        (root/'sub/deep').mkdir(parents=True)
        (root/'.ssh').mkdir()
        (self.folder/'home-other').mkdir()
        for path, text in (('home/note.txt', 'héllo <b>'), ('home/sub/deep/a.txt', 'deep'), ('home/.ssh/key', 'SECRET'),
                           ('home/.env', 'SECRET'), ('outside.txt', 'SECRET'), ('home-other/x.txt', 'SECRET')):
            (self.folder/path).write_text(text, encoding='utf-8')
        for name, target in (('out', self.folder/'outside.txt'), ('up', self.folder), ('sly', root/'.ssh'), ('slykey', root/'.ssh/key'),
                             ('good', root/'sub'), ('.dot', root/'note.txt'), ('loop', root/'loop'), ('gone', root/'nothing')):
            (root/name).symlink_to(target)
        os.mkfifo(root/'pipe')
        (self.folder/'state/config/files.json').write_text(json.dumps({'root':str(root)}))
        return app, root

    def test_files_confined(self):
        """No path, link or odd file leads outside the folder or to anything hidden, by any of the routes."""
        app, root = self.tree()
        link = self.connect()
        status, body = self.ask(link, '/api/files/list', {'path':''})
        kinds = {entry['name']: entry['kind'] for entry in json.loads(body)['entries']}
        self.assertEqual(kinds, {'good':'folder', 'sub':'folder', 'note.txt':'file', **dict.fromkeys(
            ('out', 'up', 'sly', 'slykey', 'loop', 'gone', 'pipe'), 'other')})
        bad = ['..', '../outside.txt', '../home-other/x.txt', 'sub/../../outside.txt', str(self.folder/'outside.txt'), '/etc/passwd', 'out',
               'up', 'up/outside.txt', 'sly', 'sly/key', 'slykey', '.ssh', '.ssh/key', '.env', '.dot', './note.txt', 'sub/../.env',
               'loop', 'gone', 'pipe', 'missing', 'note.txt/x', 'note.txt\0', '\ud800', 'x'*5000, None, 7, ['note.txt'], {}]
        for path in bad:
            for route in ('list', 'open'):
                status, body = self.ask(link, '/api/files/'+route, {'path':path})
                self.assertEqual(status, 400, (route, path))
                self.assertNotIn(b'SECRET', body)
                self.assertNotIn(str(self.folder).encode(), body)
        # A leading slash means the folder shown, not the server's.
        self.assertEqual(self.ask(link, '/api/files/open', {'path':'/note.txt'})[0], 200)
        self.assertEqual(json.loads(self.ask(link, '/api/files/list', {'path':'good/deep'})[1])['path'], 'sub/deep')
        # A link to a file is checked again when it is used.
        url = json.loads(self.ask(link, '/api/files/open', {'path':'note.txt'})[1])['url']
        (root/'note.txt').unlink()
        (root/'note.txt').symlink_to(self.folder/'outside.txt')
        self.assertEqual(self.ask(link, url)[0], 404)
        # Without a valid files.json nothing is shown. Only true shows hidden files.
        config = self.folder/'state/config/files.json'
        for text in ('', '[]', '{}', '{"root":7}', '{"root":"/nowhere"}'):
            config.write_text(text)
            self.assertEqual(self.ask(link, '/api/files/list', {'path':''})[0], 400, text)
        for hidden, status in (('true', 400), (True, 200)):
            config.write_text(json.dumps({'root':str(root), 'hidden':hidden}))
            self.assertEqual(self.ask(link, '/api/files/open', {'path':'.env'})[0], status)
            self.assertEqual(self.ask(link, '/api/files/open', {'path':'../outside.txt'})[0], 400)
        self.assertEqual(json.loads((Files(self.folder/'new', None, Switches(self.folder/'new')).file).read_text()), {'root':'~', 'hidden':False, 'changes':'~/Files'})

    def test_file_previews(self):
        app, root = self.tree()
        link = self.connect()
        def view(name):
            status, body = self.ask(link, '/api/files/open', {'path':name})
            self.assertEqual(status, 200, name)
            return json.loads(body)
        self.assertEqual(view('note.txt')['text'], 'héllo <b>')
        (root/'data.bin').write_bytes(b'ab\0cd')
        self.assertIsNone(view('data.bin')['text'])
        with patch('services.files.TEXT', 4):
            cut = view('note.txt')
            self.assertEqual((cut['text'], cut['cut']), ('hél', True))
            (root/'split.txt').write_text('abcé', encoding='utf-8')
            self.assertEqual(view('split.txt')['text'], 'abc')
        (root/'pic.PNG').write_bytes(b'image')
        (root/'page.svg').write_text('<svg onload="x"/>')
        self.assertEqual((view('pic.PNG')['image'], view('page.svg')['image']), (True, False))
        with patch('services.files.ENTRIES', 3):
            data = json.loads(self.ask(link, '/api/files/list', {'path':''})[1])
            self.assertEqual(len(data['entries']), 3)
            self.assertGreater(data['total'], 3)

    def fetch(self, link, url, **headers):
        link.request('GET', url, headers={key.replace('_', '-'): value for key, value in headers.items()})
        answer = link.getresponse()
        return answer, answer.read()

    def test_downloads(self):
        app, root = self.tree()
        link = self.connect()
        body = os.urandom(300_000)
        (root/'a "b"\r\nX: é.html').write_bytes(body)
        def url(name):
            return json.loads(self.ask(link, '/api/files/open', {'path':name})[1])['url']
        page = url('a "b"\r\nX: é.html')
        answer, got = self.fetch(link, page)
        self.assertEqual((answer.status, got), (200, body))
        # It must never open as a page of the dashboard's, where it could read the session.
        self.assertEqual(answer.getheader('Content-Type'), 'application/octet-stream')
        self.assertEqual(answer.getheader('X-Content-Type-Options'), 'nosniff')
        self.assertIn('sandbox', answer.getheader('Content-Security-Policy'))
        self.assertEqual(answer.getheader('Content-Disposition'), "attachment; filename*=UTF-8''a%20%22b%22%0D%0AX%3A%20%C3%A9.html")
        self.assertIsNone(answer.getheader('X'))
        (root/'pic.jpg').write_bytes(b'image')
        answer, _ = self.fetch(link, url('pic.jpg'))
        self.assertEqual((answer.getheader('Content-Type'), answer.getheader('Cache-Control')), ('image/jpeg', 'no-store'))
        self.assertTrue(answer.getheader('Content-Disposition').startswith('attachment'))
        # Parts, as when a download is picked up again.
        tag = self.fetch(link, page)[0].getheader('ETag')
        for wanted, first, last in (('bytes=0-9', 0, 9), ('bytes=299990-', 299990, 299999), ('bytes=-5', 299995, 299999), ('bytes=7-999999', 7, 299999)):
            answer, got = self.fetch(link, page, Range=wanted, If_Range=tag)
            self.assertEqual((answer.status, got), (206, body[first:last+1]), wanted)
            self.assertEqual(answer.getheader('Content-Range'), f'bytes {first}-{last}/300000')
        for ignored in ('bytes=5-2', 'bytes=0-1,4-5', 'lines=1-2'):
            self.assertEqual(self.fetch(link, page, Range=ignored)[0].status, 200)
        answer, _ = self.fetch(link, page, Range='bytes=300000-')
        self.assertEqual((answer.status, answer.getheader('Content-Range')), (416, 'bytes */300000'))
        (root/'a "b"\r\nX: é.html').write_bytes(b'new')
        answer, got = self.fetch(link, page, Range='bytes=1-', If_Range=tag)
        self.assertEqual((answer.status, got), (200, b'new'))
        (root/'empty').touch()
        self.assertEqual(self.fetch(link, url('empty'))[1], b'')
        # Links are for this address and this session only.
        self.assertEqual(self.fetch(link, page+'x')[0].status, 404)
        self.assertEqual(self.fetch(link, '/download/')[0].status, 404)
        self.assertEqual(self.fetch(self.connect(), page, Sec_Fetch_Site='cross-site')[0].status, 403)
        app.auth.sign_in(app.auth.launch()[1])
        self.assertEqual(self.fetch(self.connect(), page)[0].status, 404)

    def change(self, route, data, link=None):
        status, body = self.ask(link or self.connect(), '/api/files/'+route, data)
        return status, json.loads(body)

    def writable(self):
        app, root = self.tree()
        (self.folder/'state/config/switches.json').write_text('{"file-writes":true}')
        self.configure(root, root)
        return app, root

    def configure(self, root, changes, hidden=False):
        (self.folder/'state/config/files.json').write_text(json.dumps(
            {'root':str(root), 'hidden':hidden, 'changes':changes and str(changes)}))

    def upload(self, path, name, body, size=None):
        """Upload as the page does. Returns the status of the step that failed, or of the last."""
        status, data = self.change('upload', {'path':path, 'name':name, 'size':len(body) if size is None else size})
        if status != 200:
            return status
        return self.ask(self.connect(), data['url'], body, **{'Content-Type':'application/octet-stream'})[0]

    def snapshot(self):
        """Everything in the test's folder but the server's own state, with contents and link targets."""
        found = {}
        for path in sorted(self.folder.rglob('*')):
            if 'state' in path.relative_to(self.folder).parts[:1]:
                continue
            found[str(path)] = os.readlink(path) if path.is_symlink() else path.read_bytes() if path.is_file() else None
        return found

    def test_writes_switched_off(self):
        app, root = self.tree()
        before = self.snapshot()
        listing = self.change('list', {'path':''})[1]
        self.assertEqual((listing['writes'], listing['changes']), (False, None))
        self.configure(root, root)
        self.assertEqual(self.change('list', {'path':''})[1]['writes'], False)
        for route, data in (('rename', {'path':'note.txt', 'name':'x'}), ('trash', {'path':'note.txt'}), ('upload', {'path':'', 'name':'x', 'size':1})):
            self.assertEqual(self.change(route, data)[0], 403, route)
        # Turned off again between the two steps of an upload.
        switches = self.folder/'state/config/switches.json'
        switches.write_text('{"file-writes":true}')
        url = self.change('upload', {'path':'', 'name':'x', 'size':1})[1]['url']
        switches.write_text('{"file-writes":false}')
        self.assertEqual(self.ask(self.connect(), url, b'x', **{'Content-Type':'application/octet-stream'})[0], 403)
        self.assertEqual(self.snapshot(), before)
        self.assertFalse((self.folder/'state/trash').exists())

    def test_writes_refused(self):
        """What must not change anything, even with the switch on."""
        app, root = self.writable()
        (root/'taken').write_text('mine')
        before = self.snapshot()
        names = ['', '.', '..', '.hidden', 'a/b', '../x', '/x', 'a\0b', 'a\nb', 'x'*256, '\ud800', None, 7, 'taken', 'sub', 'gone', 'out']
        for name in names:
            self.assertEqual(self.change('rename', {'path':'note.txt', 'name':name})[0], 400, name)
            self.assertEqual(self.upload('', name, b'x'), 400, name)
        paths = ['', '/', '.', '..', 'sub/..', '../outside.txt', 'up/outside.txt', 'sly/key', '.ssh', '.env', '.ssh/key', 'missing', 'missing/x', 'a\0', None, 7, []]
        for path in paths:
            self.assertEqual(self.change('trash', {'path':path})[0], 400, path)
            self.assertEqual(self.change('rename', {'path':path, 'name':'new'})[0], 400, path)
        for folder in ('..', 'up', 'sly', '.ssh', 'note.txt', 'missing', None):
            self.assertEqual(self.upload(folder, 'new', b'x'), 400, folder)
        for size in (-1, 1.5, True, None, '1', 10**18):
            self.assertEqual(self.change('upload', {'path':'', 'name':'new', 'size':size})[0], 400, size)
        octets = {'Content-Type':'application/octet-stream'}
        url = self.change('upload', {'path':'', 'name':'new', 'size':3})[1]['url']
        self.assertEqual(self.ask(self.connect(), url, b'abc', Origin='http://example.com', **octets)[0], 403)
        self.assertEqual(self.ask(self.connect(), url, b'abc', Authorization='', **octets)[0], 403)
        self.assertEqual(self.ask(self.connect(), url, b'abc')[0], 403)
        self.assertEqual(self.ask(self.connect(), url, b'abcd', **octets)[0], 400)  # Not the size announced, which uses it up.
        self.assertEqual(self.ask(self.connect(), url, b'abc', **octets)[0], 400)
        self.assertEqual(self.ask(self.connect(), '/api/files/upload/x', b'abc', **octets)[0], 400)
        self.assertEqual(self.snapshot(), before)

    def test_writes_kept_to_folder(self):
        """Changes stay in the one folder for them, however the rest is reached, and never touch what is hidden."""
        app, root = self.writable()
        (root/'Files/inner').mkdir(parents=True)
        (root/'Files/inner/a').write_text('a')
        (root/'Files/.keep').write_text('hidden')
        (root/'Files/away').symlink_to(root/'sub')
        def attempts():
            for folder in ('', 'sub', 'good', 'Files/away', 'Files/away/deep'):
                yield 'upload', {'path':folder, 'name':'new', 'size':1}
            for path in ('Files', 'note.txt', 'sub', 'good', 'Files/away/deep', 'Files/away/deep/a.txt'):
                yield 'rename', {'path':path, 'name':'new'}
                yield 'trash', {'path':path}
        before = self.snapshot()
        for changes in (root/'Files', None, self.folder, self.folder/'home-other', root/'note.txt', root/'missing', 7):
            self.configure(root, changes)
            for route, data in attempts():
                self.assertEqual(self.change(route, data)[0], 400, (changes, route, data))
        # Hidden files may be shown, but still not changed.
        for changes in (root/'Files', root, root/'.ssh'):
            self.configure(root, changes, True)
            for path in ('.ssh', '.ssh/key', '.env', 'Files/.keep'):
                self.assertEqual(self.change('trash', {'path':path})[0], 400, path)
                self.assertEqual(self.change('rename', {'path':path, 'name':'new'})[0], 400, path)
            self.assertEqual(self.change('upload', {'path':'.ssh', 'name':'authorized_keys', 'size':1})[0], 400)
            self.assertEqual(self.change('upload', {'path':'Files', 'name':'.profile', 'size':1})[0], 400)
        self.assertEqual(self.snapshot(), before)
        self.configure(root, root/'Files')
        listing = self.change('list', {'path':''})[1]
        self.assertEqual((listing['writes'], listing['changes']), (False, 'Files'))
        self.assertTrue(self.change('list', {'path':'Files/inner'})[1]['writes'])
        self.assertFalse(self.change('list', {'path':'Files/away'})[1]['writes'])
        self.assertEqual(self.change('rename', {'path':'Files/inner/a', 'name':'b'})[0], 200)
        self.assertEqual(self.change('trash', {'path':'Files/away'})[0], 200)
        self.assertTrue((root/'sub/deep/a.txt').exists())
        self.assertEqual(self.upload('Files/inner', 'c', b'c'), 200)
        # The folder is moved out of reach between the two steps of an upload.
        url = self.change('upload', {'path':'Files/inner', 'name':'d', 'size':1})[1]['url']
        self.configure(root, root/'sub')
        self.assertEqual(self.ask(self.connect(), url, b'd', **{'Content-Type':'application/octet-stream'})[0], 400)
        self.assertFalse((root/'Files/inner/d').exists())

    def test_own_folders_protected(self):
        """Even with all of the home folder open to changes, nobody can change what the dashboard runs, or go around it."""
        home = self.folder.resolve()/'user'
        for name in ('apps/dashboard/services', 'apps/dashboard/static', 'deploy.git/hooks', 'spare', 'apps/state/config', 'trash'):
            (home/name).mkdir(parents=True)
        (home/'apps/dashboard/launch.py').write_text('real')
        (home/'deploy.git/config').write_text('real')
        (home/'dashboard').symlink_to(home/'apps/dashboard')
        state = home/'apps/state/config'
        switches = Switches(state)
        switches.file.write_text('{"file-writes":true}')
        files = Files(state, None, switches, home, home, home/'trash', [home/'dashboard', home/'deploy.git'])
        self.assertTrue(files.list({'path':''})['writes'])
        for folder in ('dashboard', 'apps/dashboard', 'apps/dashboard/services', 'apps/dashboard/static', 'deploy.git', 'deploy.git/hooks',
                       'apps/state/config', 'trash'):
            self.assertFalse(files.list({'path':folder})['writes'], folder)
            with self.assertRaises(ValueError, msg=folder):
                files.expect({'path':folder, 'name':'subprocess.py', 'size':1})
        for path in ('dashboard', 'apps', 'apps/dashboard', 'apps/dashboard/launch.py', 'dashboard/launch.py', 'apps/dashboard/services',
                     'deploy.git', 'deploy.git/config', 'trash', 'trash/files', 'apps/state/config', 'apps/state/config/switches.json', 'apps/state'):
            with self.assertRaises(ValueError, msg=path):
                files.rename({'path':path, 'name':'moved'})
            with self.assertRaises(ValueError, msg=path):
                files.discard({'path':path})
        # Nor may something take the place of one that is not there.
        (home/'dashboard').unlink()
        with self.assertRaises(ValueError):
            files.rename({'path':'spare', 'name':'dashboard'})
        files.rename({'path':'spare', 'name':'other'})
        self.assertEqual((home/'apps/dashboard/launch.py').read_text(), 'real')

    def test_own_folders(self):
        """What the server protects is where it really runs from and is updated from."""
        base = self.folder/'code'
        (base/'.git').mkdir(parents=True)
        (base/'.git/config').write_text('[remote "origin"]\n\turl = /srv/some repo.git\n[remote "b"]\n\turl = git@host:x.git\n')
        with patch.object(server, 'BASE', base):
            self.assertEqual(server.own_folders('state'), [base, Path.home()/'dashboard', 'state', '/srv/some repo.git'])
        app = server.App(self.folder/'live', self.folder/'launch', preview.Sample(), preview.OfflineChat)
        self.assertLessEqual({server.BASE, Path.home()/'dashboard', self.folder/'live'}, app.files.protect)
        # The folder for changes is only made once the switch is on.
        with patch.dict(os.environ, HOME=str(self.folder/'user')):
            (self.folder/'user').mkdir()
            app.files.list({'path':''})
            self.assertFalse((self.folder/'user/Files').exists())
            app.switches.file.write_text('{"file-writes":true}')
            self.assertEqual(app.files.list({'path':''})['changes'], 'Files')
            self.assertTrue((self.folder/'user/Files').is_dir())

    def terminals(self, on=True):
        """A terminal service whose shells are /bin/sh in an empty home folder, to leave the real one alone."""
        home = self.folder/'shell-home'
        home.mkdir()
        env = patch.dict(os.environ, HOME=str(home), PS1='$ ', INVOCATION_ID='x')
        account = patch.object(terminal.pwd, 'getpwuid', return_value=SimpleNamespace(pw_shell='/bin/sh'))
        for patched in (env, account):
            patched.start()
            self.addCleanup(patched.stop)
        for name in ('ENV', 'BASH_ENV'):
            os.environ.pop(name, None)
        switches = Switches(self.folder/'switched')
        switches.file.write_text(json.dumps({'terminal':on}))
        auth = Auth(self.folder/'shell-launch')
        self.assertTrue(auth.signed_in('Bearer '+auth.sign_in(auth.launch()[1])['session']))
        service = terminal.Terminal(switches, auth)
        def end():
            for shell in list(service.shells.values()):
                shell.end()
        self.addCleanup(end)
        return service, home

    def read(self, service, number, until, at=0):
        """What a page that starts at a position is sent, up to some text or the end."""
        output, events = b'', []
        stream = service.stream(str(number), str(at), 'n'*36)
        proof = service.auth.prove(f'terminal/{number}/{at}/'+'n'*36)
        self.assertEqual(next(stream), f'data: {{"proof":"{proof}"}}\n\n')
        limit = time.monotonic()+8
        for event in stream:
            self.assertLess(time.monotonic(), limit, output)
            if not event.startswith('data: '):
                continue
            events.append(json.loads(event[6:]))
            output += base64.b64decode(events[-1].get('output', ''))
            if until and until in output:
                break
        stream.close()
        return output, events

    def test_terminal(self):
        service, home = self.terminals()
        self.assertEqual(service.view(), {'shells':[]})
        number = service.open({'cols':91, 'rows':33})['shell']
        def run(text):
            service.type({'shell':number, 'text':text})
        # A terminal of its own, in the home folder, with the size asked for and nothing about the service.
        run('stty size; pwd; umask; echo "[$TERM][$INVOCATION_ID]"; tty >/dev/null && echo is-a-"tty"\n')
        output, _ = self.read(service, number, b'is-a-tty')
        for part in (b'33 91', str(home.resolve()).encode(), b'0022', b'[xterm-256color][]'):
            self.assertIn(part, output.replace(str(home).encode(), str(home.resolve()).encode()))
        service.resize({'shell':number, 'cols':50, 'rows':20})
        run('stty size; echo re"sized"\n')
        self.assertIn(b'20 50', self.read(service, number, b'resized')[0])
        # Ctrl-C reaches what is running, and not the shell.
        run('sleep 60\n')
        time.sleep(.3)
        run('\x03')
        # A shell may drop what is typed before it is back at its prompt.
        time.sleep(.3)
        run('echo after=$?\n')
        self.read(service, number, b'after=130')
        # Pipes end quietly, as they don't when SIGPIPE is ignored.
        run('(trap; while echo y; do :; done; echo "status" $? >&2) 2>&1 | head -1; echo pi"ped"\n')
        self.assertNotIn(b'roken pipe', self.read(service, number, b'piped')[0])
        run('echo "h\u00e9llo \U0001f600" | wc -c; echo cou"nted"\n')
        self.assertRegex(self.read(service, number, b'counted')[0], rb'\s12\r')
        self.assertEqual(service.view(), {'shells':[number]})
        run('exit 7\n')
        _, events = self.read(service, number, None)
        self.assertEqual(events[-1], {'ended':7})
        self.assertEqual(service.view(), {'shells':[]})
        with self.assertRaises(ValueError):
            run('x')

    def test_terminal_resumes(self):
        """A shell goes on without a page, and the next page gets all of it, or only what it missed."""
        service, _ = self.terminals()
        number = service.open({'cols':80, 'rows':24})['shell']
        service.type({'shell':number, 'text':'echo fi"rst"\n'})
        first, events = self.read(service, number, b'first')
        at = events[-1]['at']
        self.assertEqual(at, len(first))
        self.assertFalse(any(event['old'] for event in events))
        # Nobody is watching now.
        service.type({'shell':number, 'text':'sleep .3; echo se"cond"\n'})
        time.sleep(.8)
        missed, events = self.read(service, number, b'second', at)
        self.assertFalse(any(event['old'] or event['fresh'] for event in events))
        everything, events = self.read(service, number, b'second')
        self.assertEqual(everything[:len(first+missed)], first+missed)
        # It has all been seen, so nothing in it is to be answered again.
        self.assertTrue(all(event['old'] for event in events))
        # A position the shell never reached, as after the server was restarted.
        self.assertTrue(self.read(service, number, b'second', 10**9)[1][0]['fresh'])

    def test_terminal_keeps_the_latest(self):
        service, _ = self.terminals()
        with patch.object(terminal, 'KEEP', 20000):
            number = service.open({'cols':80, 'rows':24})['shell']
            service.type({'shell':number, 'text':'i=0; while [ $i -lt 9000 ]; do echo line$i; i=$((i+1)); done; echo fin"ished"\n'})
            shell = service.shells[number]
            limit = time.monotonic()+8
            while b'finished' not in shell.output and time.monotonic() < limit:
                time.sleep(.02)
            self.assertLessEqual(len(shell.output), 20000)
            output, events = self.read(service, number, b'finished')
        self.assertTrue(events[0]['fresh'])
        self.assertRegex(output, rb'^line\d+\r\n')
        self.assertIn(b'line8999\r\nfinished', output)

    def test_terminal_closes(self):
        """Closing a shell ends what runs in it, even if that ignores being hung up on."""
        service, _ = self.terminals()
        number = service.open({'cols':80, 'rows':24})['shell']
        service.type({'shell':number, 'text':"trap '' HUP; echo $$ rea\"dy\"; while :; do sleep 1; done\n"})
        output, _ = self.read(service, number, b'ready')
        pid = int(re.search(rb'(\d+) ready', output)[1])
        shell = service.shells[number]
        self.assertEqual(shell.process.pid, pid)
        service.close({'shell':number})
        self.assertEqual(service.view(), {'shells':[]})
        limit = time.monotonic()+6
        while shell.code is None and time.monotonic() < limit:
            time.sleep(.05)
        self.assertEqual(shell.code, -9)
        self.assertIsNone(shell.master)
        # Something in the background keeps the terminal and goes on printing, and the shell still counts as ended.
        number = service.open({'cols':80, 'rows':24})['shell']
        service.type({'shell':number, 'text':"(trap '' HUP; i=0; while [ $i -lt 40 ]; do echo tick; sleep .1; i=$((i+1)); done) & exit 0\n"})
        started = time.monotonic()
        self.assertEqual(self.read(service, number, None)[1][-1], {'ended':0})
        self.assertLess(time.monotonic()-started, 3)

    def test_terminal_refuses(self):
        service, _ = self.terminals()
        for window in ({}, {'cols':80}, {'cols':1, 'rows':24}, {'cols':80, 'rows':0}, {'cols':'80', 'rows':24}, {'cols':1001, 'rows':5}, {'cols':True, 'rows':5}):
            with self.assertRaises(ValueError, msg=window):
                service.open(window)
        with patch.object(terminal, 'SHELLS', 1):
            number = service.open({'cols':80, 'rows':24})['shell']
            with self.assertRaises(ValueError):
                service.open({'cols':80, 'rows':24})
        for data in ({'shell':number}, {'shell':number, 'text':5}, {'shell':99, 'text':'x'}, {'shell':str(number), 'text':'x'}, {'text':'x'}):
            with self.assertRaises(ValueError, msg=data):
                service.type(data)
        # Turning the switch off stops input at once, and output at the next event.
        stream = service.stream(str(number), '0', 'n'*36)
        next(stream)
        service.switches.file.write_text('{"terminal":false}')
        service.shells[number].write(b'echo hidden\n')
        self.assertEqual([event for event in stream if event.startswith('data')], [])
        for route, action in service.routes.items():
            args = [str(number), '0', 'n'*36] if route.startswith('GET /api/terminal/') else [] if route.startswith('GET') else [{'shell':number, 'text':'x', 'cols':80, 'rows':24}]
            with self.assertRaises(SwitchedOff, msg=route):
                action(*args)

    def test_terminal_over_http(self):
        """The switch and the session guard every route, and only the page with a terminal may have inline styles."""
        self.terminals()
        app = self.serve()
        link = self.connect()
        calls = [('/api/terminal', None), ('/api/terminal/1/0/'+'n'*36, None), ('/api/terminal/open', {'cols':80, 'rows':24}),
                 ('/api/terminal/type', {'shell':1, 'text':'x'}), ('/api/terminal/resize', {'shell':1, 'cols':80, 'rows':24}), ('/api/terminal/close', {'shell':1})]
        def policy():
            link.request('GET', '/')
            answer = link.getresponse()
            answer.read()
            return answer.headers['Content-Security-Policy']
        for path, data in calls:
            self.assertEqual(self.ask(link, path, data)[0], 403, path)
        self.assertNotIn('unsafe', policy())
        app.switches.file.write_text('{"terminal":true}')
        for path, data in calls:
            self.assertEqual(self.ask(self.connect(), path, data, Authorization='Bearer wrong')[0], 403, path)
        self.assertEqual(json.loads(self.ask(link, '/api/terminal')[1]), {'shells':[]})
        self.assertIn("style-src 'self' 'unsafe-inline'", policy())
        # Without a question of its own, a page could be given an old answer.
        for path in ('/api/terminal/1/0', '/api/terminal/1/0/', '/api/terminal/1/0/short'):
            self.assertEqual(self.ask(link, path)[0], 404, path)
        # A browser that signed in before there were proofs is told what to do.
        shell = json.loads(self.ask(link, '/api/terminal/open', {'cols':80, 'rows':24})[1])['shell']
        launch = json.loads(app.auth.file.read_text())
        app.auth.file.write_text(json.dumps({key:value for key, value in launch.items() if key != 'proof'}))
        status, body = self.ask(link, f'/api/terminal/{shell}/0/'+'n'*36)
        self.assertEqual((status, b'Sign in again' in body), (400, True))
        self.assertEqual(self.ask(link, '/api/terminal/close', {'shell':shell})[0], 200)
        self.assertNotIn('script-src', policy())
        for name in ('xterm.js', 'addon-fit.js', 'xterm.css'):
            self.assertIsNotNone(server.asset('/vendor/'+name), name)

    def systemd(self):
        """The real source, with programs in place of systemctl and journalctl that note their arguments and print a file."""
        folder = self.folder/'programs'
        folder.mkdir()
        for name in ('systemctl', 'journalctl'):
            (folder/name).write_text(f"""#!/bin/sh
printf '%s\\n' "$@" "" >> {folder}/calls
case " $* " in
*" list-unit-files "*) cat {folder}/files;;
*" list-units "*) cat {folder}/units;;
*" show "*) cat {folder}/show;;
*" --follow "*) cat {folder}/log; exec sleep 60;;
*) cat {folder}/log;;
esac
""")
            (folder/name).chmod(0o755)
        patched = patch.dict(os.environ, PATH=f"{folder}:{os.environ['PATH']}")
        patched.start()
        self.addCleanup(patched.stop)
        def calls():
            found = [call.split('\n') for call in (folder/'calls').read_text().strip().split('\n\n')]
            (folder/'calls').unlink()
            return found
        return folder, calls

    def test_units(self):
        folder, calls = self.systemd()
        unit = lambda name, load='loaded', state='active': dict(unit=name, load=load, active=state, sub='running', description=name.title())
        (folder/'units').write_text(json.dumps([unit('b.service'), unit('a@1.service', state='failed'), unit('gone.service', 'not-found')]))
        (folder/'files').write_text(json.dumps([dict(unit_file=name, state=state) for name, state in (
            ('b.service', 'enabled'), ('off.service', 'disabled'), ('other.service', 'alias'), ('a@.service', 'static'))]))
        service = units.Units(Events(), units.Systemd())
        found = service.list()
        self.assertEqual(list(found), ['user', 'system'])
        self.assertEqual([(unit['name'], unit['state']) for unit in found['user']],
                         [('a@1.service', 'failed'), ('b.service', 'active'), ('off.service', 'inactive')])
        self.assertEqual([call[0] for call in calls()], ['--user', '--user', '--system', '--system'])
        (folder/'show').write_text('Description=A = b\nActiveState=active\nSubState=running\nUnitFileState=enabled\nMainPID=0\n'
                                   'MemoryCurrent=[not set]\nStateChangeTimestamp=@1798470333\nNRestarts=2\nResult=success\n')
        self.assertEqual(service.show({'scope':'user', 'name':'b.service'}), dict(name='b.service', title='A = b', state='active',
                         detail='running', enabled='enabled', result='success', pid=None, memory=None, since=1798470333, restarts=2))
        # Commands and environments can hold passwords, so they aren't asked for.
        asked = ' '.join(calls()[0])
        for word in ('Exec', 'Environment'):
            self.assertNotIn(word, asked)
        secret = '[systemd-run] /usr/bin/curl --user me:secret'
        (folder/'units').write_text(json.dumps([dict(unit('run-1.service'), description=secret)]))
        (folder/'show').write_text(f'Description={secret}\n')
        self.assertNotIn('secret', json.dumps([service.list(), service.show({'scope':'user', 'name':'run-1.service'})]))
        # Without systemd, as on a Mac, the card says so and nothing else breaks.
        with patch.dict(os.environ, PATH=str(self.folder)), self.assertLogs():
            self.assertEqual(service.list(), {'user':None, 'system':None})
            with self.assertRaises(ValueError):
                service.show({'scope':'user', 'name':'b.service'})

    def test_unit_log(self):
        folder, calls = self.systemd()
        def row(number, **more):
            return json.dumps({'__CURSOR':f's=a;i={number}', '__REALTIME_TIMESTAMP':str(number*10**6), 'MESSAGE':f'line {number}', 'PRIORITY':'6', **more})
        service = units.Units(Events(), units.Systemd())
        # journalctl gives the newest first when asked to go back.
        odd = [row(4, MESSAGE=[104, 105, 255]), row(3, MESSAGE='\x1b[31mred\x1b[0m\x07\ttab\nnext', PRIORITY='3'),
               row(2, MESSAGE=None, PRIORITY=None, SYSLOG_IDENTIFIER=['a', 'b']), row(1, MESSAGE='x'*50000, _PID='12')]
        (folder/'log').write_text('\n'.join(odd)+'\n')
        what = {'scope':'system', 'name':'a@1.service'}
        found = service.log(what)
        self.assertFalse(found['more'])
        self.assertEqual([(entry['time'], entry['priority']) for entry in found['entries']], [(1, 6), (2, 6), (3, 3), (4, 6)])
        first, second, third, fourth = found['entries']
        self.assertEqual((len(first['text']), first['pid']), (units.LONGEST, '12'))
        self.assertEqual((second['text'], second['source']), ('', 'a b'))
        self.assertEqual(third['text'], 'red\ttab\nnext')
        self.assertEqual(fourth['text'], 'hi\ufffd')
        call = calls()[0]
        self.assertIn('--system', call)
        self.assertIn('--unit=a@1.service', call)
        self.assertFalse([part for part in call if part.startswith('--priority')])
        # Earlier entries leave out the one the page has.
        with patch.object(units, 'COUNT', 3):
            found = service.log({**what, 'level':'warnings', 'before':'s=a;i=4'})
        self.assertEqual(([entry['time'] for entry in found['entries']], found['more']), ([1, 2, 3], True))
        call = calls()[0]
        for part in ('--priority=warning', '--cursor=s=a;i=4', '--reverse', '--lines=4'):
            self.assertIn(part, call)

    def test_unit_log_follows(self):
        folder, calls = self.systemd()
        (folder/'log').write_text(json.dumps({'__CURSOR':'s=a;i=9', '__REALTIME_TIMESTAMP':'9000000', 'MESSAGE':'new'})+'\n')
        service = units.Units(Events(), units.Systemd())
        started = []
        real = units.subprocess.Popen
        with patch.object(units, 'HEARTBEAT', .1), patch.object(units.subprocess, 'Popen', side_effect=lambda *a, **k: started.append(real(*a, **k)) or started[-1]):
            stream = service.follow('user', 'all', 'a%401.service', 's%3Da%3Bi%3D8')
            self.assertEqual(next(stream), ':\n\n')
            event = next(event for event in stream if event.startswith('data: '))
            self.assertEqual([entry['text'] for entry in json.loads(event[6:])], ['new'])
            self.assertEqual(next(stream), ':\n\n')
            self.assertIsNone(started[0].poll())
            stream.close()
        # journalctl goes when the page does.
        self.assertIsNotNone(started[0].returncode)
        call = calls()[0]
        self.assertIn('--unit=a@1.service', call)
        self.assertEqual(call[-3:], ['--follow', '--no-tail', '--after-cursor=s=a;i=8'])

    def test_units_refused(self):
        """Nothing but a service's name, a known set and a real position reaches a program."""
        app = self.serve()
        link = self.connect()
        good = {'scope':'user', 'name':'dashboard.service'}
        for bad in ({'scope':'root'}, {'scope':None}, {'scope':['user']}, {'name':''}, {'name':None}, {'name':'*.service'}, {'name':'[a-z].service'}, {'name':'a?.service'},
                    {'name':'dashboard'}, {'name':'ssh.socket'}, {'name':'--flush.service'}, {'name':'a b.service'}, {'name':'a\n.service'}, {'name':'a.service\n'},
                    {'name':'../a.service'}, {'name':'a'*300+'.service'}):
            for route in ('show', 'log'):
                self.assertEqual(self.ask(link, '/api/units/'+route, {**good, **bad})[0], 400, bad)
        for bad in ({'level':'debug'}, {'level':['all']}, {'before':'x y'}, {'before':'--flush'}, {'before':7}, {'before':'a\n'}):
            self.assertEqual(self.ask(link, '/api/units/log', {**good, **bad})[0], 400, bad)
        for path in ('root/all/a.service/', 'user/debug/a.service/', 'user/all/%2A.service/', 'user/all/a.service/--flush', 'user/all/a.service/%0A', 'user/all/..%2Fa.service/'):
            self.assertIn(self.ask(link, '/api/units/log/'+path)[0], (400, 404), path)
        for path, data in (('show', good), ('log', good), ('log/user/all/dashboard.service/', None)):
            self.assertEqual(self.ask(self.connect(), '/api/units/'+path, data, Authorization='Bearer wrong')[0], 403)
        # A position arrives as the page writes it, with its = and ; encoded.
        app.services = [service for service in app.services if isinstance(service, units.Units)]
        app.services[0].source.follow = lambda *what: iter_once(what)
        def iter_once(what):
            yield [dict(asked=what)]
        for after in ('', 's=1d84;i=97c2;b=d256;m=10d8;t=663b;x=63f4'):
            link = self.connect()
            link.request('GET', '/api/units/log/user/all/'+urllib.parse.quote('snap\\x2da@1.service', safe='')+'/'+urllib.parse.quote(after, safe=''),
                         headers={'Authorization':self.session})
            answer = link.getresponse()
            self.assertEqual(answer.status, 200)
            event = next(line for line in answer.read().split(b'\n') if line.startswith(b'data: '))
            self.assertEqual(json.loads(event[6:]), [{'asked':['user', 'snap\\x2da@1.service', 'all', after]}])
        link = self.connect()
        # The sample services go through the same checks.
        self.assertEqual(json.loads(self.ask(link, '/api/units/show', good)[1])['state'], 'active')
        newest = json.loads(self.ask(link, '/api/units/log', good)[1])
        self.assertEqual((len(newest['entries']), newest['more']), (units.COUNT, True))
        older = json.loads(self.ask(link, '/api/units/log', {**good, 'before':newest['entries'][0]['cursor']})[1])
        self.assertEqual(older['entries'][-1]['text'].split()[-1], f"{520-units.COUNT-1})")

    def test_units_on_demand(self):
        """The services are listed only while a page is showing them, and sent again only when something has changed."""
        app = self.serve()
        calls = []
        service = next(service for service in app.services if isinstance(service, units.Units))
        found = {'user':[], 'system':[]}
        service.list = lambda: calls.append(1) or dict(found)
        with patch.object(units, 'PERIOD', .02):
            threading.Thread(target=service.watch, daemon=True).start()
            time.sleep(.1)
            self.assertEqual(calls, [])
            link, answer, following = self.listen('units')
            self.assertEqual(following()['data'], {'user':[], 'system':[]})
            count = app.events.count
            time.sleep(.1)
            self.assertGreater(len(calls), 1)
            self.assertEqual(app.events.count, count)
            found['user'] = None
            self.assertEqual(following()['data'], {'user':None, 'system':[]})

    @unittest.skipUnless(shutil.which('journalctl'), 'needs systemd')
    def test_units_for_real(self):
        source = units.Systemd()
        system = source.units('system')
        self.assertIn('systemd-journald.service', [unit['name'] for unit in system])
        for unit in system:
            self.assertRegex(unit['name'], units.NAME)
        self.assertEqual(source.show('system', 'systemd-journald.service')['ActiveState'], 'active')
        self.assertEqual(source.log('system', 'no-such-thing.service', 'all', '', 5), [])
        rows = source.log('system', 'systemd-journald.service', 'all', '', 6)
        if len(rows) == 6:  # The account may not be allowed to read these.
            self.assertEqual(source.log('system', 'systemd-journald.service', 'all', rows[3]['cursor'], 2), rows[1:3])
            stream = source.follow('system', 'systemd-journald.service', 'all', rows[3]['cursor'])
            self.assertEqual(next(stream)[:2], rows[4:])
            stream.close()

    def test_rename(self):
        app, root = self.writable()
        self.assertEqual(self.change('rename', {'path':'sub/deep/a.txt', 'name':'é "b".txt'})[0], 200)
        self.assertEqual((root/'sub/deep/é "b".txt').read_text(), 'deep')
        self.assertEqual(self.change('rename', {'path':'sub', 'name':'top'})[0], 200)
        self.assertTrue((root/'top/deep').is_dir())
        # A link is renamed itself, and what it leads to is left alone.
        self.assertEqual(self.change('rename', {'path':'out', 'name':'out2'})[0], 200)
        self.assertEqual(os.readlink(root/'out2'), str(self.folder/'outside.txt'))
        self.assertTrue((self.folder/'outside.txt').exists())

    def test_trash(self):
        app, root = self.writable()
        trash = self.folder/'state/trash'
        for text in ('one', 'two'):
            (root/'same é.txt').write_text(text)
            self.assertEqual(self.change('trash', {'path':'same é.txt'})[0], 200)
        self.assertEqual((trash/'files/same é.txt').read_text(), 'one')
        self.assertEqual((trash/'files/2.same é.txt').read_text(), 'two')
        note = (trash/'info/2.same é.txt.trashinfo').read_text().splitlines()
        self.assertEqual(note[:2], ['[Trash Info]', 'Path='+urllib.parse.quote(str((root/'same é.txt').resolve().parent/'same é.txt'))])
        self.assertRegex(note[2], r'^DeletionDate=\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$')
        self.assertEqual(self.change('trash', {'path':'sub'})[0], 200)
        self.assertEqual((trash/'files/sub/deep/a.txt').read_text(), 'deep')
        self.assertEqual(self.change('trash', {'path':'out'})[0], 200)
        self.assertTrue((trash/'files/out').is_symlink())
        self.assertTrue((self.folder/'outside.txt').exists())
        # Something without a note is not replaced.
        (trash/'files/note.txt').write_text('older')
        self.assertEqual(self.change('trash', {'path':'note.txt'})[0], 200)
        self.assertEqual((trash/'files/note.txt').read_text(), 'older')
        self.assertTrue((trash/'files/2.note.txt').exists())
        # If it can't be moved, as when the trash is on another disk, it stays and no note is left.
        (root/'stay').write_text('here')
        with patch('services.files.os.rename', side_effect=OSError(18, 'cross-device')):
            self.assertEqual(self.change('trash', {'path':'stay'})[0], 400)
        self.assertEqual((root/'stay').read_text(), 'here')
        self.assertFalse((trash/'info/stay.trashinfo').exists())

    def test_upload(self):
        app, root = self.writable()
        body = os.urandom(200_000)
        self.assertEqual(self.upload('sub', 'new é.bin', body), 200)
        self.assertEqual((root/'sub/new é.bin').read_bytes(), body)
        self.assertEqual((root/'sub/new é.bin').stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.upload('', 'empty', b''), 200)
        self.assertEqual((root/'empty').read_bytes(), b'')
        def start(name, size):
            return self.change('upload', {'path':'sub', 'name':name, 'size':size})[1]['url']
        def parts():
            return [path.name for path in (root/'sub').iterdir() if path.name.startswith('.upload')]
        # The name is taken while the file is on its way.
        url = start('late', 3)
        (root/'sub/late').write_text('mine')
        self.assertEqual(self.ask(self.connect(), url, b'abc', **{'Content-Type':'application/octet-stream'})[0], 400)
        self.assertEqual((root/'sub/late').read_text(), 'mine')
        # An upload that breaks off leaves nothing. While it runs, only a hidden part is there.
        url = start('broken', 1_000_000)
        with socket.create_connection(('127.0.0.1', self.port), timeout=5) as raw:
            raw.sendall(f'POST {url} HTTP/1.1\r\nHost: 127.0.0.1:{self.port}\r\nOrigin: http://127.0.0.1:{self.port}\r\nX-Dashboard: 1\r\n'
                        f'Authorization: {self.session}\r\nContent-Type: application/octet-stream\r\nContent-Length: 1000000\r\n\r\n'.encode()+b'x'*200_000)
            deadline = time.monotonic()+3
            while not parts() and time.monotonic() < deadline:
                time.sleep(.01)
            self.assertEqual(len(parts()), 1)
            self.assertFalse((root/'sub/broken').exists())
        deadline = time.monotonic()+3
        while parts() and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertEqual(parts(), [])
        self.assertFalse((root/'sub/broken').exists())
        # A disk that fills up.
        with patch('services.files.shutil.disk_usage', return_value=SimpleNamespace(free=1024**3)):
            self.assertEqual(self.upload('', 'full', b'x'), 400)

    def test_large_download(self):
        """A file of many gigabytes is sent without being held in memory, and stops when the launch ends."""
        app, root = self.tree()
        with open(root/'large', 'wb') as file:
            file.truncate(8*1024**3)  # Sparse, so it takes no room on the disk.
        link = self.connect()
        url = json.loads(self.ask(link, '/api/files/open', {'path':'large'})[1])['url']
        link.request('GET', url)
        answer = link.getresponse()
        self.assertEqual(answer.getheader('Content-Length'), str(8*1024**3))
        tracemalloc.start()
        self.addCleanup(tracemalloc.stop)
        for _ in range(100):
            self.assertEqual(len(answer.read(1024**2)), 1024**2)
        self.assertLess(tracemalloc.get_traced_memory()[1], 8*1024**2)
        app.auth.launch()
        received = 0
        with self.assertRaises((http.client.IncompleteRead, ConnectionError)):
            while received < 1024**3:
                piece = answer.read(1024**2)
                if not piece:
                    raise ConnectionError
                received += len(piece)
        self.assertLess(received, 64*1024**2)

    def hwmon(self):
        """A copy of the kernel's files for a Kraken cooler, a motherboard's fan chip and the CPU. Returns its chips, and the writes to them in order."""
        root, writes = self.folder/'hwmon', []
        chips = {'hwmon3': dict(name='coretemp', temp1_label='Package id 0', temp1_input=41000, temp2_label='Core 0', temp2_input=39000),
                 'hwmon7': dict(name='x53', fan1_label='Pump speed', fan1_input=2409, pwm1=230, pwm1_enable=0, temp1_label='Coolant temp', temp1_input=21200),
                 'hwmon8': dict(name='nct6798', fan1_input=900, pwm1=102, pwm1_enable=5, fan2_input=0, pwm2=153, pwm2_enable=5, fan7_input=700, pwm7=128, pwm7_enable=1)}
        for folder, files in chips.items():
            (root/folder).mkdir(parents=True)
            for name, value in files.items():
                (root/folder/name).write_text(f'{value}\n')
        write = Path.write_text
        def record(file, text, *args, **kwargs):
            if file.parent.parent == root:
                writes.append((file.name, text))
            return write(file, text, *args, **kwargs)
        patcher = patch.object(Path, 'write_text', record)
        patcher.start()
        self.addCleanup(patcher.stop)
        return root, writes

    def fans(self, root, on=True):
        switches = Switches(self.folder/'config')
        switches.file.write_text(json.dumps({'fan-control': on}))
        return fans.Fans(self.folder/'config', Events(), switches, fans.Hwmon(root))

    def test_fans_read(self):
        root, writes = self.hwmon()
        found, temps = fans.Hwmon(root).read()
        self.assertEqual(temps, {'CPU': 41, 'Coolant': 21})
        self.assertEqual([(fan['id'], fan['kind'], fan['rpm'], fan['duty'], fan['mode'], fan['settable']) for fan in found], [
            ('x53/1', 'pump', 2409, 90, 'own', True), ('nct6798/1', 'fan', 900, 40, 'automatic', True),
            ('nct6798/2', 'fan', 0, 60, 'automatic', True), ('nct6798/7', 'fan', 700, 50, 'fixed', True)])
        self.assertEqual(writes, [])
        # Files that only an administrator may write, and chips whose modes aren't known.
        with patch('services.fans.writable', return_value=False):
            self.assertFalse(any(fan['settable'] for fan in fans.Hwmon(root).read()[0]))
        (root/'hwmon8/name').write_text('it8792')
        self.assertEqual({(fan['mode'], fan['settable']) for fan in fans.Hwmon(root).read()[0] if fan['chip'] == 'it8792'}, {(None, False)})
        self.assertEqual(fans.Hwmon(self.folder/'none').read(), ([], {}))

    def test_fans_set(self):
        root, writes = self.hwmon()
        service = self.fans(root)
        # A pump is given its power before it goes manual, and a motherboard's fan goes through full power.
        service.set({'id': 'x53/1', 'duty': 60})
        self.assertEqual(writes, [('pwm1', '153'), ('pwm1_enable', '1')])
        writes.clear()
        service.set({'id': 'nct6798/1', 'duty': 30})
        self.assertEqual(writes, [('pwm1_enable', '0'), ('pwm1_enable', '1'), ('pwm1', '76')])
        writes.clear()
        service.set({'id': 'nct6798/1', 'duty': 100})
        service.set({'id': 'nct6798/7', 'duty': 80})
        self.assertEqual(writes, [('pwm1', '255'), ('pwm7', '204')])
        writes.clear()
        # Each goes back to how it was, but a pump can only go back to full power.
        for key in ('x53/1', 'nct6798/1', 'nct6798/7'):
            service.set({'id': key, 'duty': None})
        self.assertEqual(writes, [('pwm1_enable', '0'), ('pwm1_enable', '5'), ('pwm7_enable', '1'), ('pwm7', '128')])
        writes.clear()
        for data in ({'id': 'x53/1', 'duty': 59}, {'id': 'nct6798/1', 'duty': 29}, {'id': 'nct6798/1', 'duty': 101}, {'id': 'nct6798/1', 'duty': 50.0},
                     {'id': 'nct6798/1', 'duty': True}, {'id': 'nct6798/1', 'duty': '50'}, {'id': 'nct6798/9', 'duty': 50}, {'id': '../../etc/1', 'duty': 50},
                     {'id': ['x'], 'duty': 50}, {'duty': 50}, {'id': 'nct6798/1', 'duty': -1}):
            with self.assertRaises(ValueError, msg=data):
                service.set(data)
        with patch('services.fans.writable', return_value=False), self.assertRaises(ValueError):
            service.set({'id': 'nct6798/1', 'duty': 50})
        self.assertEqual((writes, service.held), ([], {}))

    def test_fans_safety(self):
        root, writes = self.hwmon()
        service = self.fans(root)
        def hold():
            service.set({'id': 'nct6798/1', 'duty': 40})
            service.set({'id': 'x53/1', 'duty': 70})
            writes.clear()
        back = [('pwm1_enable', '5'), ('pwm1_enable', '0')]
        def cpu(degrees):
            (root/'hwmon3/temp1_input').write_text(str(degrees*1000))
            writes.clear()
        hold()
        service.step()
        self.assertEqual(writes, [])
        # Heat, once it lasts.
        cpu(90)
        service.step()
        self.assertEqual(writes, [])
        service.step()
        self.assertEqual((writes, service.held), (back, {}))
        self.assertIn('90 °C', service.note)
        with self.assertRaises(ValueError):
            service.set({'id': 'nct6798/1', 'duty': 40})
        cpu(50)
        # No temperatures.
        hold()
        for name in ('hwmon3', 'hwmon7'):
            (root/name/'temp1_label').rename(root/name/'away')
        service.step()
        service.step()
        self.assertEqual((writes, service.held), (back, {}))
        with self.assertRaises(ValueError):
            service.set({'id': 'nct6798/1', 'duty': 40})
        for name in ('hwmon3', 'hwmon7'):
            (root/name/'away').rename(root/name/'temp1_label')
        # The switch.
        hold()
        service.switches.file.write_text('{}')
        service.step()
        self.assertEqual((writes, service.held), (back, {}))
        service.switches.file.write_text('{"fan-control":true}')
        # A fan that stands still goes back alone.
        hold()
        (root/'hwmon8/fan1_input').write_text('0')
        writes.clear()
        for _ in range(fans.PATIENCE):
            self.assertEqual(writes, [])
            service.step()
        self.assertEqual((writes, list(service.held)), (back[:1], ['x53/1']))
        (root/'hwmon8/fan1_input').write_text('900')
        # Readings that fail.
        hold()
        with patch.object(service.source, 'read', side_effect=RuntimeError), self.assertLogs():
            service.step()
        self.assertEqual((sorted(writes), service.held), (sorted(back), {}))
        # One that can't be given back is tried again.
        hold()
        with patch.object(service.source, 'release', side_effect=OSError), self.assertLogs():
            service.release()
        self.assertEqual(len(service.held), 2)
        service.step()
        self.assertEqual((sorted(writes), service.held), (sorted(back), {}))
        # Something else changed the mode, so it is no longer ours to give back.
        hold()
        (root/'hwmon8/pwm1_enable').write_text('5')
        writes.clear()
        service.step()
        self.assertEqual((writes, list(service.held)), ([], ['x53/1']))

    def test_fans_undone(self):
        """Fans held by a run that ended are given back when it stops, and by the next one."""
        root, writes = self.hwmon()
        for finish in (lambda: self.fans(root), lambda: fans.undo(self.folder/'config')):
            self.fans(root).set({'id': 'nct6798/1', 'duty': 40})
            writes.clear()
            with patch.object(fans.Hwmon.__init__, '__defaults__', (str(root),)):
                finish()
            self.assertEqual(writes, [('pwm1_enable', '5')])
            self.assertEqual(json.loads((self.folder/'config/fans.json').read_text()), {})

    def test_fans_served(self):
        app = self.serve()
        link = self.connect()
        self.assertEqual(self.ask(link, '/api/fans/set', {'id':'x53/1', 'duty':80})[0], 403)
        app.switches.file.write_text('{"fan-control":true}')
        self.assertEqual(self.ask(link, '/api/fans/set', {'id':'x53/1', 'duty':80})[0], 200)
        self.assertEqual(self.ask(link, '/api/fans/set', {'id':'x53/1', 'duty':10})[0], 400)
        service = next(service for service in app.services if isinstance(service, fans.Fans))
        with patch.object(app.events, 'watched', return_value=True):
            service.step()
        found = json.loads(app.events.latest['fans'][1])
        # A connector with nothing on it is left out.
        self.assertEqual([(fan['id'], fan['held'], fan['floor']) for fan in found['fans']], [('x53/1', True, 60), ('nct6798/1', False, 30), ('nct6798/2', False, 30)])
        self.assertTrue(found['on'])
        for names, status in (({'x53/1':'CPU pump'}, 200), ({'x':'y'*41}, 400), (['x'], 400)):
            self.assertEqual(self.ask(link, '/api/settings', {'fanNames':names})[0], status)

    def test_gpu_fan(self):
        for fan, expected in (('39', 39), ('[N/A]', None)):
            with patch('services.monitor.subprocess.check_output', return_value=f'NVIDIA GeForce RTX 3070, 3, 24, 512, 8192, {fan}\n'):
                self.assertEqual(monitor.gpu_stats(), dict(name='RTX 3070', load=3, temp=24, used=512, total=8192, fan=expected))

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
        for bad in ({'other':'x'}, {'tiles':'x'}, {'glass':{'card-frost':101}}, {'theme':1}, {'theme':'light', 'hours':[]},
                    {'shell':'1'}, {'shell':-1}, {'shell':True}):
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
        for path in ('/', '/shell/main.js', '/apps/chat/index.js', '/bubble-glass.css', '/inter.woff2', '/albertsans.woff2'):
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
        request.server = object.__new__(server.Server)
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
