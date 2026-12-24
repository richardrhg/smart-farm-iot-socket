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

DATASETS = {'weather': 'O-A0003-001', 'rain': 'O-A0002-001'}
OBSERVATION_MAX_AGE = 1800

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

def timely(observed_at, now):
    age = (now - datetime.fromisoformat(observed_at)).total_seconds()
    return -300 <= age <= OBSERVATION_MAX_AGE


def read_observations(payload, measurement, county, station_id, now):
    valid = {}
    for station in payload['records']['Station']:
        try:
            geo = station['GeoInfo']
            sid = station['StationId']
            if geo['CountyName'] != county or (station_id and sid != station_id):
                continue
            observed_at = observed_time(station)
            if not timely(observed_at, now):
                continue
            if measurement == 'weather':
                values = station['WeatherElement']
                readings = dict(air_temperature=number(values['AirTemperature'], -30, 70),
                                relative_humidity=number(values['RelativeHumidity'], 0, 100))
            else:
                readings = dict(rainfall_past_hour=number(station['RainfallElement']['Past1hr']['Precipitation'], 0, 500))
            previous = valid.get(sid)
            if previous is None or datetime.fromisoformat(observed_at) > datetime.fromisoformat(previous['observed_at']):
                valid[sid] = dict(readings=readings, station_id=sid, station_name=station['StationName'],
                                  county=county, town=geo.get('TownName', ''), observed_at=observed_at)
        except (AttributeError, KeyError, TypeError, ValueError):
            continue
    return valid


def shared_station(weather, rain):
    candidates = weather.keys() & rain.keys()
    return min(candidates, key=lambda sid: (
        -min(datetime.fromisoformat(records[sid]['observed_at']).timestamp() for records in (weather, rain)),
        sid,
    ), default=None)


def combine(weather, rain):
    return dict(weather=weather['readings'], rain=rain['readings'],
                station_id=weather['station_id'], station_name=weather['station_name'],
                county=weather['county'], town=weather['town'],
                weather_observed_at=weather['observed_at'], rain_observed_at=rain['observed_at'])


def select_observations(weather, rain, county, station_id=''):
    """Select and initially lock the same station for both measurements."""
    now = datetime.now(timezone.utc)
    weather = read_observations(weather, 'weather', county, station_id, now)
    rain = read_observations(rain, 'rain', county, station_id, now)
    sid = shared_station(weather, rain)
    if sid is None:
        raise WeatherUnavailable('找不到同一測站的有效氣溫、濕度與過去一小時雨量；可指定其他雲林測站')
    return combine(weather[sid], rain[sid])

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
        self.samples = {}
        self.failed_measurements = set()
        self.last_error = None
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
        observations = {}
        for measurement, dataset in DATASETS.items():
            try:
                payload = self.fetcher(dataset)
                captured = datetime.now(timezone.utc)
                observations[measurement] = read_observations(payload, measurement, self.county, self.station_id, captured)
            except (OSError, KeyError, TypeError, ValueError, WeatherUnavailable):
                observations[measurement] = {}
        with self.lock:
            # Once selected, process each feed independently without switching stations.
            if not self.station_id:
                self.station_id = shared_station(observations['weather'], observations['rain']) or ''
            self.generation += 1
            self.failed_measurements.clear()
            for measurement, stations in observations.items():
                sample = stations.get(self.station_id)
                previous = self.samples.get(measurement)
                if sample is None or (previous and datetime.fromisoformat(sample['observed_at']) <
                                      datetime.fromisoformat(previous['observed_at'])):
                    self.failed_measurements.add(measurement)
                else:
                    captured = datetime.now(timezone.utc)
                    self.samples[measurement] = dict(sample, sampled_at=captured.isoformat())
            self.last_error = ('氣象資料取得失敗或無有效觀測；請檢查授權碼、測站及網路'
                               if self.failed_measurements else None)

    def start(self):
        def run():
            while not self.stop_event.is_set():
                started = time.monotonic()
                self.refresh()
                self.stop_event.wait(max(0, self.refresh_seconds - (time.monotonic() - started)))
        self.thread = threading.Thread(target=run, daemon=True)
        self.thread.start()

    def snapshot(self, measurement=None):
        with self.lock:
            now = datetime.now(timezone.utc)
            measurements = (measurement,) if measurement else tuple(DATASETS)
            snapshots = {}
            for name in measurements:
                sample = self.samples.get(name)
                if not sample or not timely(sample['sampled_at'], now) or not timely(sample['observed_at'], now):
                    return None
                snapshots[name] = dict(sample, stale=name in self.failed_measurements)
            if measurement:
                return snapshots[measurement]
            return dict(combine(snapshots['weather'], snapshots['rain']), generation=self.generation,
                        stale=bool(self.failed_measurements))
