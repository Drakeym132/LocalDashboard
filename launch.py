"""Run by the launcher over SSH. Prints a token that signs one browser in, and ends its session when the launcher goes."""
import signal
import subprocess
import sys

from server import LAUNCH
from services.auth import Auth


def hold(auth, source, out):
    """Start a launch, tell the launcher its token, and keep it until source ends, as it does when SSH disconnects."""
    key, token = auth.launch()
    try:
        print('dashboard-ready', token, file=out, flush=True)
        source.read()
    finally:
        auth.finish(key)


if __name__ == '__main__':
    for name in (signal.SIGHUP, signal.SIGTERM, signal.SIGINT):
        signal.signal(name, lambda *_: sys.exit(1))
    subprocess.run(['systemctl', '--user', 'start', 'dashboard.service'], check=True)
    hold(Auth(LAUNCH), sys.stdin, sys.stdout)
