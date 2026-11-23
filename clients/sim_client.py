"""Standard-library TCP simulator and status/error demonstration tool."""
import argparse
import json
import math
import os
from .cwa import CWAProvider, WeatherUnavailable, load_env
from .simulation import FarmSimulation, SampleHold
import select
import socket
import time
import uuid
from datetime import datetime, timezone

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
    args = parser.parse_args()
    if not math.isfinite(args.interval) or args.interval <= 0:
        parser.error('--interval must be positive')
    if not math.isfinite(args.simulation_speed) or not 0 < args.simulation_speed <= 3600:
        parser.error('--simulation-speed must be in (0, 3600]')
    simulator = FarmSimulation(speed=args.simulation_speed)
    held = SampleHold(interval=600, simulator=simulator)
    provider = None
    if args.source == 'cwa':
        try:
            provider = CWAProvider(os.getenv('CWA_API_KEY', ''), os.getenv('CWA_COUNTY', '雲林縣'),
                os.getenv('CWA_STATION_ID', ''), 600)
        except (WeatherUnavailable, ValueError) as exc:
            parser.error(str(exc))
        provider.start()
    print(f'Source={args.source}; report interval={args.interval}s; soil/irrigation sample hold=600s; simulation speed={args.simulation_speed}x', flush=True)
    should_disconnect = False
    while True:
        try:
            if should_disconnect:
                print(f'[DEBUG] Staying disconnected (should_disconnect=True)', flush=True)
                time.sleep(0.5)
                continue
            print(f'[DEBUG] Connecting to server...', flush=True)
            with socket.create_connection((args.host, args.port), timeout=10) as sock:
                sock.setblocking(False)
                stream_buffer = b''
                while True:
                    cycle_start = time.monotonic()
                    readable, _, _ = select.select([sock], [], [], 0)
                    if readable:
                        try:
                            chunk = sock.recv(4096)
                            if not chunk:
                                raise ConnectionError('Server closed connection')
                            stream_buffer += chunk
                            while b'\n' in stream_buffer:
                                line, stream_buffer = stream_buffer.split(b'\n', 1)
                                try:
                                    incoming = json.loads(line.decode('utf-8'))
                                    if isinstance(incoming, dict):
                                        if incoming.get('type') == 'scenario':
                                            scenario_name = incoming.get('name', 'normal')
                                            print(f'SCENARIO COMMAND: {scenario_name}', flush=True)
                                            simulator.set_scenario(scenario_name)
                                            if scenario_name == 'disconnect':
                                                should_disconnect = True
                                                print('Disconnecting until scenario changes...', flush=True)
                                                raise ConnectionError('Simulated disconnect')
                                            elif should_disconnect:
                                                should_disconnect = False
                                                print('Reconnecting after disconnect scenario cleared', flush=True)
                                        elif incoming.get('success') is not None:
                                            print('RECV', json.dumps(incoming, ensure_ascii=False), flush=True)
                                except (ValueError, UnicodeError):
                                    pass
                        except socket.error:
                            pass
                    observation = provider.snapshot() if provider else None
                    if provider and not observation and not args.status:
                        print('Waiting for valid CWA observations; no new readings generated', flush=True)
                        time.sleep(args.interval)
                        continue
                    batch = held.sample(observation)
                    devices = [args.status] if args.status else (['soil-01'] if args.invalid else
                               (['soil-01', 'weather-01'] if args.client == 'a' else ['rain-01', 'irrigation-01']))
                    for device in devices:
                        if provider and not observation and device in ('weather-01', 'rain-01') and not args.status:
                            continue
                        msg = dict(request_id=str(uuid.uuid4()), action='GET_STATUS' if args.status else 'REPORT_DATA', device_id=device)
                        if not args.status:
                            data = dict(batch[device])
                            if args.invalid:
                                data['soil_moisture'] = 150
                            source = dict(kind='simulated', simulation_speed=args.simulation_speed,
                                sampled_at=held.sampled_at, sample_interval_seconds=600,
                                basis='government_weather' if observation else 'simulated_weather')
                            if observation and device == 'soil-01':
                                source.update(station_id=observation['station_id'], station_name=observation['station_name'],
                                    county=observation['county'], town=observation['town'],
                                    observed_at=observation['weather_observed_at'], stale=observation['stale'])
                            if provider and observation and device in ('weather-01', 'rain-01'):
                                is_weather = device == 'weather-01'
                                source = dict(kind='cwa', sampled_at=held.sampled_at, sample_interval_seconds=600, station_id=observation['station_id'],
                                    station_name=observation['station_name'], county=observation['county'], town=observation['town'],
                                    dataset='O-A0003-001' if is_weather else 'O-A0002-001',
                                    observed_at=observation['weather_observed_at' if is_weather else 'rain_observed_at'],
                                    stale=observation['stale'], measurement='weather' if is_weather else 'past_hour_precipitation')
                            msg['source'] = source
                            msg.update(field_id=args.field, timestamp=datetime.now(timezone.utc).isoformat(), data=data)
                        print('SEND', json.dumps(msg, ensure_ascii=False), flush=True)
                        sock.sendall((json.dumps(msg) + '\n').encode())
                    # Read responses and check for more scenario commands after sending
                    disconnect_requested = False
                    for check_i in range(10):
                        readable, _, _ = select.select([sock], [], [], 0.05)
                        if readable:
                            try:
                                chunk = sock.recv(4096)
                                if chunk:
                                    stream_buffer += chunk
                                    while b'\n' in stream_buffer:
                                        line, stream_buffer = stream_buffer.split(b'\n', 1)
                                        try:
                                            incoming = json.loads(line.decode('utf-8'))
                                            if isinstance(incoming, dict):
                                                if incoming.get('type') == 'scenario':
                                                    scenario_name = incoming.get('name', 'normal')
                                                    print(f'SCENARIO COMMAND: {scenario_name}', flush=True)
                                                    simulator.set_scenario(scenario_name)
                                                    if scenario_name == 'disconnect':
                                                        should_disconnect = True
                                                        disconnect_requested = True
                                                        print('Disconnecting until scenario changes...', flush=True)
                                                    elif should_disconnect:
                                                        should_disconnect = False
                                                        print('Reconnecting after disconnect scenario cleared', flush=True)
                                        except (ValueError, UnicodeError):
                                            pass
                            except socket.error:
                                pass
                        else:
                            break
                    if disconnect_requested:
                        print(f'[DEBUG] Raising ConnectionError to disconnect', flush=True)
                        raise ConnectionError('Simulated disconnect')
                    if args.once or args.status or args.invalid:
                        return
                    time.sleep(max(0, args.interval - (time.monotonic() - cycle_start)))
        except (OSError, ConnectionError) as exc:
            print(f'[DEBUG] Connection exception: {exc}, should_disconnect={should_disconnect}', flush=True)
            if args.once or args.status or args.invalid:
                raise SystemExit(str(exc)) from exc
            if not should_disconnect:
                print(f'Connection failed: {exc}; reconnect in 3s', flush=True)
                time.sleep(3)
            else:
                print(f'[DEBUG] Intentional disconnect, staying offline', flush=True)

if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        pass
