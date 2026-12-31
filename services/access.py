"""What the Access card shows and does: the switches, and the browsers that are signed in.

Turning a switch on takes the password and a new code, so a page that someone left open, or a session that was stolen, can't
do it. Turning one off, or signing a browser out, only makes things safer and takes neither.
"""
import itertools


class Access:
    def __init__(self, events, auth, switches):
        self.events = events
        self.auth = auth
        self.switches = switches
        self.changes = itertools.count(1)
        self.routes = {'GET /api/access': self.view, 'POST /api/access/switch': self.switch, 'POST /api/access/signout': self.sign_out}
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
        return dict(login=bool(login and login.ready()), switches=self.switches.view(), devices=found)

    def switch(self, data):
        name, on = data.get('name'), data.get('on')
        if name not in self.switches.view() or type(on) is not bool:
            raise ValueError('Invalid request.')
        if on:
            if not self.auth.login or not self.auth.login.ready():
                raise ValueError('Set up a password on the server first. See Sign-in in the README.')
            self.auth.login.check(data.get('password'), data.get('code'), self.auth.who())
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
