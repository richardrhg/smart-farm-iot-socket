"""HTTP routes over the same service used by TCP."""
import asyncio
from datetime import datetime, timedelta
import math
import secrets
from typing import Literal

from fastapi import APIRouter, Header, Request, Query
from .models import DomainError

from .schemas import Success, Health, Dashboard, Devices, Device, Alerts, Reports, ErrorResponse, Scenario, ScenarioCommand, History

HistoryMetric = Literal['soil_moisture', 'soil_temperature', 'air_temperature', 'relative_humidity',
                        'rainfall_rate', 'rainfall_past_hour', 'tank_level', 'flow_rate']
HISTORY_DEVICES = {
    'soil_moisture': 'soil-01', 'soil_temperature': 'soil-01',
    'air_temperature': 'weather-01', 'relative_humidity': 'weather-01',
    'rainfall_rate': 'rain-01', 'rainfall_past_hour': 'rain-01',
    'tank_level': 'irrigation-01', 'flow_rate': 'irrigation-01',
}

router = APIRouter(responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}}, prefix='/api/v1')

def ok(data):
    return dict(success=True, data=data)

def service(request):
    return request.app.state.service

@router.get('/health', response_model=Success[Health], tags=['System'])
async def health(request: Request):
    svc = service(request)
    if svc.settings.database_url:
        svc.store.db().execute('SELECT 1')
    return ok(dict(status='ok', server_time=svc.clock().isoformat()))

@router.get('/dashboard', response_model=Success[Dashboard], tags=['Dashboard'])
async def dashboard(request: Request):
    return ok(service(request).dashboard())

@router.get('/devices', response_model=Success[Devices], tags=['Devices'])
async def devices(request: Request):
    data = service(request).dashboard()
    return ok(dict(field_id=data['field_id'], devices=data['devices']))

@router.get('/devices/{device_id}', response_model=Success[Device], responses={404: {"model": ErrorResponse}}, tags=['Devices'])
async def device(device_id: str, request: Request):
    return ok(service(request).device(device_id)[0])

@router.get('/alerts', response_model=Success[Alerts], tags=['Alerts'])
async def alerts(request: Request):
    return ok(dict(alerts=service(request).dashboard()['alerts']))

@router.get('/reports', response_model=Success[Reports], tags=['Reports'],
            responses={503: {'model': ErrorResponse}})
async def reports(request: Request, limit: str = Query('10'), start: datetime | None = None,
                  end: datetime | None = None, cursor: str | None = Query(None, max_length=80)):
    if len(limit) > 3 or not limit.isascii() or not limit.isdigit() or not 1 <= int(limit) <= 100:
        raise DomainError('INVALID_REQUEST', 'limit 必須是 1 到 100 的整數')
    svc = service(request)
    field = svc.settings.field_id
    size = int(limit)
    now = svc.clock()
    result = dict(scenario=svc.scenario.current(now), history_enabled=bool(svc.settings.database_url))
    if start is None and end is None and cursor is None:
        return ok(dict(reports=svc.store.recent(field, size), **result))
    if not svc.settings.database_url:
        raise DomainError('HISTORY_DISABLED', '歷史資料庫尚未啟用', 503)
    from .postgres_store import RETENTION
    if (start is None or end is None or start.utcoffset() is None or end.utcoffset() is None
            or not timedelta(seconds=10) <= end - start <= RETENTION):
        raise DomainError('INVALID_REQUEST', '起訖時間須含時區，且範圍為 10 秒至 7 天')

    before = None
    if cursor is not None:
        try:
            timestamp, identifier = cursor.split('|')
            received = datetime.fromisoformat(timestamp)
            row_id = int(identifier)
            if received.utcoffset() is None or not start <= received < end or not 1 <= row_id <= 2**63 - 1:
                raise ValueError
            before = (received, row_id)
        except ValueError:
            raise DomainError('INVALID_REQUEST', '分頁位置無效，請重新查詢') from None

    cutoff = max(start, now - RETENTION)
    rows = await asyncio.to_thread(svc.store.report_window, field, cutoff, end, size + 1, before) if cutoff < end else []
    page = rows[:size]
    if len(rows) > size:
        last = page[-1]
        result['next_cursor'] = f"{last['received_at'].isoformat()}|{last['id']}"
    return ok(dict(reports=page, **result))


@router.get('/history', response_model=Success[History], tags=['Dashboard'],
            responses={503: {'model': ErrorResponse}})
async def history(request: Request, metric: HistoryMetric, start: datetime, end: datetime):
    svc = service(request)
    if not svc.settings.database_url:
        raise DomainError('HISTORY_DISABLED', '歷史資料庫尚未啟用', 503)
    from .postgres_store import RETENTION
    if start.utcoffset() is None or end.utcoffset() is None or end <= start or end - start > RETENTION:
        raise DomainError('INVALID_REQUEST', '起訖時間須含時區，且範圍不得超過 7 天')
    bucket = max(1, math.ceil((end - start).total_seconds() / 360))
    cutoff = max(start, svc.clock() - timedelta(days=7))
    points = await asyncio.to_thread(svc.store.history, svc.settings.field_id, HISTORY_DEVICES[metric],
                                     metric, cutoff, end, bucket) if cutoff < end else []
    return ok(dict(metric=metric, start=start, end=end, bucket_seconds=bucket, points=points))


@router.get('/scenario', response_model=Success[Scenario], tags=['Demo'])
async def scenario(request: Request):
    svc = service(request)
    return ok(svc.scenario.current(svc.clock()))


@router.post('/scenario', response_model=Success[Scenario], tags=['Demo'],
             responses={403: {'model': ErrorResponse}, 404: {'model': ErrorResponse}})
async def change_scenario(body: ScenarioCommand, request: Request, x_demo_token: str = Header(default='')):
    svc = service(request)
    if not svc.scenario.control_enabled:
        raise DomainError('DEMO_CONTROL_DISABLED', '未啟用展示情境控制', 404)
    if not secrets.compare_digest(x_demo_token.encode(), svc.settings.demo_control_token.encode()):
        raise DomainError('DEMO_CONTROL_DENIED', '展示控制碼不正確', 403)
    return ok(svc.change_scenario(body.name))
