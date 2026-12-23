import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchReportBatch, fetchReportWindow } from '../api.js';
import { usePolling } from '../hooks/usePolling.js';
import { useTheme } from '../hooks/useTheme.js';
import { formatSampleTime, formatTime, primaryMetric, withUnit } from '../lib.js';
import { ThemeButton } from './Header.jsx';
import { ScenarioStatus } from './ScenarioPanel.jsx';
import './socket-flow.css';

const DEVICES = {
  'soil-01': { client: 'A', type: 'soil', name: '土壤探針' },
  'weather-01': { client: 'A', type: 'weather', name: '氣象站' },
  'rain-01': { client: 'B', type: 'rain', name: '雨量計' },
  'irrigation-01': { client: 'B', type: 'irrigation', name: '灌溉設備' },
};

function reportKey(report) {
  return `${report.device_id}:${report.request_id}:${report.received_at}`;
}

function observedReport(reports, deviceId) {
  const report = reports.find((entry) => entry.device_id === deviceId);
  if (report?.source?.kind !== 'cwa' || report.source.stale) return undefined;
  if (Date.now() - Date.parse(report.source.observed_at) > 1800000) return undefined;
  return report;
}

function observationKey(report) {
  return report && `${report.source.station_id}:${report.source.observed_at}`;
}

function readingLabel(report) {
  const device = DEVICES[report.device_id];
  const metric = primaryMetric({ ...report, device_type: device?.type });
  const value = report.readings?.[metric?.field];
  return Number.isFinite(value) ? withUnit(String(value), metric.unit) : '—';
}

function FlowNode({ area, label, title, children }) {
  return (
    <div className={`flow-node ${area}`}>
      <span className="flow-node-label">{label}</span>
      <h3>{title}</h3>
      {children}
    </div>
  );
}

function FlowEdge({ area = '', label, reports = [], at, active = false, delay = 0, reverse = false }) {
  return (
    <div className={`flow-edge ${area}${active ? ' flow-edge-live' : ''}${reverse ? ' flow-edge-return' : ''}`}>
      <span>{label}</span>
      <div className="flow-track" aria-hidden="true">
        {reports.map((report, index) => (
          <i key={reportKey(report)} className="flow-pulse" style={{ animationDelay: `${delay + index * 50}ms` }} />
        ))}
      </div>
      {at && <time className="num" dateTime={at}>{formatTime(at)}</time>}
    </div>
  );
}

function ClientLink({ client, reports, activity, live }) {
  const fromClient = (report) => DEVICES[report.device_id]?.client === client;
  const receivedAt = reports.find(fromClient)?.received_at;
  const repliedAt = reports.find((report) => fromClient(report) && report.reply_sent_at)?.reply_sent_at;
  const recent = (at) => live && at && Date.now() - Date.parse(at) < 3500;

  return (
    <div className={`flow-tcp-${client.toLowerCase()} flow-tcp-link`}>
      <FlowEdge area="flow-upload" label="上報 · TCP :5050" reports={activity.reports.filter(fromClient)} at={receivedAt} active={recent(receivedAt)} />
      <FlowEdge reverse label="Server 回覆" reports={activity.replies.filter(fromClient)} at={repliedAt} active={recent(repliedAt)} delay={440} />
    </div>
  );
}

