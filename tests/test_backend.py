import json
import socket
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone, timedelta
import pytest
from fastapi.testclient import TestClient
from app.main import create_app
from app.config import Settings

@pytest.fixture
def env():
    now = [datetime(2026, 11, 20, 6, 30, tzinfo=timezone.utc)]
    app = create_app(Settings(socket_host='127.0.0.1', socket_port=0), clock=lambda: now[0])
    with TestClient(app) as client:
        port = app.state.tcp.server.sockets[0].getsockname()[1]
        yield app, client, port, now

def report(device='soil-01', data=None):
    return dict(request_id='r1', action='REPORT_DATA', field_id='field-01', device_id=device,
        timestamp='2026-11-20T14:30:00+08:00',
        data=data if data is not None else dict(soil_moisture=18, soil_temperature=26))

def send(port, msg):
    with socket.create_connection(('127.0.0.1', port), timeout=3) as sock:
        sock.sendall((json.dumps(msg)+'\n').encode())
        return json.loads(sock.makefile('rb').readline())

def test_initial_and_errors(env):
    _, c, _, _ = env
    assert c.get('/api/v1/health').json()['data']['status'] == 'ok'
    d = c.get('/api/v1/dashboard').json()['data']
    assert d['summary'] == dict(total_devices=4, online_devices=0, alert_count=0)
    assert all(x['readings'] is None for x in d['devices'])
    assert c.get('/api/v1/devices/missing').status_code == 404
    for val in ['0','101','bad','1.5','-1']:
        r=c.get('/api/v1/reports', params={'limit':val})
        assert r.status_code == 400 and r.json()['success'] is False
    assert c.get('/openapi.json').status_code == 200
    assert c.get('/docs').status_code == 200

def test_tcp_http_offline_recovery(env):
    _, c, port, now = env
    assert send(port, report())['data']['accepted']
    status = send(port, dict(request_id='s1', action='GET_STATUS', device_id='soil-01'))['data']
    device = c.get('/api/v1/devices/soil-01').json()['data']
    assert status['readings'] == device['readings']
    assert device['alert_codes'] == ['LOW_SOIL_MOISTURE']
    started = c.get('/api/v1/alerts').json()['data']['alerts'][0]['detected_at']
    now[0] += timedelta(seconds=5)
    send(port, report())
    assert c.get('/api/v1/alerts').json()['data']['alerts'][0]['detected_at'] == started
    now[0] += timedelta(seconds=21)
    assert c.get('/api/v1/devices/soil-01').json()['data']['status'] == 'offline'
    assert c.get('/api/v1/alerts').json()['data']['alerts'][0]['code'] == 'DEVICE_OFFLINE'
    send(port, report(data=dict(soil_moisture=50, soil_temperature=26)))
    assert c.get('/api/v1/alerts').json()['data']['alerts'] == []
    assert len(c.get('/api/v1/reports').json()['data']['reports']) == 3

@pytest.mark.parametrize('message,code', [
    (report(data=dict(soil_moisture=150,soil_temperature=26)), 'OUT_OF_RANGE'),
    (report(data=dict(soil_moisture=True,soil_temperature=26)), 'INVALID_REQUEST'),
    (report(data={}), 'INVALID_REQUEST'),
    (report(device='unknown'), 'DEVICE_NOT_FOUND'),
    ({'request_id':'x','action':'OTHER'}, 'UNKNOWN_ACTION'),
    ([], 'INVALID_REQUEST'),
    ({'action':'GET_STATUS','device_id':'soil-01'}, 'INVALID_REQUEST'),
    (dict(report(), timestamp='2026-11-20T10:00:00'), 'INVALID_REQUEST'),
    (dict(report(), field_id='missing'), 'FIELD_NOT_FOUND'),
])
def test_invalid_does_not_mutate(env,message,code):
    _, c, port, _=env
    send(port,report())
    before=c.get('/api/v1/devices/soil-01').json()
    assert send(port,message)['error']['code']==code
    assert c.get('/api/v1/devices/soil-01').json()==before
    assert len(c.get('/api/v1/reports').json()['data']['reports'])==1

def test_framing_and_surviving_errors(env):
    _, _, port, _=env
    with socket.create_connection(('127.0.0.1',port),timeout=3) as sock:
        stream=sock.makefile('rb')
        raw=(json.dumps(report())+'\n').encode()
        sock.sendall(raw[:12]);sock.sendall(raw[12:]+b'{bad}\n'+raw+b'\xff\n')
        replies=[json.loads(stream.readline()) for _ in range(4)]
        assert [r['success'] for r in replies]==[True,False,True,False]
        assert replies[1]['request_id'] is None
        sock.sendall(b'x'*20000)
        assert json.loads(stream.readline())['error']['code']=='INVALID_REQUEST'
    assert send(port,report())['success']

def test_concurrent_and_bounded_history(env):
    _, c, port, _=env
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures=[pool.submit(send,port,report()),pool.submit(send,port,report('rain-01',{'rainfall_rate':2.5}))]
        replies = [f.result() for f in futures]
    records = {r['device_id']: r for r in c.get('/api/v1/reports').json()['data']['reports']}
    for reply in replies:
        assert reply['success']
        record = records[reply['data']['device_id']]
        assert record['request_id'] == reply['request_id']
        assert datetime.fromisoformat(record['received_at']) == datetime.fromisoformat(reply['data']['received_at'])
        assert datetime.fromisoformat(record['reply_sent_at']) >= datetime.fromisoformat(record['received_at'])
    assert c.get('/api/v1/dashboard').json()['data']['summary']['online_devices']==2
    for _ in range(101):
        send(port,report())
    assert len(c.get('/api/v1/reports?limit=100').json()['data']['reports'])==100

def test_all_device_readings_and_client_cli(env):
    import subprocess
    import sys
    _, c, port, _ = env
    for group in ['a','b']:
        run = subprocess.run([sys.executable,'-m','clients.sim_client',
            '--port',str(port),'--client',group,'--once'],capture_output=True,text=True,timeout=10)
        assert run.returncode == 0, run.stderr
        assert run.stdout.count('RECV') == 2
    data=c.get('/api/v1/dashboard').json()['data']
    assert data['summary']['online_devices']==4
    assert c.get('/api/v1/reports?limit=999999999999').status_code==400
    status=subprocess.run([sys.executable,'-m','clients.sim_client','--port',str(port),
        '--status','soil-01'],capture_output=True,text=True,timeout=10)
    assert status.returncode==0 and 'soil-01' in status.stdout

def test_disconnect_restart_and_normal_timeout(env):
    from app.services import Service
    _, c, port, now=env
    with socket.create_connection(('127.0.0.1',port),timeout=3) as sock:
        sock.sendall(b'{"partial":')
    assert send(port,report())['success']
    s=Service(Settings(mode='normal'),clock=lambda:now[0])
    assert s.device('soil-01')[0]['status']=='never_reported'
    s.dispatch(report())
    now[0]+=timedelta(seconds=21)
    assert s.device('soil-01')[0]['status']=='online'
    now[0]+=timedelta(seconds=160)
    assert s.device('soil-01')[0]['status']=='offline'
