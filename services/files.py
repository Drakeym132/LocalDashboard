"""Read-only access to the files under one folder.

files.json names the folder and says whether hidden files, which often hold keys and passwords, may be seen. Like the
switches, it can only be changed on the server. Every path is resolved first and checked after, so neither .. nor a
link leads out of the folder or to something hidden.

Paths arrive in a POST's JSON, which carries even names that are not valid Unicode, and keeps them out of addresses.
"""
import codecs
import collections
import json
import os
import secrets
import stat
import threading
from pathlib import Path

TEXT = 256*1024
ENTRIES = 2000
LINKS = 500
# Images the page may show. SVG is left out, since it can hold scripts.
IMAGES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
          '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon'}
MISSING = "This isn't there, or can't be opened from here."


class Files:
    def __init__(self, directory, auth, root='~'):
        directory.mkdir(parents=True, exist_ok=True)
        self.file = directory/'files.json'
        if not self.file.exists():
            self.file.write_text(json.dumps(dict(root=str(root), hidden=False), indent=2)+'\n')
        self.auth = auth
        self.lock = threading.Lock()
        self.links = collections.OrderedDict()  # By random name: a path, and the session it was made for.
        self.routes = {'POST /api/files/list': self.list, 'POST /api/files/open': self.open}

    def config(self):
        try:
            config = json.loads(self.file.read_text())
            return Path(config['root']).expanduser().resolve(strict=True), config.get('hidden') is True
        except (OSError, ValueError, KeyError, TypeError, RuntimeError, AttributeError):
            raise ValueError('The folder to show is not set up. Check files.json on the server.') from None

    def find(self, path):
        """The root, and the real file or folder a path from it leads to."""
        if not isinstance(path, str) or '\0' in path:
            raise ValueError('Invalid request.')
        root, hidden = self.config()
        try:
            found = (root/path.lstrip('/')).resolve(strict=True)
            inside = found.relative_to(root)
        except (OSError, RuntimeError, ValueError):
            raise ValueError(MISSING) from None
        # Look at the path as given too, or a hidden link to something visible would work without being listed.
        if not hidden and any(part.startswith('.') for part in (*path.split('/'), *inside.parts)):
            raise ValueError(MISSING)
        return root, found

    def list(self, data):
        root, folder = self.find(data.get('path'))
        hidden = self.config()[1]
        inside = '' if folder == root else folder.relative_to(root).as_posix()
        entries = []
        try:
            with os.scandir(folder) as scan:
                for entry in scan:
                    if entry.name.startswith('.') and not hidden:
                        continue
                    kind, size, modified = 'other', None, None
                    try:
                        if entry.is_symlink():
                            self.find(f'{inside}/{entry.name}')
                        info = entry.stat()
                        modified = int(info.st_mtime)
                        if stat.S_ISDIR(info.st_mode):
                            kind = 'folder'
                        elif stat.S_ISREG(info.st_mode):
                            kind, size = 'file', info.st_size
                    except (OSError, ValueError):
                        pass  # A link that leads nowhere it may, or something that just went. Show only its name.
                    entries.append(dict(name=entry.name, kind=kind, size=size, modified=modified))
        except OSError:
            raise ValueError(MISSING) from None
        entries.sort(key=lambda entry: (entry['kind'] != 'folder', entry['name'].casefold(), entry['name']))
        return dict(root=root.name or '/', path=inside, entries=entries[:ENTRIES], total=len(entries))

    def reader(self, path):
        """An open file and its details. Only a regular file is opened, since others can block or act on being read."""
        _, found = self.find(path)
        try:
            if not stat.S_ISREG(found.stat().st_mode):
                raise ValueError(MISSING)
            file = os.fdopen(os.open(found, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC), 'rb')
        except OSError:
            raise ValueError(MISSING) from None
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode):
            file.close()
            raise ValueError(MISSING)
        return file, found, info

    def open(self, data):
        """A file's details, the start of its text if it is text, and a link to the whole of it."""
        path = data.get('path')
        file, found, info = self.reader(path)
        image = found.suffix.lower() in IMAGES
        text, cut = None, info.st_size > TEXT
        with file:
            if not image:
                start = file.read(TEXT)
                if b'\0' not in start:
                    # Cutting may split the last character, which the decoder then leaves out.
                    text = codecs.getincrementaldecoder('utf-8')('replace').decode(start, final=not cut)
        return dict(name=found.name, size=info.st_size, modified=int(info.st_mtime), image=image, text=text, cut=cut,
                    url='/download/'+self.link(path))

    def link(self, path):
        """A random name for one file. Browsers can't send the session for an image or a download, so its address does.

        It works until the launch ends, so that a download can be paused and picked up again.
        """
        name = secrets.token_urlsafe(32)
        with self.lock:
            self.links[name] = (path, self.auth.current())
            while len(self.links) > LINKS:
                self.links.popitem(last=False)
        return name

    def valid(self, name):
        """Whether a link was made for the session that is signed in now."""
        with self.lock:
            session = self.links.get(name, (None, ''))[1]
        return bool(session) and session == self.auth.current()

    def follow(self, name):
        """A link's open file with its name, details and type. None if the link isn't good, or its file has gone."""
        if not self.valid(name):
            return None
        try:
            file, found, info = self.reader(self.links[name][0])
        except (KeyError, ValueError):
            return None
        return file, found.name, info, IMAGES.get(found.suffix.lower(), 'application/octet-stream')
