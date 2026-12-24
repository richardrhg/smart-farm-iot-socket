import { useEffect, useRef, useState } from 'react';

const MAX_FLYING = 120;
const display = {
  soil_moisture: ['含水率', '%'], air_temperature: ['氣溫', '°C'],
  rainfall_rate: ['降雨強度', ' mm/h'], tank_level: ['水箱水位', '%'],
};

export function useDemoEvents(enabled) {
  const [state, setState] = useState(null);
  const [log, setLog] = useState([]);
  const [connected, setConnected] = useState(false);
  const lastTap = useRef([]);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false, poll, deadline = 0, seq = 0, fetching = false;
    const es = new EventSource('/api/v1/demo/events');
    const clock = () => setLeft(Math.max(0, Math.ceil((deadline - performance.now()) / 1000)));
    const timer = setInterval(clock, 100);
    const apply = d => {
      if (d.phase === 'idle') { setLog([]); lastTap.current.length = 0; }
      deadline = d.phase === 'open' ? performance.now() + Date.parse(d.ends_at) - Date.parse(d.server_time) : 0;
      clock(); setState(d);
    };
    async function refresh() {
      if (fetching) return;
      const stamp = seq;
      fetching = true;
      try {
        const response = await fetch('/api/v1/demo/state', { cache:'no-store' });
        const body = await response.json();
        if (!stopped && stamp === seq && body.success) apply(body.data);
      } catch { /* Retry during disconnection. */ }
      finally { fetching = false; }
    }
    es.onerror = () => {
      setConnected(false);
      if (!poll) { refresh(); poll = setInterval(refresh, 1000); }
    };
    function on(type, fn) {
      es.addEventListener(type, e => {
        if (stopped) return;
        let d;
        try { d = JSON.parse(e.data); } catch { return; }
        seq++; fn(d);
      });
    }
    on('state', d => {
      clearInterval(poll); poll = null; setConnected(true); apply(d);
    });
    on('join', d => setState(s => s && { ...s, players:d.players }));
    on('tap', d => {
      if (lastTap.current.length < MAX_FLYING) lastTap.current.push(d);
      setState(s => s && { ...s, totals:d.totals });
    });
    function add(kind, text) {
      const line = { kind, text, id:seq };
      // Keep one of each milestone visible even at four reports per second.
      const order = ['scenario', 'report', 'alert', 'push'];
      setLog(items => [line,...items.filter(i => i.kind !== kind)].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind)));
    }
    on('scenario', d => {
      if (d.scenario === 'normal') setLog([]);
      else add('scenario', '情境切換　' + (d.scenario === 'rain' ? '下大雨' : '大乾旱'));
    });
    on('report', d => {
      const k = Object.keys(display).find(key => Number.isFinite(d.data?.[key]));
      const reading = k ? display[k][0] + ' ' + d.data[k] + display[k][1] : '';
      add('report', 'TCP 5050　' + d.device_id + '　' + reading + ' → ' + (d.reply?.accepted ? 'accepted' : '未接受'));
    });
    on('alert', d => add('alert', '警示　' + d.message));
    on('push', d => add('push', '已推播至農夫手機　' + d.body));
    return () => { stopped = true; es.close(); clearInterval(timer); clearInterval(poll); };
  }, [enabled]);
  return { state, log, lastTap, connected, left };
}

// Perspective is relative to the projector. A packet starts beyond the near
// edge, banks into view, then recedes to the same point on every screen.
const FLIGHT_MS = 1210;
const LAUNCH_GAP = 310;
const lanes = [
  // Offscreen start, height at the first readable frame, height near the hub.
  [48, 30, 3],
  [17, 9, -5],
  [64, 39, 12],
  [33, 21, -2],
];

