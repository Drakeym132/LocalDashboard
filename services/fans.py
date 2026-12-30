"""The server's fans: how fast they turn and, while the fan-control switch is on, how fast they should.

Speeds come from the kernel's hwmon files, which any account can read. Only an administrator can write them until
systemd/allow-fans.sh has been run once. Too little cooling can harm a machine, so every way out leads to more of it:
  - No fan goes below its floor.
  - All fans go back to how they were when the CPU or the coolant gets hot, can't be measured, or the switch is turned
    off, and a fan does when it stops turning.
  - A speed set here lasts only while the dashboard runs. systemd runs this file when it stops, however it stops, and
    starting it does the same in case that didn't happen.
"""
import json
import logging
import sys
import threading
import time
from pathlib import Path

PERIOD = 3
FLOORS = {'fan': 30, 'pump': 60}  # Percent of full power.
HOT = {'CPU': 90, 'Coolant': 50}  # Degrees Celsius.
PATIENCE = 3  # Readings in a row before a fan that stands still counts as stopped, since one takes a moment to start.
OFF, MANUAL = 0, 1


def number(file):
    try:
        return int(file.read_text())
    except (OSError, ValueError):
        return None


def label(file):
    try:
        return file.read_text().strip()
    except OSError:
        return ''


def cooler(chip):
    """Whether this is an NZXT Kraken, whose driver works unlike those of the chips on motherboards."""
    return chip in ('x53', 'z53') or chip.startswith('kraken')


class Hwmon:
    """The fans that the kernel knows. preview.py has samples with the same methods. A fan's ID is its chip and number."""
    def __init__(self, root='/sys/class/hwmon'):
        self.root = Path(root)

    def chips(self):
        # Their folders are numbered anew at each start, so go by name. Only the first of two alike is used.
        found = {}
        for folder in sorted(self.root.glob('hwmon*')):
            found.setdefault(label(folder/'name'), folder)
        return found

    def files(self, key):
        chip, _, channel = key.partition('/')
        folder = self.chips().get(chip)
        if not folder:
            raise OSError('The fan is gone.')
        return folder/f'pwm{channel}', folder/f'pwm{channel}_enable'

    def read(self):
        fans, temps = [], {}
        for chip, folder in self.chips().items():
            for file in sorted(folder.glob('fan[0-9]*_input')):
                channel = file.name[3:-6]
                power, mode = number(folder/f'pwm{channel}'), number(folder/f'pwm{channel}_enable')
                pump = 'pump' in label(folder/f'fan{channel}_label').lower()
                # Other chips may give the modes other meanings.
                known = cooler(chip) or chip.startswith('nct6')
                fans.append(dict(
                    id=f'{chip}/{channel}', chip=chip, kind='pump' if pump else 'fan', name='Pump' if pump else f'Fan {channel}',
                    rpm=number(file), duty=None if power is None else round(power/2.55),
                    mode=None if mode is None or not known else 'fixed' if mode == MANUAL else 'automatic' if mode > MANUAL
                    # A Kraken's driver says off, too, while the cooler follows a setting of its own.
                    else 'own' if cooler(chip) and power != 255 else 'full',
                    settable=known and all(writable(folder/f'pwm{channel}{end}') for end in ('', '_enable'))))
            for file in folder.glob('temp[0-9]*_label'):
                name = {'Package id 0': 'CPU', 'Coolant temp': 'Coolant'}.get(label(file))
                value = number(file.with_name(file.name.replace('label', 'input')))
                if name and value is not None:
                    temps[name] = round(value/1000)
        return fans, temps

    def state(self, key):
        """How a fan is run now, to give to release later."""
        return [number(file) for file in self.files(key)]

    def hold(self, key, duty):
        power, mode = self.files(key)
        value = str(round(duty*2.55))
        if number(mode) != MANUAL:
            if cooler(key.partition('/')[0]):
                # Going manual applies the power it was last given, so give it first.
                power.write_text(value)
                mode.write_text(str(MANUAL))
                return
            # The chip refuses a power until it is manual. Going through off, which is full power, it never slows in between.
            mode.write_text(str(OFF))
            mode.write_text(str(MANUAL))
        power.write_text(value)

    def release(self, key, state):
        power, mode = self.files(key)
        before = state[1]
        # A Kraken can't be told to go back to its own setting. Off is full power.
        if cooler(key.partition('/')[0]) or before is None or before == OFF:
            return mode.write_text(str(OFF))
        try:
            mode.write_text(str(before))
            if before == MANUAL:
                power.write_text(str(state[0]))
        except (OSError, TypeError):
            mode.write_text(str(OFF))


def writable(file):
    try:
        with file.open('r+'):
            return True
    except OSError:
        return False


