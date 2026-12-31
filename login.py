"""Run by hand on the server, to set up signing in with a password on the home network.

    python3 login.py               choose a password, and get codes for it. Signs every browser out.
    python3 login.py certificate   make a new certificate, once the old one runs out or the server's name changes
    python3 login.py off           take the dashboard off the network and forget the password

Restart the dashboard after any of these.
"""
import argparse
import base64
import datetime
import getpass
import hashlib
import json
import os
import re
import secrets
import socket
import ssl
import subprocess
import tempfile
import time
from pathlib import Path

from server import STATE
from services.login import SHORTEST, STEP, Login, six

PORT = 8443
DAYS = 820  # Apple's devices refuse a certificate that lasts longer than 825.
RESTART = 'systemctl --user restart dashboard.service'

SETTINGS = '''
[req]
distinguished_name = name
prompt = no
[name]
CN = {title}
[root]
basicConstraints = critical,CA:TRUE,pathlen:0
keyUsage = critical,keyCertSign
subjectKeyIdentifier = hash
[site]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
subjectAltName = {names}
'''


def names():
    """What this server is called on the home network."""
    host = re.sub('[^a-z0-9-]', '', socket.gethostname().split('.')[0].lower()) or 'dashboard'
    return [host+'.local', host, 'localhost']


def address():
    """This server's address on the home network, or None. Nothing is sent: this only asks which way a packet would go."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        try:
            sock.connect(('192.168.255.254', 9))
            return sock.getsockname()[0]
        except OSError:
            return None


def certify(folder, port=PORT):
    """Make a certificate for this server, and a root that vouches for it, for your devices to trust.

    The root's key is thrown away at once. A device that trusts the root therefore trusts this one certificate, and nobody
    who gets into the server can make others.
    """
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    known, until = names(), f'{datetime.date.today()+datetime.timedelta(DAYS):%B %-d, %Y}'
    addresses = ['127.0.0.1', *([address()] if address() else [])]
    with tempfile.TemporaryDirectory(dir=folder) as work:
        work = Path(work)
        def openssl(*args):
            done = subprocess.run(['openssl', *map(str, args)], cwd=work, stdin=subprocess.DEVNULL, capture_output=True, text=True)
            if done.returncode:
                raise RuntimeError('openssl failed: '+done.stderr.strip())
        alternatives = ','.join([f'DNS:{name}' for name in known]+[f'IP:{ip}' for ip in addresses])
        for kind, title in (('root', f'SignalLab on {known[1]}'), ('site', known[0])):
            (work/f'{kind}.cnf').write_text(SETTINGS.format(title=title, names=alternatives))
            openssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', f'{kind}.key')
        openssl('req', '-x509', '-new', '-sha256', '-key', 'root.key', '-days', DAYS, '-set_serial', secrets.randbits(120),
                '-config', 'root.cnf', '-extensions', 'root', '-out', 'root.pem')
        openssl('req', '-new', '-sha256', '-key', 'site.key', '-config', 'site.cnf', '-out', 'site.csr')
        openssl('x509', '-req', '-sha256', '-in', 'site.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-set_serial', secrets.randbits(120),
                '-days', DAYS, '-extfile', 'site.cnf', '-extensions', 'site', '-out', 'cert.pem')
        for name, target in (('site.key', 'key.pem'), ('cert.pem', 'cert.pem'), ('root.pem', 'root.pem')):
            (work/name).chmod(0o600)
            (work/name).replace(folder/target)
    (folder/'network.json').write_text(json.dumps(dict(port=port, names=known, until=until), indent=2)+'\n')


def explain(folder):
    config = json.loads((folder/'network.json').read_text())
    root = (folder/'root.pem').read_text()
    mark = hashlib.sha256(ssl.PEM_cert_to_DER_cert(root)).hexdigest().upper()
    print(f"\nThe dashboard will be at https://{config['names'][0]}:{config['port']}"
          +(f" or https://{address()}:{config['port']}" if address() else ''))
    print(f'Its certificate lasts until {config["until"]}. Each device has to trust it once. See Sign-in in the README.')
    print(f'  File: {folder/"root.pem"}\n  SHA-256: {mark}')


def choose(login, ask=input, hide=getpass.getpass):
    """Ask for a password and check that the authenticator app gives the right codes before using either."""
    while True:
        password = hide(f'New password, at least {SHORTEST} characters: ')
        try:
            kept, secret, codes = login.draft(password)
        except ValueError as exc:
            print(exc)
            continue
        if hide('The same again: ') == password:
            break
        print("Those weren't the same.")
    key = base64.b32encode(secret).decode()
    print('\nAdd this key to an authenticator app, such as Passwords on a Mac or an iPhone:\n\n  '
          +' '.join(key[i:i+4] for i in range(0, len(key), 4))
          +f'\n\nOr open this link on a device that has the app:\n\n  otpauth://totp/SignalLab?secret={key}&issuer=SignalLab\n')
    while True:
        code, step = re.sub(r'\s', '', ask('The six digits that the app shows now: ')), int(time.time()//STEP)
        found = next((at for at in (step-1, step, step+1) if six(secret, at) == code), None)
        if found:
            break
        print("That isn't the right code. Check that the clocks of this server and your device are right.")
    login.create(dict(kept, used=found))
    print('\nIf you lose the app, each of these works once in place of a code. Keep them somewhere safe:\n')
    for pair in zip(codes[::2], codes[1::2]):
        print('  '+'   '.join(pair))


def main(args=None):
    os.umask(0o077)
    options = argparse.ArgumentParser(description='Set up signing in with a password on the home network.')
    options.add_argument('action', nargs='?', choices=('set', 'certificate', 'off'), default='set')
    options.add_argument('--state', type=Path, default=STATE, help=argparse.SUPPRESS)
    options = options.parse_args(args)
    folder = options.state/'network'
    (options.state/'config').mkdir(parents=True, exist_ok=True)
    login = Login(options.state/'config'/'login.json')
    if options.action == 'off':
        login.remove()
        (folder/'network.json').unlink(missing_ok=True)
        print('The password is forgotten and every browser that used it is signed out.')
    else:
        if options.action == 'set':
            choose(login)
        elif not login.ready():
            raise SystemExit('Run python3 login.py first, to choose a password.')
        if options.action == 'certificate' or not (folder/'network.json').exists():
            certify(folder)
        explain(folder)
    print(f'\nNow restart the dashboard. This ends any shells and chats that are running:\n\n  {RESTART}\n')


if __name__ == '__main__':
    try:
        main()
    except (KeyboardInterrupt, EOFError):
        raise SystemExit('\nNothing was changed.')
