"""Sign-in. Whoever can log in to the server over SSH may open the dashboard, for as long as the launcher runs.

The launcher runs launch.py on the server, which starts a launch and prints a token that works once. The page trades
the token for a session, which it sends as a header with every request. It is not a cookie, because browsers send those
to every port of 127.0.0.1, and other programs can listen there.

There is one launch at a time. A new one, or the end of this one, ends its session. So a secret that reached another
program after the tunnel closed is of no use when the tunnel is back.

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


def digest(secret):
    return hashlib.sha256(secret.encode(errors='replace')).hexdigest()


class Auth:
    """The launch is kept in a file, which launch.py and the server share. It holds only digests of the
    token and the session. The proof is there as it is, since the server has to use it, but it lets nobody in."""
    def __init__(self, file):
        self.file = file
        self.routes = {'GET /api/(proof/[A-Za-z0-9_-]{20,64})': self.answer}

    def read(self):
        try:
            return json.loads(self.file.read_text())
        except (FileNotFoundError, ValueError):
            return {}

    @contextlib.contextmanager
    def locked(self):
        """Hold off the other process, and this one's other threads, while the file changes."""
        file = os.open(self.file.with_suffix('.lock'), os.O_WRONLY | os.O_CREAT, 0o600)
        try:
            fcntl.flock(file, fcntl.LOCK_EX)
            yield
        finally:
            os.close(file)

    def write(self, launch):
        draft = self.file.with_suffix('.tmp')
        draft.unlink(missing_ok=True)
        with os.fdopen(os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as out:
            json.dump(launch, out)
        draft.replace(self.file)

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

    def prove(self, question):
        """The answer to a page's question that only this server and that page can work out."""
        proof = self.read().get('proof')
        if not proof:
            raise ValueError('Open SignalLab.command again, since this sign-in is from before an update.')
        return hmac.new(proof.encode(), question.encode(), hashlib.sha256).hexdigest()

    def answer(self, question):
        """For a page that is about to send something private. Other uses of prove start their questions differently."""
        return {'proof': self.prove(question)}

    def current(self):
        """What identifies the launch's session, or '' before signing in. It can't be used to sign in."""
        return self.read().get('session', '')

    def signed_in(self, header):
        """Whether an Authorization header holds the launch's session."""
        kind, _, session = (header or '').partition(' ')
        return kind == 'Bearer' and hmac.compare_digest(digest(session), self.current())
