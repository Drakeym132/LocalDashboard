"""Sign-in, in either of two ways.

Over SSH, whoever can log in to the server may open the dashboard, for as long as the launcher runs. The launcher runs
launch.py on the server, which starts a launch and prints a token that works once. The page trades the token for a
session. There is one launch at a time. A new one, or the end of this one, ends its session. So a secret that reached
another program after the tunnel closed is of no use when the tunnel is back.

On the home network, a password and a code, or a passkey, sign a device in for a month. login.py sets them up, and login.Login keeps them.

Either way the page sends its session as a header with every request. It is not a cookie, because browsers send those
to every port of an address, and other programs can listen there.

Such a program could also pose as the server to a page that is still open. So signing in gives the page a second secret,
the proof, which it never sends back. An answer that depends on it can only come from the server.
"""
import contextlib
import fcntl
import hashlib
import hmac
import json
import os
import secrets
import threading


def digest(secret):
    return hashlib.sha256(secret.encode(errors='replace')).hexdigest()


class Kept:
    """A private JSON file that the server shares with a program run by hand."""
    def __init__(self, file):
        self.file = file

    def read(self):
        try:
            found = json.loads(self.file.read_text())
        except (FileNotFoundError, ValueError):
            return {}
        return found if isinstance(found, dict) else {}

    @contextlib.contextmanager
    def locked(self):
        """Hold off the other process, and this one's other threads, while the file changes."""
        file = os.open(self.file.with_suffix('.lock'), os.O_WRONLY | os.O_CREAT, 0o600)
        try:
            fcntl.flock(file, fcntl.LOCK_EX)
            yield
        finally:
            os.close(file)

    def write(self, data):
        draft = self.file.with_suffix('.tmp')
        draft.unlink(missing_ok=True)
        with os.fdopen(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as out:
            json.dump(data, out)
        draft.replace(self.file)


class Auth(Kept):
    """The launch is kept in a file, which launch.py and the server share. It holds only digests of the
    token and the session. The proof is there as it is, since the server has to use it, but it lets nobody in.

    login is the Login with the devices that signed in by password, if there is one."""
    def __init__(self, file, login=None):
        super().__init__(file)
        self.login = login
        # Whose request this thread is answering. Each connection has a thread of its own.
        self.here = threading.local()
        self.routes = {'GET /api/(proof/[A-Za-z0-9_-]{20,64})': self.answer}

    def launch(self):
        """Start a launch, ending the one before. Returns its ID and its token."""
        key, token = secrets.token_hex(8), secrets.token_urlsafe(32)
        with self.locked():
            self.write(dict(id=key, token=digest(token)))
        return key, token

    def finish(self, key):
        """End a launch, unless another has replaced it. A lost connection can take hours to be noticed."""
        with self.locked():
            if self.read().get('id') == key:
                self.file.unlink()

    def sign_in(self, token):
        """A session and its proof in exchange for the launch's token, or None. The token is then used up."""
        with self.locked():
            launch = self.read()
            if not isinstance(token, str) or not hmac.compare_digest(digest(token), launch.get('token', '')):
                return None
            session, proof = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
            self.write(dict(id=launch['id'], session=digest(session), proof=proof))
            return dict(session=session, proof=proof)

    def held(self, key):
        """What is known of a session that is still good, by its digest, or None."""
        if not key:
            return None
        launch = self.read()
        if hmac.compare_digest(key, launch.get('session', '')):
            return launch
        return self.login.device(key) if self.login else None

    def signed_in(self, header, who='', site='', agent=''):
        """Whether an Authorization header holds a session. who is the address that the request came from, site is what the
        page's own address starts with if passkeys work there, and agent is what the browser says of itself."""
        kind, _, session = (header or '').partition(' ')
        key = digest(session) if kind == 'Bearer' else ''
        self.here.who, self.here.site, self.here.agent = who, site, agent
        self.here.key = key if self.held(key) else ''
        return bool(self.here.key)

    def current(self):
        """What identifies the session whose request this is, or '' for none. It can't be used to sign in."""
        return getattr(self.here, 'key', '')

    def who(self):
        return getattr(self.here, 'who', '')

    def site(self):
        return getattr(self.here, 'site', '')

    def agent(self):
        return getattr(self.here, 'agent', '')

    def prove(self, question):
        """The answer to a page's question that only this server and that page can work out."""
        proof = (self.held(self.current()) or {}).get('proof')
        if not proof:
            raise ValueError('Sign in again, since this sign-in is from before an update.')
        return hmac.new(proof.encode(), question.encode(), hashlib.sha256).hexdigest()

    def answer(self, question):
        """For a page that is about to send something private. Other uses of prove start their questions differently."""
        return {'proof': self.prove(question)}
