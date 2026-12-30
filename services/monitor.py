"""Readings of the machine: the latest, up to an hour of history, and the top processes."""
import collections
import logging
import os
import platform
import re
import shutil
import subprocess
import time
from pathlib import Path

PERIOD = 3
PROCESS_PERIOD = 5
PROC = Path('/proc')


def cpu_counts(proc=PROC):
    counts = list(map(int, (proc/'stat').read_text().splitlines()[0].split()[1:9]))
    return sum(counts), counts[3]+counts[4]


def network():
    routes = [s.split() for s in Path('/proc/net/route').read_text().splitlines()[1:]]
    interface = next((r[0] for r in routes if r[1] == '00000000'), None)
    if interface:
        folder = Path('/sys/class/net') / interface / 'statistics'
        return interface, int((folder/'rx_bytes').read_text()), int((folder/'tx_bytes').read_text())


def temperature():
    for label in Path('/sys/class/hwmon').glob('*/temp*_label'):
        try:
            if label.read_text().startswith('Package id 0'):
                return round(int(label.with_name(label.name.replace('label', 'input')).read_text())/1000)
        except (OSError, ValueError):
            pass


def gpu_stats():
    try:
        result = subprocess.check_output(
            ['nvidia-smi', '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,fan.speed',
             '--format=csv,noheader,nounits'], text=True, timeout=2, stderr=subprocess.DEVNULL)
        name, load, temp, used, total, fan = result.splitlines()[0].split(', ')
        return dict(name=name.removeprefix('NVIDIA GeForce '), load=float(load),
                    temp=round(float(temp)), used=int(used), total=int(total),
                    # Some have no fan, or don't say.
                    fan=int(fan) if fan.isdecimal() else None)
    except (OSError, subprocess.SubprocessError, IndexError, ValueError):
        return None


def process_times(proc):
    """Map (pid, start time) to name, CPU ticks and resident bytes. Never reads command arguments."""
    found = {}
    for path in proc.glob('[0-9]*/stat'):
        try:
            # The name is in parentheses and may itself contain spaces or parentheses.
            head, _, tail = path.read_text(errors='replace').rpartition(')')
            fields = tail.split()
            found[path.parent.name, fields[19]] = (
                head.split('(', 1)[1], int(fields[11])+int(fields[12]), int(fields[21])*os.sysconf('SC_PAGE_SIZE'))
        except (OSError, IndexError, ValueError):
            pass  # The process exited while we were reading.
    return found


def top_processes(proc=PROC, wait=.5, limit=5):
    """The busiest processes by share of total CPU, and the largest by resident memory."""
    total, before = cpu_counts(proc)[0], process_times(proc)
    time.sleep(wait)
    after = process_times(proc)
    elapsed = max(1, cpu_counts(proc)[0]-total)
    rows = [dict(pid=int(key[0]), name=name, memory=memory,
                 cpu=round(100*max(0, ticks-before[key][1])/elapsed, 1) if key in before else 0)
            for key, (name, ticks, memory) in after.items()]
    return {field: sorted(rows, key=lambda row: row[field], reverse=True)[:limit] for field in ('cpu', 'memory')}


class Linux:
    """Reads this machine. preview.py has a source of sample data with the same three methods."""
    def __init__(self):
        self.previous = (time.monotonic(), cpu_counts(), network())
        cpu = re.search(r'model name\s*:\s*(.*)', Path('/proc/cpuinfo').read_text())
        self.model = cpu[1].split(' @')[0].replace('11th Gen Intel(R) Core(TM) ', 'Intel ') if cpu else platform.machine()
        try:
            self.zone = Path('/etc/timezone').read_text().strip()
        except OSError:
            self.zone = str(Path('/etc/localtime').resolve()).split('zoneinfo/')[-1]

    def past(self):
        """History rows from before the service started."""
        return []

    def read(self):
        last, (old_total, old_idle), previous = self.previous
        now, counts, net = time.monotonic(), cpu_counts(), network()
        self.previous = (now, counts, net)
        total, idle = counts
        cpu = round(100 * max(0, 1 - (idle-old_idle)/max(1, total-old_total)), 1)
        rates = None
        if net and previous and net[0] == previous[0]:
            rates = [round(max(0, net[i]-previous[i])/(now-last)) for i in (1, 2)]
        mem = {s.split(':')[0]: int(s.split()[1])*1024 for s in Path('/proc/meminfo').read_text().splitlines()}
        disk = shutil.disk_usage('/')
        return dict(sample=time.time(), name=platform.node(), zone=self.zone, os=platform.freedesktop_os_release()['PRETTY_NAME'],
                    uptime=int(float(Path('/proc/uptime').read_text().split()[0])),
                    cpu=cpu, model=self.model, temp=temperature(), gpu=gpu_stats(),
                    ram=[mem['MemTotal']-mem['MemAvailable'], mem['MemTotal']],
                    disk=[disk.used, disk.total], rates=rates, interface=net[0] if net else None)

    def processes(self):
        return top_processes()


class Monitor:
    def __init__(self, events, source):
        self.events = events
        self.source = source
        self.latest = {}
        self.hour = collections.deque(source.past(), maxlen=3600//PERIOD)  # [time, cpu, gpu, ram, download, upload]
        self.routes = {'GET /api/status': self.status, 'GET /api/history': self.history}
        self.workers = [self.run, self.rank]

    def status(self):
        return dict(self.latest, now=time.time())

    def history(self):
        return {'rows': list(self.hour)}

    def sample(self):
        reading = self.source.read()
        gpu, ram = reading['gpu'], reading['ram']
        self.hour.append([round(reading['sample']), reading['cpu'], gpu['load'] if gpu else None,
                          round(100*ram[0]/ram[1], 3), *(reading['rates'] or (None, None))])
        self.latest = dict(reading, history=[row[1:] for row in list(self.hour)[-60:]])
        self.events.publish('status', self.latest)

    def run(self):
        time.sleep(.25)
        while True:
            try:
                self.sample()
            except Exception:
                logging.exception('Sampling failed')
            time.sleep(PERIOD)

    def rank(self):
        """Rank processes only while a page is showing them, because it means reading all of /proc."""
        while True:
            self.events.wait_for_watcher('processes')
            try:
                self.events.publish('processes', self.source.processes())
            except Exception:
                logging.exception('Reading processes failed')
                self.events.publish('processes', None)
            time.sleep(PROCESS_PERIOD)
            if not self.events.watched('processes'):
                # Otherwise the next page to ask would first be shown an old ranking.
                self.events.forget('processes')
