from datetime import datetime, timedelta, timezone
import os

from fastapi.testclient import TestClient
import pytest

from app.config import Settings
from app.main import create_app
from test_backend import report, send


@pytest.mark.skipif(not os.getenv('TEST_DATABASE_URL'), reason='requires a disposable PostgreSQL database')
def test_postgres_preserves_reports_across_restart_and_enforces_retention():
    settings = Settings(socket_host='127.0.0.1', socket_port=0, database_url=os.environ['TEST_DATABASE_URL'])
    start = datetime.now(timezone.utc)
    now = [start]
    app = create_app(settings, clock=lambda: now[0])
    with TestClient(app) as client:
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        assert client.get('/api/v1/dashboard').json()['data']['history_enabled']
        for i in range(105):
            now[0] = start + timedelta(seconds=i // 2)
            assert send(port, dict(report(), request_id=f'soil-{i}'))['success']
        invalid = report(data={'soil_moisture': 150, 'soil_temperature': 22})
        assert send(port, invalid)['error']['code'] == 'OUT_OF_RANGE'

    restarted = create_app(settings, clock=lambda: now[0])
    with TestClient(restarted) as client:
        recent = client.get('/api/v1/reports?limit=100').json()['data']['reports']
        assert len(recent) == 100 and recent[0]['request_id'] == 'soil-104'
        assert recent[0]['reply_sent_at'] is not None
        query = {'metric': 'soil_moisture', 'start': start.isoformat(),
                 'end': (now[0] + timedelta(seconds=1)).isoformat()}
        points = client.get('/api/v1/history', params=query).json()['data']['points']
        assert sum(point['samples'] for point in points) == 105
        assert all(point['value'] == 18 for point in points)
        assert client.get('/api/v1/history', params={**query, 'start': now[0].replace(tzinfo=None).isoformat()}).status_code == 400

        window = {'start': query['start'], 'end': query['end'], 'limit': 2}
        first = client.get('/api/v1/reports', params=window).json()['data']
        second = client.get('/api/v1/reports', params={**window, 'cursor': first['next_cursor']}).json()['data']
        assert [item['request_id'] for item in first['reports']] == ['soil-104', 'soil-103']
        assert [item['request_id'] for item in second['reports']] == ['soil-102', 'soil-101']
        assert first['reports'][1]['received_at'] == second['reports'][0]['received_at']
        ten_seconds = client.get('/api/v1/reports', params={**window, 'limit': 100,
                                 'end': (start + timedelta(seconds=10)).isoformat()}).json()['data']
        assert len(ten_seconds['reports']) == 20 and ten_seconds['next_cursor'] is None
        for duration in (9, 604801):
            assert client.get('/api/v1/reports', params={**window,
                              'end': (start + timedelta(seconds=duration)).isoformat()}).status_code == 400
        assert client.get('/api/v1/reports', params={**window, 'cursor': 'bad'}).status_code == 400

    from app.postgres_store import PostgresStore
    PostgresStore(settings.database_url).cleanup(start + timedelta(days=8))
    with TestClient(create_app(settings, clock=lambda: now[0])) as client:
        assert client.get('/api/v1/reports').json()['data']['reports'] == []
