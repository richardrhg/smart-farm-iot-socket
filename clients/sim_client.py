"""Standard-library TCP simulator and status/error demonstration tool."""
import argparse
import json
import math
import os
import socket
import time
import uuid
from datetime import datetime, timezone

from .cwa import CWAProvider, DATASETS, WeatherUnavailable, load_env
from .scenario_feed import ScenarioFeed
from .scenario_profiles import device_readings, frame, soil_temperature
from .simulation import FarmSimulation


DEVICE_GROUPS = {'a': ('soil-01', 'weather-01'), 'b': ('rain-01', 'irrigation-01')}
CWA_DEVICES = {'weather-01': 'weather', 'rain-01': 'rain'}


def samples(args, simulator, provider, scenario):
    live_profile = scenario is None or scenario['profile'] == 'normal'
    observations = {
        name: provider.snapshot(name) if provider and live_profile else None for name in DATASETS
    }
    weather = observations['weather']['readings'] if observations['weather'] else None
    if scenario:
        readings = device_readings(frame(scenario['profile'], scenario['baseline'], scenario['elapsed_seconds']), weather)
    else:
        rain = observations['rain']
        context = dict(
            weather=weather or dict(air_temperature=simulator.air, relative_humidity=simulator.humidity),
            rain=rain['readings'] if rain else dict(rainfall_past_hour=0),
        ) if weather or rain else None
        readings = simulator.step(context)
        if weather:
            readings['soil-01']['soil_temperature'] = soil_temperature(weather['air_temperature'])

    tags = dict(scenario=scenario['name'], scenario_revision=scenario['revision']) if scenario else {}
    sampled_at = datetime.now(timezone.utc).isoformat()
    for device in ('soil-01',) if args.invalid else DEVICE_GROUPS[args.client]:
        measurement = CWA_DEVICES.get(device)
        observed = observations.get(measurement)
        if measurement and args.source == 'cwa' and live_profile:
            if not observed:
                continue
            data = observed['readings']
            source = {key: value for key, value in observed.items() if key != 'readings'}
            source.update(kind='cwa', dataset=DATASETS[measurement], sample_interval_seconds=600,
                          measurement='weather' if measurement == 'weather' else 'past_hour_precipitation')
        else:
            data = readings[device]
            source = dict(kind='simulated', sampled_at=sampled_at,
                          sample_interval_seconds=max(1, math.ceil(args.interval)),
                          basis='simulated_weather')
            if scenario is None:
                source['simulation_speed'] = args.simulation_speed
            if device == 'soil-01' and weather:
                source['basis'] = 'government_weather'
                for key in ('station_id', 'station_name', 'county', 'town', 'observed_at'):
                    source[key] = observations['weather'][key]
        if args.invalid:
            data = {**data, 'soil_moisture': 150}
        yield device, data, {**source, **tags}


def exchange(sock, stream, message):
    print('SEND', json.dumps(message, ensure_ascii=False), flush=True)
    sock.sendall((json.dumps(message) + '\n').encode())
    reply = stream.readline(65536)
    if not reply:
        raise ConnectionError('Server closed connection')
    print('RECV', reply.decode(errors='replace').strip(), flush=True)
    try:
        body = json.loads(reply)
    except ValueError:
        return {}
    return body if isinstance(body, dict) else {}


def report(sock, stream, args, simulator, provider, scenario, cloud=None):
    if args.status:
        exchange(sock, stream, dict(request_id=str(uuid.uuid4()), action='GET_STATUS', device_id=args.status))
        return
    for device, data, source in samples(args, simulator, provider, scenario):
        if cloud:
            try:
                data = cloud.prepare(device, data, scenario)
            except Exception as exc:
                print(f'AWS pump state unavailable ({type(exc).__name__}); using scenario values', flush=True)
        message = dict(request_id=str(uuid.uuid4()), action='REPORT_DATA', device_id=device,
                       field_id=args.field, timestamp=datetime.now(timezone.utc).isoformat(), data=data, source=source)
        reply = exchange(sock, stream, message)
        if cloud and reply.get('success'):
            try:
                cloud.publish(message, reply)
            except Exception as exc:
                print(f'AWS publish unavailable ({type(exc).__name__}); TCP reporting continues', flush=True)


