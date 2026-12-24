"""Synchronous state operations are atomic within the application's event loop."""
from datetime import datetime, timezone, timedelta
from copy import deepcopy
from .config import DEVICES
from .models import DomainError, validate_readings, validate_time
from .scenarios import ScenarioState
from .store import Store
from .schemas import Source
from pydantic import ValidationError

RULES = [
    ('soil_moisture', 'LOW_SOIL_MOISTURE', 30, 'lt', '土壤含水率低於模擬門檻'),
    ('air_temperature', 'HIGH_AIR_TEMPERATURE', 35, 'gt', '氣溫高於模擬門檻'),
    ('tank_level', 'LOW_TANK_LEVEL', 20, 'lt', '水箱水位低於模擬門檻'),
    # 中央氣象署大雨標準：時雨量達 40 毫米；模擬降雨強度以 mm/h 比較。
    ('rainfall_rate', 'HEAVY_RAIN', 40, 'ge', '降雨強度達大雨標準'),
]

def exceeds(value, threshold, op):
    return {'lt': value < threshold, 'gt': value > threshold, 'ge': value >= threshold}[op]

def utcnow():
    return datetime.now(timezone.utc)

class Service:
    def __init__(self, settings, clock=utcnow):
        self.settings, self.clock, self.store = settings, clock, Store()
        if settings.database_url:
            from .postgres_store import PostgresStore
            self.store = PostgresStore(settings.database_url)
        self.scenario = ScenarioState(clock(), settings.mode == 'demo' and bool(settings.demo_control_token))
        # Called with (record, reply data) after each accepted REPORT_DATA reply is written.
        self.report_listeners = []
        self.tcp_addresses = None  # (client, server) of the last accepted TCP report

    def registered(self, device_id):
        if not isinstance(device_id, str) or device_id not in DEVICES:
            raise DomainError('DEVICE_NOT_FOUND', '找不到指定設備', 404)
        return DEVICES[device_id]

    def change_scenario(self, name):
        now = self.clock()
        weather, _ = self.device('weather-01', now)
        source = weather['source'] or {}
        live_weather = (weather['readings'] if weather['status'] == 'online'
                        and source.get('kind') == 'cwa' and not source['stale'] else None)
        return self.scenario.select(name, now, live_weather)

    def report(self, message):
        device_id = message.get('device_id')
        kind, _ = self.registered(device_id)
        if message.get('field_id') != self.settings.field_id:
            raise DomainError('FIELD_NOT_FOUND', '找不到指定農田', 404)
        readings = validate_readings(kind, message.get('data'))
        reported_at = validate_time(message.get('timestamp'))
        source = None
        if message.get('source') is not None:
            try:
                parsed = Source.model_validate(message['source'])
                if parsed.kind == 'cwa':
                    expected = 'O-A0003-001' if kind == 'weather' else 'O-A0002-001'
                    if kind not in ('weather', 'rain') or not all([parsed.station_id, parsed.station_name,
                        parsed.county, parsed.observed_at]) or parsed.observed_at.utcoffset() is None or parsed.dataset != expected:
                        raise ValueError()
                    if kind == 'rain' and 'rainfall_past_hour' not in readings:
                        raise ValueError()
                source = parsed.model_dump(mode='json', exclude_none=True)
            except (ValidationError, ValueError, TypeError):
                raise DomainError('INVALID_REQUEST', '資料來源欄位無效') from None
        now = self.clock()
        current = self.scenario.current(now)
        if current['name'] == 'disconnect' and device_id in ('rain-01', 'irrigation-01'):
            raise DomainError('SCENARIO_DISCONNECTED', 'Client B 正在進行斷線展示')
        if source and ('scenario_revision' in source or 'scenario' in source):
            if source.get('scenario_revision') != current['revision'] or source.get('scenario') != current['name']:
                raise DomainError('SCENARIO_CHANGED', '展示情境已切換，請重新取樣')
        # Observe expiration before replacing old state so recurring alerts get a new start.
        self.device(device_id, now)
        record = dict(request_id=message['request_id'], field_id=self.settings.field_id,
                      device_id=device_id, reported_at=reported_at,
                      received_at=now.isoformat(), readings=readings, source=source)
        self.store.append(record)
        device, _ = self.device(device_id, now)
        return dict(device_id=device_id, accepted=True, received_at=record['received_at'],
                    alert_codes=device['alert_codes'])

    def device(self, device_id, now=None):
        kind, name = self.registered(device_id)
        now = now or self.clock()
        record = self.store.get_latest(self.settings.field_id, device_id)
        source = deepcopy(record.get('source')) if record else None
        if source and source['kind'] == 'cwa':
            expired = (now - datetime.fromisoformat(source['observed_at'])).total_seconds() > 1800
            source['stale'] = source['stale'] or expired
        state = 'never_reported'
        active = []
        if record:
            received = datetime.fromisoformat(record['received_at'])
            state = 'offline' if (now - received).total_seconds() > self.settings.offline_timeout else 'online'
            if state == 'offline':
                active.append(dict(code='DEVICE_OFFLINE', value=None, threshold=None,
                    message='設備已離線', detected_at=(received + timedelta(seconds=self.settings.offline_timeout)).isoformat()))
            else:
                for key, code, threshold, op, text in RULES:
                    value = record['readings'].get(key)
                    if value is not None and exceeds(value, threshold, op):
                        started = self.store.alert_started.get((device_id, code), record['received_at'])
                        active.append(dict(code=code, value=value, threshold=threshold, message=text, detected_at=started))
        for key in list(self.store.alert_started):
            if key[0] == device_id:
                del self.store.alert_started[key]
        for alert in active:
            self.store.alert_started[(device_id, alert['code'])] = alert['detected_at']
        device = dict(field_id=self.settings.field_id, device_id=device_id, device_name=name,
            device_type=kind, status=state, reported_at=record['reported_at'] if record else None,
            received_at=record['received_at'] if record else None,
            readings=deepcopy(record['readings']) if record else None,
            alert_codes=[a['code'] for a in active], source=source)
        return device, [dict(device_id=device_id, severity='warning', **a) for a in active]

    def dashboard(self):
        now = self.clock()
        pairs = [self.device(key, now) for key in DEVICES]
        devices = [p[0] for p in pairs]
        alerts = [a for _, items in pairs for a in items]
        # Latest report means the most recently accepted report, using server receipt order.
        recent = self.store.recent(self.settings.field_id, 1)
        latest = recent[0]['reported_at'] if recent else None
        return dict(field_id=self.settings.field_id, field_name=self.settings.field_name,
            mode=self.settings.mode, refresh_interval_seconds=1,
            offline_timeout_seconds=self.settings.offline_timeout, server_time=now.isoformat(),
            latest_report_at=latest, summary=dict(total_devices=len(devices),
            online_devices=sum(d['status'] == 'online' for d in devices), alert_count=len(alerts)),
            devices=devices, alerts=alerts, scenario=self.scenario.current(now),
            history_enabled=bool(self.settings.database_url))

    def dispatch(self, message):
        if not isinstance(message, dict):
            raise DomainError('INVALID_REQUEST', '請求必須是 JSON object')
        if not isinstance(message.get('request_id'), str) or not message['request_id'].strip():
            raise DomainError('INVALID_REQUEST', 'request_id 必須是非空字串')
        action = message.get('action')
        if action == 'REPORT_DATA':
            return self.report(message)
        if action == 'GET_STATUS':
            return self.device(message.get('device_id'))[0]
        if action is None:
            raise DomainError('INVALID_REQUEST', '缺少 action')
        raise DomainError('UNKNOWN_ACTION', '不支援的操作')
