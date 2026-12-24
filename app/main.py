"""Run from repository root: uvicorn app.main:app --workers 1."""
import asyncio
from contextlib import asynccontextmanager, suppress
import logging
import os
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from .config import Settings
from .services import Service
from .models import DomainError, error_body
from .socket_server import SocketServer
from .api import router
from . import live_vote
from pathlib import Path
from fastapi.staticfiles import StaticFiles

def create_app(settings=None, clock=None):
    settings = settings or Settings.from_env()
    svc = Service(settings, **({'clock': clock} if clock else {}))
    tcp = SocketServer(svc)

    async def prune_reports():
        while True:
            try:
                await asyncio.to_thread(svc.store.cleanup, svc.clock())
            except Exception:
                logging.getLogger(__name__).exception('Could not prune expired reports')
            await asyncio.sleep(900)

    async def monitor_cloud():
        from . import cloud
        monitor = cloud.OfflineMonitor(settings.field_id)
        while True:
            try:
                # dashboard() reads in-memory state on the loop; only the AWS publish leaves it.
                devices = svc.dashboard()['devices']
                await asyncio.to_thread(monitor.check, devices)
            except Exception as exc:
                logging.getLogger(__name__).warning('AWS offline monitor unavailable: %s', type(exc).__name__)
            await asyncio.sleep(5)

    @asynccontextmanager
    async def lifespan(app):
        cleanup = None
        monitor = None
        if settings.database_url:
            svc.store.start()
        try:
            await tcp.start()
            from . import cloud
            if cloud.enabled():
                monitor = asyncio.create_task(monitor_cloud())
            if settings.database_url:
                cleanup = asyncio.create_task(prune_reports())
            try:
                yield
            finally:
                await tcp.close()
        finally:
            if monitor:
                monitor.cancel()
                with suppress(asyncio.CancelledError):
                    await monitor
            if cleanup:
                cleanup.cancel()
                with suppress(asyncio.CancelledError):
                    await cleanup
            if settings.database_url:
                svc.store.close()

    app = FastAPI(title='智慧農田監測平台 API', version='0.1.0', lifespan=lifespan,
                  description='HTTP 與 TCP 5050 共用設備狀態。設定 PostgreSQL 後逐筆保存上報並提供七天歷史。')
    app.state.service, app.state.tcp = svc, tcp
    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=['GET', 'POST'],
                           allow_headers=['Content-Type'])
    app.include_router(router)
    from .cloud_api import router as cloud_router
    app.include_router(cloud_router)
    live_vote.setup(app, svc)
    app.include_router(live_vote.router)
    # Audience vote page and big screen (static files) are served from the same origin as the API.
    live_dir = Path(os.getenv('LIVE_DIR', Path(__file__).resolve().parent.parent / 'live'))
    if live_dir.is_dir():
        app.mount('/live', StaticFiles(directory=live_dir, html=True), name='live')

    @app.exception_handler(DomainError)
    async def domain_error(request: Request, exc: DomainError):
        return JSONResponse(error_body(exc.code, exc.message), status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, exc: RequestValidationError):
        return JSONResponse(error_body('INVALID_REQUEST', '請求參數格式錯誤'), status_code=400)

    @app.exception_handler(HTTPException)
    async def http_error(request: Request, exc: HTTPException):
        return JSONResponse(error_body('INVALID_REQUEST', str(exc.detail)), status_code=exc.status_code)

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, exc: Exception):
        logging.getLogger(__name__).error('HTTP request failed', exc_info=exc)
        return JSONResponse(error_body('INTERNAL_ERROR', '服務暫時無法處理請求'), status_code=500)

    return app

app = create_app()
