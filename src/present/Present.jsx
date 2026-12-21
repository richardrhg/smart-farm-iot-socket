import { useCallback, useEffect, useRef, useState } from 'react';
import { PRESENT } from './config.js';
import { STEPS } from './steps.js';
import LayerDiagram from './LayerDiagram.jsx';
import { FlyingPackets, useDemoEvents } from './AudienceLayer.jsx';
import './present.css';

const TOKEN_KEY = 'farm21-demo-token';

// target 可以是一個選擇器或一串備選，回傳第一個找得到的元素。
function findTarget(target) {
  if (!target) return null;
  for (const sel of [].concat(target)) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function useTargetRect(selector) {
  const [rect, setRect] = useState(null);
  const key = selector ? [].concat(selector).join('|') : '';
  useEffect(() => {
    if (!selector) { setRect(null); return undefined; }
    let raf;
    let last = '';
    const tick = () => {
      const el = findTarget(selector);
      const r = el?.getBoundingClientRect();
      const key = r ? `${r.left|0},${r.top|0},${r.width|0},${r.height|0}` : '';
      if (key !== last) { last = key; setRect(r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null); }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return rect;
}

function useLatestReports(enabled) {
  const [reports, setReports] = useState([]);
  useEffect(() => {
    if (!enabled) return undefined;
    let stop = false;
    const load = async () => {
      try {
        const res = await fetch('/api/v1/reports?limit=20', { cache: 'no-store' });
        const body = await res.json();
        if (!stop && body?.success) setReports(body.data.reports || []);
      } catch { /* 下一輪再試 */ }
    };
    load();
    const id = setInterval(load, 2000);
    return () => { stop = true; clearInterval(id); };
  }, [enabled]);
  return reports;
}

function useQr(url) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let alive = true;
    import('qrcode')
      .then((m) => m.toDataURL(url, { margin: 1, width: 320 }))
      .then((data) => { if (alive) setSrc(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, [url]);
  return src;
}

async function admin(path, token, body) {
  const res = await fetch(`/api/v1/demo/admin/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { 'X-Demo-Token': token } : {}) },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) throw new Error(json?.error?.message || `伺服器回應 ${res.status}`);
  return json.data;
}

function cardPosition(rect) {
  if (!rect) return { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  const w = window.innerWidth;
  const h = window.innerHeight;
  const cardW = Math.min(440, w - 32);
  const right = rect.left + rect.width + 24;
  if (right + cardW < w) return { left: right, top: Math.max(16, Math.min(rect.top, h - 360)) };
  if (rect.left - cardW - 24 > 0) return { left: rect.left - cardW - 24, top: Math.max(16, Math.min(rect.top, h - 360)) };
  const below = rect.top + rect.height + 16;
  return { left: Math.max(16, Math.min(rect.left, w - cardW - 16)), top: below + 280 < h ? below : 16 };
}

function ReportBox({ report }) {
  if (!report) return <p className="pr-muted">等待下一筆上報…</p>;
  const msg = { request_id: report.request_id, action: 'REPORT_DATA', device_id: report.device_id, data: report.readings };
  return (
    <div className="pr-report">
      <div><b>Client → Server　TCP 5050</b><code>{JSON.stringify(msg)}\n</code></div>
      <div><b>Server → Client</b><span>同一個 request_id 回覆 accepted{report.reply_sent_at ? `，送出時間 ${new Date(report.reply_sent_at).toLocaleTimeString('zh-TW', { hour12: false })}` : ''}</span></div>
    </div>
  );
}

export default function Present() {
  const [index, setIndex] = useState(0);
  const [sub, setSub] = useState(-1);
  const [hidden, setHidden] = useState(false);
  const [notes, setNotes] = useState(false);
  const [videoState, setVideoState] = useState('ready'); // ready | playing | missing
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY) || '');
  const [adminMsg, setAdminMsg] = useState('');
  const video = useRef(null);

  const step = STEPS[index];
  const rect = useTargetRect(step.target);
  const reports = useLatestReports(step.id === 'layers' || step.id === 'tcp');
  const events = useDemoEvents(step.id === 'vote' || step.id === 'react');
  const qr = useQr(PRESENT.voteUrl);

  const go = useCallback((delta) => {
    setIndex((i) => {
      const next = Math.max(0, Math.min(STEPS.length - 1, i + delta));
      setSub(delta < 0 && STEPS[next].kind === 'diagram' ? STEPS[next].sub - 1 : -1);
      return next;
    });
  }, []);

  const forward = useCallback(() => {
    if (step.kind === 'opening' && videoState === 'ready') {
      const v = video.current;
      if (v) {
        v.play().then(() => setVideoState('playing')).catch(() => setVideoState('missing'));
        return;
      }
    }
    if (step.kind === 'diagram' && sub < step.sub - 1) { setSub((s) => s + 1); return; }
    go(1);
  }, [step, sub, videoState, go]);

  const backward = useCallback(() => {
    if (step.kind === 'diagram' && sub > -1) { setSub((s) => s - 1); return; }
    go(-1);
  }, [step, sub, go]);

  const runAdmin = useCallback(async (path, body) => {
    // 透過 nginx 時控制碼由伺服器帶上；直接連後端（開發時）才需要輸入。
    try {
      await admin(path, token, body);
      setAdminMsg(path === 'start' ? '投票開始' : path === 'close' ? '已結算' : '已重來，情境回到正常');
    } catch (e) {
      setAdminMsg(e.message);
    }
  }, [token]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target instanceof HTMLInputElement) return;
      const k = e.key;
      if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); forward(); }
      else if (['ArrowLeft', 'PageUp'].includes(k)) { e.preventDefault(); backward(); }
      else if (k === 'Escape' || k === 'h') setHidden((v) => !v);
      else if (k === 'n') setNotes((v) => !v);
      else if (step.id === 'vote' && k === 's') runAdmin('start', { duration_s: PRESENT.voteSeconds });
      else if (step.id === 'vote' && k === 'e') runAdmin('close');
      else if (k === 'r' && (step.id === 'vote' || step.id === 'react')) runAdmin('reset');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [forward, backward, runAdmin, step.id]);

  // 點框起來的區塊：在簡報模式中當成「下一步」，不觸發原本的連結。
  useEffect(() => {
    if (!step.target || hidden) return undefined;
    const onClick = (e) => {
      const el = findTarget(step.target);
      if (el && el.contains(e.target)) { e.preventDefault(); e.stopPropagation(); forward(); }
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [step.target, hidden, forward]);

  useEffect(() => {
    if (!step.target) return;
    const el = findTarget(step.target);
    if (el && getComputedStyle(el).position !== 'fixed') el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [step.target]);

  if (hidden) return <div className="pr-hud pr-hud-hidden">簡報模式已隱藏，按 Esc 回來</div>;

  const soilReport = reports.find((r) => r.device_id === 'soil-01');
  const latestReport = reports[0];
  const notesText = Array.isArray(step.notes) ? step.notes[Math.max(0, sub)] : step.notes;
  const totals = events.state?.totals || { rain: 0, drought: 0 };
  const sum = totals.rain + totals.drought;
  const diagramOpen = step.kind === 'diagram' && sub >= 0;
  const framed = step.target && !diagramOpen;

  return (
    <div className="pr-root">
      {step.kind === 'opening' && (
        <div className={`pr-full pr-opening ${videoState}`}>
          <video
            ref={video}
            src={PRESENT.openingVideo}
            playsInline
            onEnded={() => go(1)}
            onError={() => setVideoState('missing')}
          />
          {videoState !== 'playing' && (
            <div className="pr-title">
              <h1>智慧農田 IoT 監測平台</h1>
              <p>第 21 組　按 → 開始</p>
            </div>
          )}
        </div>
      )}

      {framed && rect && (
        <div
          className="pr-frame"
          style={{ left: rect.left - 8, top: rect.top - 8, width: rect.width + 16, height: rect.height + 16 }}
        />
      )}
      {framed && !rect && <div className="pr-dim-all" />}

      {(step.kind === 'callout' || step.kind === 'vote' || (step.kind === 'diagram' && sub < 0)) && (
        <aside className="pr-card" style={cardPosition(rect)} aria-live="polite">
          <span className="pr-time">{step.time}</span>
          <h2>{step.kind === 'diagram' ? '點「最後接收」看這筆封包' : step.title}</h2>
          {step.points && <ul>{step.points.map((p) => <li key={p}>{p}</li>)}</ul>}
          {step.live === 'report' && <ReportBox report={latestReport} />}
          {step.live === 'events' && (
            <ol className="pr-log">
              {events.log.map((l, i) => <li key={`${i}-${l.text}`} className={l.kind}>{l.text}</li>)}
              {!events.log.length && <li className="pr-muted">等待平台事件…</li>}
            </ol>
          )}
          {step.kind === 'vote' && (
            <div className="pr-vote">
              {qr ? <img src={qr} alt="投票頁 QR Code" /> : <p className="pr-muted">{PRESENT.voteUrl}</p>}
              <div className="pr-tug" aria-label={`下雨 ${totals.rain}，乾旱 ${totals.drought}`}>
                <span className="rain">下雨 {totals.rain}</span>
                <div><i style={{ width: `${sum ? (totals.rain / sum) * 100 : 50}%` }} /></div>
                <span className="drought">{totals.drought} 乾旱</span>
              </div>
              <p className="pr-muted">
                {events.state?.phase === 'open' ? '投票中' : events.state?.winner
                  ? `結果：${events.state.winner === 'rain' ? '下大雨' : '大乾旱'}` : '按 S 開始 30 秒'}
                {!events.connected && '（事件連線中斷，重新連線中）'}
              </p>
              {!token && adminMsg.includes('控制碼') && (
                <input
                  type="password"
                  placeholder="展示控制碼"
                  aria-label="展示控制碼"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      sessionStorage.setItem(TOKEN_KEY, e.currentTarget.value);
                      setToken(e.currentTarget.value);
                    }
                  }}
                />
              )}
              {adminMsg && <p className="pr-muted">{adminMsg}</p>}
            </div>
          )}
        </aside>
      )}

      {step.kind === 'vote' && <FlyingPackets lastTap={events.lastTap} targetRect={rect} />}

      {step.kind === 'diagram' && (
        <div className={`pr-full pr-layer-view${diagramOpen ? ' open' : ''}`} aria-hidden={!diagramOpen}>
          {diagramOpen && <LayerDiagram sub={sub} report={soilReport} />}
          {diagramOpen && qr && <img className="pr-qr-corner" src={qr} alt="投票頁 QR Code，現在可以先掃" />}
        </div>
      )}

      {step.kind === 'closing' && (
        <div className="pr-full pr-closing"><h1>{step.title}</h1></div>
      )}

      {notes && (
        <div className="pr-notes"><b>{step.speaker}</b>{notesText}</div>
      )}
      <div className="pr-hud">
        {index + 1}/{STEPS.length}　{step.time}　{step.speaker}　· → 下一步　← 上一步　N 講稿　Esc 隱藏
      </div>
    </div>
  );
}
