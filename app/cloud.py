"""Optional AWS adapters. AWS calls run off the HTTP event loop."""
import functools
import json
import logging
import os
import time
from datetime import datetime, timezone
from decimal import Decimal

from .models import DomainError

RETENTION_SECONDS = 7 * 24 * 3600
log = logging.getLogger(__name__)


def enabled():
    return bool(os.getenv('IOT_ENDPOINT'))


def utc_ts(value=None):
    """One sortable timestamp format for every cloud record (UTC, milliseconds)."""
    moment = datetime.fromisoformat(value) if isinstance(value, str) else (value or datetime.now(timezone.utc))
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).isoformat(timespec='milliseconds')


def region():
    return os.getenv('AWS_REGION', 'us-east-1')


def pump_thing():
    return os.getenv('PUMP_THING', 'irrigation-01')


@functools.lru_cache(maxsize=1)
def iot():
    import boto3
    from botocore.config import Config
    endpoint = os.environ['IOT_ENDPOINT'].removeprefix('https://')
    return boto3.client('iot-data', region_name=region(), endpoint_url='https://' + endpoint,
                        config=Config(connect_timeout=3, read_timeout=5, retries={'max_attempts': 2}))


def _payload(response):
    with response['payload'] as stream:
        return json.load(stream)


def shadow():
    return _payload(iot().get_thing_shadow(thingName=pump_thing()))


def command(pump_on):
    """pump_on=None removes the manual override so the scenario drives the pump again."""
    body = json.dumps({'state': {'desired': {'pump_on': pump_on}}}).encode()
    return _payload(iot().update_thing_shadow(thingName=pump_thing(), payload=body))


def records(kind, device, limit):
    import boto3
    from boto3.dynamodb.conditions import Key
    table = os.getenv('TELEMETRY_TABLE' if kind == 'telemetry' else 'ALERTS_TABLE')
    if not table:
        raise DomainError('CLOUD_DISABLED', '尚未設定雲端資料表', 503)
    now = time.time()
    since = utc_ts(datetime.fromtimestamp(now - RETENTION_SECONDS, timezone.utc))
    until = utc_ts(datetime.fromtimestamp(now, timezone.utc))
    # The alerts table also holds a per-device 'STATE' row; ISO bounds exclude it.
    result = boto3.resource('dynamodb', region_name=region()).Table(table).query(
        KeyConditionExpression=Key('device_id').eq(device) & Key('ts').between(since, until),
        ScanIndexForward=False, Limit=limit)
    return json.loads(json.dumps(result['Items'], default=lambda v: float(v) if isinstance(v, Decimal) else str(v)))


def event(device, field, status, alert_codes, readings, request_id):
    return dict(device_id=device, field_id=field, ts=utc_ts(), request_id=request_id, status=status,
                alert_codes=alert_codes, readings=readings, source='server',
                expires_at=int(time.time()) + RETENTION_SECONDS)


def publish(payload):
    iot().publish(topic=f"farm/{payload['field_id']}/{payload['device_id']}/telemetry", qos=1,
                  payload=json.dumps(payload, ensure_ascii=False).encode())


class OfflineMonitor:
    """Publishes one event when a device goes offline and one when it recovers.

    The Server is the authority on online status, so recovery does not depend on
    the Client's MQTT link. A failed publish is retried on the next check.
    """

    def __init__(self, field, publisher=publish):
        self.field = field
        self.publisher = publisher
        self.offline = {}  # device_id -> reported_at of the last report before going offline

    def check(self, devices):
        published = []
        for device in devices:
            name, status = device['device_id'], device['status']
            if status == 'offline' and name not in self.offline and device.get('reported_at'):
                payload = event(name, self.field, 'offline', ['DEVICE_OFFLINE'], device.get('readings'),
                                f"offline-{name}-{utc_ts(device['reported_at'])}")
                self.publisher(payload)
                self.offline[name] = device['reported_at']
                published.append(payload)
            elif status == 'online' and name in self.offline:
                payload = event(name, self.field, 'online', list(device.get('alert_codes', [])),
                                device.get('readings'), f"online-{name}-{utc_ts(device['reported_at'])}")
                self.publisher(payload)
                del self.offline[name]
                published.append(payload)
        return published
