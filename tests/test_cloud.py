import contextlib
import json
import urllib.error
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def settings():
    return Settings(socket_host='127.0.0.1', socket_port=0, demo_control_token='secret')


# ---------- HTTP API ----------

def test_cloud_disabled_and_control_auth(monkeypatch):
    monkeypatch.delenv('IOT_ENDPOINT', raising=False)
    with TestClient(create_app(settings())) as http:
        assert http.get('/api/v1/cloud/status').json()['data']['enabled'] is False
        assert http.get('/api/v1/cloud/pump').status_code == 503
        assert http.post('/api/v1/cloud/pump', json={'pump_on': True}).status_code == 403
        assert http.post('/api/v1/cloud/pump', headers={'X-Demo-Token': 'wrong'}, json={'pump_on': True}).status_code == 403
        assert http.post('/api/v1/cloud/pump', headers={'X-Demo-Token': 'secret'}, json={'pump_on': True}).status_code == 503
        assert http.post('/api/v1/cloud/pump', json={'pump_on': 'yes'}).status_code == 400
        assert http.post('/api/v1/cloud/pump', json={}).status_code == 400


def test_cloud_contract(monkeypatch):
    from app import cloud
    sent = []
    monkeypatch.setenv('IOT_ENDPOINT', 'example.invalid')
    monkeypatch.setattr(cloud.OfflineMonitor, 'check', lambda self, devices: [])
    monkeypatch.setattr(cloud, 'shadow', lambda: {'state': {'reported': {'pump_on': False}}})
    monkeypatch.setattr(cloud, 'command', lambda value: sent.append(value) or {'state': {'desired': {'pump_on': value}}})
    with TestClient(create_app(settings())) as http:
        assert http.get('/api/v1/cloud/pump').json()['data']['state']['reported']['pump_on'] is False
        result = http.post('/api/v1/cloud/pump', headers={'X-Demo-Token': 'secret'}, json={'pump_on': True})
        assert result.json()['data']['state']['desired']['pump_on'] is True
        # null hands control back to the scenario
        assert http.post('/api/v1/cloud/pump', headers={'X-Demo-Token': 'secret'}, json={'pump_on': None}).status_code == 200
        assert sent == [True, None]
        assert http.get('/api/v1/cloud/alerts?device_id=unknown').status_code == 404
        assert http.get('/api/v1/cloud/alerts?limit=101').status_code == 400


def test_aws_failure_is_503_and_tcp_keeps_working(monkeypatch):
    import socket
    from app import cloud
    monkeypatch.setenv('IOT_ENDPOINT', 'example.invalid')

    def broken(*args):
        raise RuntimeError('arn:aws:iot:detail')
    monkeypatch.setattr(cloud, 'shadow', broken)
    monkeypatch.setattr(cloud, 'publish', broken)  # offline monitor publishes fail too
    app = create_app(settings())
    with TestClient(app) as http:
        response = http.get('/api/v1/cloud/pump')
        assert response.status_code == 503
        assert 'arn:' not in response.text
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        with socket.create_connection(('127.0.0.1', port), timeout=3) as sock, sock.makefile('rb') as stream:
            sock.sendall((json.dumps(dict(request_id='r1', action='GET_STATUS', device_id='soil-01')) + '\n').encode())
            assert json.loads(stream.readline())['success'] is True


