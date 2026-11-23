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
        self.connection_devices = {}

    async def start(self):
        cfg = self.service.settings
        self.server = await asyncio.start_server(self.handle, cfg.socket_host, cfg.socket_port,
                                                limit=cfg.max_message_bytes)
        log.info('TCP listening on %s', self.server.sockets[0].getsockname())

    async def close(self):
        self.server.close()
        await self.server.wait_closed()
        for writer in list(self.connections):
            writer.close()
        if self.tasks:
            await asyncio.gather(*list(self.tasks), return_exceptions=True)

    async def broadcast(self, message):
        """Send a message to all connected clients."""
        log.info('Broadcasting message to %d connections: %s', len(self.connections), message)
        encoded = (json.dumps(message, ensure_ascii=False, allow_nan=False) + '\n').encode()
        for writer in list(self.connections):
            try:
                writer.write(encoded)
                await writer.drain()
                log.info('Successfully sent broadcast to client')
            except (ConnectionError, OSError) as e:
                log.warning('Failed to send to client: %s', e)
                pass

    async def handle(self, reader, writer):
        task = asyncio.current_task()
        self.tasks.add(task)
        self.connections.add(writer)
        connection_id = id(writer)
        self.connection_devices[connection_id] = set()
        peer = writer.get_extra_info('peername')
        log.info('Client connected: %s', peer)
        try:
            while True:
                request_id = None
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
                    if isinstance(message, dict) and message.get('action') == 'REPORT_DATA' and message.get('device_id'):
                        self.connection_devices[connection_id].add(message['device_id'])
                    data = self.service.dispatch(message)
                    result = dict(success=True, data=data)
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
                if close:
                    break
        except (ConnectionError, OSError):
            log.info('Client connection lost: %s', peer)
        finally:
            devices = self.connection_devices.get(connection_id, set())
            if devices:
                self.service.mark_devices_disconnected(devices)
                log.info('Marked devices offline due to connection close: %s', ', '.join(devices))
            writer.close()
            try:
                await writer.wait_closed()
            except (ConnectionError, OSError):
                pass
            self.connections.discard(writer)
            self.tasks.discard(task)
            self.connection_devices.pop(connection_id, None)
            log.info('Client disconnected: %s', peer)
