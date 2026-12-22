import { useCallback, useEffect, useRef, useState } from 'react';
import { ALERT_LABEL, formatByUnit, formatTime, withUnit } from '../lib.js';
import './cloud-panel.css';

const DEVICES = [
  { id: 'soil-01', name: '土壤感測器' },
  { id: 'weather-01', name: '氣象站' },
  { id: 'rain-01', name: '雨量計' },
  { id: 'irrigation-01', name: '灌溉幫浦' },
];
const READING_LABEL = {
  soil_moisture: ['含水率', '%'], soil_temperature: ['土溫', '°C'], air_temperature: ['氣溫', '°C'],
  relative_humidity: ['濕度', '%'], rainfall_rate: ['降雨', 'mm/h'], rainfall_past_hour: ['時雨量', 'mm'],
  tank_level: ['水位', '%'], flow_rate: ['流量', 'L/min'],
};
const MODES = [
  { value: null, label: '自動', hint: '依目前情境' },
  { value: true, label: '開啟', hint: '手動供水' },
  { value: false, label: '關閉', hint: '手動停止' },
];
const LOW_WATER = 5;
const CONFIRM_SECONDS = 15;
const SHADOW_REFRESH_MS = 5000;
const RECORD_REFRESH_MS = 15000;

async function api(path, options) {
  const response = await fetch(`/api/v1/cloud/${path}`, options);
  let body = null;
  try { body = await response.json(); } catch { /* proxy error page */ }
  if (!response.ok || !body?.success) throw new Error(body?.error?.message || `雲端暫時無法回應（HTTP ${response.status}）`);
  return body.data;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function Icon({ path, size = 18 }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}
const ICON = {
  cloud: 'M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 10 4 4 0 0 1 18 18H7Z',
  pump: 'M12 3c-2.6 4-6 7.3-6 11a6 6 0 0 0 12 0c0-3.7-3.4-7-6-11Z',
  refresh: 'M20 11a8 8 0 0 0-14.6-4.5L4 8m0-4v4h4m-4 5a8 8 0 0 0 14.6 4.5L20 16m0 4v-4h-4',
  check: 'm5 12 4 4 10-10',
  warn: 'M12 9v4m0 4h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  db: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6m-16 6c0 1.7 3.6 3 8 3s8-1.3 8-3',
};

// 指令（desired）與設備回報（reported）比對後的確認狀態
function acknowledgement(shadow, pending) {
  const desired = shadow?.state?.desired?.pump_on ?? null;
  const reported = shadow?.state?.reported?.pump_on;
  if (pending) return { tone: 'wait', text: '等待 Client B 確認…' };
  if (reported === undefined) return { tone: 'idle', text: '設備尚未回報' };
  if (desired === null) return { tone: 'idle', text: '自動模式：依情境運作' };
  if (reported === desired) return { tone: 'ok', text: '設備已確認執行' };
  if (desired && !reported) return { tone: 'warn', text: `設備未啟動：水位 ${LOW_WATER}% 以下保護` };
  return { tone: 'wait', text: '尚未確認' };
}

function summary(readings) {
  if (!readings) return '—';
  return Object.entries(readings)
    .filter(([key]) => READING_LABEL[key])
    .map(([key, value]) => {
      const [label, unit] = READING_LABEL[key];
      return `${label} ${withUnit(formatByUnit(value, unit), unit)}`;
    })
    .join(' · ') || (readings.pump_on !== undefined ? `幫浦${readings.pump_on ? '運轉' : '停止'}` : '—');
}

export default function CloudPanel() {
  const [enabled, setEnabled] = useState(false);
  const [shadow, setShadow] = useState(null);
  const [device, setDevice] = useState('soil-01');
  const [tab, setTab] = useState('alerts');
  const [records, setRecords] = useState({ alerts: [], telemetry: [] });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    api('status').then((s) => alive.current && setEnabled(s.enabled)).catch(() => {});
    return () => { alive.current = false; };
  }, []);

  const loadShadow = useCallback(async () => {
    try {
      const state = await api('pump');
      if (alive.current) { setShadow(state); setError(''); }
    } catch (e) { if (alive.current) setError(e.message); }
  }, []);

  const loadRecords = useCallback(async (id) => {
    const [alerts, telemetry] = await Promise.allSettled([
      api(`alerts?device_id=${id}&limit=6`), api(`telemetry?device_id=${id}&limit=6`)]);
    if (!alive.current) return;
    setRecords({
      alerts: alerts.status === 'fulfilled' ? alerts.value.filter((r) => r.ts !== 'STATE') : [],
      telemetry: telemetry.status === 'fulfilled' ? telemetry.value : [],
    });
    setLoaded(true);
    const failed = [alerts, telemetry].find((r) => r.status === 'rejected');
    if (failed) setError(failed.reason.message);
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    loadShadow();
    const timer = setInterval(() => { if (!document.hidden) loadShadow(); }, SHADOW_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, loadShadow]);

  useEffect(() => {
    if (!enabled) return undefined;
    loadRecords(device);
    const timer = setInterval(() => { if (!document.hidden) loadRecords(device); }, RECORD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled, device, loadRecords]);

  async function command(pumpOn) {
    setBusy(true); setPending(pumpOn !== null); setError('');
    try {
      await api('pump', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pump_on: pumpOn }) });
      // 等 Client B 回報實際狀態（reported）才算完成
      for (let i = 0; i < CONFIRM_SECONDS && alive.current; i += 1) {
        const state = await api('pump');
        if (!alive.current) return;
        setShadow(state);
        if (pumpOn === null || state.state?.reported?.pump_on === pumpOn) break;
        await sleep(1000);
      }
    } catch (e) {
      if (alive.current) setError(e.message);
    } finally {
      if (alive.current) { setBusy(false); setPending(false); }
    }
  }

  if (!enabled) return null;

  const desired = shadow?.state?.desired?.pump_on ?? null;
  const reported = shadow?.state?.reported || {};
  const running = reported.pump_on === true;
  const tank = typeof reported.tank_level === 'number' ? reported.tank_level : null;
  const ack = acknowledgement(shadow, pending);
  const rows = records[tab];

  return (
    <section className="cloud" aria-labelledby="cloud-title">
      <div className="cloud-head">
        <div className="cloud-head-copy">
          <h2 id="cloud-title"><span className="cloud-badge"><Icon path={ICON.cloud} /></span>AWS 雲端</h2>
        </div>
        <span className={`pill ${error ? 'offline' : 'online'}`}><i />{error ? '雲端連線異常' : '雲端已連線'}</span>
      </div>

      <div className="cloud-grid">
        {/* 幫浦遠端控制 */}
        <article className="cloud-card" aria-labelledby="cloud-pump-title">
          <header className="cloud-card-head">
            <h3 id="cloud-pump-title">幫浦遠端控制</h3>
          </header>

          <div className="pump-status">
            <span className={`pump-icon ${running ? 'running' : ''}`}><Icon path={ICON.pump} size={26} /></span>
            <div className="pump-status-copy">
              <span className="reading-label">設備回報</span>
              <strong className={running ? 'ok' : ''}>{reported.pump_on === undefined ? '尚無回報' : running ? '運轉中' : '已停止'}</strong>
            </div>
            <div className="pump-tank">
              <span className="reading-label">水箱水位</span>
              <strong className={`num ${tank !== null && tank <= 20 ? 'warn' : ''}`}>{tank === null ? '—' : withUnit(formatByUnit(tank, '%'), '%')}</strong>
              <div className="pump-bar" aria-hidden="true">
                <div style={{ width: `${Math.max(0, Math.min(100, tank ?? 0))}%` }} className={tank !== null && tank <= 20 ? 'warn' : ''} />
                <span className="pump-bar-limit" style={{ left: `${LOW_WATER}%` }} title={`${LOW_WATER}% 以下不啟動`} />
              </div>
            </div>
          </div>

          <div className="pump-modes" role="group" aria-label="幫浦指令">
            {MODES.map(({ value, label, hint }) => (
              <button key={String(value)} type="button" aria-pressed={desired === value} disabled={busy} onClick={() => command(value)}>
                <strong>{label}</strong><small>{hint}</small>
              </button>
            ))}
          </div>

          <ol className="pump-flow" aria-label="指令流程">
            <li className="done"><span>網頁指令</span><small>desired：{desired === null ? '自動' : desired ? '開啟' : '關閉'}</small></li>
            <li className="done" aria-hidden="true"><Icon path={ICON.arrow} size={14} /></li>
            <li className="done"><span>Device Shadow</span><small>AWS IoT Core</small></li>
            <li className="done" aria-hidden="true"><Icon path={ICON.arrow} size={14} /></li>
            <li className={ack.tone}><span>Client B 回報</span><small>reported：{reported.pump_on === undefined ? '—' : running ? '運轉' : '停止'}</small></li>
          </ol>
          <p className={`pump-ack ${ack.tone}`} aria-live="polite">
            {ack.tone === 'wait' ? <span className="cloud-spinner" aria-hidden="true" /> : <Icon path={ack.tone === 'warn' ? ICON.warn : ICON.check} size={16} />}
            {ack.text}
          </p>
        </article>

        {/* 雲端紀錄 */}
        <article className="cloud-card" aria-labelledby="cloud-records-title">
          <header className="cloud-card-head">
            <h3 id="cloud-records-title">雲端紀錄</h3>
            <button type="button" className="btn-icon cloud-refresh" aria-label="重新整理雲端紀錄" onClick={() => loadRecords(device)}><Icon path={ICON.refresh} /></button>
          </header>

          <div className="cloud-devices" role="tablist" aria-label="選擇設備">
            {DEVICES.map(({ id, name }) => (
              <button key={id} type="button" role="tab" aria-selected={device === id} onClick={() => { setDevice(id); setLoaded(false); }}>
                {name}
              </button>
            ))}
          </div>
          <div className="cloud-tabs" role="tablist" aria-label="紀錄類型">
            <button type="button" role="tab" aria-selected={tab === 'alerts'} onClick={() => setTab('alerts')}>警示與恢復</button>
            <button type="button" role="tab" aria-selected={tab === 'telemetry'} onClick={() => setTab('telemetry')}>遙測摘要</button>
          </div>

          {!loaded ? <p className="cloud-empty">讀取中…</p> : rows.length === 0 ? (
            <p className="cloud-empty"><Icon path={ICON.db} size={20} />{tab === 'alerts' ? '最近 7 天沒有警示，設備狀態正常。' : '尚無雲端摘要，設備上線後約 10 秒出現。'}</p>
          ) : (
            <ul className="cloud-timeline">
              {rows.map((row) => {
                const offline = row.status === 'offline';
                const tone = tab === 'alerts' ? (row.kind === 'recovered' ? 'ok' : 'warn') : offline ? 'off' : 'info';
                const title = tab === 'alerts'
                  ? row.kind === 'recovered'
                    ? `已恢復正常${row.previous_codes?.length ? `（${row.previous_codes.map((c) => ALERT_LABEL[c] || c).join('、')}）` : ''}`
                    : (row.alert_codes || []).map((c) => ALERT_LABEL[c] || c).join('、')
                  : offline ? '設備離線事件' : row.status === 'online' && row.source === 'server' ? '設備恢復上線' : summary(row.readings);
                return (
                  <li key={`${row.ts}-${row.request_id}`} className={tone}>
                    <i />
                    <time className="num" dateTime={row.ts}>{formatTime(row.ts)}</time>
                    <span>{title}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </article>
      </div>
      {error && <p className="cloud-error" role="alert">{error}</p>}
    </section>
  );
}