def test_records_query_matches_table_keys(monkeypatch):
    import boto3
    from app import cloud
    from app.models import DomainError
    calls = {}

    class Table:
        def query(self, **kwargs):
            calls.update(kwargs)
            return {'Items': [{'device_id': 'soil-01', 'ts': '2026-12-22T00:00:00.000+00:00',
                               'readings': {'soil_moisture': Decimal('18.5')}, 'expires_at': Decimal(1)}]}
    monkeypatch.setenv('TELEMETRY_TABLE', 'telemetry')
    monkeypatch.setattr(boto3, 'resource', lambda *a, **k: SimpleNamespace(Table=lambda name: Table()))
    items = cloud.records('telemetry', 'soil-01', 5)
    assert items[0]['readings']['soil_moisture'] == 18.5
    assert calls['Limit'] == 5 and calls['ScanIndexForward'] is False
    condition = calls['KeyConditionExpression'].get_expression()
    assert condition['operator'] == 'AND'
    key, window = condition['values']
    assert key.get_expression()['values'][0].name == 'device_id'
    assert window.get_expression()['operator'] == 'BETWEEN'
    name, since, until = window.get_expression()['values']
    assert name.name == 'ts' and since < until and since.endswith('+00:00')
    # The per-device suppression row in the alerts table must fall outside the window.
    assert not (since <= 'STATE' <= until)
    monkeypatch.delenv('ALERTS_TABLE', raising=False)
    with pytest.raises(DomainError):
        cloud.records('alerts', 'soil-01', 5)


# ---------- Server offline / recovery events ----------

def device(status, reported_at='2026-12-22T00:00:00+00:00', codes=()):
    return dict(device_id='irrigation-01', status=status, reported_at=reported_at,
                readings={'tank_level': 50}, alert_codes=list(codes))


def test_offline_monitor_publishes_transitions_once_and_retries():
    from app.cloud import OfflineMonitor
    sent, fail = [], [True]

    def publisher(payload):
        if fail[0]:
            raise RuntimeError('network')
        sent.append(payload)
    monitor = OfflineMonitor('field-01', publisher)
    never = dict(device_id='rain-01', status='never_reported', reported_at=None, readings=None, alert_codes=[])
    with pytest.raises(RuntimeError):
        monitor.check([never, device('offline')])
    fail[0] = False
    monitor.check([never, device('offline')])
    monitor.check([device('offline')])
    assert [p['status'] for p in sent] == ['offline']
    assert sent[0]['alert_codes'] == ['DEVICE_OFFLINE'] and sent[0]['field_id'] == 'field-01'
    monitor.check([device('online', '2026-12-22T00:00:30+00:00', ['LOW_TANK_LEVEL'])])
    monitor.check([device('online', '2026-12-22T00:00:31+00:00')])
    assert [p['status'] for p in sent] == ['offline', 'online']
    assert sent[1]['alert_codes'] == ['LOW_TANK_LEVEL']
    assert sent[0]['ts'] <= sent[1]['ts']


# ---------- Client pump state / Shadow ----------

def shadow_state(group='b'):
    from clients.mqtt_cloud import PumpState
    return PumpState(group)


def test_shadow_messages_and_version_order():
    state = shadow_state()
    prefix = '$aws/things/irrigation-01/shadow'
    assert state.handle(prefix + '/get/accepted', {'version': 5, 'state': {'desired': {'pump_on': True}}})
    assert state.desired is True
    # older delta arriving late is ignored
    assert not state.handle(prefix + '/update/delta', {'version': 4, 'state': {'pump_on': False}})
    assert state.desired is True
    assert state.handle(prefix + '/update/delta', {'version': 6, 'state': {'pump_on': False}})
    assert state.desired is False
    # update/accepted carries desired nested; null clears the override
    assert state.handle(prefix + '/update/accepted', {'version': 7, 'state': {'desired': {'pump_on': None}}})
    assert state.desired is None
    # reported-only updates do not touch desired
    state.desired = True
    assert state.handle(prefix + '/update/accepted', {'version': 8, 'state': {'reported': {'pump_on': True}}})
    assert state.desired is True
    # reconnect: full document without desired means no override
    assert state.handle(prefix + '/get/accepted', {'version': 9, 'state': {'reported': {'pump_on': False}}})
    assert state.desired is None
    # malformed messages change nothing
    assert not state.handle(prefix + '/update/delta', {'state': {'pump_on': True}})
    state.handle(prefix + '/update/delta', {'version': 10, 'state': {'pump_on': 'on'}})
    assert state.desired is None


