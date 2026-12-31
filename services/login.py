"""The password, codes and passkeys for signing in on the home network, and the devices that are signed in.

Signing in takes the password and a code: the six digits that an authenticator app shows, or one of the recovery codes for
when the app is lost. Each code works once. A passkey does the work of both, once it has been added with them.

login.json holds nothing that lets anyone in. The key that the authenticator app shares is locked with the password,
because the Codex chat can read the account's files, and a page that is signed in can ask it to. With the key in the
open, such a page could work out codes and turn on a switch by itself. Of a passkey, only the public half is here.
"""
import base64
import hashlib
import hmac
import logging
import re
import secrets
import struct
import subprocess
import threading
import time
import unicodedata

from services import passkeys
from services.auth import Kept, digest

ROUNDS = 600_000
SHORTEST = 10
STEP = 30  # Seconds that an authenticator app shows each code.
LASTS = 30*86400
DEVICES = 20
RECOVERY = 8
PASSKEYS = 20
ASKED = 180  # Seconds to answer when asked for a passkey.
# After this many wrong tries, each further one from the same address has to wait, twice as long every time.
FREE, WAIT, LONGEST = 5, 30, 900
WRONG = 'Wrong password or code. Each code works once, so if you just used this one, wait for the next.'
UNKNOWN = "This passkey didn't work. Try again, or use your password and a code."


class Refused(ValueError):
    pass


def stretch(password, salt):
    """A key that takes a while to work out from the password, so that guessing from a copy of the file is slow."""
    return hashlib.pbkdf2_hmac('sha256', unicodedata.normalize('NFKC', password).encode(errors='replace'), salt, ROUNDS)


def derive(key, purpose):
    return hmac.new(key, purpose.encode(), hashlib.sha256).digest()


def seal(key, data):
    """Lock 20 random bytes with a key, or unlock them. The key has a new salt each time, so this pad is used once."""
    return bytes(a ^ b for a, b in zip(data, derive(key, 'seal')))


def six(secret, step):
    """The code that an authenticator app shows in one 30-second step (RFC 6238)."""
    found = hmac.new(secret, struct.pack('>Q', step), hashlib.sha1).digest()
    start = found[-1] & 15
    return f"{(struct.unpack('>I', found[start:start+4])[0] & 0x7fffffff) % 1_000_000:06}"


def device(agent):
    """A name for a browser, such as Safari on Mac, from what it says of itself."""
    def first(names):
        return next((name for mark, name in names if mark in (agent or '')), None)
    browser = first((('Edg', 'Edge'), ('Firefox', 'Firefox'), ('FxiOS', 'Firefox'), ('CriOS', 'Chrome'), ('Chrome', 'Chrome'), ('Safari', 'Safari')))
    system = first((('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Android', 'Android'), ('Macintosh', 'Mac'), ('Windows', 'Windows'), ('Linux', 'Linux')))
    return f'{browser or "A browser"} on {system}' if system else browser or 'Unknown browser'


