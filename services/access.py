"""What the Access card shows and does: the switches, the browsers that are signed in, and the passkeys.

Turning a switch on takes a passkey, or the password and a new code. Adding a passkey takes the password and a code. So a page that
someone left open, or a session that was stolen, can do neither. Turning one off, signing a browser out or removing a passkey only
makes things safer and takes nothing.
"""
import itertools

from services.login import device


class Access:
    def __init__(self, events, auth, switches):
        self.events = events
        self.auth = auth
        self.switches = switches
        self.changes = itertools.count(1)
        self.routes = {'GET /api/access': self.view, 'POST /api/access/switch': self.switch, 'POST /api/access/signout': self.sign_out,
                       'POST /api/access/challenge': self.challenge, 'POST /api/access/passkey/ask': self.ask, 'POST /api/access/passkey/add': self.add,
                       'POST /api/access/passkey/remove': self.remove}
        self.tell()

    def tell(self):
        """Have open cards ask again. The answer differs for each browser, so it can't be in the event."""
        self.events.publish('access', next(self.changes))

    def view(self):
        launch, login, here = self.auth.read(), self.auth.login, self.auth.current()
        found = [dict({name: one[name] for name in ('id', 'name', 'seen', 'ends')}, here=key == here)
                 for key, one in (login.devices() if login else {}).items()]
        found.sort(key=lambda one: (not one['here'], -one['seen']))
        if launch.get('session'):
            found.insert(0, dict(id='launch', name='SSH launcher', seen=None, ends=None, here=launch['session'] == here))
        return dict(login=bool(login and login.ready()), switches=self.switches.view(), devices=found,
                    passkeys=[{name: one[name] for name in ('id', 'name', 'made', 'seen')} for one in (login.passkeys() if login else {}).values()])

    def login(self):
        if not self.auth.login or not self.auth.login.ready():
            raise ValueError('Set up a password on the server first. See Sign-in in the README.')
        return self.auth.login

    def purpose(self, what):
        """What a passkey is asked for, by this browser alone."""
        return f'{what}/{self.auth.current()}'

    def challenge(self, data):
        """Something for a passkey to sign that turns on one switch."""
        name = data.get('name')
        if name not in self.switches.view():
            raise ValueError('Invalid request.')
        return dict(challenge=self.login().challenge(self.purpose('switch/'+name)))

    def ask(self, data):
        """What a browser needs to make a passkey, for the password and a code."""
        login = self.login()
        if not self.auth.site():
            raise ValueError("Passkeys don't work at this address. Use the server's name.")
        login.check(data.get('password'), data.get('code'), self.auth.who())
        return dict(challenge=login.challenge(self.purpose('add')), user=login.user(), known=list(login.passkeys()))

    def add(self, data):
        self.login().add_passkey(data.get('passkey'), self.purpose('add'), self.auth.site(), device(self.auth.agent()))
        self.tell()
        return {}

    def remove(self, data):
        if not isinstance(data.get('id'), str) or not self.login().drop_passkey(data['id']):
            raise ValueError('That passkey has already been removed.')
        self.tell()
        return {}

    def switch(self, data):
        name, on = data.get('name'), data.get('on')
        if name not in self.switches.view() or type(on) is not bool:
            raise ValueError('Invalid request.')
        if on:
            login = self.login()
            if 'passkey' in data:
                login.passkey(data['passkey'], self.purpose('switch/'+name), self.auth.site())
            else:
                login.check(data.get('password'), data.get('code'), self.auth.who())
        self.switches.set(name, on)
        self.tell()
        return self.view()

    def sign_out(self, data):
        name = data.get('id')
        if name == 'launch':
            self.auth.finish(self.auth.read().get('id'))
        elif not isinstance(name, str) or not self.auth.login or not self.auth.login.forget(name):
            raise ValueError('That browser is no longer signed in.')
        self.tell()
        return {}