def test_pump_low_water_protection_and_consumption():
    state = shadow_state()
    state.desired = True
    data = {'tank_level': 50, 'pump_on': False, 'flow_rate': 0}
    first = state.apply_pump(data, 0)
    assert first['pump_on'] is True and first['flow_rate'] == 5.2
    second = state.apply_pump(data, 1)
    assert second['tank_level'] < 50 and state.moisture_added > 0
    for t in range(2, 200):
        result = state.apply_pump(data, t)
        if not result['pump_on']:
            break
    assert result['pump_on'] is False and result['tank_level'] <= 5 + 1.1
    assert state.apply_pump({**data, 'tank_level': 4}, t + 1)['pump_on'] is False
    state.desired = False
    assert state.apply_pump(data, t + 2)['flow_rate'] == 0


def test_no_override_follows_scenario_and_manual_off_saves_water():
    state = shadow_state()
    watering = {'tank_level': 60, 'pump_on': True, 'flow_rate': 5.2}
    assert state.apply_pump(watering, 0) == watering
    state.apply_pump(watering, 1)
    assert state.water_used == 0 and state.moisture_added == 0
    state.desired = False
    state.apply_pump(watering, 2)
    off = state.apply_pump(watering, 3)
    assert off['pump_on'] is False and off['tank_level'] > 60 and state.moisture_added < 0


def test_scenario_switch_resets_pump_effects_and_stale_soil_boost():
    pump, soil = shadow_state('b'), shadow_state('a')
    pump.set_revision(1)
    soil.set_revision(1)
    pump.desired = True
    data = {'tank_level': 50, 'pump_on': False, 'flow_rate': 0}
    pump.apply_pump(data, 0)
    pump.apply_pump(data, 2)
    doc = pump.reported(pump.apply_pump(data, 3))
    soil.handle('x/update/accepted', {'version': 1, **doc})
    assert soil.apply_soil({'soil_moisture': 20})['soil_moisture'] > 20
    assert pump.set_revision(2) and soil.set_revision(2)
    assert pump.water_used == 0 and pump.moisture_added == 0
    assert soil.apply_soil({'soil_moisture': 20})['soil_moisture'] == 20
    # a reported value from the previous scenario must not boost the new one
    soil.handle('x/update/accepted', {'version': 2, **doc})
    assert soil.apply_soil({'soil_moisture': 20})['soil_moisture'] == 20
    assert not pump.set_revision(2)


# ---------- Client MQTT transport ----------

class FakeClient:
    def __init__(self, connected=True, rc=0):
        self.messages, self.connected, self.rc = [], connected, rc

    def is_connected(self):
        return self.connected

    def publish(self, topic, payload, qos):
        self.messages.append((topic, json.loads(payload)))
        return SimpleNamespace(rc=self.rc)


def transport(group='a', client=None):
    from clients.mqtt_cloud import MQTTCloud, PumpState
    t = MQTTCloud.__new__(MQTTCloud)
    t.group, t.state, t.last, t.thing = group, PumpState(group), {}, 'smart-farm-pump'
    t.prefix = '$aws/things/smart-farm-pump/shadow'
    t.shadow_key, t.shadow_at = None, -1e9
    t.client = client or FakeClient()
    return t


def test_mqtt_throttle_shared_request_id_and_server_alerts():
    t = transport()
    message = dict(device_id='soil-01', request_id='same-as-tcp', field_id='field-01',
                   timestamp='2026-12-22T08:00:00.123456+08:00', data={'soil_moisture': 18})
    reply = {'success': True, 'data': {'alert_codes': ['LOW_SOIL_MOISTURE']}}
    assert t.publish(message, reply)
    assert not t.publish(message, reply)
    topic, data = t.client.messages[0]
    assert topic == 'farm/field-01/soil-01/telemetry'
    assert data['request_id'] == 'same-as-tcp'
    assert data['alert_codes'] == ['LOW_SOIL_MOISTURE']
    assert data['ts'] == '2026-12-22T00:00:00.123+00:00'


