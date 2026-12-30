"""Switches for what could change the server. Each is off until its line in switches.json says true.

They can only be changed by editing that file on the server, so nothing that reaches the page can turn one on.
An edit takes effect at once.
"""
import functools
import json

NAMES = ('file-writes', 'terminal', 'process-control', 'fan-control')


class SwitchedOff(Exception):
    pass


class Switches:
    def __init__(self, directory):
        directory.mkdir(parents=True, exist_ok=True)
        self.file = directory/'switches.json'
        if not self.file.exists():
            self.file.write_text(json.dumps(dict.fromkeys(NAMES, False), indent=2)+'\n')
        self.routes = {'GET /api/switches': self.view}

    def view(self):
        try:
            found = json.loads(self.file.read_text())
        except (OSError, ValueError):
            found = {}
        if not isinstance(found, dict):
            found = {}
        # Anything but true, such as "false" in quotes, is off.
        return {name: found.get(name) is True for name in NAMES}

    def check(self, name):
        """Raise SwitchedOff, which the page is sent as a 403, unless the switch is on."""
        if not self.view()[name]:
            raise SwitchedOff(f'Turned off on the server. Set "{name}" to true in switches.json to allow it.')

    def guard(self, name, action):
        """The action, for use as a route, that refuses while the switch is off."""
        if name not in NAMES:
            raise ValueError(f'No switch is called {name}.')
        @functools.wraps(action)
        def guarded(*args):
            self.check(name)
            return action(*args)
        return guarded
