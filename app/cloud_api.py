import asyncio
import logging
import secrets
from typing import Literal, Optional

from fastapi import APIRouter, Header, Query, Request
from pydantic import BaseModel, StrictBool

from . import cloud
from .models import DomainError

router = APIRouter(prefix='/api/v1/cloud', tags=['AWS'])
log = logging.getLogger(__name__)


class PumpCommand(BaseModel):
    # true / false = manual override; null = return control to the scenario
    pump_on: Optional[StrictBool]


@router.get('/status')
async def status():
    return {'success': True, 'data': {'enabled': cloud.enabled()}}


async def call(fn, *args):
    if not cloud.enabled():
        raise DomainError('CLOUD_DISABLED', '尚未啟用 AWS 整合', 503)
    try:
        return {'success': True, 'data': await asyncio.to_thread(fn, *args)}
    except DomainError:
        raise
    except Exception as exc:
        # Log the type only: botocore messages can include ARNs and request ids.
        log.warning('AWS call %s failed: %s', fn.__name__, type(exc).__name__)
        raise DomainError('CLOUD_UNAVAILABLE', 'AWS 暫時無法回應，請稍後重試', 503) from None


@router.get('/pump')
async def pump():
    return await call(cloud.shadow)


@router.post('/pump')
async def change_pump(body: PumpCommand, request: Request, x_demo_token: str = Header(default='')):
    expected = request.app.state.service.settings.demo_control_token
    if not expected or not secrets.compare_digest(expected.encode(), x_demo_token.encode()):
        raise DomainError('DEMO_CONTROL_DENIED', '展示控制碼不正確', 403)
    return await call(cloud.command, body.pump_on)


@router.get('/{kind}')
async def records(kind: Literal['telemetry', 'alerts'], request: Request,
                  device_id: str = 'soil-01', limit: int = Query(20, ge=1, le=100)):
    request.app.state.service.registered(device_id)
    return await call(cloud.records, kind, device_id, limit)
