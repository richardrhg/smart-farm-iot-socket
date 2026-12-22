import { useEffect, useRef, useState } from 'react';

const DEVICES = ['soil-01', 'weather-01', 'rain-01', 'irrigation-01'];
const CONFIRM_SECONDS = 15;

async function api(path, options) {
  const response = await fetch(`/api/v1/cloud/${path}`, options);
  let body = null;
  try { body = await response.json(); } catch { /* non-JSON error page from a proxy */ }
  if (!response.ok || !body?.success) throw new Error(body?.error?.message || `雲端查詢失敗（HTTP ${response.status}）`);
  return body.data;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const label = value => (value === true ? '啟動' : value === false ? '停止' : '自動（依情境）');

// desired = what was asked, reported = what the simulated pump actually does.
function acknowledgement(shadow, pending) {
  const desired = shadow?.state?.desired?.pump_on ?? null;
  const reported = shadow?.state?.reported?.pump_on;
  if (pending) return '等待設備確認…';
  if (desired === null) return '未設定手動指令';
  if (reported === desired) return '設備已確認';
  if (desired === true && reported === false) return '設備未啟動（水位不足或尚未回報）';
  return '尚未確認';
}

export default function CloudPanel() {
  const [device, setDevice] = useState('irrigation-01');
  const [enabled, setEnabled] = useState(false);
  const [shadow, setShadow] = useState(null);
  const [telemetry, setTelemetry] = useState([]);
  const [records, setRecords] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    api('status').then(s => setEnabled(s.enabled)).catch(() => {});
    return () => { alive.current = false; };
  }, []);

  async function refresh(id = device) {
    setBusy(true); setError('');
    const [state, alerts, readings] = await Promise.allSettled([
      api('pump'), api(`alerts?device_id=${id}`), api(`telemetry?device_id=${id}`)]);
    if (!alive.current) return;
    if (state.status === 'fulfilled') setShadow(state.value);
    if (alerts.status === 'fulfilled') setRecords(alerts.value.filter(r => r.ts !== 'STATE'));
    if (readings.status === 'fulfilled') setTelemetry(readings.value);
    const failed = [state, alerts, readings].find(r => r.status === 'rejected');
    if (failed) setError(failed.reason.message);
    setBusy(false);
  }

  async function command(pump_on) {
    setBusy(true); setPending(pump_on !== null); setError('');
    try {
      await api('pump', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pump_on }) });
      // Poll the Shadow until the device reports the requested state (or time runs out).
      for (let i = 0; i < CONFIRM_SECONDS && alive.current; i += 1) {
        const state = await api('pump');
        if (!alive.current) return;
        setShadow(state);
        if (pump_on === null || state.state?.reported?.pump_on === pump_on) break;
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
  const reported = shadow?.state?.reported;
  return <section className="history-panel">
    <h2>AWS 雲端與幫浦控制</h2>
    <p>指令經 Device Shadow 傳給 Client B；以設備回報為準。水位 5% 以下時幫浦不會啟動。</p>
    <label>雲端設備 <select value={device} onChange={e => { setDevice(e.target.value); setRecords([]); setTelemetry([]); refresh(e.target.value); }}>
      {DEVICES.map(id => <option key={id}>{id}</option>)}</select></label>{' '}
    <button disabled={busy} onClick={() => refresh()}>更新雲端狀態</button>{' '}
    <button disabled={busy} onClick={() => command(true)}>啟動幫浦</button>{' '}
    <button disabled={busy} onClick={() => command(false)}>停止幫浦</button>{' '}
    <button disabled={busy} onClick={() => command(null)}>恢復自動</button>
    {error && <p role="alert">{error}</p>}
    {shadow && <p aria-live="polite">指令：{label(desired)} ／ 設備回報：{reported ? `${reported.pump_on ? '運轉中' : '停止'}，水位 ${reported.tank_level ?? '—'}%` : '尚無回報'} ／ {acknowledgement(shadow, pending)}</p>}
    <h3>雲端遙測摘要（近 7 天）</h3>
    <ul>{telemetry.map(r => <li key={`${r.ts}-${r.request_id}`}>{r.ts}：{r.status === 'offline' ? '離線事件' : JSON.stringify(r.readings)}（{r.request_id}）</li>)}</ul>
    <h3>警示紀錄</h3>
    <ul>{records.map(r => <li key={r.ts}>{r.ts}：{r.kind === 'recovered' ? `已恢復（${r.previous_codes?.join('、')}）` : r.alert_codes?.join('、')}</li>)}</ul>
  </section>;
}
