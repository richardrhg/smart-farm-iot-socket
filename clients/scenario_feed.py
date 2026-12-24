"""Poll scenario controls independently of the real TCP reporting loop."""
import json
import threading
import time
from urllib.request import urlopen


class ScenarioFeed:
    def __init__(self, url):
        self.url = url
        self.last = None

    def start(self):
        def run():
            while True:
                try:
                    with urlopen(self.url, timeout=2) as response:
                        state = json.load(response)['data']
                    self.last = (state, time.monotonic())
                except (OSError, ValueError, KeyError, TypeError):
                    # An unavailable control endpoint does not pause TCP reports.
                    pass
                time.sleep(0.5)

        threading.Thread(target=run, daemon=True).start()

    def snapshot(self):
        last = self.last
        if last is None:
            return None
        state, taken_at = last
        elapsed = time.monotonic() - taken_at
        result = dict(state, elapsed_seconds=state['elapsed_seconds'] + int(elapsed))
        if state['name'] == 'disconnect' and elapsed >= state['disconnect_seconds_remaining']:
            result.update(name=state['profile'], revision=state['revision'] + 1)
        return result
