"""CWA observations with station matching, bounded cache, and no secret logging."""
import json
import math
import os
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

class WeatherUnavailable(Exception):
    pass

def load_env(path='.env'):
    """Read simple KEY=value settings without shell evaluation; real env wins."""
    file = Path(path)
    if file.exists():
        for line in file.read_text().splitlines():
            if not line.strip() or line.lstrip().startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            os.environ.setdefault(key.strip(), value.strip().strip('\"\''))

def number(value, low, high):
    # CWA T means trace precipitation, not a measured zero; unavailable here.
    if isinstance(value, bool):
        raise ValueError('Invalid observation')
    v = float(value)
    if not math.isfinite(v) or not low <= v <= high:
        raise ValueError('Missing or out-of-range observation')
    return v

def observed_time(station):
    value = station['ObsTime']['DateTime']
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.utcoffset() is None:
        raise ValueError('Missing observation timezone')
    return dt.isoformat()

def select_observations(weather, rain, county, station_id=''):
    """Use the same registered station for weather and rainfall; never mix towns."""
    rains = {s['StationId']: s for s in rain['records']['Station']}
    candidates = weather['records']['Station']
    valid = []
    now = datetime.now(timezone.utc)
    for s in candidates:
        try:
            geo = s['GeoInfo']
            sid = s['StationId']
            r = rains.get(sid)
            if geo['CountyName'] != county or (station_id and sid != station_id) or not r:
                continue
            if r['GeoInfo']['CountyName'] != county:
                continue
            values = s['WeatherElement']
            result = {
                'weather': {'air_temperature': number(values['AirTemperature'], -30, 70),
                            'relative_humidity': number(values['RelativeHumidity'], 0, 100)},
                'rain': {'rainfall_past_hour': number(r['RainfallElement']['Past1hr']['Precipitation'], 0, 500)},
                'station_id': sid, 'station_name': s['StationName'],
                'county': county, 'town': geo.get('TownName', ''),
                'weather_observed_at': observed_time(s), 'rain_observed_at': observed_time(r),
            }
            times = [datetime.fromisoformat(result[k]) for k in ('weather_observed_at', 'rain_observed_at')]
            if any(not -300 <= (now - dt).total_seconds() <= 1800 for dt in times):
                continue
            valid.append((min(times), sid, result))
        except (KeyError, TypeError, ValueError):
            continue
    if valid:
        return sorted(valid, key=lambda item: (-item[0].timestamp(), item[1]))[0][2]
    raise WeatherUnavailable('找不到同一測站的有效氣溫、濕度與過去一小時雨量；可指定其他雲林測站')

class CWAProvider:
    def __init__(self, key, county='雲林縣', station_id='', refresh_seconds=600, fetcher=None):
        if not key:
            raise WeatherUnavailable('請在 .env 設定 CWA_API_KEY')
        if not math.isfinite(refresh_seconds) or refresh_seconds < 60:
            raise WeatherUnavailable('CWA_REFRESH_SECONDS 必須至少為 60 秒')
        self.key, self.county, self.station_id = key, county, station_id
        self.refresh_seconds = refresh_seconds
        self.fetcher = fetcher or self._fetch
        self.lock = threading.Lock()
        self.generation = 0
        self.data = None
        self.last_error = None
        self.success_time = None
        self.stop_event = threading.Event()
        self.thread = None

    def _fetch(self, dataset):
        params = {'Authorization': self.key, 'format': 'JSON', 'CountyName': self.county}
        if self.station_id:
            params['StationId'] = self.station_id
        url = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/' + dataset + '?' + urllib.parse.urlencode(params)
        # Never print URLs/exceptions: query contains authorization.
        request = urllib.request.Request(url, headers={'User-Agent': 'smart-farm-iot/0.2'})
        with urllib.request.urlopen(request, timeout=10) as response:
            return json.load(response)

    def refresh(self):
        try:
            weather = self.fetcher('O-A0003-001')
            rain = self.fetcher('O-A0002-001')
            data = select_observations(weather, rain, self.county, self.station_id)
            with self.lock:
                # Lock station after first valid pair to avoid switching farm location.
                self.station_id = data['station_id']
                self.generation += 1
                data['generation'] = self.generation
                self.data, self.success_time, self.last_error = data, time.monotonic(), None
        except Exception:
            with self.lock:
                self.last_error = '氣象資料取得失敗或無有效觀測；請檢查授權碼、測站及網路'

    def start(self):
        def run():
            while not self.stop_event.is_set():
                started = time.monotonic()
                self.refresh()
                self.stop_event.wait(max(0, self.refresh_seconds - (time.monotonic() - started)))
        self.thread = threading.Thread(target=run, daemon=True)
        self.thread.start()

    def snapshot(self):
        with self.lock:
            if not self.data or time.monotonic() - self.success_time > 1800:
                return None
            data = dict(self.data)
            data['stale'] = bool(self.last_error)
        now = datetime.now(timezone.utc)
        if any((now - datetime.fromisoformat(data[k])).total_seconds() > 1800
               or (now - datetime.fromisoformat(data[k])).total_seconds() < -300
               for k in ['weather_observed_at', 'rain_observed_at']):
            return None
        return data
