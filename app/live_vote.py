"""Audience vote for the live demo, served over HTTP beside the TCP 5050 server.

Phones never touch TCP 5050. They POST taps over HTTP; when the round closes the
winner becomes the shared demo scenario, the simulated Clients pick it up from
GET /api/v1/scenario, and their readings still reach the Server over TCP 5050.
LiveFeed streams votes, reports, alerts and push notices to the big screen (SSE).
"""
import asyncio
import hashlib
import ipaddress
import json
import logging
import os
import secrets
import urllib.request
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Header, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .models import DomainError

log = logging.getLogger('uvicorn.error.live')

MAX_TAPS_PER_REQUEST = 30
MAX_REQUESTS_PER_SECOND = 5
# Taps are merged per side and sent to SSE subscribers at most this often, so 70 phones tapping
# do not turn every request into one message per subscriber.
TAP_FLUSH_SECONDS = 0.2
HEARTBEAT_SECONDS = 15
PUSH_REPEAT_SECONDS = 60
SIDES = ('rain', 'drought')
ALERT_TEXT = {
    'LOW_SOIL_MOISTURE': '土壤偏乾：含水率 {value}%',
    'HIGH_AIR_TEMPERATURE': '高溫：氣溫 {value}°C',
    'LOW_TANK_LEVEL': '水箱水位過低：{value}%',
    'HEAVY_RAIN': '大雨：降雨強度 {value} mm/h',
    'DEVICE_OFFLINE': '設備離線：{device}',
}


def short_id(client_id):
    return hashlib.sha256(client_id.encode()).hexdigest()[:6]


class LiveFeed:
    """Fan-out to SSE subscribers; a slow subscriber loses its oldest events."""

    def __init__(self, queue_size=500):
        self.subs = set()
        self.queue_size = queue_size
        self.seq = 0

    def subscribe(self):
        q = asyncio.Queue(self.queue_size)
        self.subs.add(q)
        return q

    def unsubscribe(self, q):
        self.subs.discard(q)

    def publish(self, event, data):
        self.seq += 1
        text = sse(self.seq, event, data)  # serialized once, shared by every subscriber
        for q in list(self.subs):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(text)


def sse(seq, event, data):
    return f'id: {seq}\nevent: {event}\ndata: {json.dumps(data, ensure_ascii=False, default=str)}\n\n'


def ntfy_sender(topic, server='https://ntfy.sh'):
    """Push through ntfy (free phone app). Unset NTFY_TOPIC disables pushes."""
    url = server.rstrip('/') + '/'

    def send(title, body):
        payload = json.dumps(dict(topic=topic, title=title, message=body, priority=4, tags=['warning']))
        req = urllib.request.Request(url, data=payload.encode(), method='POST',
                                     headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=5):  # noqa: S310 configured endpoint
            pass

    return send


