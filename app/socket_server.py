"""Newline-delimited TCP JSON server with bounded frames and shutdown cleanup."""
import asyncio
import json
import logging
from .models import DomainError, error_body

log = logging.getLogger('uvicorn.error.socket')

class SocketServer:
    def __init__(self, service):
        self.service = service
        self.server = None
        self.connections = set()
        self.tasks = set()

    async def start(self):
        cfg = self.service.settings
        self.server = await asyncio.start_server(self.handle, cfg.socket_host, cfg.socket_port,
                                                limit=cfg.max_message_bytes)
        log.info('TCP listening on %s', self.server.sockets[0].getsockname())

    async def close(self):
        self.server.close()
        # Close client connections first: since Python 3.12, wait_closed() waits for every
        # open connection, so waiting before closing them would hang until Clients disconnect.
        for writer in list(self.connections):
            writer.close()
        if self.tasks:
            await asyncio.gather(*list(self.tasks), return_exceptions=True)
        try:
            await asyncio.wait_for(self.server.wait_closed(), 5)
        except TimeoutError:
            log.warning('TCP shutdown timed out waiting for a late connection')

    async def handle(self, reader, writer):
        task = asyncio.current_task()
        self.tasks.add(task)
        self.connections.add(writer)
        peer = writer.get_extra_info('peername')
        local = writer.get_extra_info('sockname')
        log.info('Client connected: %s', peer)
        try:
            while True:
                request_id = None
                report = None
                close = False
                try:
                    line = await reader.readuntil(b'\n')
                    if len(line) > self.service.settings.max_message_bytes:
                        close = True
                        raise DomainError('INVALID_REQUEST', '訊息超過大小限制')
                    try:
                        message = json.loads(line.decode('utf-8'), parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
                    except (ValueError, UnicodeError):
                        raise DomainError('INVALID_JSON', '無效的 UTF-8 JSON') from None
                    if isinstance(message, dict) and isinstance(message.get('request_id'), str):
                        request_id = message['request_id']
                    data = self.service.dispatch(message)
                    result = dict(success=True, data=data)
                    if message.get('action') == 'REPORT_DATA':
                        # dispatch commits the report before any other connection runs.
                        report = self.service.store.last_record
                        record = self.service.store.last_report
                    log.info('request_id=%s action=%s device=%s accepted', request_id, message.get('action'), message.get('device_id'))
                except asyncio.IncompleteReadError:
                    break
                except asyncio.LimitOverrunError:
                    result = error_body('INVALID_REQUEST', '訊息超過大小限制，連線已關閉')
                    close = True
                except DomainError as exc:
                    result = error_body(exc.code, exc.message)
                except Exception:
                    log.exception('TCP request failed')
                    result = error_body('INTERNAL_ERROR', '服務暫時無法處理請求')
                result['request_id'] = request_id
                writer.write((json.dumps(result, ensure_ascii=False, allow_nan=False) + '\n').encode())
                await writer.drain()
                if report is not None:
                    if peer and local:
                        self.service.tcp_addresses = (peer[0], local[0])
                    try:
                        self.service.store.mark_replied(report, self.service.clock())
                    except Exception:
                        log.exception('Could not record Socket reply timestamp')
                    # The PostgreSQL store's handle is a row id; listeners get the report itself.
                    record = dict(record, reply_sent_at=record.get('reply_sent_at') or self.service.clock().isoformat())
                    for listener in self.service.report_listeners:
                        try:
                            listener(record, result.get('data') or {})
                        except Exception:
                            log.exception('Report listener failed')
                if close:
                    break
        except (ConnectionError, OSError):
            log.info('Client connection lost: %s', peer)
        finally:
            writer.close()
            try:
                await writer.wait_closed()
            except (ConnectionError, OSError):
                pass
            self.connections.discard(writer)
            self.tasks.discard(task)
            log.info('Client disconnected: %s', peer)
