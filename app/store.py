"""One in-process store shared by HTTP and TCP on one event loop."""
from collections import deque
from copy import deepcopy

class Store:
    def __init__(self):
        self.latest = {}
        self.reports = deque(maxlen=100)
        self.alert_started = {}
        self.last_record = None
        self.last_report = None  # the report as a dict, for listeners

    def append(self, record):
        self.latest[record['device_id']] = record
        self.last_record = deepcopy(record)
        self.reports.appendleft(self.last_record)
        self.last_report = self.last_record

    def get_latest(self, field_id, device_id):
        return self.latest.get(device_id)

    def recent(self, field_id, limit):
        return list(self.reports)[:limit]

    def mark_replied(self, record, timestamp):
        record['reply_sent_at'] = timestamp.isoformat()
