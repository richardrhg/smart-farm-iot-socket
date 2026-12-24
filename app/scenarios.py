"""Shared demo profile and temporary Client B disconnection."""
from datetime import timedelta

from clients.scenario_profiles import DEFAULT_READINGS, frame


DISCONNECT_SECONDS = 25


class ScenarioState:
    def __init__(self, now, control_enabled):
        self.profile = 'normal'
        self.started_at = self.profile_started_at = now
        self.baseline = DEFAULT_READINGS.copy()
        self.revision = 0
        self.disconnect_until = None
        self.control_enabled = control_enabled

    def current(self, now):
        if self.disconnect_until is not None and now >= self.disconnect_until:
            self.started_at = self.disconnect_until
            self.disconnect_until = None
            self.revision += 1
        return dict(
            name='disconnect' if self.disconnect_until else self.profile,
            profile=self.profile,
            revision=self.revision,
            started_at=self.started_at,
            disconnect_until=self.disconnect_until,
            disconnect_seconds_remaining=(self.disconnect_until - now).total_seconds() if self.disconnect_until else 0,
            elapsed_seconds=self.elapsed(now),
            baseline=self.baseline,
            control_enabled=self.control_enabled,
        )

    def elapsed(self, now):
        return max(0, int((now - self.profile_started_at).total_seconds()))

    def select(self, name, now, live_weather=None):
        current = self.current(now)
        if name == current['name']:
            return current
        if name == 'disconnect':
            self.disconnect_until = now + timedelta(seconds=DISCONNECT_SECONDS)
        else:
            if name != self.profile:
                previous = frame(self.profile, self.baseline, self.elapsed(now))
                if self.profile == 'normal' and live_weather is not None:
                    previous.update(air=live_weather['air_temperature'], humidity=live_weather['relative_humidity'])
                self.baseline = {key: previous[key] for key in DEFAULT_READINGS}
                self.profile = name
                self.profile_started_at = now
            self.disconnect_until = None
        self.started_at = now
        self.revision += 1
        return self.current(now)
