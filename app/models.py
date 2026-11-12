"""Strict wire input validation; booleans are not numeric readings."""
from datetime import datetime
import math

class DomainError(Exception):
    def __init__(self, code, message, status=400):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)

RANGES = {
    'soil': {'soil_moisture': (0, 100), 'soil_temperature': (-20, 80)},
    'weather': {'air_temperature': (-30, 70), 'relative_humidity': (0, 100)},
    'rain': {'rainfall_rate': (0, 500)},
    'irrigation': {'tank_level': (0, 100), 'pump_on': None, 'flow_rate': (0, 100)},
}

def validate_readings(kind, data):
    fields = RANGES[kind]
    if kind == 'rain' and isinstance(data, dict) and set(data) == {'rainfall_past_hour'}:
        fields = {'rainfall_past_hour': (0, 500)}
    if not isinstance(data, dict) or set(data) != set(fields):
        raise DomainError('INVALID_REQUEST', '感測欄位缺少或包含未知欄位')
    for key, bounds in fields.items():
        value = data[key]
        if bounds is None:
            if type(value) is not bool:
                raise DomainError('INVALID_REQUEST', f'{key} 必須是 boolean')
        elif type(value) not in (int, float) or (type(value) is float and not math.isfinite(value)):
            raise DomainError('INVALID_REQUEST', f'{key} 必須是有限數值')
        elif not bounds[0] <= value <= bounds[1]:
            raise DomainError('OUT_OF_RANGE', f'{key} 必須介於 {bounds[0]} 到 {bounds[1]}')
    return dict(data)

def validate_time(value):
    try:
        if not isinstance(value, str):
            raise ValueError()
        dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if dt.tzinfo is None or dt.utcoffset() is None:
            raise ValueError()
        return dt.isoformat()
    except ValueError:
        raise DomainError('INVALID_REQUEST', 'timestamp 必須是包含時區的 ISO 8601 時間') from None

def error_body(code, message):
    return {'success': False, 'error': {'code': code, 'message': message}}
