"""Deterministic demo readings shared by both reporting Clients."""
from math import sin


DEFAULT_READINGS = dict(air=28.0, humidity=66.0, rain=0.0, moisture=42.0, tank=75.0)


def approach(start, end, seconds, duration):
    return start + (end - start) * min(seconds / duration, 1)


def frame(profile, start, seconds):
    air, humidity, rain, soil, tank = (start[k] for k in DEFAULT_READINGS)
    flow = 0
    if profile == 'rain':
        air = approach(air, max(-30, min(24, air - 3)), seconds, 12)
        humidity = approach(humidity, max(humidity, 90), seconds, 12)
        # 45 mm/h 超過氣象署大雨標準（時雨量 40 mm），讓下雨情境也會觸發警示。
        rain = approach(rain, 45, seconds, 5)
        soil = approach(soil, max(soil, 64), seconds, 24)
        tank = approach(tank, min(100, tank + 18), seconds, 28)
    elif profile == 'drought':
        air = approach(air, max(air, 41), seconds, 14)
        humidity = approach(humidity, min(humidity, 32), seconds, 14)
        rain = approach(rain, 0, seconds, 4)
        soil = approach(soil, min(18, soil), seconds, 18)
        tank = approach(tank, min(15, tank), seconds, 18)
    elif profile == 'watering':
        # Model sixty seconds of pumping per displayed second, from a 500 L tank.
        consumption = 5.2 / 500 * 100
        pump_seconds = min(8, max(0, (tank - 5) / consumption))
        flow = 5.2 if seconds < pump_seconds else 0
        tank -= consumption * min(seconds, pump_seconds)
        soil += 4 * min(seconds, pump_seconds) - 0.24 * max(0, seconds - pump_seconds)
        rain = approach(rain, 0, seconds, 5)
    else:
        air = approach(air, 28 + 0.7 * sin(seconds / 9), seconds, 16)
        humidity = approach(humidity, 66 + 1.2 * sin(seconds / 13), seconds, 16)
        rain = approach(rain, 0, seconds, 5)
        soil = approach(soil, 42 + 0.6 * sin(seconds / 8), seconds, 20)
        tank = approach(tank, 75, seconds, 24)
    return dict(air=air, humidity=humidity, rain=rain,
                moisture=max(0, min(100, soil)), tank=max(0, min(100, tank)), flow=flow)


def device_readings(values, weather=None):
    air = weather['air_temperature'] if weather else values['air']
    return {
        'soil-01': dict(soil_moisture=round(values['moisture'], 2), soil_temperature=soil_temperature(air)),
        'weather-01': dict(air_temperature=round(values['air'], 2), relative_humidity=round(values['humidity'], 2)),
        'rain-01': dict(rainfall_rate=round(values['rain'], 2)),
        'irrigation-01': dict(tank_level=round(values['tank'], 2), pump_on=values['flow'] > 0, flow_rate=values['flow']),
    }


def soil_temperature(air):
    return round(max(-20, air - 2), 2)