def test_mqtt_disconnected_or_rejected_publish_retries_later():
    t = transport(client=FakeClient(connected=False))
    message = dict(device_id='soil-01', request_id='r', field_id='field-01',
                   timestamp='2026-12-22T00:00:00+00:00', data={'soil_moisture': 40})
    assert not t.publish(message, {'data': {}})
    t.client = FakeClient(rc=4)
    assert not t.publish(message, {'data': {}})
    t.client = FakeClient()
    assert t.publish(message, {'data': {}})


def test_shadow_acknowledges_pump_change_immediately():
    t = transport('b')
    base = dict(device_id='irrigation-01', field_id='field-01', timestamp='2026-12-22T00:00:00+00:00')
    for request_id, pump in (('1', False), ('2', False), ('3', True)):
        t.publish({**base, 'request_id': request_id,
                   'data': {'pump_on': pump, 'tank_level': 50, 'flow_rate': 5.2 if pump else 0}}, {})
    shadows = [m for topic, m in t.client.messages if topic.endswith('/shadow/update')]
    assert [s['state']['reported']['pump_on'] for s in shadows] == [False, True]


def test_sim_client_tcp_continues_when_aws_fails(monkeypatch, capsys):
    from clients import sim_client

    class Cloud:
        def prepare(self, device, data, scenario):
            raise RuntimeError('state')

        def publish(self, message, reply):
            raise RuntimeError('mqtt down')

    class Sock:
        def __init__(self):
            self.sent = []

        def sendall(self, data):
            self.sent.append(json.loads(data))

    class Stream:
        def readline(self, size):
            return b'{"success": true, "data": {"alert_codes": []}}\n'

    monkeypatch.setattr(sim_client, 'samples', lambda *a: [('soil-01', {'soil_moisture': 40}, {'kind': 'simulated'})])
    sock = Sock()
    sim_client.report(sock, Stream(), SimpleNamespace(status=None, field='field-01'), None, None, None, Cloud())
    assert sock.sent[0]['data'] == {'soil_moisture': 40}
    assert 'TCP reporting continues' in capsys.readouterr().out


# ---------- Alert Lambda ----------

class AlertTable:
    def __init__(self):
        self.state, self.events = {}, []

    def get_item(self, **kwargs):
        return {'Item': dict(self.state)} if self.state else {}

    def put_item(self, Item):
        self.events.append(Item)

    def update_item(self, **kwargs):
        from botocore.exceptions import ClientError
        values = kwargs['ExpressionAttributeValues']
        if self.state.get('last_ts', '') > values[':ts']:
            raise ClientError({'Error': {'Code': 'ConditionalCheckFailedException'}}, 'UpdateItem')
        self.state = {'signature': values[':s'], 'last_ts': values[':ts']}


@pytest.fixture
def alerts(monkeypatch):
    from cloud import alert_handler
    table = AlertTable()
    sns = SimpleNamespace(fail=False, sent=[])

    def publish(**kwargs):
        if sns.fail:
            raise RuntimeError('temporary failure')
        sns.sent.append(json.loads(kwargs['Message']))
    monkeypatch.setenv('ALERTS_TABLE', 'alerts')
    monkeypatch.setenv('ALERT_TOPIC_ARN', 'test-topic')
    monkeypatch.setattr(alert_handler.boto3, 'resource', lambda _: SimpleNamespace(Table=lambda name: table))
    monkeypatch.setattr(alert_handler.boto3, 'client', lambda _: SimpleNamespace(publish=publish))
    return SimpleNamespace(handle=lambda e: alert_handler.handler(e, None), table=table, sns=sns)


def alert(ts, codes=(), status='online'):
    return dict(device_id='soil-01', ts=f'2026-12-22T00:{ts}+00:00', request_id='r',
                alert_codes=list(codes), status=status)


def test_lambda_notification_failure_does_not_suppress_retry(alerts):
    alerts.sns.fail = True
    with pytest.raises(RuntimeError):
        alerts.handle(alert('00:00', ['LOW_SOIL_MOISTURE']))
    assert not alerts.table.state
    alerts.sns.fail = False
    assert alerts.handle(alert('00:00', ['LOW_SOIL_MOISTURE']))['changed']
    assert len(alerts.sns.sent) == 1