function Diagram({ weather, rain, activity, reports, live, simulatedWeather, historyEnabled }) {
  const station = weather?.source || rain?.source;

  return (
    <section className="flow-panel flow-topology" aria-labelledby="flow-topology-title">
      <div className="flow-panel-heading">
        <h2 id="flow-topology-title">連線拓撲</h2>
        <span>本機 Docker Compose · 同一台主機</span>
      </div>
      <div className="flow-diagram">
        <FlowNode area="flow-cwa" label="觀測來源" title="中央氣象署">
          <p>每 10 分鐘查詢</p>
          <p>{station ? [station.county, station.town, station.station_name].filter(Boolean).join(' ') : simulatedWeather ? '此情境使用模擬氣象' : '目前無有效氣象署觀測'}</p>
          {weather?.source.observed_at && <p>氣象 {formatSampleTime(weather.source.observed_at)}</p>}
          {rain?.source.observed_at && <p>雨量 {formatSampleTime(rain.source.observed_at)}</p>}
        </FlowNode>
        <FlowEdge area="flow-source-a" label="HTTPS" reports={activity.weather ? [activity.weather] : []} />
        <FlowEdge area="flow-source-b" label="HTTPS" reports={activity.rain ? [activity.rain] : []} />
        <FlowNode area="flow-client-a" label="Docker · client_a" title="Client A"><p>土壤探針、氣象站 · 每秒上報</p></FlowNode>
        <FlowNode area="flow-client-b" label="Docker · client_b" title="Client B"><p>雨量計、灌溉設備 · 每秒上報</p></FlowNode>
        <ClientLink client="A" reports={reports} activity={activity} live={live} />
        <ClientLink client="B" reports={reports} activity={activity} live={live} />
        <FlowNode area="flow-server" label="Docker · server" title="Socket Server">
          <p>UTF-8 · 每行一筆 JSON</p>
          <p>驗證與保存 <code>REPORT_DATA</code></p>
          <p>Web API :8000</p>
        </FlowNode>
        <FlowEdge area="flow-http" label="HTTP JSON" reports={activity.reports} at={reports[0]?.received_at} active={live} delay={120} />
        <FlowNode area="flow-frontend" label="瀏覽器 · :8080" title="前端儀表板">
          <p><code>GET /api/v1/reports</code></p>
          <p>每秒讀取上報紀錄</p>
          {historyEnabled && <p>按時間查詢歷史</p>}
        </FlowNode>
      </div>
      {historyEnabled && <div className="flow-storage" aria-label="資料保存與查詢">
        <FlowNode area="" label="TCP :5050" title="Socket Server"><p>驗證每筆上報</p></FlowNode>
        <FlowEdge label="寫入有效上報" reports={activity.reports} at={reports[0]?.received_at} active={live} />
        <FlowNode area="" label="持久化儲存" title="PostgreSQL"><p>保留 7 天 · 每 15 分鐘清理</p></FlowNode>
        <FlowEdge label="查詢最新／歷史" reverse />
        <FlowNode area="" label="HTTP :8000" title="Web API"><p>從資料庫讀取與回傳</p></FlowNode>
      </div>}
      <p className="flow-note">藍線顯示上報，紫線顯示 Server 寫出的 TCP 回覆。氣象署連線會在收到新觀測時亮起。</p>
    </section>
  );
}