class Fans:
    def __init__(self, directory, events, switches, source=None):
        self.events = events
        self.switches = switches
        self.source = source or Hwmon()
        self.lock = threading.RLock()
        self.file = directory/'fans.json'
        self.seen = set()  # Fans that have turned. The rest are connectors with nothing on them.
        self.still = {}  # By fan held here: how many readings in a row it stood still.
        self.stuck = set()  # Fans that couldn't be given back yet.
        self.hot = 0
        self.note = ''
        # By fan held here: how it was run before. Kept in a file so that a later run can undo it.
        try:
            self.held = json.loads(self.file.read_text())
        except (OSError, ValueError):
            self.held = {}
        self.release()
        self.routes = {'POST /api/fans/set': switches.guard('fan-control', self.set)}
        self.workers = [self.run]

    def save(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        draft = self.file.with_suffix('.tmp')
        draft.write_text(json.dumps(self.held))
        draft.replace(self.file)

    def release(self, *keys, note=''):
        """Give these fans back, or all of them. One that can't be is tried again at the next reading."""
        with self.lock:
            if not self.held:
                return
            for key in keys or list(self.held):
                if key not in self.held:
                    continue
                try:
                    self.source.release(key, self.held[key])
                except OSError:
                    logging.exception('Could not give back %s', key)
                    self.stuck.add(key)
                    continue
                del self.held[key]
                self.still.pop(key, None)
                self.stuck.discard(key)
            self.note = note
            self.save()

    def set(self, data):
        key, duty = data.get('id'), data.get('duty')
        with self.lock:
            fans, temps = self.source.read()
            fan = next((fan for fan in fans if fan['id'] == key), None)
            if not fan:
                raise ValueError('This fan is no longer there.')
            if duty is None:
                if key in self.held:
                    self.release(key)
            else:
                if type(duty) is not int or not FLOORS[fan['kind']] <= duty <= 100:
                    raise ValueError(f"Choose from {FLOORS[fan['kind']]} to 100 percent.")
                if not fan['settable']:
                    raise ValueError('The dashboard may not change this fan. See Fans in the README.')
                trouble = self.trouble(temps)
                if trouble:
                    raise ValueError(trouble+(' Try again once it is cooler.' if temps else ''))
                if key not in self.held:
                    # Before the change, so that nothing can come between that leaves it unknown.
                    self.held[key] = self.source.state(key)
                    self.save()
                try:
                    self.source.hold(key, duty)
                except OSError:
                    self.release(key)
                    raise ValueError('The fan did not accept this speed.') from None
                self.note = ''
                self.still.pop(key, None)
                self.stuck.discard(key)
            self.publish(*self.source.read())
        return {}

    def trouble(self, temps):
        """Why no fan should be held now, or an empty string."""
        if not temps:
            return 'No temperature can be read, so fans can’t be set.'
        for name, limit in HOT.items():
            if temps.get(name, 0) >= limit:
                return f'{name} is at {temps[name]} °C.'
        return ''

    def watch(self, fans, temps):
        """Give back what should no longer be held."""
        if not self.held:
            return
        if self.stuck:
            self.release(*self.stuck, note=self.note)
        if not self.switches.view()['fan-control']:
            return self.release(note='Fan control was turned off, so the fans went back.')
        # One high reading can be a blip.
        trouble = self.trouble(temps)
        self.hot = self.hot+1 if trouble else 0
        if self.hot > 1:
            return self.release(note=trouble+' The fans went back to how they were.')
        for fan in fans:
            key = fan['id']
            if key not in self.held:
                continue
            self.still[key] = 0 if fan['rpm'] else self.still.get(key, 0)+1
            if self.still[key] >= PATIENCE:
                self.release(key, note=f"A fan stopped at {fan['duty']}%, so it went back.")
        # Unplugged, or taken over by something else.
        gone = [key for key in self.held if not any(fan['id'] == key and fan['mode'] == 'fixed' for fan in fans)]
        for key in gone:
            del self.held[key]
            self.stuck.discard(key)
        if gone:
            self.save()

    def publish(self, fans, temps):
        self.seen.update(fan['id'] for fan in fans if fan['rpm'])
        if not self.events.watched('fans'):
            return
        self.events.publish('fans', dict(
            fans=[dict(fan, held=fan['id'] in self.held, floor=FLOORS[fan['kind']]) for fan in fans if fan['id'] in self.seen],
            temps=temps, on=self.switches.view()['fan-control'], note=self.note))

    def step(self):
        with self.lock:
            try:
                found, before = self.source.read(), list(self.held)
                self.watch(*found)
                self.publish(*found if before == list(self.held) else self.source.read())
            except Exception:
                logging.exception('Reading fans failed')
                self.release(note='The fans could not be read, so they went back to how they were.')

    def run(self):
        while True:
            # A held fan is looked after whether or not a page is there.
            self.events.wait_for_watcher('fans', PERIOD)
            watched = self.events.watched('fans')
            if watched or self.held:
                self.step()
            if not watched:
                # Otherwise the next page to ask would first be shown old speeds.
                self.events.forget('fans')
                continue
            time.sleep(PERIOD)


def undo(directory):
    """Give back the fans that a run of the dashboard held."""
    from services.events import Events
    from services.switches import Switches
    Fans(directory, Events(), Switches(directory))


if __name__ == '__main__':
    undo(Path(sys.argv[1]))