class Login(Kept):
    def __init__(self, file):
        super().__init__(file)
        self.checking = threading.Lock()
        self.mark = secrets.token_bytes(32)
        self.answered = {}  # Challenges that were used, and when they run out.
        self.tries = {}  # By address: how many wrong ones in a row, until when to wait, and when the last one was.

    def ready(self):
        """Whether a password has been set up."""
        return 'check' in self.read()

    def draft(self, password):
        """What to keep for a new password, with the authenticator's key and the recovery codes, which are kept nowhere."""
        if len(password) < SHORTEST:
            raise ValueError(f'Use at least {SHORTEST} characters.')
        salt, secret = secrets.token_bytes(16), secrets.token_bytes(20)
        key = stretch(password, salt)
        codes = [base64.b32encode(secrets.token_bytes(7)).decode()[:10] for _ in range(RECOVERY)]
        return (dict(salt=salt.hex(), check=derive(key, 'check').hex(), secret=seal(key, secret).hex(), used=0,
                     recovery=[derive(key, 'recovery '+code).hex() for code in codes], devices={}, passkeys={}),
                secret, [f'{code[:5]}-{code[5:]}' for code in codes])

    def create(self, kept):
        """Start using a draft. Every device is signed out, and passkeys no longer work."""
        with self.locked():
            self.write(kept)

    def remove(self):
        with self.locked():
            self.file.unlink(missing_ok=True)

    def check(self, password, code, who):
        """Refuse unless both are right, and use up the code."""
        # One at a time, so that many tries at once can neither get past the limit nor keep the server busy.
        if not self.checking.acquire(timeout=5):
            raise Refused('Too many tries at once. Try again in a moment.')
        try:
            now = time.monotonic()
            self.tries = {key: tried for key, tried in self.tries.items() if tried[2] > now-2*LONGEST}
            count, until, _ = self.tries.get(who, (0, 0, 0))
            if until > now:
                raise Refused(f'Too many wrong tries. Wait {self.words(until-now)}.')
            if not isinstance(password, str) or not isinstance(code, str) or not self.fits(password, code):
                count += 1
                wait = min(LONGEST, WAIT*2**min(count-FREE, 10)) if count >= FREE else 0
                now = time.monotonic()
                self.tries[who] = (count, now+wait, now)
                raise Refused(WRONG)
            self.tries.pop(who, None)
        finally:
            self.checking.release()

    @staticmethod
    def words(seconds):
        return f'{int(seconds)+1} seconds' if seconds < 90 else f'{round(seconds/60)} minutes'

    def fits(self, password, code):
        kept = self.read()
        if 'check' not in kept:
            raise Refused('No password has been set up. Run login.py on the server.')
        key = stretch(password, bytes.fromhex(kept['salt']))
        if not hmac.compare_digest(derive(key, 'check').hex(), kept['check']):
            return False
        code = re.sub(r'[\s-]', '', code).upper()
        with self.locked():
            # It may have changed while the password was checked.
            now = self.read()
            if now.get('salt') != kept['salt']:
                return False
            if re.fullmatch('[0-9]{6}', code):
                secret, step = seal(key, bytes.fromhex(now['secret'])), int(time.time()//STEP)
                # A clock may be a little off, so the codes before and after count too.
                found = next((at for at in (step-1, step, step+1) if at > now['used'] and hmac.compare_digest(six(secret, at), code)), None)
                if not found:
                    return False
                now['used'] = found
            else:
                mark = derive(key, 'recovery '+code).hex()
                if mark not in now['recovery']:
                    return False
                now['recovery'].remove(mark)
            self.write(now)
        return True

    def sign_in(self, password, code, who, name):
        """A session and its proof for a device, if the password and the code are right."""
        self.check(password, code, who)
        return self.admit(name)

    def admit(self, name):
        """A session and its proof for a device that has shown it may have one."""
        session, proof, now = secrets.token_urlsafe(32), secrets.token_urlsafe(32), int(time.time())
        with self.locked():
            kept = self.read()
            if 'check' not in kept:
                raise Refused(WRONG)
            devices = {key: one for key, one in kept['devices'].items() if one['ends'] > now}
            for key in sorted(devices, key=lambda key: devices[key]['seen'])[:max(0, len(devices)-DEVICES+1)]:
                del devices[key]
            devices[digest(session)] = dict(id=secrets.token_hex(8), name=name, made=now, seen=now, ends=now+LASTS, proof=proof)
            self.write(dict(kept, devices=devices))
        return dict(session=session, proof=proof)

    def device(self, key):
        """The device with a session, by its digest, or None. Notes about once an hour that it is in use."""
        found, now = self.read().get('devices', {}).get(key), int(time.time())
        if not found or found['ends'] <= now:
            return None
        if now-found['seen'] >= 3600:
            with self.locked():
                kept = self.read()
                if key in kept.get('devices', {}):
                    kept['devices'][key]['seen'] = now
                    self.write(kept)
        return found

    def devices(self):
        now = time.time()
        return {key: one for key, one in self.read().get('devices', {}).items() if one['ends'] > now}

    def forget(self, name):
        """Sign out the device with this ID. Returns whether there was one."""
        with self.locked():
            kept = self.read()
            left = {key: one for key, one in kept.get('devices', {}).items() if one['id'] != name}
            if len(left) == len(kept.get('devices', {})):
                return False
            self.write(dict(kept, devices=left))
            return True

    def seal_challenge(self, purpose, body):
        return hmac.new(self.mark, purpose.encode()+b'\0'+body, hashlib.sha256).digest()

    def challenge(self, purpose):
        """Random bytes for a passkey to sign, good for one purpose and a short while.

        They carry their own proof that they came from here, so nothing is kept for whoever asks and never answers.
        """
        body = secrets.token_bytes(16)+struct.pack('>Q', int(time.time())+ASKED)
        return passkeys.pack(body+self.seal_challenge(purpose, body))

    def answer(self, challenge, purpose):
        """Use up a challenge. Raises ValueError unless it is one for this purpose that is still good."""
        raw, now = passkeys.unpack(challenge), time.time()
        if len(raw) != 56 or not hmac.compare_digest(raw[24:], self.seal_challenge(purpose, raw[:24])):
            raise ValueError
        ends = struct.unpack('>Q', raw[16:24])[0]
        with self.checking:
            self.answered = {key: at for key, at in self.answered.items() if at > now}
            if ends <= now or raw in self.answered:
                raise ValueError
            self.answered[raw] = ends

    def passkey(self, found, purpose, site):
        """Refuse unless a passkey added here signed a challenge for this purpose, on this site."""
        try:
            if not site:
                raise ValueError
            name = found['id']
            # Whoever doesn't know a passkey's ID, which is long and random, gets no further, so this needs no limit.
            kept = self.read()['passkeys'][name]
            challenge, count = passkeys.used(found, kept['key'], site)
            self.answer(challenge, purpose)
            with self.locked():
                now = self.read()
                one = now['passkeys'][name]
                # Passkeys that count their uses only ever count up. One that doesn't may have been copied.
                if one['key'] != kept['key'] or (count or one['count']) and count <= one['count']:
                    raise ValueError
                one.update(count=count, seen=int(time.time()))
                self.write(now)
        except (OSError, subprocess.SubprocessError):
            logging.exception('A passkey could not be checked')
            raise Refused(UNKNOWN) from None
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
            raise Refused(UNKNOWN) from None

    def sign_in_passkey(self, found, site, name):
        self.passkey(found, 'signin', site)
        return self.admit(name)

    def user(self):
        """What passkeys of this password are filed under. A new one on the same device replaces the last."""
        return passkeys.pack(hashlib.sha256(bytes.fromhex(self.read()['salt'])).digest()[:16])

    def add_passkey(self, found, purpose, site, name):
        """Keep a new passkey, made for a challenge that was only given out for the password and a code."""
        try:
            if not site:
                raise ValueError
            challenge, key, public = passkeys.made(found, site)
            self.answer(challenge, purpose)
        except (ValueError, TypeError, AttributeError, RecursionError):
            raise Refused("This passkey couldn't be added. Try again.") from None
        with self.locked():
            kept = self.read()
            if 'check' not in kept:
                raise Refused('No password has been set up. Run login.py on the server.')
            mine = kept.setdefault('passkeys', {})
            if key in mine or len(mine) >= PASSKEYS:
                raise Refused('This passkey is already here.' if key in mine else f'There are already {PASSKEYS} passkeys. Remove one first.')
            now = int(time.time())
            mine[key] = dict(id=secrets.token_hex(8), name=name, key=public, count=0, made=now, seen=None)
            self.write(kept)

    def passkeys(self):
        return self.read().get('passkeys', {})

    def drop_passkey(self, name):
        """Stop accepting the passkey with this ID. Returns whether there was one."""
        with self.locked():
            kept = self.read()
            left = {key: one for key, one in kept.get('passkeys', {}).items() if one['id'] != name}
            if len(left) == len(kept.get('passkeys', {})):
                return False
            self.write(dict(kept, passkeys=left))
            return True
