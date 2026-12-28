"""The server's services and their logs, for looking only. Nothing here starts, stops or changes one.

There are two sets: the user's own, which systemctl calls --user, and the system's. The system's logs need the account
to be in the adm or systemd-journal group. Commands and environments are left out, because they can hold passwords.
"""
import json
import logging
import os
import re
import select
import subprocess
import time
import urllib.parse

PERIOD = 5
# Only writing shows that a page has gone, and through the tunnel it takes a few times. Until then its journalctl goes on.
HEARTBEAT = 3
COUNT = 200  # Log entries to send at a time.
LONGEST = 10000  # Characters to send of one entry.
SCOPES = ('user', 'system')
LEVELS = {'all': (), 'warnings': ('--priority=warning',)}
PROPERTIES = ('Description', 'LoadState', 'ActiveState', 'SubState', 'UnitFileState', 'MainPID', 'MemoryCurrent', 'StateChangeTimestamp',
              'NRestarts', 'Result')
FIELDS = '--output-fields=MESSAGE,PRIORITY,SYSLOG_IDENTIFIER,_PID'
# Without * ? and [, which journalctl takes for patterns.
NAME = re.compile(r'(?!-)[A-Za-z0-9:_.@\\-]{1,247}\.service')
CURSOR = re.compile('[a-z0-9=;]{1,300}')
# Color codes, then anything else that would not show.
CODES = re.compile('\x1b\\[[0-9;?]*[@-~]|[\x00-\x08\x0b-\x1f\x7f-\x9f]')


