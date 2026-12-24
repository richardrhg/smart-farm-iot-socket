import asyncio
import json
import time
from datetime import datetime, timezone, timedelta

import pytest
from fastapi.testclient import TestClient

from app import live_vote
from app.config import Settings
from app.main import create_app
from clients.scenario_profiles import DEFAULT_READINGS, frame
from test_backend import report, send

TOKEN = {'X-Demo-Token': 'test-only'}
BASE = '/api/v1/demo'


@pytest.fixture
def live():
    now = [datetime(2026, 12, 24, 2, 55, tzinfo=timezone.utc)]
    app = create_app(Settings(socket_host='127.0.0.1', socket_port=0, demo_control_token='test-only'),
                     clock=lambda: now[0])
    events = []
    with TestClient(app) as http:
        original = app.state.live_feed.publish
        app.state.live_feed.publish = lambda event, data: (events.append((event, data)), original(event, data))
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        yield app, http, port, now, events


def tap(http, client, side, taps):
    return http.post(f'{BASE}/tap', json=dict(client_id=client, side=side, taps=taps))


def test_round_switches_the_shared_scenario(live):
    app, http, _, _, events = live
    assert tap(http, 'phone-aaaa1', 'rain', 1).json()['error']['code'] == 'VOTE_NOT_OPEN'
    assert http.post(f'{BASE}/admin/start', json=dict(duration_s=30)).status_code == 403
    started = http.post(f'{BASE}/admin/start', headers=TOKEN, json=dict(duration_s=30)).json()['data']
    assert started['phase'] == 'open' and started['round_id'] == 1
    assert http.post(f'{BASE}/join', json=dict(client_id='phone-aaaa1', side='rain')).json()['data']['side'] == 'rain'
    assert tap(http, 'phone-aaaa1', 'rain', 4).json()['data']['totals'] == dict(rain=4, drought=0)
    assert tap(http, 'phone-bbbb2', 'drought', 9).json()['success']
    locked = tap(http, 'phone-aaaa1', 'drought', 1)
    assert locked.status_code == 409 and locked.json()['error']['code'] == 'SIDE_LOCKED'
    done = http.post(f'{BASE}/admin/close', headers=TOKEN).json()['data']
    assert done['winner'] == 'drought' and done['phase'] == 'applied'
    assert http.get('/api/v1/scenario').json()['data']['name'] == 'drought'
    kinds = [e for e, _ in events]
    assert kinds.count('tap') == 2 and 'scenario' in kinds and kinds.count('join') == 2
    reset = http.post(f'{BASE}/admin/reset', headers=TOKEN).json()['data']
    assert reset['phase'] == 'idle'
    assert http.get('/api/v1/scenario').json()['data']['name'] == 'normal'


def test_invalid_votes_use_the_platform_error_format(live):
    _, http, _, _, _ = live
    http.post(f'{BASE}/admin/start', headers=TOKEN, json=dict(duration_s=30))
    for body in (dict(client_id='phone-aaaa1', side='snow', taps=1),
                 dict(client_id='phone-aaaa1', side='rain', taps=999),
                 dict(client_id='x', side='rain', taps=1)):
        r = http.post(f'{BASE}/tap', json=body)
        assert r.status_code == 400 and r.json()['error']['code'] == 'INVALID_REQUEST'
    codes = [tap(http, 'phone-fast01', 'rain', 1).status_code for _ in range(8)]
    assert codes[:5] == [200] * 5 and 429 in codes[5:]


def test_control_disabled_without_token():
    app = create_app(Settings(socket_host='127.0.0.1', socket_port=0))
    with TestClient(app) as http:
        r = http.post(f'{BASE}/admin/start', headers=TOKEN, json=dict(duration_s=30))
        assert r.status_code == 404 and r.json()['error']['code'] == 'DEMO_CONTROL_DISABLED'


def test_tcp_reports_reach_the_live_feed_with_alerts_and_push(live):
    app, http, port, now, events = live
    pushed = []
    watcher = app.state.service.report_listeners[0].__self__
    watcher.push = lambda title, body: pushed.append((title, body))
    assert send(port, report(data=dict(soil_moisture=50, soil_temperature=26)))['success']
    assert send(port, report(data=dict(soil_moisture=18, soil_temperature=26)))['success']
    assert send(port, report(data=dict(soil_moisture=17, soil_temperature=26)))['success']
    for _ in range(50):
        if any(e == 'push' for e, _ in events):
            break
        time.sleep(0.02)
    reports = [d for e, d in events if e == 'report']
    alerts = [d for e, d in events if e == 'alert']
    assert len(reports) == 3 and reports[0]['port'] == 5050 and reports[0]['reply_sent_at']
    assert reports[1]['reply']['alert_codes'] == ['LOW_SOIL_MOISTURE']
    assert [a['code'] for a in alerts] == ['LOW_SOIL_MOISTURE']  # only when the alert starts
    assert alerts[0]['message'] == '土壤偏乾：含水率 18%'
    assert pushed == [('智慧農田', '土壤偏乾：含水率 18%')]
    assert [d['body'] for e, d in events if e == 'push'] == ['土壤偏乾：含水率 18%']


