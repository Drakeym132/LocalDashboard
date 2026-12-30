"""One stream of server-sent events for each open page, carrying every topic it watches."""
import collections
import json
import threading
import time

HEARTBEAT = 15


class Events:
    """Keeps only the newest value of each topic, so a slow page skips values instead of falling behind.

    A page that connects is sent the current values first, so it never needs to ask for them separately.
    """
    def __init__(self):
        self.lock = threading.Condition()
        self.latest = {}  # By topic: a number that grows with each publish, and the value as JSON.
        self.count = 0
        self.watchers = collections.Counter()
        self.routes = {'GET /api/events/([a-z]+(?:,[a-z]+)*)': self.stream}

    def publish(self, topic, data):
        body = json.dumps(data)
        with self.lock:
            self.count += 1
            self.latest[topic] = (self.count, body)
            self.lock.notify_all()

    def forget(self, topic):
        with self.lock:
            self.latest.pop(topic, None)

    def watched(self, topic):
        with self.lock:
            return self.watchers[topic] > 0

    def wait_for_watcher(self, topic, timeout=None):
        with self.lock:
            self.lock.wait_for(lambda: self.watchers[topic] > 0, timeout)

    def stream(self, names):
        topics = set(names.split(','))
        seen = 0
        def fresh():
            return sorted((number, topic, body) for topic, (number, body) in self.latest.items()
                          if topic in topics and number > seen)
        with self.lock:
            self.watchers.update(topics)
            self.lock.notify_all()
        try:
            while True:
                with self.lock:
                    ready = self.lock.wait_for(fresh, HEARTBEAT)
                # Writing finds out whether the page is still there, so write something even when there is no news.
                if not ready:
                    yield ':\n\n'
                for seen, topic, body in ready:
                    # The page sets its clock by now, so it is the time of sending and not of publishing.
                    yield f'data: {{"topic":"{topic}","now":{time.time()},"data":{body}}}\n\n'
        finally:
            with self.lock:
                self.watchers.subtract(topics)
                self.watchers += collections.Counter()  # Drop topics that nobody watches.
