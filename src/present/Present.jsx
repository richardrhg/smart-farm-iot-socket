import { useCallback, useEffect, useRef, useState } from 'react';
import { PRESENT } from './config.js';
import { STEPS } from './steps.js';
import Closing from './Closing.jsx';
import LayerDiagram, { OVERVIEW_STEPS } from './LayerDiagram.jsx';
import artSource from '../../live/art.js?raw';
import { FlyingPackets, useDemoEvents } from './AudienceLayer.jsx';
import './present.css';

const TOKEN_KEY = 'farm21-demo-token';

// Reuse the phone page's rain and drought characters (bundled at build time, no network fetch).
const ART = (() => {
  try {
    return new Function(`${artSource.replace(/^document\.querySelectorAll.*$/m, '')}\nreturn Art;`)();
  } catch { return {}; }
})();
const SIDE = { rain: '下大雨', drought: '大乾旱' };

// Big-screen result once the vote closes: who won, by how much, and whether the platform switched.
function Winner({ state, totals, players }) {
  const side = state.winner;
  const fmt = (n) => n.toLocaleString('zh-TW');
  const voters = players.rain + players.drought;
  const status = { result: '結算完成', applying: '平台切換情境中…', applied: '平台已套用新情境', error: '情境切換失敗' }[state.phase];
  return (
    <section className={`pr-full pr-winner ${side}`} aria-live="assertive">
      <div className="pr-winner-card">
        {ART[side] && <div className="pr-winner-art" dangerouslySetInnerHTML={{ __html: ART[side] }} />}
        {voters > 0 ? (
          <>
            <h1>{SIDE[side]} 獲勝！</h1>
            <div className="pr-winner-score">
              <span className="rain">下雨 <b>{fmt(totals.rain)}</b><small>{fmt(players.rain)} 人</small></span>
              <span>vs</span>
              <span className="drought">乾旱 <b>{fmt(totals.drought)}</b><small>{fmt(players.drought)} 人</small></span>
            </div>
            <p>{state.tie_break ? '平手抽籤　' : ''}共 {fmt(voters)} 人投票</p>
          </>
        ) : (
          <>
            {/* Nobody voted: the server drew a side, so say so instead of showing 0 vs 0. */}
            <h1>這輪沒有人投票</h1>
            <p>隨機抽中：{SIDE[side]}</p>
          </>
        )}
        <p className="pr-muted">{status}　按 → 看農田的變化，按 R 重來</p>
      </div>
    </section>
  );
}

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
    let raf, previous, anchor, stripHeight;
    const tick = () => {
      const el = findTarget(selector);
      const strip = document.querySelector('.pr-event-strip');
      const offset = strip ? strip.offsetHeight + 32 : 0;
      if (el && (el !== anchor || stripHeight !== offset) && getComputedStyle(el).position !== 'fixed') {
        if (strip) {
          window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - offset, behavior: 'instant' });
        } else if (el.matches('.alerts,.scenario-control')) {
          window.scrollTo({top:Math.max(0, window.scrollY + el.getBoundingClientRect().top - 36),behavior:'instant'});
        } else {
          el.scrollIntoView({block:'center', behavior:'instant'});
        }
      }
      stripHeight = offset;
      anchor = el;
      const r = el?.getBoundingClientRect();
      const key = r ? [r.left,r.top,r.width,r.height].map(Math.round).join(',') : '';
      if (key !== previous) {
        previous = key;
        setRect(r ? { left:r.left, top:r.top, width:r.width, height:r.height,
          dock:el.matches('.scenario-dock') } : null);
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [selector]);
  return rect;
}

const INTRO_TARGETS = ['.farm-map', '.field-overview'];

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
  const width = Math.min(w - 40, id === 'vote' ? 740 : id === 'tcp' ? 510 : 490);
  const center = {width, left:(w-width)/2, top:'49%', translate:'0 -50%'};
  if (!rect || id === 'improve') return center;
  if (rect.dock) return {...center, top:'40%'};
  const bottom = rect.top + rect.height, right = rect.left + rect.width;
  const midpoint = Math.max(22, Math.min(rect.top, h - 415));
  if (id === 'intro') {
    const available = rect.left - 40;
    const fit = Math.max(Math.min(310, w-40), Math.min(width, available));
    return {left:Math.max(18, rect.left - fit - 28),width:fit,top:'49%',translate:'0 -50%'};
  }
  if (id === 'tcp') return {...center, left:24};
  if (id === 'vote') {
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
  const device = {
    'soil-01': '土壤探針', 'weather-01': '氣象站',
    'rain-01': '雨量計', 'irrigation-01': '灌溉設備',
  }[report.device_id] || '田間設備';
  return (
    <div className="pr-report">
      <b>{device}</b>
      <span>上報 →<br />← {report.reply_sent_at ? '已回覆' : '待回覆'}</span>
      <b>伺服器</b>
    </div>
  );
}

