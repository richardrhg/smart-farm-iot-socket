"""Bounded MQTT transport. TCP continues while AWS is unavailable.

Shadow contract for the pump thing (default irrigation-01):
  desired.pump_on   true / false = manual override, null = follow the scenario
  reported.pump_on  what the simulated pump actually does (false when the tank is low)
  reported.irrigation_moisture_delta / scenario_revision
                    extra soil moisture caused by manual pumping in this scenario
"""
import json
import os
import threading
import time
from datetime import datetime, timezone

RETENTION_SECONDS = 7 * 24 * 3600
PUMP_DEVICE = 'irrigation-01'  # TCP device id; the Shadow thing name is configured separately
PUBLISH_SECONDS = 10
LOW_WATER = 5
# Same demo time scale as scenario_profiles.frame('watering'): one displayed second = sixty pump seconds.
FLOW = 5.2
TANK_PER_SECOND = FLOW / 500 * 100
SOIL_PER_SECOND = 4.0


def utc_ts(value):
    moment = datetime.fromisoformat(value)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).isoformat(timespec='milliseconds')


class PumpState:
    """Shadow-driven pump state, kept separate from the MQTT client for testing."""

    def __init__(self, group):
        self.group = group
        self.lock = threading.Lock()
        self.desired = None
        self.shadow_version = -1
        self.revision = None
        self.reset()

    def reset(self):
        self.adjusted_at = None
        self.water_used = 0.0
        self.moisture_added = 0.0
        self.soil_boost = 0.0

    def set_revision(self, revision):
        """A scenario switch restarts the farm from the scenario's own baseline."""
        with self.lock:
            if revision != self.revision:
                self.revision = revision
                self.reset()
                return True
        return False

    def handle(self, topic, body):
        version = body.get('version')
        state = body.get('state')
        if type(version) is not int or not isinstance(state, dict):
            return False
        with self.lock:
            # Shadow versions only grow; ignore anything older than what we already applied.
            if version < self.shadow_version:
                return False
            self.shadow_version = version
            if topic.endswith('/update/delta'):
                desired = state
            else:
                desired = state.get('desired') or {}
            if 'pump_on' in desired:
                value = desired['pump_on']
                if value is None or type(value) is bool:
                    self.desired = value
            elif topic.endswith('/get/accepted'):
                self.desired = None  # full document without a desired value: no override
            reported = state.get('reported') or {}
            boost = reported.get('irrigation_moisture_delta')
            if (self.group == 'a' and type(boost) in (int, float)
                    and reported.get('scenario_revision') == self.revision):
                self.soil_boost = max(-100.0, min(100.0, float(boost)))
        return True

    def apply_soil(self, data):
        with self.lock:
            boost = self.soil_boost
        return {**data, 'soil_moisture': round(max(0, min(100, data['soil_moisture'] + boost)), 2)}

    def apply_pump(self, data, now):
        with self.lock:
            desired = self.desired
            dt = min(5, max(0, now - self.adjusted_at)) if self.adjusted_at is not None else 0
            self.adjusted_at = now
            scenario_flow = data['flow_rate']
            tank = max(0, min(100, data['tank_level'] - self.water_used))
            if desired is None:
                pump = scenario_flow > 0 and tank > LOW_WATER
            else:
                pump = desired and tank > LOW_WATER
            flow = FLOW if pump else 0.0
            # Only the difference from the scenario's own irrigation is added here.
            difference = (flow - scenario_flow) / FLOW
            self.water_used += difference * TANK_PER_SECOND * dt
            self.moisture_added = max(-100.0, min(100.0, self.moisture_added + difference * SOIL_PER_SECOND * dt))
            tank = max(0, min(100, data['tank_level'] - self.water_used))
        return {**data, 'tank_level': round(tank, 2), 'pump_on': pump, 'flow_rate': flow}

    def reported(self, readings):
        with self.lock:
            return {'state': {'reported': {
                'pump_on': readings['pump_on'], 'tank_level': readings['tank_level'],
                'irrigation_moisture_delta': round(self.moisture_added, 2),
                'scenario_revision': self.revision}}}


