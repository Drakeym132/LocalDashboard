"""Switches for what could change the server. Each is off until its line in switches.json says true.

They are changed by editing that file on the server, or from the Access card, which takes the password and a new code to turn
one on. Being signed in is not enough. A change takes effect at once.
"""
import functools
import json
import threading

# Each with what the Access card calls it.
NAMES = {'file-writes': 'Change files', 'terminal': 'Terminal', 'process-control': 'process-control', 'fan-control': 'Fan control'}


class SwitchedOff(Exception):
    pass


class Switches:
    def __init__(self, directory):
        directory.mkdir(parents=True, exist_ok=True)
        self.file = directory/'switches.json'
        self.lock = threading.Lock()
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

    def set(self, name, on):
        """Turn a switch on or off. Whoever calls this has checked that it is allowed."""
        with self.lock:
            draft = self.file.with_suffix('.tmp')
            draft.write_text(json.dumps({**self.view(), name: on}, indent=2)+'\n')
            draft.replace(self.file)

    def check(self, name):
        """Raise SwitchedOff, which the page is sent as a 403, unless the switch is on."""
        if not self.view()[name]:
            raise SwitchedOff(f'This is turned off. Turn on {NAMES[name]} in the Access card to allow it.')

    def guard(self, name, action):
        """The action, for use as a route, that refuses while the switch is off."""
        if name not in NAMES:
            raise ValueError(f'No switch is called {name}.')
        @functools.wraps(action)
        def guarded(*args):
            self.check(name)
            return action(*args)
        return guarded