def test_lambda_dedupe_recovery_and_recurrence(alerts):
    assert alerts.handle(alert('00:00', ['LOW_SOIL_MOISTURE']))['kind'] == 'alert'
    assert not alerts.handle(alert('00:10', ['LOW_SOIL_MOISTURE']))['changed']
    assert alerts.handle(alert('00:20'))['kind'] == 'recovered'
    assert not alerts.handle(alert('00:30'))['changed']
    assert alerts.handle(alert('00:40', ['LOW_SOIL_MOISTURE']))['kind'] == 'alert'
    assert [m['kind'] for m in alerts.sns.sent] == ['alert', 'recovered', 'alert']
    assert alerts.sns.sent[1]['summary'].startswith('警示已解除')
    # a healthy device that never alerted sends nothing
    alerts.table.state = {}
    alerts.sns.sent.clear()
    alerts.handle(alert('01:00'))
    assert not alerts.sns.sent


def test_lambda_out_of_order_and_offline(alerts):
    alerts.handle(alert('00:00', ['LOW_SOIL_MOISTURE']))
    alerts.handle(alert('00:30', ['LOW_SOIL_MOISTURE']))
    # an older, delayed "healthy" summary must not reset suppression
    assert alerts.handle(alert('00:15'))['out_of_order']
    assert alerts.handle(alert('00:40', status='offline'))['kind'] == 'alert'
    assert alerts.sns.sent[-1]['alerts'] == ['DEVICE_OFFLINE']
    assert alerts.handle(alert('00:50', ['LOW_SOIL_MOISTURE']))['kind'] == 'alert'
    # mixed timestamp formats compare as UTC instants
    assert alerts.handle(dict(alert('00:00'), ts='2026-12-22T08:00:45+08:00'))['out_of_order']


def test_lambda_ignores_malformed_events(alerts):
    assert alerts.handle({'device_id': 'soil-01'})['ignored']
    assert alerts.handle(dict(alert('00:00'), ts='not a time'))['ignored']
    assert alerts.handle(dict(alert('00:00'), alert_codes='LOW'))['ignored']
    assert not alerts.sns.sent


def test_shutdown_does_not_wait_for_open_tcp_clients():
    import socket
    import threading
    app = create_app(settings())
    done = threading.Event()

    def run():
        with TestClient(app):
            port = app.state.tcp.server.sockets[0].getsockname()[1]
            run.sock = socket.create_connection(('127.0.0.1', port), timeout=3)
            import time; time.sleep(0.3)  # let the server accept the connection
        done.set()
    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    assert done.wait(5), 'lifespan shutdown hung on an idle TCP client'
    run.sock.close()


def test_lambda_handles_heavy_rain(alerts):
    assert alerts.handle(alert('00:00', ['HEAVY_RAIN']))['kind'] == 'alert'
    assert alerts.sns.sent[-1]['alerts'] == ['HEAVY_RAIN']


@pytest.fixture
def telegram(alerts, monkeypatch):
    from cloud import alert_handler
    calls = SimpleNamespace(sent=[], error=None, errors=[], missing=False)
    sns = alert_handler.boto3.client('sns')

    def get_parameter(**kwargs):
        assert kwargs == dict(Name='/smart-farm/alerts/telegram', WithDecryption=True)
        if calls.missing:
            raise alert_handler.ClientError({'Error': {'Code': 'ParameterNotFound'}}, 'GetParameter')
        return {'Parameter': {'Value': json.dumps({'token': '123:SECRET', 'chat_id': -5})}}

    def urlopen(request, timeout):
        calls.sent.append((request.full_url, json.loads(request.data)))
        error = calls.errors.pop(0) if calls.errors else calls.error
        if error:
            raise error
        return contextlib.nullcontext()
    monkeypatch.setenv('TELEGRAM_PARAMETER', '/smart-farm/alerts/telegram')
    monkeypatch.setattr(alert_handler.boto3, 'client',
                        lambda name, **_: SimpleNamespace(get_parameter=get_parameter) if name == 'ssm' else sns)
    monkeypatch.setattr(alert_handler.urllib.request, 'urlopen', urlopen)
    monkeypatch.setattr(alert_handler.time, 'sleep', lambda _: None)
    return calls


