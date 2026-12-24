import json
from datetime import datetime, timedelta, timezone
import pytest
from clients.cwa import CWAProvider, WeatherUnavailable, select_observations
from clients.simulation import FarmSimulation
from app.config import Settings
from app.services import Service
from app.models import DomainError


def fixture_payloads():
    now = datetime.now(timezone.utc).isoformat()
    station = dict(StationId='TEST01', StationName='測試站', GeoInfo=dict(CountyName='雲林縣', TownName='斗六市'), ObsTime=dict(DateTime=now))
    weather = dict(station, WeatherElement=dict(AirTemperature='27.3', RelativeHumidity='78'))
    rain = dict(station, RainfallElement=dict(Past1hr=dict(Precipitation='3.5')))
    return {'records': {'Station': [weather]}}, {'records': {'Station': [rain]}}


def test_cwa_matching_and_units():
    w,r = fixture_payloads()
    result=select_observations(w,r,'雲林縣')
    assert result['weather']['relative_humidity']==78
    assert result['rain']=={'rainfall_past_hour':3.5}
    assert result['station_id']=='TEST01'
    with pytest.raises(WeatherUnavailable):
        select_observations(w,r,'臺北市')
    with pytest.raises(WeatherUnavailable):
        select_observations(w,r,'雲林縣','MISSING')
    r['records']['Station'][0]['StationId']='DIFFERENT'
    with pytest.raises(WeatherUnavailable):
        select_observations(w,r,'雲林縣')

@pytest.mark.parametrize('value',['-99','X','T','NaN',True])
def test_missing_precipitation_is_not_zero(value):
    w,r=fixture_payloads()
    r['records']['Station'][0]['RainfallElement']['Past1hr']['Precipitation']=value
    with pytest.raises(WeatherUnavailable):
        select_observations(w,r,'雲林縣')


def test_cache_and_sanitized_failure():
    w,r=fixture_payloads()
    calls=[]
    def fetch(dataset):
        calls.append(dataset)
        return w if dataset=='O-A0003-001' else r
    p=CWAProvider('fake-secret',fetcher=fetch)
    p.refresh()
    assert len(calls)==2
    for _ in range(10):
        assert p.snapshot()['stale'] is False
    assert len(calls)==2  # Reporting every second does not make external API calls.
    def fail(dataset):
        raise OSError('https://example.invalid/?Authorization=fake-secret')
    p.fetcher=fail
    p.refresh()
    assert p.snapshot()['stale'] is True
    assert 'fake-secret' not in p.last_error
    p.samples['weather']['sampled_at'] = (datetime.now(timezone.utc) - timedelta(seconds=1801)).isoformat()
    assert p.snapshot() is None
    assert p.snapshot('rain')['stale'] is True


def test_one_missing_cwa_measurement_leaves_the_other_available():
    weather, rain = fixture_payloads()
    provider = CWAProvider('fake', station_id='TEST01',
                           fetcher=lambda dataset: weather if dataset == 'O-A0003-001' else rain)
    weather['records']['Station'][0]['ObsTime'] = {'DateTime': '2020-01-01T00:00:00+08:00'}
    provider.refresh()
    assert provider.snapshot('weather') is None
    assert provider.snapshot('rain')['readings'] == {'rainfall_past_hour': 3.5}
    assert provider.snapshot('rain')['stale'] is False


def test_old_observations_rejected():
    w,r=fixture_payloads()
    for payload in [w,r]:
        payload['records']['Station'][0]['ObsTime']['DateTime']='2020-01-01T00:00:00+08:00'
    p=CWAProvider('fake',fetcher=lambda d:w if d=='O-A0003-001' else r)
    p.refresh()
    assert p.snapshot() is None


def test_continuous_simulation_and_pump():
    now=[0.0]
    sim=FarmSimulation(speed=60,clock=lambda:now[0])
    first=sim.step()
    now[0]+=1
    second=sim.step()
    assert abs(second['soil-01']['soil_moisture']-first['soil-01']['soil_moisture']) < 0.1
    sim.moisture=30
    tank=sim.tank
    now[0]+=1
    wet=sim.step()
    assert wet['irrigation-01']['pump_on']
    assert wet['irrigation-01']['flow_rate']>0
    assert sim.tank < tank
    sim.tank=4
    now[0]+=1
    dry=sim.step()
    assert dry['irrigation-01']['flow_rate']==0
    assert dry['irrigation-01']['pump_on'] is False


def test_observed_rain_source_roundtrip():
    s=Service(Settings())
    msg=dict(request_id='cwa1',action='REPORT_DATA',field_id='field-01',device_id='rain-01',
        timestamp=datetime.now(timezone.utc).isoformat(),data={'rainfall_past_hour':3.5},
        source=dict(kind='cwa',station_id='TEST01',station_name='測試站',county='雲林縣',
            dataset='O-A0002-001',observed_at=datetime.now(timezone.utc).isoformat(),
            measurement='past_hour_precipitation',stale=False))
    s.dispatch(msg)
    d=s.device('rain-01')[0]
    assert d['source']['station_id']=='TEST01'
    assert d['readings']=={'rainfall_past_hour':3.5}
    msg['source']['CWA_API_KEY']='fake-secret'
    with pytest.raises(DomainError):
        s.dispatch(msg)


def test_station_selection_skips_stale_weather():
    from copy import deepcopy
    w,r=fixture_payloads()
    old=deepcopy(w['records']['Station'][0])
    old['StationId']='AAA_OLD'
    old['ObsTime']['DateTime']='2020-01-01T00:00:00+08:00'
    old_rain=deepcopy(r['records']['Station'][0])
    old_rain['StationId']='AAA_OLD'
    w['records']['Station'].insert(0,old)
    r['records']['Station'].insert(0,old_rain)
    assert select_observations(w,r,'雲林縣')['station_id']=='TEST01'


def test_sample_hold_freezes_all_readings_and_refreshes_with_capture():
    from clients.simulation import SampleHold
    now=[0.0]
    sim=FarmSimulation(speed=1,clock=lambda:now[0])
    hold=SampleHold(clock=lambda:now[0],simulator=sim)
    w,r=fixture_payloads()
    observation=select_observations(w,r,'雲林縣')
    observation['generation']=1
    first=hold.sample(observation)
    assert first['soil-01']['soil_temperature']==25.3
    sampled_at=hold.sampled_at
    for second in [1,10,100,599]:
        now[0]=second
        assert hold.sample(observation)==first
        assert hold.sampled_at==sampled_at
    now[0]=600
    observation['generation']=2
    observation['weather']['air_temperature']=30
    updated=hold.sample(observation)
    assert updated['soil-01']['soil_temperature']==28
    assert updated['weather-01']['air_temperature']==30
    # Caller cannot mutate held readings.
    updated['soil-01']['soil_temperature']=-10
    assert hold.sample(observation)['soil-01']['soil_temperature']==28


def test_simulated_only_capture_is_every_600_seconds():
    from clients.simulation import SampleHold
    now=[0.0]
    hold=SampleHold(clock=lambda:now[0])
    first=hold.sample()
    now[0]=599
    assert hold.sample()==first
    now[0]=600
    assert hold.sample()!=first
