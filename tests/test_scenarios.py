from argparse import Namespace
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.scenarios import ScenarioState
from clients.scenario_profiles import DEFAULT_READINGS, frame
from clients.sim_client import samples
from clients.simulation import FarmSimulation
from test_backend import report, send


def test_demo_profiles_continue_from_the_previous_readings():
    now = datetime.now(timezone.utc)
    state = ScenarioState(now, control_enabled=True)
    rain = frame('rain', DEFAULT_READINGS, 12)
    assert rain['air'] < 28 and rain['humidity'] > 66 and rain['rain'] > 0
    assert rain['moisture'] > 42 and rain['tank'] > 75
    state.select('drought', now)
    later = now + timedelta(seconds=18)
    dry = frame('drought', DEFAULT_READINGS, 18)
    assert dry['air'] > 35 and dry['moisture'] < 30 and dry['tank'] < 20
    watering = state.select('watering', later)
    assert watering['baseline']['moisture'] == dry['moisture']
    assert watering['baseline']['tank'] == dry['tank']
    wet = frame('watering', watering['baseline'], 4)
    assert wet['moisture'] > 30 and wet['flow'] > 0
    assert wet['air'] > 35 and wet['tank'] < dry['tank']
    assert frame('watering', watering['baseline'], 11)['flow'] == 0


def test_rain_uses_latest_live_weather_as_the_starting_point():
    now = datetime.now(timezone.utc)
    settings = Settings(socket_host='127.0.0.1', socket_port=0, demo_control_token='test-only')
    app = create_app(settings, clock=lambda: now)
    weather = report('weather-01', dict(air_temperature=21, relative_humidity=76))
    weather['source'] = dict(kind='cwa', station_id='TEST01', station_name='Test Station',
                             county='雲林縣', dataset='O-A0003-001', observed_at=now.isoformat())
    with TestClient(app) as http:
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        assert send(port, weather)['success']
        response = http.post('/api/v1/scenario', headers={'X-Demo-Token': 'test-only'}, json={'name': 'rain'})
        assert response.is_success
        baseline = response.json()['data']['baseline']
        assert (baseline['air'], baseline['humidity']) == (21, 76)
        rainy = frame('rain', baseline, 4)
        assert rainy['air'] < 21 and rainy['humidity'] > 76


def test_demo_control_and_report_revisions_use_the_same_state():
    now = [datetime.now(timezone.utc)]
    settings = Settings(socket_host='127.0.0.1', socket_port=0, demo_control_token='test-only')
    app = create_app(settings, clock=lambda: now[0])
    endpoint = '/api/v1/scenario'
    headers = {'X-Demo-Token': 'test-only'}
    with TestClient(app) as http:
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        assert http.post(endpoint, json={'name': 'drought'}).status_code == 403
        assert http.post(endpoint, headers=headers, json={'name': 'earthquake'}).status_code == 400
        assert http.post(endpoint, headers=headers, json={'name': 'drought'}).json()['data']['revision'] == 1
        stale = dict(report(), source=dict(kind='simulated', scenario='normal', scenario_revision=0))
        assert send(port, stale)['error']['code'] == 'SCENARIO_CHANGED'
        irrigation = report('irrigation-01', dict(tank_level=15, flow_rate=0, pump_on=False))
        assert send(port, irrigation)['success']
        disconnect = http.post(endpoint, headers=headers, json={'name': 'disconnect'}).json()['data']
        assert disconnect['profile'] == 'drought'
        assert send(port, irrigation)['error']['code'] == 'SCENARIO_DISCONNECTED'
        now[0] += timedelta(seconds=21)
        assert send(port, report())['success']  # Client A continues while B is away.
        dashboard = http.get('/api/v1/dashboard').json()['data']
        devices = {device['device_id']: device for device in dashboard['devices']}
        assert devices['irrigation-01']['status'] == 'offline'
        assert devices['soil-01']['status'] == 'online'
        assert dashboard['scenario'] == http.get('/api/v1/reports').json()['data']['scenario']
        now[0] += timedelta(seconds=4)
        resumed = http.get(endpoint)
        assert resumed.json()['data']['name'] == 'drought'
        assert resumed.json()['data']['revision'] == 3
        assert 'test-only' not in resumed.text
        assert send(port, irrigation)['success']
        assert http.get('/api/v1/devices/irrigation-01').json()['data']['status'] == 'online'


def test_live_cwa_unavailable_does_not_invent_weather_or_stop_simulated_devices():
    state = ScenarioState(datetime.now(timezone.utc), control_enabled=False)
    sim = FarmSimulation()
    for client, expected in [('a', 'soil-01'), ('b', 'irrigation-01')]:
        args = Namespace(client=client, source='cwa', invalid=False, interval=1)
        batch = list(samples(args, sim, provider=None, scenario=state.current(datetime.now(timezone.utc))))
        assert [device for device, _, _ in batch] == [expected]
        assert batch[0][2]['kind'] == 'simulated'
        assert batch[0][2]['sample_interval_seconds'] == 1