def test_telegram_sent_once_per_change(alerts, telegram):
    alerts.handle(alert('00:00', ['LOW_SOIL_MOISTURE']))
    alerts.handle(alert('00:10', ['LOW_SOIL_MOISTURE']))
    alerts.handle(alert('00:20'))
    assert [url for url, _ in telegram.sent] == ['https://api.telegram.org/bot123:SECRET/sendMessage'] * 2
    first, second = (body for _, body in telegram.sent)
    assert first['chat_id'] == -5
    assert '土壤探針' in first['text'] and '土壤含水率過低' in first['text'] and '12/22 08:00:00' in first['text']
    assert '恢復正常' in second['text']


def test_telegram_failure_keeps_email_and_hides_token(alerts, telegram, capsys):
    for minute, error in enumerate([OSError('bot123:SECRET unreachable'),
                                    urllib.error.HTTPError('https://x/bot123:SECRET', 403, 'no', {}, None)]):
        telegram.error = error
        codes = [['LOW_SOIL_MOISTURE'], []][minute]
        assert alerts.handle(alert(f'0{minute}:00', codes))['changed']
        assert not alerts.handle(alert(f'0{minute}:30', codes))['changed']
    out = capsys.readouterr().out
    assert len(alerts.sns.sent) == 2
    assert len(telegram.sent) == 3 + 1  # network errors are retried, a 403 is not
    assert 'telegram_failed' in out and '403' in out and 'SECRET' not in out


def test_telegram_not_configured_is_silent(alerts, telegram, capsys):
    telegram.missing = True
    assert alerts.handle(alert('00:00', ['LOW_SOIL_MOISTURE']))['changed']
    assert not telegram.sent and not capsys.readouterr().out


def test_telegram_setup_finds_chats():
    from infra.telegram_setup import find_chats
    group = dict(id=-1, title='農田')
    assert find_chats([
        dict(message=dict(chat=dict(id=7, first_name='A'))),
        dict(message=dict(chat=group, migrate_to_chat_id=-100)),
        dict(message=dict(chat=dict(id=-100, title='農田'))),
        dict(my_chat_member=dict(chat=dict(id=-9, title='舊群組'), new_chat_member=dict(status='kicked'))),
    ]) == [(-100, '農田'), (7, 'A')]


def test_telegram_shows_current_readings(alerts, telegram):
    alerts.handle(dict(alert('00:00', ['LOW_SOIL_MOISTURE']),
                       readings=dict(soil_moisture=27.96, soil_temperature=26)))
    alerts.handle(dict(alert('00:10', status='offline'), readings=dict(tank_level=75, pump_on=False, flow_rate=0)))
    alerts.handle(dict(alert('00:20'), readings=['bad']))
    low, offline, recovered = (body['text'] for _, body in telegram.sent)
    assert low.endswith('目前數值：\n・土壤含水率：28.0%\n・土壤溫度：26.0°C')
    assert offline.endswith('離線前最後數值：\n・水箱水位：75.0%\n・流量：0.0 L/min\n・幫浦：關閉')
    assert '數值' not in recovered


def test_telegram_retries_until_it_gets_through(alerts, telegram, capsys):
    telegram.errors = [urllib.error.URLError('timed out'), TimeoutError()]
    assert alerts.handle(alert('00:00', ['HEAVY_RAIN']))['changed']
    out = capsys.readouterr().out
    assert len(telegram.sent) == 3 and len(alerts.sns.sent) == 1
    assert out.count('telegram_retry') == 2 and 'telegram_failed' not in out and 'SECRET' not in out
