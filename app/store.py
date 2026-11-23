"""One in-process store shared by HTTP and TCP on one event loop."""
from collections import deque

class Store:
    def __init__(self):
        self.latest = {}
        self.reports = deque(maxlen=100)
        self.alert_started = {}
        self.current_scenario = 'normal'