class MQTTCloud:
    def __init__(self, group):
        import paho.mqtt.client as mqtt
        self.group = group
        self.state = PumpState(group)
        self.last = {}
        self.shadow_key, self.shadow_at = None, -1e9
        self.thing = os.getenv('PUMP_THING', 'irrigation-01')
        self.prefix = f'$aws/things/{self.thing}/shadow'
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=os.environ[f'IOT_CLIENT_ID_{group.upper()}'])
        self.client.max_queued_messages_set(16)
        self.client.reconnect_delay_set(1, 30)
        self.client.tls_set(ca_certs=os.environ['IOT_CA_FILE'], certfile=os.environ['IOT_CERT_FILE'], keyfile=os.environ['IOT_KEY_FILE'])
        self.client.on_connect = self.on_connect
        self.client.on_disconnect = self.on_disconnect
        self.client.on_message = self.on_message
        self.client.connect_async(os.environ['IOT_ENDPOINT'].removeprefix('https://'), 8883, 60)
        self.client.loop_start()

    def on_connect(self, client, userdata, flags, reason, properties):
        if reason.is_failure:
            print(f'AWS MQTT connect refused: {reason}', flush=True)
            return
        print('AWS MQTT connected', flush=True)
        topics = ['/get/accepted', '/update/accepted'] + (['/update/delta'] if self.group == 'b' else [])
        client.subscribe([(self.prefix + suffix, 1) for suffix in topics])
        # After every (re)connect, read the full document so missed deltas cannot leave stale state.
        client.publish(self.prefix + '/get', '{}', qos=1)

    def on_disconnect(self, client, userdata, flags, reason, properties):
        print(f'AWS MQTT disconnected ({reason}); TCP reporting continues', flush=True)

    def on_message(self, client, userdata, message):
        try:
            self.state.handle(message.topic, json.loads(message.payload))
        except (ValueError, TypeError):
            pass

    def prepare(self, device, data, scenario):
        if scenario:
            self.state.set_revision(scenario['revision'])
        if device == 'soil-01' and self.group == 'a':
            return self.state.apply_soil(data)
        if device == PUMP_DEVICE and self.group == 'b':
            return self.state.apply_pump(data, time.monotonic())
        return data

    def publish(self, message, reply):
        """Publish a summary after the Server accepted the TCP report (same request_id)."""
        device = message['device_id']
        if not self.client.is_connected():
            return False
        readings = message['data']
        if device == PUMP_DEVICE and self.group == 'b':
            self.report_shadow(readings)
        now = time.monotonic()
        if now - self.last.get(device, -1e9) < PUBLISH_SECONDS:
            return False
        alerts = sorted((reply.get('data') or {}).get('alert_codes', []))
        payload = dict(device_id=device, request_id=message['request_id'], field_id=message['field_id'],
                       ts=utc_ts(message['timestamp']), status='online', readings=readings, alert_codes=alerts,
                       source='client', expires_at=int(time.time()) + RETENTION_SECONDS)
        result = self.client.publish(f"farm/{message['field_id']}/{device}/telemetry", json.dumps(payload), qos=1)
        if result.rc != 0:
            return False
        self.last[device] = now
        return True

    def report_shadow(self, readings):
        """Acknowledge pump changes at once; otherwise refresh reported state every PUBLISH_SECONDS."""
        document = self.state.reported(readings)
        key = (readings['pump_on'], document['state']['reported']['scenario_revision'])
        now = time.monotonic()
        if key == getattr(self, 'shadow_key', None) and now - getattr(self, 'shadow_at', -1e9) < PUBLISH_SECONDS:
            return
        if self.client.publish(self.prefix + '/update', json.dumps(document), qos=1).rc == 0:
            self.shadow_key, self.shadow_at = key, now
