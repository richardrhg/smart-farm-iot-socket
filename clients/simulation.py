"""Continuous classroom simulation, explicitly separate from real observations."""
import math
import random
import time

class FarmSimulation:
    def __init__(self, speed=60, clock=time.monotonic, rng=None):
        self.clock, self.rng, self.speed = clock, rng or random.Random(), speed
        self.last = clock()
        self.elapsed = 0.0
        self.moisture, self.soil_temp, self.tank = 38.0, 26.0, 75.0
        self.air, self.humidity, self.rain = 29.0, 68.0, 0.0
        self.flow, self.pump = 0.0, False

    def step(self, observation=None):
        now = self.clock()
        dt = max(0, min(now - self.last, 30)) * self.speed
        self.last = now
        self.elapsed += dt
        if observation:
            self.air = observation['weather']['air_temperature']
            self.humidity = observation['weather']['relative_humidity']
            # Past-hour total / one hour is an approximate mean rate, not instant rain.
            self.rain = observation['rain']['rainfall_past_hour']
        else:
            self.air += (29 + 3 * math.sin(self.elapsed / 7200) - self.air) * min(dt / 3600, 1)
            self.humidity += (68 - (self.air - 29) * 2 - self.humidity) * min(dt / 1800, 1)
            phase = self.elapsed % 10800
            target = 4.0 if 7200 <= phase < 9000 else 0.0
            self.rain += (target - self.rain) * min(dt / 300, 1)
        # Hysteresis prevents rapid pump switching. Tank is 500 litres.
        if self.moisture < 32 and self.tank > 5:
            self.pump = True
        if self.moisture > 45 or self.tank <= 5:
            self.pump = False
        self.flow = max(0, 5.2 + self.rng.uniform(-0.08, 0.08)) if self.pump else 0.0
        self.tank = max(0, self.tank - self.flow * dt / 60 / 500 * 100)
        evaporation = 0.45 + max(0, self.air - 25) * 0.04
        self.moisture = max(0, min(100, self.moisture + (self.rain * 0.5 + (8 if self.pump else 0) - evaporation) * dt / 3600))
        self.soil_temp += (self.air - 2 - self.soil_temp) * min(dt / 7200, 1)
        return {
            'soil-01': dict(soil_moisture=round(self.moisture, 2), soil_temperature=round(self.soil_temp, 2)),
            'weather-01': dict(air_temperature=round(self.air, 2), relative_humidity=round(self.humidity, 2)),
            'rain-01': dict(rainfall_rate=round(self.rain, 2)),
            'irrigation-01': dict(tank_level=round(self.tank, 2), pump_on=self.pump, flow_rate=round(self.flow, 2)),
        }