function flightPath(side, lane) {
  const sign = side === 'rain' ? -1 : 1;
  const [start, near, far] = lanes[lane];
  const roll = 9 + lane * 2;
  const pose = (offset, x, y, size, yaw, bank, opacity = 1) => ({
    offset,
    opacity,
    transform: `translate3d(${sign * x}vw, ${y}vh, 0) perspective(65vmin)
      rotateY(${sign * yaw}deg) rotateZ(${sign * bank}deg) scale(${size})`,
  });
  return [
    pose(0, 71, start, 2.25, 39, roll * 1.6),
    pose(0.17, 44, near + 4, 1.57, 24, roll),
    pose(0.34, 31, near * 0.78, 1.18, 8, roll * 0.65),
    pose(0.55, 20, near * 0.29 + far * 0.6, 0.89, -4, 3),
    pose(0.76, 10, far, 0.62, -10, -5),
    pose(0.93, 2, far * 0.32, 0.32, -3, 2),
    pose(1, 0, 0, 0.09, 0, 0, 0),
  ];
}

function launch(root, side, taps, lane) {
  const envelope = document.createElement('div');
  envelope.className = 'pr-pkt ' + side;
  const route = document.createElement('span');
  route.textContent = 'HTTP POST /tap';
  const stamp = document.createElement('b');
  stamp.textContent = '+' + taps;
  if (taps >= 1000) stamp.dataset.wide = '';
  envelope.append(document.createElement('i'), route, stamp);
  root.append(envelope);
  const flight = envelope.animate(flightPath(side, lane), {
    duration: FLIGHT_MS, easing: 'steps(24, end)', fill: 'both',
  });
  flight.onfinish = () => {
    envelope.remove();
    if (!root.isConnected) return;
    const burst = document.createElement('div');
    burst.className = 'pr-arrival ' + side;
    root.append(burst);
    const pop = burst.animate([
      { transform: 'scale(.4)', opacity: 1 },
      { transform: 'scale(1)', opacity: .9, offset: .45 },
      { transform: 'scale(1.45)', opacity: 0 },
    ], { duration: 300, easing: 'steps(6)', fill: 'both' });
    pop.onfinish = () => burst.remove();
  };
}

export function FlyingPackets({ lastTap }) {
  const layer = useRef(null);
  useEffect(() => {
    const root = layer.current;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    // Only coalesce the artwork. The tug-of-war and finale use server totals.
    const lanesBySide = {
      rain: { pending: 0, next: 0, lane: 0 },
      drought: { pending: 0, next: 0, lane: 3 },
    };
    let raf;
    function animate(now) {
      for (const tap of lastTap.current.splice(0)) {
        lanesBySide[tap.side].pending += tap.taps;
      }
      for (const side of ['rain', 'drought']) {
        const stream = lanesBySide[side];
        if (reduced.matches) stream.pending = 0;
        if (!stream.pending || now < stream.next) continue;
        launch(root, side, stream.pending, stream.lane);
        stream.pending = 0;
        stream.lane = (stream.lane + 1) % lanes.length;
        stream.next = now + LAUNCH_GAP;
      }
      raf = requestAnimationFrame(animate);
    }
    raf = requestAnimationFrame(animate);
    return () => {
      cancelAnimationFrame(raf);
      root.getAnimations({ subtree: true }).forEach(animation => animation.cancel());
      root.replaceChildren();
    };
  }, [lastTap]);
  return (
    <div className="pr-fly" aria-hidden="true">
      <div className="pr-hub">
        <svg viewBox="0 0 180 180">
          <path fill="#f7c644" d="M87 1 143 17 176 65 177 118 143 162 89 180 34 162 2 114 4 60 39 16Z" />
          <path fill="#fffae8" d="M88 9 140 24 167 66 168 115 138 155 89 171 39 155 11 111 13 63 45 23Z" />
          <path fill="#244a37" d="M37 76 141 74 149 132 36 130Z" />
          <path fill="#488659" d="M37 77 143 76 136 102 43 103Z" />
          <path fill="#153b32" d="M48 84 134 83 130 98 50 98Z" />
          <path fill="#9fd55d" d="M85 78Q47 79 48 39Q85 39 90 69Q93 28 135 29Q132 71 96 74L96 88 86 88Z" />
          <path fill="#387545" d="M86 88 85 77 61 50 88 69 121 41 96 74 96 88Z" />
          <path fill="#ffce49" d="M75 110 109 109 108 119 75 120Z" />
        </svg>
      </div>
      <div ref={layer} className="pr-stream" />
    </div>
  );
}