class AlertWatcher:
    """Turns accepted TCP reports into report / alert / push events."""

    def __init__(self, feed, clock, push=None):
        self.feed, self.clock, self.push = feed, clock, push
        self.active = {}
        self.last_push = {}

    def on_report(self, record, reply):
        device = record['device_id']
        codes = list(reply.get('alert_codes', []))
        self.feed.publish('report', dict(
            request_id=record['request_id'], device_id=device, port=5050,
            data=record['readings'], received_at=record['received_at'],
            reply_sent_at=record.get('reply_sent_at'),
            reply=dict(accepted=reply.get('accepted', True), alert_codes=codes)))
        before = self.active.get(device, set())
        self.active[device] = set(codes)
        for code in codes:
            if code in before:
                continue
            message = self.describe(code, device, record['readings'])
            now = self.clock()
            self.feed.publish('alert', dict(code=code, device_id=device, message=message, at=now.isoformat()))
            self.notify(code, message, now)

    @staticmethod
    def describe(code, device, readings):
        key = {'LOW_SOIL_MOISTURE': 'soil_moisture', 'HIGH_AIR_TEMPERATURE': 'air_temperature',
               'LOW_TANK_LEVEL': 'tank_level', 'HEAVY_RAIN': 'rainfall_rate'}.get(code)
        value = readings.get(key) if key else None
        value = round(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else value
        return ALERT_TEXT.get(code, code).format(value=value, device=device)

    def notify(self, code, message, now):
        if not self.push:
            return
        last = self.last_push.get(code)
        if last and (now - last).total_seconds() < PUSH_REPEAT_SECONDS:
            return
        self.last_push[code] = now

        async def run():
            try:
                await asyncio.to_thread(self.push, '智慧農田', message)
            except Exception:
                log.exception('Push notification failed')
                return
            self.feed.publish('push', dict(title='智慧農田', body=message, at=self.clock().isoformat()))

        try:
            asyncio.get_running_loop().create_task(run())
        except RuntimeError:
            log.warning('No event loop for push notification')


class VoteEngine:
    """One round: idle → open → result → applying → applied (or error)."""

    def __init__(self, feed, clock, set_scenario):
        self.feed, self.clock, self.set_scenario = feed, clock, set_scenario
        self.round_id = 0
        self.timer = None
        self.flusher = None
        self.lock = asyncio.Lock()
        self._clear('idle')

    def _clear(self, phase):
        self.phase, self.ends_at = phase, None
        self.totals = dict(rain=0, drought=0)
        self.players = dict(rain=0, drought=0)
        self.winner = self.scenario = self.error = None
        self.tie_break = False
        self.sides, self.recent = {}, {}
        self.pending = dict(rain=0, drought=0)
        if getattr(self, 'flusher', None):
            self.flusher.cancel()
        self.flusher = None

    def snapshot(self):
        return dict(round_id=self.round_id, phase=self.phase,
                    ends_at=self.ends_at.isoformat() if self.ends_at else None,
                    server_time=self.clock().isoformat(), totals=dict(self.totals),
                    players=dict(self.players), winner=self.winner, tie_break=self.tie_break,
                    scenario=self.scenario, error=self.error)

    def _state(self):
        self.feed.publish('state', self.snapshot())

    def _cancel(self):
        if self.timer and not self.timer.done() and self.timer is not asyncio.current_task():
            self.timer.cancel()
        self.timer = None

    async def start(self, seconds):
        async with self.lock:
            self._cancel()
            self.round_id += 1
            self._clear('open')
            self.ends_at = self.clock() + timedelta(seconds=seconds)
            self._state()
            self.timer = asyncio.create_task(self._close_later(seconds, self.round_id))
            return self.snapshot()

    async def reset(self):
        async with self.lock:
            self._cancel()
            self._clear('idle')
            self._state()
        await self._apply('normal', None)
        return self.snapshot()

    async def close(self):
        async with self.lock:
            if self.phase != 'open':
                raise DomainError('VOTE_NOT_OPEN', '投票目前沒有開放', 409)
            self._cancel()
        await self._close(self.round_id)
        return self.snapshot()

    def _open(self):
        if self.phase != 'open' or self.clock() >= self.ends_at:
            raise DomainError('VOTE_NOT_OPEN', '投票目前沒有開放', 409)

    def _throttle(self, client_id):
        now = self.clock()
        hits = [t for t in self.recent.get(client_id, []) if (now - t).total_seconds() < 1]
        if len(hits) >= MAX_REQUESTS_PER_SECOND:
            raise DomainError('TOO_FAST', '送太快了，請稍後再送', 429)
        hits.append(now)
        self.recent[client_id] = hits

    def _join(self, client_id, side):
        if client_id not in self.sides:
            self.sides[client_id] = side
            self.players[side] += 1
            self.feed.publish('join', dict(side=side, client=short_id(client_id), players=dict(self.players)))
        return self.sides[client_id]

    async def join(self, client_id, side):
        async with self.lock:
            self._open()
            self._throttle(client_id)
            chosen = self._join(client_id, side)
            return dict(round_id=self.round_id, side=chosen, totals=dict(self.totals),
                        ends_at=self.ends_at.isoformat())

    async def tap(self, client_id, side, taps):
        async with self.lock:
            self._open()
            self._throttle(client_id)
            if self._join(client_id, side) != side:
                raise DomainError('SIDE_LOCKED', '選邊後不能換邊', 409)
            self.totals[side] += taps
            self.pending[side] += taps
            if self.flusher is None:
                self.flusher = asyncio.create_task(self._flush_later())
            return dict(round_id=self.round_id, accepted=taps, totals=dict(self.totals),
                        ends_at=self.ends_at.isoformat())

    async def _flush_later(self):
        await asyncio.sleep(TAP_FLUSH_SECONDS)
        async with self.lock:
            self.flusher = None
            self._flush_taps()

    def _flush_taps(self):
        # One event per side with the taps merged since the last flush; totals are the running sum.
        for side, taps in self.pending.items():
            if taps:
                self.feed.publish('tap', dict(side=side, taps=taps, at=self.clock().isoformat(),
                                              totals=dict(self.totals)))
        self.pending = dict(rain=0, drought=0)

    async def _close_later(self, seconds, round_id):
        await asyncio.sleep(seconds)
        await self._close(round_id)

    async def _close(self, round_id):
        async with self.lock:
            if self.round_id != round_id or self.phase != 'open':
                return
            if self.flusher:
                self.flusher.cancel()
                self.flusher = None
            self._flush_taps()
            rain, drought = self.totals['rain'], self.totals['drought']
            self.tie_break = rain == drought
            self.winner = secrets.choice(SIDES) if self.tie_break else ('rain' if rain > drought else 'drought')
            self.phase = 'result'
            self._state()
            self.scenario, self.phase = self.winner, 'applying'
            self._state()
        await self._apply(self.winner, round_id)

    async def _apply(self, name, round_id):
        try:
            self.set_scenario(name)
        except Exception as exc:  # the presenter must see a failed switch
            log.exception('Scenario switch failed')
            if round_id is not None:
                async with self.lock:
                    self.phase, self.error = 'error', f'情境切換失敗：{exc}'
                    self._state()
            return
        self.feed.publish('scenario', dict(scenario=name, at=self.clock().isoformat()))
        if round_id is not None:
            async with self.lock:
                if self.round_id == round_id:
                    self.phase = 'applied'
                    self._state()


class JoinIn(BaseModel):
    client_id: str = Field(min_length=8, max_length=64, pattern=r'^[A-Za-z0-9_-]+$')
    side: Literal['rain', 'drought']


class TapIn(JoinIn):
    taps: int = Field(ge=1, le=MAX_TAPS_PER_REQUEST)


class StartIn(BaseModel):
    duration_s: int = Field(30, ge=5, le=120)


def setup(app, service):
    """Attach the live feed, the vote engine and the TCP report hook to one app."""
    feed = LiveFeed()
    topic = os.getenv('NTFY_TOPIC', '')
    push = ntfy_sender(topic, os.getenv('NTFY_SERVER', 'https://ntfy.sh')) if topic else None
    watcher = AlertWatcher(feed, service.clock, push)
    engine = VoteEngine(feed, service.clock, service.change_scenario)
    service.report_listeners.append(watcher.on_report)
    app.state.live_feed, app.state.vote = feed, engine
    return feed, engine


def ok(data):
    return dict(success=True, data=data)


def require_token(request, token):
    svc = request.app.state.service
    if not svc.scenario.control_enabled:
        raise DomainError('DEMO_CONTROL_DISABLED', '未啟用展示情境控制', 404)
    if not secrets.compare_digest(token.encode(), svc.settings.demo_control_token.encode()):
        raise DomainError('DEMO_CONTROL_DENIED', '展示控制碼不正確', 403)


router = APIRouter(prefix='/api/v1/demo', tags=['Live vote'])


@router.get('/state')
async def state(request: Request):
    return ok(request.app.state.vote.snapshot())


@router.post('/join')
async def join(body: JoinIn, request: Request):
    return ok(await request.app.state.vote.join(body.client_id, body.side))


@router.post('/tap')
async def tap(body: TapIn, request: Request):
    return ok(await request.app.state.vote.tap(body.client_id, body.side, body.taps))


@router.post('/admin/start')
async def admin_start(body: StartIn, request: Request, x_demo_token: str = Header(default='')):
    require_token(request, x_demo_token)
    return ok(await request.app.state.vote.start(body.duration_s))


@router.post('/admin/close')
async def admin_close(request: Request, x_demo_token: str = Header(default='')):
    require_token(request, x_demo_token)
    return ok(await request.app.state.vote.close())


@router.post('/admin/reset')
async def admin_reset(request: Request, x_demo_token: str = Header(default='')):
    require_token(request, x_demo_token)
    return ok(await request.app.state.vote.reset())


async def event_stream(feed, engine, request=None, heartbeat=HEARTBEAT_SECONDS):
    q = feed.subscribe()
    try:
        yield 'retry: 2000\n\n'
        yield sse(0, 'state', engine.snapshot())
        while True:
            if request is not None and await request.is_disconnected():
                break
            try:
                yield await asyncio.wait_for(q.get(), timeout=heartbeat)
            except asyncio.TimeoutError:
                yield ': ping\n\n'
    finally:
        feed.unsubscribe(q)


def private_ip(value):
    """Only private or loopback addresses are shown; anything else is withheld."""
    try:
        ip = ipaddress.ip_address(value)
    except (TypeError, ValueError):
        return None
    ip = getattr(ip, 'ipv4_mapped', None) or ip
    return str(ip) if ip.is_private or ip.is_loopback else None


@router.get('/network')
async def network(request: Request):
    """Addresses of the live TCP 5050 link for the presentation's network-layer label."""
    client, server = request.app.state.service.tcp_addresses or (None, None)
    # Inside a container the socket's own address is the container's; HOST_IP is the host's.
    return ok(dict(client_ip=private_ip(client), server_ip=private_ip(os.getenv('HOST_IP') or server)))


@router.get('/events')
async def events(request: Request):
    return StreamingResponse(event_stream(request.app.state.live_feed, request.app.state.vote, request),
                             media_type='text/event-stream',
                             headers={'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no'})