const EMPTY_ACTIVITY = { reports: [], replies: [], weather: null, rain: null };
const REPORT_WINDOWS = [
  [10, '最近 10 秒'], [60, '最近 1 分鐘'], [300, '最近 5 分鐘'],
  [3600, '最近 1 小時'], [86400, '最近 24 小時'], [604800, '最近 7 天'],
];
const reportDate = new Intl.DateTimeFormat('zh-TW', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function localDateInput(at) {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
}

function ReportViewer({ reports, error, historyEnabled }) {
  const [range, setRange] = useState('live');
  const [start, setStart] = useState(() => localDateInput(Date.now() - 60000));
  const [end, setEnd] = useState(() => localDateInput(Date.now()));
  const [page, setPage] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  const visible = page ? page.reports : reports.slice(0, 12);
  const inspected = selected || visible[0];

  async function load(windowStart, windowEnd, trail = [null]) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setMessage('');
    try {
      const data = await fetchReportWindow({ start: windowStart, end: windowEnd, cursor: trail.at(-1) }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setPage({ ...data, start: windowStart, end: windowEnd, trail });
      setSelected(null);
    } catch (err) {
      if (!controller.signal.aborted) setMessage(err.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function selectRange(value) {
    setRange(value);
    request.current?.abort();
    setBusy(false);
    setMessage('');
    if (value === 'live') {
      setPage(null);
      setSelected(null);
    } else if (value !== 'custom') {
      const now = Date.now();
      void load(new Date(now - Number(value) * 1000).toISOString(), new Date(now).toISOString());
    }
  }

  function customRange(event) {
    event.preventDefault();
    if (range !== 'custom') return;
    const from = Date.parse(start);
    const to = Date.parse(end);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to - from < 10000 || to - from > 604800000) {
      setMessage('請選擇 10 秒到 7 天的有效起訖時間。');
      return;
    }
    void load(new Date(from).toISOString(), new Date(to).toISOString());
  }

  return (
    <div className="flow-reports">
      <section className="flow-panel flow-report-panel" aria-labelledby="flow-reports-title" aria-busy={busy}>
        <div className="flow-panel-heading flow-report-heading">
          <h2 id="flow-reports-title">{page ? '區間上報' : '最新上報'}</h2>
          {historyEnabled && (
            <label className="flow-select flow-report-range">
              <span>時間範圍</span>
              <span className="select-field">
                <select value={range} onChange={(event) => selectRange(event.target.value)}>
                  <option value="live">即時</option>
                  {REPORT_WINDOWS.map(([seconds, label]) => <option key={seconds} value={seconds}>{label}</option>)}
                  <option value="custom">自訂起訖時間</option>
                </select>
              </span>
            </label>
          )}
        </div>
        {historyEnabled && range === 'custom' && (
          <form className="flow-report-dates" onSubmit={customRange}>
            <label>開始時間<input type="datetime-local" step="1" required value={start} onChange={(event) => setStart(event.target.value)} /></label>
            <label>結束時間<input type="datetime-local" step="1" required value={end} onChange={(event) => setEnd(event.target.value)} /></label>
            <button type="submit" className="flow-report-submit" disabled={busy}>查詢</button>
          </form>
        )}
        {busy && <p className="flow-report-info" role="status">查詢中…</p>}
        {message && <p className="flow-report-info" role="alert">{message}</p>}
        {page && <p className="flow-report-info num">{reportDate.format(Date.parse(page.start))} 至 {reportDate.format(Date.parse(page.end))}</p>}
        {!page && reports[0] && <p className="flow-report-info num">最後接收 {formatTime(reports[0].received_at)}</p>}
        <ul className="flow-report-list">
          {visible.map((report) => {
            const device = DEVICES[report.device_id];
            return (
              <li key={reportKey(report)}>
                <button type="button" className="flow-report" aria-pressed={reportKey(report) === reportKey(inspected)} onClick={() => setSelected(report)}>
                  <span className="flow-report-client">{device ? `Client ${device.client}` : '設備'}</span>
                  <span className="flow-report-device">
                    <strong>{device?.name || report.device_id}</strong>
                    <code>{report.request_id.slice(0, 8)}</code>
                  </span>
                  <span className="num flow-report-value">{readingLabel(report)}</span>
                  <time className="num" dateTime={report.received_at}>{page ? reportDate.format(Date.parse(report.received_at)) : formatTime(report.received_at)}</time>
                </button>
              </li>
            );
          })}
        </ul>
        {!visible.length && !busy && <p className="flow-note">{page ? '這段時間沒有上報。' : error ? '無法讀取上報紀錄。' : '等待伺服器接受第一筆上報。'}</p>}
        {page && (page.next_cursor || page.trail.length > 1) && (
          <nav className="flow-report-pagination" aria-label="上報紀錄分頁">
            <button type="button" className="flow-nav" disabled={busy || page.trail.length === 1} onClick={() => load(page.start, page.end, page.trail.slice(0, -1))}>上一頁</button>
            <span>第 {page.trail.length} 頁</span>
            <button type="button" className="flow-nav" disabled={busy || !page.next_cursor} onClick={() => load(page.start, page.end, [...page.trail, page.next_cursor])}>下一頁</button>
          </nav>
        )}
      </section>

      <section className="flow-panel flow-detail" aria-labelledby="flow-detail-title">
        <div className="flow-panel-heading">
          <h2 id="flow-detail-title">伺服器接收紀錄</h2>
          {selected && <button className="flow-nav" type="button" onClick={() => setSelected(null)}>{page ? '回到第一筆' : '跟隨最新'}</button>}
        </div>
        {inspected && (
          <>
            <div className="flow-record-id">
              <span>request_id</span>
              <code>{inspected.request_id}</code>
            </div>
            <pre aria-label="Web API 回傳的上報 JSON" tabIndex={0}>{JSON.stringify(inspected, null, 2)}</pre>
            <p className="flow-note">用同一個 request_id 在 Client 日誌查找 SEND 和 RECV，即可對照這筆讀數和伺服器回覆。</p>
          </>
        )}
      </section>
    </div>
  );
}

export default function SocketFlow() {
  const [theme, changeTheme] = useTheme();
  const [motion, setMotion] = useState('on');
  const previous = useRef(null);
  const [activity, setActivity] = useState(EMPTY_ACTIVITY);

  useEffect(() => {
    document.title = 'Socket 即時資料流｜智慧農田';
  }, []);

  const onSuccess = useCallback((batch) => {
    const prior = previous.current;
    previous.current = batch;
    if (!prior || prior.mock || batch.mock) {
      setActivity(EMPTY_ACTIVITY);
      return;
    }

    const seen = new Set(prior.reports.map(reportKey));
    const recent = batch.reports.filter((report) => !seen.has(reportKey(report))).slice(0, 8);
    const replied = new Set(prior.reports.filter((report) => report.reply_sent_at).map(reportKey));
    const replies = batch.reports.filter((report) => report.reply_sent_at && !replied.has(reportKey(report))).slice(0, 8);
    if (recent.length === 0 && replies.length === 0) return;
    const observation = (deviceId) => {
      const now = observedReport(recent, deviceId);
      const before = observedReport(prior.reports, deviceId);
      return observationKey(now) !== observationKey(before) ? now : null;
    };
    const weather = observation('weather-01');
    const rain = observation('rain-01');
    setActivity({ reports: recent.reverse(), replies: replies.reverse(), weather, rain });
  }, []);

  const { data, error } = usePolling(fetchReportBatch, { defaultSeconds: 1, onSuccess });
  const reports = data?.reports || [];
  const latest = reports[0];
  const simulatedWeather = Boolean(data?.scenario && data.scenario.profile !== 'normal');
  const weather = simulatedWeather ? undefined : observedReport(reports, 'weather-01');
  const rain = simulatedWeather ? undefined : observedReport(reports, 'rain-01');
  const live = latest && Date.now() - Date.parse(latest.received_at) < 3500;
  const status = error ? 'API 連線中斷' : data?.mock ? 'Mock API' : live ? '持續接收' : data ? '等待新上報' : '連線中';

  return (
    <main className="farm flow-page" data-flow-motion={motion}>
      <div className="farm-inner">
        <header className="flow-header">
          <div>
            <a className="flow-nav" href="/">← 監測儀表板</a>
            <h1>Socket 即時資料流</h1>
            <p>追蹤同一筆上報從 Docker Client 到 TCP Server，再由 Web API 送到瀏覽器。</p>
            <ScenarioStatus scenario={data?.scenario} unavailable={Boolean(error)} />
          </div>
          <div className="flow-controls">
            <ThemeButton theme={theme} onThemeChange={changeTheme} />
            <label className="flow-select">
              封包動畫
              <span className="select-field">
                <select aria-label="封包動畫" value={motion} onChange={(event) => setMotion(event.target.value)}>
                  <option value="on">播放</option>
                  <option value="auto">跟隨系統</option>
                  <option value="off">關閉</option>
                </select>
              </span>
            </label>
            <div className={`flow-status${live && !error && !data?.mock ? ' live' : ''}`}>
              <i aria-hidden="true" />{status}
            </div>
          </div>
        </header>

        <Diagram weather={weather} rain={rain} activity={error ? EMPTY_ACTIVITY : activity} reports={reports} live={live && !error && !data?.mock} simulatedWeather={simulatedWeather} historyEnabled={data?.history_enabled} />

        <ReportViewer reports={reports} error={error} historyEnabled={data?.history_enabled} />
      </div>
    </main>
  );
}
