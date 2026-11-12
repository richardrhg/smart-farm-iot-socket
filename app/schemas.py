"""OpenAPI response contracts."""
from datetime import datetime
from typing import Literal, Generic, TypeVar
from pydantic import BaseModel, Field

class Soil(BaseModel):
    soil_moisture: float = Field(ge=0, le=100)
    soil_temperature: float = Field(ge=-20, le=80)
class Weather(BaseModel):
    air_temperature: float = Field(ge=-30, le=70)
    relative_humidity: float = Field(ge=0, le=100)
class Rain(BaseModel):
    rainfall_rate: float = Field(ge=0, le=500)
class Irrigation(BaseModel):
    tank_level: float = Field(ge=0, le=100)
    pump_on: bool
    flow_rate: float = Field(ge=0, le=100)
Readings = Soil | Weather | Rain | Irrigation
AlertCode = Literal['LOW_SOIL_MOISTURE', 'HIGH_AIR_TEMPERATURE', 'LOW_TANK_LEVEL', 'DEVICE_OFFLINE']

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
    readings: Readings
class Reports(BaseModel):
    reports: list[Report]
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