def run(*command):
    try:
        return subprocess.run(command, capture_output=True, text=True, errors='replace', stdin=subprocess.DEVNULL, timeout=8, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        logging.exception('%s failed', command[0])
        raise ValueError('The server could not read this.') from None


def title(description):
    """A service's description. systemd-run makes its whole command the description, so leave that out."""
    return 'Started with systemd-run' if description.startswith('[systemd-run]') else description


def text(value):
    """A journal field as text. One that isn't valid text is a list of bytes, and one given twice is a list of values."""
    if isinstance(value, list):
        value = bytes(value).decode(errors='replace') if all(type(v) is int for v in value) else ' '.join(map(text, value))
    return CODES.sub('', value or '')[:LONGEST]


def entry(line):
    row = json.loads(line)
    priority = row.get('PRIORITY')
    return dict(cursor=row['__CURSOR'], time=int(row['__REALTIME_TIMESTAMP'])/1e6, text=text(row.get('MESSAGE')),
                source=text(row.get('SYSLOG_IDENTIFIER')), pid=text(row.get('_PID')),
                priority=int(priority) if priority in list('01234567') else 6)


class Systemd:
    """Asks systemctl and journalctl. preview.py has a source of sample services with the same methods."""
    def units(self, scope):
        """Every service, whether or not systemd has had a reason to load it."""
        found = {}
        for unit in json.loads(run('systemctl', '--'+scope, 'list-units', '--type=service', '--all', '--output=json')):
            if unit['load'] != 'not-found':
                found[unit['unit']] = dict(name=unit['unit'], title=title(unit['description']), state=unit['active'], detail=unit['sub'])
        for file in json.loads(run('systemctl', '--'+scope, 'list-unit-files', '--type=service', '--output=json')):
            # An alias is listed under its real name, and a template with nothing after the @ can't run.
            if file['state'] != 'alias' and '@.' not in file['unit_file']:
                found.setdefault(file['unit_file'], dict(name=file['unit_file'], title='', state='inactive', detail='dead'))
        return list(found.values())

    def show(self, scope, name):
        lines = run('systemctl', '--'+scope, 'show', '--timestamp=unix', '--property='+','.join(PROPERTIES), '--', name).splitlines()
        return dict(line.split('=', 1) for line in lines if '=' in line)

    def command(self, scope, name, level, *more):
        return ['journalctl', '--'+scope, '--unit='+name, '--output=json', '--all', '--quiet', '--no-pager', FIELDS, *LEVELS[level], *more]

    def log(self, scope, name, level, before, count):
        """The newest entries, or the newest before an entry, oldest first."""
        # A cursor's own entry comes first, and is one that the page has.
        more = (f'--cursor={before}', '--reverse', f'--lines={count+1}') if before else ('--reverse', f'--lines={count}')
        rows = [entry(line) for line in run(*self.command(scope, name, level, *more)).splitlines()]
        return [row for row in rows if row['cursor'] != before][:count][::-1]

    def follow(self, scope, name, level, after):
        """New entries as they are written, in lists. An empty one means that nothing was, for a while."""
        start = ('--no-tail', f'--after-cursor={after}') if after else ('--lines=0',)
        process = subprocess.Popen(self.command(scope, name, level, '--follow', *start), stdin=subprocess.DEVNULL,
                                   stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        try:
            rest = b''
            while True:
                piece = b''
                if select.select([process.stdout], [], [], HEARTBEAT)[0]:
                    piece = os.read(process.stdout.fileno(), 65536)
                    if not piece:
                        return
                *lines, rest = (rest+piece).split(b'\n')
                yield [entry(line) for line in lines]
        finally:
            process.kill()
            process.wait()
            process.stdout.close()


class Units:
    def __init__(self, events, source):
        self.events = events
        self.source = source
        self.routes = {'POST /api/units/show': self.show, 'POST /api/units/log': self.log,
                       'GET /api/units/log/([a-z]+)/([a-z]+)/([A-Za-z0-9_.%-]{1,800})/([A-Za-z0-9%]{0,900})': self.follow}
        self.workers = [self.watch]

    def check(self, scope, name, level='all', cursor=''):
        if (scope not in SCOPES or not isinstance(name, str) or not NAME.fullmatch(name) or level not in LEVELS
                or not isinstance(cursor, str) or cursor and not CURSOR.fullmatch(cursor)):
            raise ValueError('Invalid request.')
        return scope, name, level, cursor

    def list(self):
        found = {}
        for scope in SCOPES:
            try:
                found[scope] = sorted(self.source.units(scope), key=lambda unit: unit['name'].lower())
            except ValueError:
                found[scope] = None
        return found

    def watch(self):
        """List the services only while a page is showing them, and send the list only when it has changed."""
        while True:
            self.events.wait_for_watcher('units')
            last = None
            while self.events.watched('units'):
                try:
                    found = self.list()
                except Exception:
                    logging.exception('Listing services failed')
                    found = dict.fromkeys(SCOPES)
                if found != last:
                    self.events.publish('units', found)
                    last = found
                time.sleep(PERIOD)
            # Otherwise the next page to ask would first be shown an old list.
            self.events.forget('units')

    def show(self, data):
        scope, name, *_ = self.check(data.get('scope'), data.get('name'))
        found = self.source.show(scope, name)
        def number(key):
            value = found.get(key, '').lstrip('@')
            return int(value) if re.fullmatch('[0-9]{1,18}', value) else None
        return dict(name=name, title=title(found.get('Description', '')), state=found.get('ActiveState', ''), detail=found.get('SubState', ''),
                    enabled=found.get('UnitFileState', ''), result=found.get('Result', ''), pid=number('MainPID') or None,
                    memory=number('MemoryCurrent'), since=number('StateChangeTimestamp') or None, restarts=number('NRestarts') or 0)

    def log(self, data):
        rows = self.source.log(*self.check(data.get('scope'), data.get('name'), data.get('level', 'all'), data.get('before', '')), COUNT)
        return {'entries': rows, 'more': len(rows) == COUNT}

    def follow(self, scope, level, name, after):
        return self.stream(*self.check(scope, urllib.parse.unquote(name), level, urllib.parse.unquote(after)))

    def stream(self, *what):
        yield ':\n\n'
        rows = self.source.follow(*what)
        try:
            for entries in rows:
                yield f'data: {json.dumps(entries)}\n\n' if entries else ':\n\n'
        finally:
            rows.close()
