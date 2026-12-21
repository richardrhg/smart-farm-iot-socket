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

export function FlyingPackets({ lastTap, targetRect }) {
  const layer = useRef(null);
  useEffect(() => {
    const root = layer.current;
    if (!root || !targetRect) return;
    let raf;
    function animate() {
      const w = window.innerWidth, h = window.innerHeight;
      for (const tap of lastTap.current.splice(0)) {
        if (root.childElementCount >= MAX_FLYING) break;
        const el = document.createElement('div');
        el.className = 'pr-pkt ' + tap.side;
        el.textContent = 'HTTP POST /tap +' + tap.taps;
        root.append(el);
        const lane = Math.max(18, (w - 740) / 2 - 188);
        const offset = 105 + Math.random() * lane;
        const start = tap.side === 'rain' ? offset : w - offset;
        const end = targetRect.left + targetRect.width * ((tap.side==='rain' ? .08 : .55) + Math.random() * .37);
        const top = targetRect.top + targetRect.height / 2;
        // In v2 the destination is fixed in the bottom-right. Arc beneath the QR card.
        const bendX = targetRect.dock ? (start+end)/2 : start;
        const bendY = targetRect.dock ? h - Math.min(170,h*.21) - Math.random()*45 : targetRect.top + targetRect.height + 15;
        const frames = 12 + Math.floor(Math.random()*5);
        const anim = el.animate([
          {transform:'translate('+start+'px,'+(h+14)+'px) scale(.76) rotate(-6deg)',opacity:0},
          {opacity:1,offset:.15},
          {transform:'translate('+bendX+'px,'+bendY+'px) rotate(2deg)', opacity:1,offset:targetRect.dock ? .48 : .67},
          {opacity:1,offset:.85},
          {transform:'translate('+end+'px,'+top+'px) scale(.88) rotate(6deg)',opacity:0}
        ], {duration:frames*1000/12, easing:'steps('+frames+', end)'});
        anim.onfinish = () => el.remove();
      }
      raf = requestAnimationFrame(animate);
    }
    animate();
    return () => cancelAnimationFrame(raf);
  }, [lastTap, targetRect]);
  return <div ref={layer} className="pr-fly" aria-hidden="true" />;
}