def test_heavy_rain_alert_and_rain_profile():
    assert frame('rain', DEFAULT_READINGS, 5)['rain'] >= 40
    app = create_app(Settings(socket_host='127.0.0.1', socket_port=0))
    with TestClient(app) as http:
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        reply = send(port, report('rain-01', dict(rainfall_rate=45)))['data']
        assert reply['alert_codes'] == ['HEAVY_RAIN']
        assert send(port, report('rain-01', dict(rainfall_rate=12)))['data']['alert_codes'] == []
        assert http.get('/api/v1/alerts').json()['success']


def test_event_stream_sends_state_then_events():
    async def run():
        feed = live_vote.LiveFeed()
        engine = live_vote.VoteEngine(feed, lambda: datetime.now(timezone.utc), lambda name: None)
        stream = live_vote.event_stream(feed, engine, heartbeat=0.05)
        first = [await stream.__anext__(), await stream.__anext__()]
        feed.publish('report', dict(device_id='soil-01', data=dict(soil_moisture=28)))
        third = await stream.__anext__()
        ping = await stream.__anext__()
        await stream.aclose()
        return first, third, ping, len(feed.subs)

    first, third, ping, subs = asyncio.run(run())
    assert first[0].startswith('retry:') and 'event: state' in first[1]
    assert json.loads(third.split('data: ', 1)[1])['data']['soil_moisture'] == 28
    assert ping.startswith(': ping') and subs == 0


def test_round_closes_on_its_own_timer():
    async def run():
        switched = []
        engine = live_vote.VoteEngine(live_vote.LiveFeed(), lambda: datetime.now(timezone.utc), switched.append)
        await engine.start(0)
        await asyncio.sleep(0.05)
        return engine.phase, switched

    phase, switched = asyncio.run(run())
    assert phase == 'applied' and len(switched) == 1


def test_reports_reach_the_feed_when_the_store_handle_is_a_row_id(live):
    # PostgresStore keeps the inserted row id in last_record; listeners must still get the report.
    app, http, port, now, events = live
    store = app.state.service.store
    plain_append, replied = store.append, []

    def append(record):
        plain_append(record)
        store.last_record = 41 + len(replied) + 1

    store.append = append
    store.mark_replied = lambda record_id, timestamp: replied.append(record_id)
    assert send(port, report(data=dict(soil_moisture=18, soil_temperature=26)))['success']
    for _ in range(50):
        if any(e == 'alert' for e, _ in events):
            break
        time.sleep(0.02)
    reports = [d for e, d in events if e == 'report']
    assert replied == [42]
    assert len(reports) == 1 and reports[0]['device_id'] == 'soil-01' and reports[0]['reply_sent_at']
    assert [d['code'] for e, d in events if e == 'alert'] == ['LOW_SOIL_MOISTURE']


def test_network_reports_the_tcp_link_addresses(live, monkeypatch):
    app, http, port, now, events = live
    assert http.get(f'{BASE}/network').json()['data'] == dict(client_ip=None, server_ip=None)
    assert send(port, report(data=dict(soil_moisture=50, soil_temperature=26)))['success']
    assert http.get(f'{BASE}/network').json()['data'] == dict(client_ip='127.0.0.1', server_ip='127.0.0.1')
    monkeypatch.setenv('HOST_IP', '10.20.10.22')
    assert http.get(f'{BASE}/network').json()['data']['server_ip'] == '10.20.10.22'


def test_network_withholds_public_addresses():
    assert live_vote.private_ip('8.8.8.8') is None
    assert live_vote.private_ip('::ffff:10.0.0.5') == '10.0.0.5'
    assert live_vote.private_ip('not-an-ip') is None and live_vote.private_ip(None) is None


def test_round_defaults_to_15_seconds(live):
    app, http, _, now, _ = live
    started = http.post(f'{BASE}/admin/start', headers=TOKEN, json={}).json()['data']
    assert (datetime.fromisoformat(started['ends_at']) - now[0]).total_seconds() == 15
