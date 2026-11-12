"""Run from repository root: uvicorn backend.app.main:app --workers 1."""
from contextlib import asynccontextmanager
import logging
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

def create_app(settings=None, clock=None):
    settings = settings or Settings.from_env()
    svc = Service(settings, **({'clock': clock} if clock else {}))
    tcp = SocketServer(svc)

    @asynccontextmanager
    async def lifespan(app):
        await tcp.start()
        try:
            yield
        finally:
            await tcp.close()

    app = FastAPI(title='智慧農田監測平台 API', version='0.1.0', lifespan=lifespan,
                  description='HTTP 與 TCP 5050 共用記憶體狀態。只允許一個 worker；重啟資料清除。')
    app.state.service, app.state.tcp = svc, tcp
    if settings.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins), allow_methods=['GET'])
    app.include_router(router)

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