function CloudMove() {
  return (
    <div className="pr-move">
      <div>
        <svg viewBox="0 0 120 80" aria-hidden="true">
          <path fill="#324451" d="M12 5 109 3 110 63 11 64Z M0 66H120L112 76 9 75Z"/>
          <path fill="#cee4ad" d="M19 12 102 11 103 56 18 56Z"/>
          <path fill="#307747" d="M59 56Q59 47 55 42Q35 43 31 23Q54 20 60 39Q62 18 88 16Q87 40 63 43L64 56Z"/>
        </svg>
        本機
      </div>
      <span aria-hidden="true">→</span>
      <div>
        <svg viewBox="0 0 120 80" aria-hidden="true">
          <path fill="#edaa27" d="M25 71C-5 70-1 30 24 29C35-7 81-3 88 26C126 22 132 70 98 72Z"/>
          <path fill="#fff3c9" d="M42 38 60 20 78 38 67 38 67 58 53 58 53 38Z"/>
        </svg>
        AWS
      </div>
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
  const pages = step.kind === 'diagram' ? step.sub + OVERVIEW_STEPS - 1 : 0;
  const focus = step.id === 'intro' ? INTRO_TARGETS : step.target;
  const rect = useTargetRect(hidden ? null : focus);
  const ending = useRef(null);
  useEffect(() => () => clearTimeout(ending.current), []);
  const reports = useLatestReports(step.id === 'layers' || step.id === 'tcp');
  const events = useDemoEvents(step.id === 'vote' || step.id === 'react');
  const qr = useQr(PRESENT.voteUrl);
  // Leave space for packets still in flight after the server closes the round.
  const phase = step.kind === 'vote' ? events.state?.phase : null;
  const [landing, setLanding] = useState(false);
  useEffect(() => {
    if (!phase || phase === 'idle') setLanding(false);
    else if (phase === 'open') setLanding(true);
    else {
      const timer = setTimeout(() => setLanding(false), 1600);
      return () => clearTimeout(timer);
    }
  }, [phase]);
  const flight = phase === 'open' || (phase && phase !== 'idle' && landing);

  const go = useCallback((delta) => {
    clearTimeout(ending.current);
    setVideoState('ready');
    const next = Math.max(0, Math.min(STEPS.length - 1, index + delta));
    if (STEPS[next].kind === 'browse') setNotes(false);
    setSub(delta < 0 && STEPS[next].kind === 'diagram' ? STEPS[next].sub + OVERVIEW_STEPS - 2 : -1);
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
    if (step.kind === 'diagram' && sub < pages - 1) { setSub((s) => s + 1); return; }
    go(1);
  }, [step, sub, pages, videoState, go]);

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
      if (step.id === 'browse') {
        // Leave native dashboard shortcuts, scrolling and link activation alone.
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
            e.target.closest('select,textarea,[contenteditable="true"],[role="slider"]')) return;
        if (k === 'ArrowRight' || k === 'PageDown') { e.preventDefault(); forward(); }
        if (k === 'ArrowLeft' || k === 'PageUp') { e.preventDefault(); backward(); }
        return;
      }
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

  if (step.kind === 'browse') return null;
  if (hidden) return <div className="pr-hud pr-hud-hidden">簡報模式已隱藏，按 Esc 回來</div>;

  const milestones = {
    scenario: events.state?.winner === 'rain' ? '下大雨' : events.state?.winner === 'drought' ? '大乾旱' : '天氣改變',
    report: '設備上報新讀數',
    alert: '觸發農田警示',
    push: '已推播至農夫手機',
  };
  const soilReport = reports.find((r) => r.device_id === 'soil-01');
  const latestReport = reports[0];
  // Close-up pages of the architecture share their own notes; the layer walk keeps its numbering.
  const layerSub = Math.max(0, sub - (OVERVIEW_STEPS - 1));
  const notesText = step.kind === 'diagram' && sub > 0 && sub < OVERVIEW_STEPS
    ? step.zoomNotes?.[sub - 1]
    : Array.isArray(step.notes) ? step.notes[step.kind === 'diagram' ? layerSub : Math.max(0, sub)] : step.notes;
  const totals = events.state?.totals || { rain: 0, drought: 0 };
  const sum = totals.rain + totals.drought;
  const players = { rain: events.state?.players?.rain || 0, drought: events.state?.players?.drought || 0 };
  const voters = players.rain + players.drought;
  const votePhase = events.state?.phase;
  const settled = votePhase && !['idle', 'open'].includes(votePhase);
  const fmt = (n) => n.toLocaleString('zh-TW');
  const diagramOpen = step.kind === 'diagram' && sub >= 0;
  const framed = step.target && !diagramOpen && !flight;

  return (
    <div className="pr-root" data-step={step.id} data-flight={flight || undefined}>
      {step.kind === 'opening' && (
        <div className={`pr-full pr-opening ${videoState}`}>
          <video
            ref={video}
            src={PRESENT.openingVideo}
            playsInline
            onEnded={() => {
              window.scrollTo({ top: 0, behavior: 'instant' });
              setVideoState('fading');
              ending.current = setTimeout(() => go(1), 460);
            }}
            onError={() => setVideoState('missing')}
          />
          {['ready','missing'].includes(videoState) && (
            <button type="button" className="pr-title" onClick={forward}>
              <h1>智慧農田 IoT 監測平台</h1>
              <p>第21組</p>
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

      {step.live === 'events' && (
        <aside className="pr-event-strip" aria-live="polite">
          <h2>{step.title}</h2>
          <ol className="pr-log">
            {events.log.map(l => <li key={l.kind} className={l.kind}>{milestones[l.kind]}</li>)}
            {!events.log.length && <li className="pr-muted">等待平台事件…</li>}
          </ol>
        </aside>
      )}

      {((step.kind === 'callout' && step.live !== 'events') || step.kind === 'vote' || (step.kind === 'diagram' && sub < 0)) && (
        <aside className="pr-card" key={step.id} style={flight ? undefined : cardPosition(rect,step.id)} aria-live="polite">
          <h2>{step.title}</h2>
          {step.points && <ul>{step.points.map((p) => <li key={p}>{p}</li>)}</ul>}
          {step.live === 'cloud' && <CloudMove />}
          {step.live === 'report' && <ReportBox report={latestReport} />}
          {step.kind === 'vote' && (
            <div className="pr-vote">
              {qr ? <img src={qr} alt="投票頁 QR Code" /> : <p className="pr-muted">{PRESENT.voteUrl}</p>}
              <div className="pr-vote-info">
              <div className="pr-tug" aria-label={`下雨 ${players.rain} 人 ${totals.rain} 下，乾旱 ${players.drought} 人 ${totals.drought} 下`}>
                {/* Before anyone taps, show the sides only instead of "0 vs 0". */}
                <span className="rain">下雨{sum > 0 && ` ${fmt(totals.rain)}`}{voters > 0 && <small>{players.rain} 人</small>}</span>
                <div><i style={{ width: `${sum ? (totals.rain / sum) * 100 : 50}%` }} /></div>
                <span className="drought">{voters > 0 && <small>{players.drought} 人</small>}{sum > 0 && `${fmt(totals.drought)} `}乾旱</span>
              </div>
              {votePhase && votePhase !== 'idle' && (
                <p className="pr-voters">
                  {voters > 0
                    ? `${settled ? '共' : '已有'} ${fmt(voters)} 人${settled ? '投票' : '加入'}`
                    : settled ? '這輪沒有人投票' : '等待第一位觀眾加入'}
                </p>
              )}
              <p className="pr-muted">
                {events.state?.tie_break && '平手抽籤　'}
                {events.state?.phase === 'error' ? '情境切換失敗' : events.state?.phase === 'open' ? '投票中　剩 ' + events.left + ' 秒' : events.state?.winner
                  ? `${events.state.phase === 'applied' ? '平台已套用' : '結果'}：${events.state.winner === 'rain' ? '下大雨' : '大乾旱'}` : '掃碼選邊，開放後連點'}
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

      {flight && <FlyingPackets lastTap={events.lastTap} />}
      {step.kind === 'vote' && settled && events.state?.winner && !flight && (
        <Winner state={events.state} totals={totals} players={players} />
      )}

      {step.kind === 'diagram' && (
        <div className={`pr-full pr-layer-view${diagramOpen ? ' open' : ''}`} aria-hidden={!diagramOpen}>
          {diagramOpen && <LayerDiagram sub={sub} report={soilReport} />}
          {diagramOpen && sub >= OVERVIEW_STEPS && qr && <div className="pr-qr-ticket"><img className="pr-qr-corner" src={qr} alt="投票頁 QR Code，現在可以先掃" /><b>掃碼選邊</b></div>}
        </div>
      )}

      {step.kind === 'closing' && (
        <Closing count={sum} voters={voters} winner={events.state?.winner} title={step.title} />
      )}
      {notes && <div className="pr-notes">{notesText}</div>}
    </div>
  );
}
