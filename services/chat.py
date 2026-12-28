"""Chat with the server's Codex, in a read-only sandbox."""
import json
import logging
import os
import signal
import subprocess
import threading
import time
import uuid
from pathlib import Path

HOME = Path.home()
CODEX = HOME / '.local/bin/codex'


def codex_args(thread):
    args = [str(CODEX), '--no-daemon', '-a', 'never', 'exec', '--json', '--skip-git-repo-check',
            '--ignore-user-config', '--ignore-rules', '--sandbox', 'read-only']
    if thread:
        args += ['resume', str(uuid.UUID(thread))]
    else:
        args += ['--no-subagents']
    return args + ['-']


class Chat:
    """Only IDs issued by this instance can select a saved Codex conversation."""
    def __init__(self, directory, events):
        self.directory = directory
        self.events = events
        self.lock = threading.RLock()
        self.active = None
        self.proc = None
        self.phase = ''
        self.chats = {}
        for p in directory.glob('*.json'):
            data = json.loads(p.read_text())
            self.chats[p.stem] = data
        self.routes = {'GET /api/chat/([a-f0-9]{32})?': self.view, 'POST /api/send': self.send, 'POST /api/stop': self.halt}
        self.changed()

    def changed(self):
        """Tell open pages that a chat moved on. They ask for the messages of the one they show."""
        self.events.publish('chat', dict(active=self.active, phase=self.phase))

    def send(self, data):
        key, prompt = data.get('id'), data.get('prompt')
        if not isinstance(key, str) or not isinstance(prompt, str):
            raise ValueError('Invalid request.')
        prompt = prompt.strip()
        if not 0 < len(prompt) <= 12000 or '\0' in prompt:
            raise ValueError('Enter 1 to 12,000 characters.')
        return {'id': self.start(key, prompt)}

    def halt(self, data):
        if not isinstance(data.get('id'), str):
            raise ValueError('Invalid request.')
        self.stop(data['id'])
        return {}

    def save(self, key):
        tmp = self.directory / (key+'.tmp')
        tmp.write_text(json.dumps(self.chats[key]))
        tmp.replace(self.directory / (key+'.json'))

    def view(self, key):
        with self.lock:
            recent = sorted(self.chats.items(), key=lambda pair: pair[1]['updated'], reverse=True)
            return dict(active=self.active, phase=self.phase,
                        recent=[dict(id=k, title=d['messages'][0]['text'][:72], updated=d['updated']) for k,d in recent],
                        messages=list(self.chats.get(key, {}).get('messages', [])))

    def start(self, key, prompt):
        with self.lock:
            if self.active:
                raise ValueError('Another request is running.')
            if key and key not in self.chats:
                raise ValueError('Chat unavailable. Start a new chat.')
            if not key:
                key = uuid.uuid4().hex
                self.chats[key] = {'thread': None, 'messages': []}
            chat = self.chats[key]
            chat['updated'] = time.time()
            chat['messages'].append(dict(role='user', text=prompt))
            self.save(key)
            self.active, self.phase = key, 'Thinking'
            self.changed()
            threading.Thread(target=self.run, args=(key, prompt), daemon=True).start()
            return key

    def stop(self, key, reason='Stopped'):
        with self.lock:
            if not key or self.active != key:
                return
            self.phase = reason
            self.changed()
            if self.proc and self.proc.poll() is None:
                os.killpg(self.proc.pid, signal.SIGKILL)

    def run(self, key, prompt):
        chat = self.chats[key]
        timer = threading.Timer(600, self.stop, args=(key,'Timed out'))
        failure = 'Codex could not complete this request. Check codex login status on the server.'
        try:
            with self.lock:
                if self.phase == 'Stopped':
                    return
                self.proc = proc = subprocess.Popen(codex_args(chat['thread']), cwd=HOME,
                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                    start_new_session=True, text=True)
            timer.start()
            answered = False
            with proc:
                proc.stdin.write(prompt)
                proc.stdin.close()
                for line in proc.stdout:
                    event = json.loads(line)
                    item = event.get('item', {})
                    with self.lock:
                        if event['type'] == 'thread.started':
                            chat['thread'] = str(uuid.UUID(event['thread_id']))
                            self.save(key)
                        elif event['type'] == 'item.started' and item.get('type') == 'command_execution':
                            self.phase = 'Inspecting server'
                        elif event['type'] == 'item.completed':
                            self.phase = 'Thinking'
                            if item.get('type') == 'agent_message' and item.get('text'):
                                chat['messages'].append(dict(role='assistant', text=item['text']))
                                answered = True
                        elif event['type'] == 'turn.failed':
                            failure = event.get('error', {}).get('message', failure)[:500]
                        self.changed()
            if proc.returncode == 0 and answered:
                failure = None
            elif proc.returncode:
                logging.warning('Codex exited with status %d', proc.returncode)
        except Exception:
            logging.exception('Codex invocation failed')
        finally:
            timer.cancel()
            with self.lock:
                if self.phase in ('Stopped','Timed out'):
                    failure = self.phase
                if failure:
                    chat['messages'].append(dict(role='notice', text=failure))
                self.active = self.proc = None
                self.phase = ''
                self.changed()
                self.save(key)
