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
  useEffect(() => {
    if (!selector) { setRect(null); return; }
    let raf, previous, anchor;
    const tick = () => {
      const el = findTarget(selector);
      if (el && el !== anchor && getComputedStyle(el).position !== 'fixed') {
        if (el.matches('.alerts,.scenario-control')) {
          window.scrollTo({top:Math.max(0, window.scrollY + el.getBoundingClientRect().top - 36),behavior:'instant'});
        } else {
          el.scrollIntoView({block:'center', behavior:'instant'});
        }
      }
      anchor = el;
      const r = el?.getBoundingClientRect();
      const key = r ? [r.left,r.top,r.width,r.height].map(Math.round).join(',') : '';
      if (key !== previous) {
        previous = key;
        setRect(r ? { left:r.left, top:r.top, width:r.width, height:r.height,
          dock:el.matches('.scenario-dock'), waiting:el.matches('section[aria-label="設備"]') } : null);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [selector]);
  return rect;
}

const INTRO_TARGETS = ['.farm-map', '.field-overview'];
const TREND_TARGETS = ['.history-panel', '.trends .trend:first-child', '.trends'];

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
      .then((m) => m.toDataURL(url, { margin: 4, width: 768, errorCorrectionLevel:'M' }))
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
  if (!res.ok || !json?.success) {
    const err = new Error(json?.error?.message || `伺服器回應 ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json.data;
}

function cardPosition(rect, id) {
  const w = window.innerWidth, h = window.innerHeight;
  const width = Math.min(w - 40, id === 'vote' ? 740 : id === 'tcp' ? 650 : id === 'react' ? 690 : 490);
  const center = {width, left:(w-width)/2, top:'49%', translate:'0 -50%'};
  if (!rect) return center;
  if (rect.dock) return {...center, top:'40%'};
  if (rect.waiting) return {...center, left:Math.max(18,w-width-36)};
  const bottom = rect.top + rect.height, right = rect.left + rect.width;
  const midpoint = Math.max(22, Math.min(rect.top, h - 415));
  if (id === 'intro') {
    const available = rect.left - 40;
    const fit = Math.max(Math.min(310, w-40), Math.min(width, available));
    return {left:Math.max(18, rect.left - fit - 28),width:fit,top:'49%',translate:'0 -50%'};
  }
  if (id === 'improve') return {...center, left:w-width-32};
  if (id === 'tcp') return {...center, left:24};
  if (id === 'vote' || id === 'react') {
    const top = Math.max(18, bottom + 24);
    const room = h - top - 44;
    if (room < 300 && rect.top > 340) return {width,left:center.left,bottom:h-rect.top+22,maxHeight:rect.top-36};
    return {width, left:center.left,top, maxHeight:Math.max(245,room)};
  }
  if (right+width+48 < w) return {width,left:right+24,top:midpoint};
  if (rect.left > width+48) return {width,left:rect.left-width-24,top:midpoint};
  return {...center,top:bottom+20,translate:'0'};
}

function ReportBox({ report }) {
  if (!report) return <p className="pr-muted">等待下一筆上報…</p>;
  const msg = { request_id: report.request_id, action: 'REPORT_DATA', device_id: report.device_id, data: report.readings };
  return (
    <div className="pr-report">
      <div><b>Client → Server　TCP 5050</b><code>{JSON.stringify(msg)}{'\\n'}</code></div>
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
  const [needsToken, setNeedsToken] = useState(false);
  const video = useRef(null);

  const step = STEPS[index];
  const focus = step.id === 'intro' ? INTRO_TARGETS : step.id === 'improve' ? TREND_TARGETS : step.target;
  const rect = useTargetRect(focus);
  const ending = useRef(null);
  useEffect(() => () => clearTimeout(ending.current), []);
  const reports = useLatestReports(step.id === 'layers' || step.id === 'tcp');
  const events = useDemoEvents(step.id === 'vote' || step.id === 'react');
  const qr = useQr(PRESENT.voteUrl);

  const go = useCallback((delta) => {
    clearTimeout(ending.current);
    setVideoState('ready');
    const next = Math.max(0, Math.min(STEPS.length - 1, index + delta));
    setSub(delta < 0 && STEPS[next].kind === 'diagram' ? STEPS[next].sub - 1 : -1);
    setIndex(next);
  }, [index]);

  const forward = useCallback(() => {
    if (videoState === 'fading') return;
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
    if (step.kind === 'opening') { video.current?.pause(); if(video.current)video.current.currentTime=0; }
    go(-1);
  }, [step, sub, go]);

  const runAdmin = useCallback(async (path, body) => {
    // The v2 proxy supplies the token. Direct API access may require a local token.
    try {
      await admin(path, token, body);
      setNeedsToken(false);
      setAdminMsg(path === 'start' ? '' : path === 'close' ? '已結算' : '已重來，情境回到正常');
    } catch (e) {
      setAdminMsg(e.message);
      if (e.status === 403) {sessionStorage.removeItem(TOKEN_KEY);setToken('');setNeedsToken(true);setAdminMsg('輸入控制碼後按 Enter，再執行操作');}
    }
  }, [token]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.target instanceof HTMLInputElement || (e.target instanceof HTMLButtonElement && e.target.closest('.pr-controls') && [' ', 'Enter'].includes(e.key))) return;
      if (e.repeat) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === 'Escape' || k === 'h') {
        if (step.id === 'opening') { clearTimeout(ending.current); setVideoState('ready'); }
        setHidden(v=>!v); return;
      }
      if (hidden) return;
      if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); forward(); }
      else if (['ArrowLeft', 'PageUp'].includes(k)) { e.preventDefault(); backward(); }
      else if (k === 'n') setNotes((v) => !v);
      else if (step.id === 'vote' && k === 's') runAdmin('start', { duration_s: PRESENT.voteSeconds });
      else if (step.id === 'vote' && k === 'e') runAdmin('close');
      else if (k === 'r' && (step.id === 'vote' || step.id === 'react')) runAdmin('reset');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [forward, backward, runAdmin, step.id, hidden]);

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

  if (hidden) return <div className="pr-hud pr-hud-hidden">簡報模式已隱藏，按 Esc 回來</div>;

  const voted = events.state?.winner;
  const soilReport = reports.find((r) => r.device_id === 'soil-01');
  const latestReport = reports[0];
  const notesText = Array.isArray(step.notes) ? step.notes[Math.max(0, sub)] : step.notes;
  const totals = events.state?.totals || { rain: 0, drought: 0 };
  const sum = totals.rain + totals.drought;
  const diagramOpen = step.kind === 'diagram' && sub >= 0;
  const framed = step.target && !diagramOpen;

  return (
    <div className="pr-root" data-step={step.id}>
      {step.kind === 'opening' && (
        <div className={`pr-full pr-opening ${videoState}`}>
          <video
            ref={video}
            src={PRESENT.openingVideo}
            playsInline
            onEnded={() => {
              document.querySelector('.farm-map')?.scrollIntoView({behavior:'instant',block:'center'});
              setVideoState('fading');
              ending.current = setTimeout(() => go(1), 460);
            }}
            onError={() => setVideoState('missing')}
          />
          {['ready','missing'].includes(videoState) && (
            <button type="button" className="pr-title" onClick={forward}>
              <h1>智慧農田 IoT 監測平台</h1>
              <p>第 21 組　{videoState === 'missing' ? '找不到影片，按 → 略過' : '按 → 開始'}</p>
            </button>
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
        <aside className="pr-card" key={step.id} style={cardPosition(rect,step.id)} aria-live="polite">
          <span className="pr-time">{step.time}</span>
          <h2>{step.kind === 'diagram' ? '點「最後接收」看這筆封包' : step.title}</h2>
          {step.points && <ul>{step.points.map((p) => <li key={p}>{p}</li>)}</ul>}
          {step.live === 'report' && <ReportBox report={latestReport} />}
          {step.live === 'events' && (
            <ol className="pr-log">
              {events.log.map(l => <li key={l.kind} className={l.kind}>{l.text}</li>)}
              {!events.log.length && <li className="pr-muted">等待平台事件…</li>}
            </ol>
          )}
          {step.kind === 'vote' && (
            <div className="pr-vote">
              {qr ? <img src={qr} alt="投票頁 QR Code" /> : <p className="pr-muted">{PRESENT.voteUrl}</p>}
              <div className="pr-vote-info">
              <div className="pr-tug" aria-label={`下雨 ${totals.rain}，乾旱 ${totals.drought}`}>
                <span className="rain">下雨 {totals.rain}</span>
                <div><i style={{ width: `${sum ? (totals.rain / sum) * 100 : 50}%` }} /></div>
                <span className="drought">{totals.drought} 乾旱</span>
              </div>
              <p className="pr-muted">
                {events.state?.tie_break && '平手抽籤　'}
                {events.state?.phase === 'error' ? '情境切換失敗' : events.state?.phase === 'open' ? '投票中　剩 ' + events.left + ' 秒' : events.state?.winner
                  ? `${events.state.phase === 'applied' ? '平台已套用' : '結果'}：${events.state.winner === 'rain' ? '下大雨' : '大乾旱'}` : '按 S 開始 ' + PRESENT.voteSeconds + ' 秒'}
                {!events.connected && '（事件連線中斷，重新連線中）'}
              </p>
              {!token && needsToken && (
                <input
                  type="password" autoFocus autoComplete="off"
                  placeholder="展示控制碼，按 Enter 儲存"
                  aria-label="展示控制碼"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && e.currentTarget.value.trim()) {
                      e.preventDefault(); e.stopPropagation(); setAdminMsg('');
                      sessionStorage.setItem(TOKEN_KEY, e.currentTarget.value.trim());
                      setToken(e.currentTarget.value.trim());
                    }
                  }}
                />
              )}
              {adminMsg && <p className="pr-muted">{adminMsg}</p>}
              <div className="pr-controls">
                <button disabled={events.state?.phase!=='idle'} onClick={()=>runAdmin('start',{duration_s:PRESENT.voteSeconds})}>S 開始</button>
                <button disabled={events.state?.phase!=='open'} onClick={()=>runAdmin('close')}>E 結束</button>
                <button onClick={()=>runAdmin('reset')}>R 重來</button>
              </div>
              </div>
            </div>
          )}
        </aside>
      )}

      {step.kind === 'vote' && <FlyingPackets lastTap={events.lastTap} targetRect={rect} />}

      {step.kind === 'diagram' && (
        <div className={`pr-full pr-layer-view${diagramOpen ? ' open' : ''}`} aria-hidden={!diagramOpen}>
          {diagramOpen && <LayerDiagram sub={sub} report={soilReport} />}
          {diagramOpen && qr && <div className="pr-qr-ticket"><img className="pr-qr-corner" src={qr} alt="投票頁 QR Code，現在可以先掃" /><b>掃碼選邊</b></div>}
        </div>
      )}

      {step.kind === 'closing' && (
        <div className="pr-full pr-closing"><h1>{events.log.some(line=>line.kind==='push') ? step.title : voted ? '你們的每一次點擊，都改變了農田。' : '智慧農田，讓遠端的變化看得見。'}</h1></div>
      )}

      {notes && (
        <div className="pr-notes"><b>{step.speaker}</b>{notesText}</div>
      )}
      {step.kind !== 'opening' && <div className="pr-hud">
        {index + 1}/{STEPS.length}　{step.time}　{step.speaker}　· → 下一步　← 上一步　N 講稿　Esc 隱藏
      </div>}
    </div>
  );
}
