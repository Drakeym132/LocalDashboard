"""The card layout and display settings, kept here so that every browser shows the same dashboard."""
import json
import threading


def text(value):
    return isinstance(value, str) and len(value) <= 40


def number(value):
    return type(value) is int and value >= 0


def path(value):
    return isinstance(value, str) and len(value) <= 4096


def cards(value):
    return isinstance(value, list) and len(value) <= 100


def levels(value):
    return isinstance(value, dict) and all(type(v) is int and 0 <= v <= 100 for v in value.values())


def flag(value):
    return isinstance(value, bool)


def point(value):
    return isinstance(value, list) and len(value) == 2 and all(type(v) in (int, float) for v in value)


# The page decides what a value means, and falls back to its defaults for one that it doesn't know.
# Each launch has its own port, and browsers keep storage by port, so even what belongs to one window is kept here:
# the open chat, folder and shell, which services are listed, the charts' ranges, and whether and where the Glass tile is open.
KEYS = dict(tiles=cards, glass=levels, place=text, scene=text, theme=text, hours=text, temp=text,
            chat=text, range=text, activityRange=text, networkRange=text, glassOpen=flag, glassAt=point, folder=path, units=text, shell=number)


class Settings:
    def __init__(self, directory, events):
        directory.mkdir(parents=True, exist_ok=True)
        self.file = directory/'settings.json'
        self.events = events
        self.lock = threading.Lock()
        # The revision grows with each change, so that a page can tell which of two answers is newer.
        self.saved = json.loads(self.file.read_text()) if self.file.exists() else dict(revision=0, values={})
        self.routes = {'GET /api/settings': self.view, 'POST /api/settings': self.change}
        events.publish('settings', self.saved)

    def view(self):
        return self.saved

    def change(self, changes):
        """Save the values given and leave the others alone. None removes a value."""
        for key, value in changes.items():
            if key not in KEYS or value is not None and not KEYS[key](value):
                raise ValueError('Invalid settings.')
        with self.lock:
            values = {k: v for k, v in {**self.saved['values'], **changes}.items() if v is not None}
            saved = dict(revision=self.saved['revision']+1, values=values)
            draft = self.file.with_suffix('.tmp')
            draft.write_text(json.dumps(saved))
            draft.replace(self.file)
            self.saved = saved
            self.events.publish('settings', saved)
            return saved
