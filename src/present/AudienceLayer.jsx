import { useEffect, useRef, useState } from 'react';

const EVENTS_URL = '/api/v1/demo/events';
const MAX_FLYING = 120;

// 接 SSE：每個 tap 事件畫一個從畫面底部飛進目標區塊的 HTTP 封包，
// 每個 report 事件記一行 TCP 5050 上報。外觀交給 Astra 改。
export function useDemoEvents(enabled) {
  const [state, setState] = useState(null);
  const [log, setLog] = useState([]);
  const [lastTap, setLastTap] = useState(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const es = new EventSource(EVENTS_URL);
    const add = (line) => setLog((items) => [line, ...items].slice(0, 8));
    const parse = (fn) => (e) => {
      try { fn(JSON.parse(e.data)); } catch { /* 忽略壞掉的事件 */ }
    };
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.addEventListener('state', parse(setState));
    es.addEventListener('tap', parse((d) => {
      setLastTap({ ...d, key: `${d.at}-${Math.random()}` });
      setState((s) => (s ? { ...s, totals: d.totals } : s));
    }));
    es.addEventListener('scenario', parse((d) => add({ kind: 'scenario', text: `情境切換：${d.scenario === 'rain' ? '下大雨' : d.scenario === 'drought' ? '大乾旱' : d.scenario}` })));
    es.addEventListener('report', parse((d) => add({
      kind: 'report',
      text: `TCP 5050 ← ${d.device_id} ${JSON.stringify(d.data)}　→ 回覆 accepted${d.reply?.alert_codes?.length ? ` 警示 ${d.reply.alert_codes.join(',')}` : ''}`,
    })));
    es.addEventListener('alert', parse((d) => add({ kind: 'alert', text: `警示：${d.message}` })));
    es.addEventListener('push', parse((d) => add({ kind: 'push', text: `已推播到農夫手機：${d.body}` })));
    return () => es.close();
  }, [enabled]);

  return { state, log, lastTap, connected };
}

export function FlyingPackets({ lastTap, targetRect }) {
  const layer = useRef(null);
  const flying = useRef(0);

  useEffect(() => {
    if (!lastTap || !layer.current || !targetRect) return;
    if (flying.current >= MAX_FLYING) return;
    flying.current += 1;
    const el = document.createElement('div');
    el.className = `pr-pkt ${lastTap.side}`;
    el.textContent = `HTTP POST /tap +${lastTap.taps}`;
    layer.current.appendChild(el);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const x0 = lastTap.side === 'rain' ? Math.random() * w * 0.45 : w * 0.55 + Math.random() * w * 0.4;
    const x1 = targetRect.left + targetRect.width * (0.3 + Math.random() * 0.4);
    const y1 = targetRect.top + targetRect.height / 2;
    const anim = el.animate([
      { transform: `translate(${x0}px, ${h + 10}px) scale(.8)`, opacity: 0 },
      { transform: `translate(${(x0 + x1) / 2}px, ${(h + y1) / 2}px) scale(1)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${x1}px, ${y1}px) scale(.5)`, opacity: 0.1 },
    ], { duration: 900 + Math.random() * 500, easing: 'ease-in' });
    anim.onfinish = () => { el.remove(); flying.current -= 1; };
  }, [lastTap, targetRect]);

  return <div ref={layer} className="pr-fly" aria-hidden="true" />;
}
