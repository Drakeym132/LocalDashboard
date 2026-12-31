"""Checking what a passkey signs (WebAuthn), with keys for ES256, which every passkey can make.

Only the parts that this dashboard needs. A browser is asked for no certificate of where the key is kept, so there is none to
check. Python can't check a signature by itself, so openssl does.
"""
import base64
import binascii
import hashlib
import hmac
import json
import re
import subprocess
import tempfile
from pathlib import Path

# A P-256 key as passkeys give it (COSE), around its two halves, and the start of the same key as openssl reads it.
COSE = bytes.fromhex('a5010203262001215820'), bytes.fromhex('225820')
SPKI = bytes.fromhex('3059301306072a8648ce3d020106082a8648ce3d03010703420004')
PRESENT, VERIFIED, ATTESTED = 1, 4, 64


def pack(data):
    return base64.urlsafe_b64encode(data).decode().rstrip('=')


def unpack(text):
    if not isinstance(text, str) or not re.fullmatch('[A-Za-z0-9_-]{1,8192}', text):
        raise ValueError
    try:
        return base64.urlsafe_b64decode(text+'='*(-len(text) % 4))
    except binascii.Error:
        raise ValueError from None


def said(found, kind, site):
    """What a browser says it was asked, after checking that it was for this and on this site. Returns the challenge and the bytes that are signed."""
    raw = unpack(found.get('client'))
    client = json.loads(raw)
    if (not isinstance(client, dict) or client.get('type') != kind or client.get('origin') != site or client.get('crossOrigin')
            or not isinstance(client.get('challenge'), str)):
        raise ValueError
    data = unpack(found.get('data'))
    name = site.split('://')[1].rpartition(':')[0]
    # Verified means by a fingerprint, a face or the device's passcode, and not only by a touch.
    if len(data) < 37 or not hmac.compare_digest(data[:32], hashlib.sha256(name.encode()).digest()) or data[32] & (PRESENT | VERIFIED) != PRESENT | VERIFIED:
        raise ValueError
    return client['challenge'], data, data+hashlib.sha256(raw).digest()


def made(found, site):
    """A new passkey's challenge, ID and public key. Raises ValueError if anything is wrong with it."""
    challenge, data, _ = said(found, 'webauthn.create', site)
    size = int.from_bytes(data[53:55], 'big')
    name, key = data[55:55+size], data[55+size:55+size+77]
    if (not data[32] & ATTESTED or not 16 <= size <= 1023 or len(key) != 77 or key[:10] != COSE[0] or key[42:45] != COSE[1]
            or pack(name) != found.get('id')):
        raise ValueError
    return challenge, pack(name), pack(SPKI+key[10:42]+key[45:])


def used(found, key, site):
    """The challenge that a passkey signed and its count of uses. Raises ValueError unless the signature is right."""
    challenge, data, signed = said(found, 'webauthn.get', site)
    if not verify(unpack(key), unpack(found.get('signature')), signed):
        raise ValueError
    return challenge, int.from_bytes(data[33:37], 'big')


def verify(key, signature, data):
    with tempfile.TemporaryDirectory() as work:
        work = Path(work)
        (work/'key').write_text('-----BEGIN PUBLIC KEY-----\n'+base64.encodebytes(key).decode()+'-----END PUBLIC KEY-----\n')
        (work/'signature').write_bytes(signature)
        done = subprocess.run(['openssl', 'dgst', '-sha256', '-verify', work/'key', '-signature', work/'signature'],
                              input=data, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
    return done.returncode == 0
