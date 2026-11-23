"""HTTP routes over the same service used by TCP."""
from fastapi import APIRouter, Request, Query
from .models import DomainError

from .schemas import Success, Health, Dashboard, Devices, Device, Alerts, Reports, Scenario, SetScenarioRequest, ErrorResponse

router = APIRouter(responses={400: {"model": ErrorResponse}, 500: {"model": ErrorResponse}}, prefix='/api/v1')

def ok(data):
    return dict(success=True, data=data)

def service(request):
    return request.app.state.service

@router.get('/health', response_model=Success[Health], tags=['System'])
async def health(request: Request):
    return ok(dict(status='ok', server_time=service(request).clock().isoformat()))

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

@router.get('/reports', response_model=Success[Reports], tags=['Reports'])
async def reports(request: Request, limit: str = Query('10')):
    if len(limit) > 3 or not limit.isascii() or not limit.isdigit() or not 1 <= int(limit) <= 100:
        raise DomainError('INVALID_REQUEST', 'limit 必須是 1 到 100 的整數')
    return ok(dict(reports=list(service(request).store.reports)[:int(limit)]))

@router.post('/scenario', response_model=Success[Scenario], tags=['Scenario'])
async def set_scenario(scenario_request: SetScenarioRequest, request: Request):
    result = service(request).set_scenario(scenario_request.scenario)
    tcp_server = request.app.state.tcp
    if scenario_request.scenario == 'disconnect':
        all_devices = set()
        for devices in tcp_server.connection_devices.values():
            all_devices.update(devices)
        if all_devices:
            service(request).mark_devices_disconnected(all_devices)
    await tcp_server.broadcast(dict(type='scenario', name=scenario_request.scenario))
    return ok(result)

@router.get('/scenario', response_model=Success[Scenario], tags=['Scenario'])
async def get_scenario(request: Request):
    return ok(service(request).get_scenario())
