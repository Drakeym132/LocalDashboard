"""The files under one folder: listing, previews and downloads and, while the file-writes switch is on, changes.

files.json names the folder and says whether hidden files, which often hold keys and passwords, may be seen. Like the
switches, it can only be changed on the server. Every path is resolved first and checked after, so neither .. nor a
link leads out of the folder or to something hidden.

Changes are kept to one folder, ~/Files unless files.json names another. A folder with programs in it would let whoever
can write files also run code, and so do what the other switches are there to prevent. The dashboard's own folders and
hidden files can't be changed wherever that folder is.

No change loses a file. Uploads and new names are refused if the name is taken, and what is removed goes to the trash.

Paths arrive in a POST's JSON, which carries even names that are not valid Unicode, and keeps them out of addresses.
"""
import codecs
import collections
import contextlib
import json
import os
import secrets
import shutil
import stat
import threading
import time
import urllib.parse
from pathlib import Path

TEXT = 256*1024
ENTRIES = 2000
LINKS = 500
ROOM = 1024**3  # Uploads leave this much of the disk free.
# Images the page may show. SVG is left out, since it can hold scripts.
IMAGES = {'.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
          '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon'}
MISSING = "This isn't there, or can't be opened from here."


class Files:
    def __init__(self, directory, auth, switches, root='~', changes='~/Files', trash=None, protect=()):
        directory.mkdir(parents=True, exist_ok=True)
        self.file = directory/'files.json'
        if not self.file.exists():
            self.file.write_text(json.dumps(dict(root=str(root), hidden=False, changes=str(changes)), indent=2)+'\n')
        self.auth = auth
        self.changes = str(changes)
        # Both as named and as resolved, since a link to one of these must not be swapped for another either.
        self.protect = {form for path in (*protect, directory) for form in (Path(path).absolute(), Path(path).resolve())}
        self.switches = switches
        # Where Linux desktops and tools such as gio and trash-cli keep it.
        self.trash = trash or Path(os.environ.get('XDG_DATA_HOME') or '~/.local/share').expanduser()/'Trash'
        self.protect |= {self.trash.absolute(), self.trash.resolve()}
        self.lock = threading.Lock()
        self.links = collections.OrderedDict()  # By random name: a path, and the session it was made for.
        self.expected = {}  # By random name: the folder and name an upload is for.
        self.routes = {'POST /api/files/list': self.list, 'POST /api/files/open': self.open,
                       'POST /api/files/rename': switches.guard('file-writes', self.rename),
                       'POST /api/files/trash': switches.guard('file-writes', self.discard),
                       'POST /api/files/upload': switches.guard('file-writes', self.expect)}

    def config(self):
        try:
            config = json.loads(self.file.read_text())
            return Path(config['root']).expanduser().resolve(strict=True), config.get('hidden') is True
        except (OSError, ValueError, KeyError, TypeError, RuntimeError, AttributeError):
            raise ValueError('The folder to show is not set up. Check files.json on the server.') from None

    def writable(self):
        """The folder that changes are kept to, or None while the switch is off or there is no such folder."""
        if not self.switches.view()['file-writes']:
            return None
        try:
            # Without the line, as in a file from before there were changes, it is the default. null allows none.
            name = json.loads(self.file.read_text()).get('changes', self.changes)
            if name is None:
                return None
            folder = Path(name).expanduser()
            if name == self.changes:
                folder.mkdir(mode=0o700, exist_ok=True)
            folder = folder.resolve(strict=True)
            folder.relative_to(self.config()[0])
            return folder if folder.is_dir() else None
        except (OSError, ValueError, TypeError, RuntimeError, AttributeError):
            return None

    def accepts(self, folder):
        """Whether a real folder is one whose contents may be changed."""
        allowed = self.writable()
        if not allowed or allowed != folder and allowed not in folder.parents:
            return False
        inside = folder.relative_to(self.config()[0])
        return not any(part.startswith('.') for part in inside.parts) and not self.protect & {folder, *folder.parents}

    def check(self, folder, name):
        """Refuse to change this name in a real folder unless that is allowed. A folder above a protected one is not."""
        target = folder/name
        if name.startswith('.') or not self.accepts(folder) or any(target == path or target in path.parents for path in self.protect):
            raise ValueError("This can't be changed from here.")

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
        inside = self.shown(folder)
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
        return dict(root=root.name or '/', path=inside, entries=entries[:ENTRIES], total=len(entries),
                    writes=self.accepts(folder), changes=self.shown(self.writable()))

    def shown(self, folder):
        """A folder's path as the page gives it, or None."""
        if folder:
            root = self.config()[0]
            return '' if folder == root else folder.relative_to(root).as_posix()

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

    def place(self, folder, name):
        """A path for a new name in a folder, if nothing has that name."""
        if not isinstance(name, str) or not name or name in ('.', '..') or any(c == '/' or ord(c) < 32 for c in name):
            raise ValueError("This name can't be used.")
        if name.startswith('.'):
            raise ValueError("A name can't start with a dot, which would hide the file.")
        try:
            if len(os.fsencode(name)) > 255:
                raise ValueError('This name is too long.')
        except UnicodeEncodeError:
            raise ValueError("This name can't be used.") from None
        self.check(folder, name)
        if os.path.lexists(folder/name):
            raise ValueError(f'There is already something called {name} here.')
        return folder/name

    def entry(self, path):
        """The folder and name of something to change. Unlike find, a link stands for itself and not for its target."""
        if not isinstance(path, str) or not path.strip('/'):
            raise ValueError(MISSING)
        above, _, name = path.strip('/').rpartition('/')
        _, folder = self.find(above)
        if name in ('.', '..') or '\0' in name or name.startswith('.') and not self.config()[1] or not os.path.lexists(folder/name):
            raise ValueError(MISSING)
        self.check(folder, name)
        return folder, name

    def rename(self, data):
        folder, name = self.entry(data.get('path'))
        with self.lock:
            target = self.place(folder, data.get('name'))
            try:
                os.rename(folder/name, target)
            except OSError:
                raise ValueError('The server could not rename this.') from None
        return {}

    def discard(self, data):
        """Move something to the trash, with a note of where it was, as the FreeDesktop trash specification asks."""
        folder, name = self.entry(data.get('path'))
        try:
            for part in ('files', 'info'):
                (self.trash/part).mkdir(mode=0o700, parents=True, exist_ok=True)
            for number in range(1, 10000):
                # Creating the note claims the name, so two things of the same name don't replace each other.
                kept = name if number == 1 else f'{number}.{name}'
                note = self.trash/'info'/(kept+'.trashinfo')
                try:
                    out = os.open(note, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                except FileExistsError:
                    continue
                with os.fdopen(out, 'w') as file:
                    file.write(f'[Trash Info]\nPath={urllib.parse.quote(os.fsencode(folder/name))}\n'
                               f'DeletionDate={time.strftime("%Y-%m-%dT%H:%M:%S")}\n')
                try:
                    # Something can be left in files without a note, and a rename would replace it.
                    if os.path.lexists(self.trash/'files'/kept):
                        raise FileExistsError
                    os.rename(folder/name, self.trash/'files'/kept)
                    return {}
                except FileExistsError:
                    note.unlink()
                except OSError:
                    note.unlink()
                    raise
        except OSError:
            pass
        # Among the reasons: it is on another disk than the trash. Copying it there could fill the disk or fail halfway.
        raise ValueError('The server could not move this to the trash. Nothing was changed.')

    def expect(self, data):
        """Check an upload before its contents are sent, while the page can still be told what is wrong."""
        _, folder = self.find(data.get('path'))
        size = data.get('size')
        if type(size) is not int or size < 0:
            raise ValueError('Invalid request.')
        if not folder.is_dir():
            raise ValueError(MISSING)
        self.place(folder, data.get('name'))
        if shutil.disk_usage(folder).free < size+ROOM:
            raise ValueError('There is not enough room on the disk.')
        key = secrets.token_urlsafe(32)
        with self.lock:
            self.expected[key] = (data['path'], data['name'], size)
            while len(self.expected) > LINKS:
                del self.expected[next(iter(self.expected))]
        return {'url': '/api/files/upload/'+key}

    @contextlib.contextmanager
    def receive(self, key, size):
        """An open file for an upload's contents. It gets its name once all is written, and is removed if anything fails."""
        self.switches.check('file-writes')
        with self.lock:
            path, name, expected = self.expected.pop(key, (None, None, None))
        if size != expected:
            raise ValueError('This upload was not expected. Try again.')
        _, folder = self.find(path)
        self.place(folder, name)
        draft = folder/f'.upload-{secrets.token_hex(8)}.part'
        try:
            out = os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        except OSError:
            raise ValueError('The server could not save here.') from None
        try:
            with os.fdopen(out, 'wb') as file:
                yield file
            with self.lock:
                # Unlike a rename, a link fails if the name was taken in the meantime.
                os.link(draft, self.place(folder, name))
        except FileExistsError:
            raise ValueError(f'There is already something called {name} here.') from None
        finally:
            draft.unlink(missing_ok=True)
