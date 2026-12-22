"""OpenAPI response contracts."""
from datetime import datetime
from typing import Literal, Generic, TypeVar
from pydantic import BaseModel, Field, ConfigDict

class Soil(BaseModel):
    soil_moisture: float = Field(ge=0, le=100)
    soil_temperature: float = Field(ge=-20, le=80)
class Weather(BaseModel):
    air_temperature: float = Field(ge=-30, le=70)
    relative_humidity: float = Field(ge=0, le=100)
class Rain(BaseModel):
    rainfall_rate: float = Field(ge=0, le=500)
class ObservedRain(BaseModel):
    rainfall_past_hour: float = Field(ge=0, le=500, description="過去一小時累積雨量 mm，不是即時降雨強度")
class Irrigation(BaseModel):
    tank_level: float = Field(ge=0, le=100)
    pump_on: bool
    flow_rate: float = Field(ge=0, le=100)
Readings = Soil | Weather | Rain | ObservedRain | Irrigation
AlertCode = Literal['LOW_SOIL_MOISTURE', 'HIGH_AIR_TEMPERATURE', 'LOW_TANK_LEVEL', 'HEAVY_RAIN', 'DEVICE_OFFLINE']
ScenarioProfile = Literal['normal', 'rain', 'drought', 'watering']
ScenarioName = Literal['normal', 'rain', 'drought', 'watering', 'disconnect']


class ScenarioCommand(BaseModel):
    name: ScenarioName


class ScenarioBaseline(BaseModel):
    air: float
    humidity: float
    rain: float
    moisture: float
    tank: float


class Scenario(BaseModel):
    name: ScenarioName
    profile: ScenarioProfile
    revision: int
    started_at: datetime
    disconnect_until: datetime | None
    disconnect_seconds_remaining: float
    elapsed_seconds: int
    baseline: ScenarioBaseline
    control_enabled: bool

class Source(BaseModel):
    model_config = ConfigDict(extra='forbid')
    kind: Literal['simulated', 'cwa']
    station_id: str | None = Field(default=None, max_length=40)
    station_name: str | None = Field(default=None, max_length=100)
    county: str | None = Field(default=None, max_length=40)
    town: str | None = Field(default=None, max_length=40)
    dataset: Literal['O-A0003-001', 'O-A0002-001'] | None = None
    observed_at: datetime | None = None
    stale: bool = False
    measurement: Literal['weather', 'past_hour_precipitation'] | None = None
    sampled_at: datetime | None = None
    sample_interval_seconds: int | None = Field(default=None, ge=1)
    basis: Literal['government_weather', 'simulated_weather'] | None = None
    simulation_speed: float | None = Field(default=None, gt=0, le=3600)
    scenario: ScenarioName | None = None
    scenario_revision: int | None = Field(default=None, ge=0)

class Device(BaseModel):
    field_id: str
    device_id: str
    device_name: str
    device_type: Literal['soil', 'weather', 'rain', 'irrigation']
    status: Literal['online', 'offline', 'never_reported']
    reported_at: datetime | None
    received_at: datetime | None
    readings: Readings | None
    alert_codes: list[AlertCode]
    source: Source | None = None
class Alert(BaseModel):
    device_id: str
    code: AlertCode
    severity: Literal['warning']
    message: str
    value: float | None
    threshold: float | None
    detected_at: datetime
class Summary(BaseModel):
    total_devices: int
    online_devices: int
    alert_count: int
class Dashboard(BaseModel):
    field_id: str
    field_name: str
    mode: Literal['demo', 'normal']
    refresh_interval_seconds: int
    offline_timeout_seconds: int
    server_time: datetime
    latest_report_at: datetime | None
    summary: Summary
    devices: list[Device]
    alerts: list[Alert]
    scenario: Scenario
    history_enabled: bool = False
class Health(BaseModel):
    status: Literal['ok']
    server_time: datetime
class Devices(BaseModel):
    field_id: str
    devices: list[Device]
class Alerts(BaseModel):
    alerts: list[Alert]
class Report(BaseModel):
    request_id: str
    field_id: str
    device_id: str
    reported_at: datetime
    received_at: datetime
    reply_sent_at: datetime | None = None
    readings: Readings
    source: Source | None = None
class Reports(BaseModel):
    reports: list[Report]
    scenario: Scenario
    history_enabled: bool = False
    next_cursor: str | None = None

class HistoryPoint(BaseModel):
    at: datetime
    value: float
    samples: int

class History(BaseModel):
    metric: str
    start: datetime
    end: datetime
    bucket_seconds: int
    points: list[HistoryPoint]

class ErrorDetail(BaseModel):
    code: str
    message: str
class ErrorResponse(BaseModel):
    success: Literal[False]
    error: ErrorDetail
T = TypeVar('T')
class Success(BaseModel, Generic[T]):
    success: Literal[True]
    data: T
