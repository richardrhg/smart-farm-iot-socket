import { useEffect, useRef, useState } from 'react';
import { fetchHistory } from '../api.js';
import { formatSampleTime, TRENDS } from '../lib.js';
import TrendChart from './TrendChart.jsx';

const METRICS = [
  ...TRENDS,
  { field: 'soil_temperature', label: '土壤溫度', unit: '°C' },
  { field: 'relative_humidity', label: '空氣濕度', unit: '%', percent: true },
  { field: 'rainfall_past_hour', label: '近一小時累積雨量', unit: 'mm', floorZero: true },
  { field: 'flow_rate', label: '灌溉流量', unit: 'L/min', floorZero: true },
];
const DAY = 86400000;

function localInput(timestamp) {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function HistoryPanel() {
  const [metric, setMetric] = useState('soil_moisture');
  const [range, setRange] = useState('3600000');
  const [start, setStart] = useState(() => localInput(Date.now() - 3600000));
  const [end, setEnd] = useState(() => localInput(Date.now()));
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(null);

  useEffect(() => () => request.current?.abort(), []);

  async function submit(event) {
    event.preventDefault();
    const until = range === 'custom' ? Date.parse(end) : Date.now();
    const since = range === 'custom' ? Date.parse(start) : until - Number(range);
    if (!Number.isFinite(since) || !Number.isFinite(until) || until <= since || until - since > 7 * DAY) {
      setError('請選擇有效的起訖時間，範圍最多 7 天。');
      return;
    }
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const response = await fetchHistory({ metric, start: new Date(since).toISOString(), end: new Date(until).toISOString() }, { signal: controller.signal });
      if (!controller.signal.aborted) setHistory(response);
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="history-panel" aria-labelledby="history-title">
      <div className="trends-head"><h2 id="history-title">歷史圖表</h2><div>保留最近 7 天</div></div>
      <form className="history-controls" onSubmit={submit}>
        <label>
          指標
          <span className="select-field">
            <select value={metric} onChange={(event) => setMetric(event.target.value)}>
              {METRICS.map(({ field, label }) => <option key={field} value={field}>{label}</option>)}
            </select>
          </span>
        </label>
        <label>
          時間範圍
          <span className="select-field">
            <select value={range} onChange={(event) => setRange(event.target.value)}>
              <option value="900000">最近 15 分鐘</option>
              <option value="3600000">最近 1 小時</option>
              <option value={DAY}>最近 24 小時</option>
              <option value={7 * DAY}>最近 7 天</option>
              <option value="custom">自訂起訖時間</option>
            </select>
          </span>
        </label>
        {range === 'custom' && <>
          <label>開始<input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} required /></label>
          <label>結束<input type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} required /></label>
        </>}
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? '查詢中…' : '查詢'}</button>
      </form>
      {error && <p className="history-error" role="alert">{error}</p>}
      {history && <>
        <p className="history-range">{formatSampleTime(history.start)} 至 {formatSampleTime(history.end)} · {history.points.reduce((sum, point) => sum + point.samples, 0).toLocaleString()} 筆上報{history.bucket_seconds > 1 && `，每 ${history.bucket_seconds} 秒取平均顯示`}</p>
        <TrendChart def={METRICS.find(({ field }) => field === history.metric)}
          points={history.points.map(({ at, value }) => ({ at: Date.parse(at), v: value }))}
          history={history} />
      </>}
    </section>
  );
}