def disconnected(args, scenario):
    return args.client == 'b' and scenario and scenario['name'] == 'disconnect'


def main():
    load_env()
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=5050)
    parser.add_argument('--client', choices=['a', 'b'], default='a')
    parser.add_argument('--field', default='field-01')
    parser.add_argument('--interval', type=float, default=float(os.getenv('REPORT_INTERVAL', '1')))
    parser.add_argument('--status', metavar='DEVICE_ID')
    parser.add_argument('--invalid', action='store_true', help='Send one invalid soil reading')
    parser.add_argument('--once', action='store_true')
    parser.add_argument('--source', choices=['simulated', 'cwa'], default='simulated')
    parser.add_argument('--simulation-speed', type=float, default=1, help='Simulated seconds per real second')
    parser.add_argument('--scenario-url', default=os.getenv('SCENARIO_URL'),
                        help='Follow the shared demo scenario from this HTTP endpoint')
    args = parser.parse_args()
    if not math.isfinite(args.interval) or args.interval <= 0:
        parser.error('--interval must be positive')
    if not math.isfinite(args.simulation_speed) or not 0 < args.simulation_speed <= 3600:
        parser.error('--simulation-speed must be in (0, 3600]')
    simulator = FarmSimulation(speed=args.simulation_speed)
    provider = None
    if args.source == 'cwa' and not args.status and not args.invalid:
        try:
            provider = CWAProvider(os.getenv('CWA_API_KEY', ''), os.getenv('CWA_COUNTY', '雲林縣'),
                os.getenv('CWA_STATION_ID', ''), 600)
        except WeatherUnavailable:
            print('CWA observations unavailable; simulated devices continue reporting', flush=True)
        if provider:
            if args.once:
                provider.refresh()
            else:
                provider.start()
    feed = ScenarioFeed(args.scenario_url) if args.scenario_url and not args.status and not args.invalid else None
    if feed:
        feed.start()
    cloud = None
    if os.getenv('IOT_ENDPOINT') and not args.status and not args.invalid:
        try:
            from .mqtt_cloud import MQTTCloud
            cloud = MQTTCloud(args.client)
        except Exception as exc:
            # Missing certificates or library must not stop the TCP demo.
            print(f'AWS MQTT disabled ({type(exc).__name__}: {exc}); TCP reporting continues', flush=True)
    paused = False
    print(f'Source={args.source}; report interval={args.interval}s; shared scenarios={bool(feed)}', flush=True)
    while True:
        if disconnected(args, feed.snapshot() if feed else None):
            if not paused:
                print('SCENARIO_DISCONNECT Client B', flush=True)
                paused = True
            time.sleep(args.interval)
            continue
        try:
            with socket.create_connection((args.host, args.port), timeout=10) as sock:
                if paused:
                    print('SCENARIO_RECONNECT Client B', flush=True)
                    paused = False
                with sock.makefile('rb') as stream:
                    while True:
                        cycle_start = time.monotonic()
                        scenario = feed.snapshot() if feed else None
                        if disconnected(args, scenario):
                            break
                        report(sock, stream, args, simulator, provider, scenario, cloud)
                        if args.once or args.status or args.invalid:
                            return
                        time.sleep(max(0, args.interval - (time.monotonic() - cycle_start)))
        except (OSError, ConnectionError) as exc:
            if args.once or args.status or args.invalid:
                raise SystemExit(str(exc)) from exc
            print(f'Connection failed: {exc}; reconnect in 3s', flush=True)
            time.sleep(3)

if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
