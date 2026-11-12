"""Standard-library TCP simulator and status/error demonstration tool."""
import argparse
import json
import random
import socket
import time
import uuid
from datetime import datetime, timezone

def readings(device):
    if device == 'soil-01':
        return dict(soil_moisture=round(random.uniform(15, 70), 1), soil_temperature=26)
    if device == 'weather-01':
        return dict(air_temperature=round(random.uniform(28, 38), 1), relative_humidity=65)
    if device == 'rain-01':
        return dict(rainfall_rate=random.choice([0, 0, 2.5]))
    return dict(tank_level=75, pump_on=True, flow_rate=5.2)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=5050)
    parser.add_argument('--client', choices=['a', 'b'], default='a')
    parser.add_argument('--field', default='field-01')
    parser.add_argument('--interval', type=float, default=5)
    parser.add_argument('--status', metavar='DEVICE_ID')
    parser.add_argument('--invalid', action='store_true', help='Send one invalid soil reading')
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    if args.interval <= 0:
        parser.error('--interval must be positive')
    while True:
        try:
            with socket.create_connection((args.host, args.port), timeout=10) as sock:
                with sock.makefile('rb') as stream:
                    while True:
                        devices = [args.status] if args.status else (['soil-01'] if args.invalid else
                                   (['soil-01', 'weather-01'] if args.client == 'a' else ['rain-01', 'irrigation-01']))
                        for device in devices:
                            msg = dict(request_id=str(uuid.uuid4()), action='GET_STATUS' if args.status else 'REPORT_DATA', device_id=device)
                            if not args.status:
                                data = readings(device)
                                if args.invalid:
                                    data['soil_moisture'] = 150
                                msg.update(field_id=args.field, timestamp=datetime.now(timezone.utc).isoformat(), data=data)
                            print('SEND', json.dumps(msg, ensure_ascii=False), flush=True)
                            sock.sendall((json.dumps(msg) + '\n').encode())
                            reply = stream.readline(65536)
                            if not reply:
                                raise ConnectionError('Server closed connection')
                            print('RECV', reply.decode().strip(), flush=True)
                        if args.once or args.status or args.invalid:
                            return
                        time.sleep(args.interval)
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
