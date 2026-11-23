import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchReportBatch } from '../api.js';
import { usePolling } from '../hooks/usePolling.js';
import { useTheme } from '../hooks/useTheme.js';
import { formatSampleTime, formatTime, primaryMetric, withUnit } from '../lib.js';
import { ThemeButton } from './Header.jsx';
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
  return reports.find((report) => report.device_id === deviceId && report.source?.kind === 'cwa' && !report.source.stale);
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

function Diagram({ weather, rain, activity, reports, live }) {
  const station = weather?.source || rain?.source;

  return (
    <section className="flow-panel flow-topology" aria-labelledby="flow-topology-title">
      <div className="flow-panel-heading">
        <h2 id="flow-topology-title">連線拓撲</h2>
        <span>本機 Docker Compose · 同一台主機</span>
      </div>
      <div className="flow-diagram">
        <FlowNode area="flow-cwa" label="觀測來源" title="中央氣象署">
          <p>{station ? [station.county, station.town, station.station_name].filter(Boolean).join(' ') : '目前無氣象署觀測'}</p>
          {weather?.source.observed_at && <p>氣象 {formatSampleTime(weather.source.observed_at)}</p>}
          {rain?.source.observed_at && <p>雨量 {formatSampleTime(rain.source.observed_at)}</p>}
        </FlowNode>
        <FlowEdge area="flow-source-a" label="HTTPS" reports={activity.weather ? [activity.weather] : []} />
        <FlowEdge area="flow-source-b" label="HTTPS" reports={activity.rain ? [activity.rain] : []} />
        <FlowNode area="flow-client-a" label="Docker · client_a" title="Client A"><p>土壤探針、氣象站</p></FlowNode>
        <FlowNode area="flow-client-b" label="Docker · client_b" title="Client B"><p>雨量計、灌溉設備</p></FlowNode>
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
        </FlowNode>
      </div>
      <p className="flow-note">藍線顯示上報，紫線顯示 Server 寫出的 TCP 回覆。氣象署連線會在收到新觀測時亮起。</p>
    </section>
  );
}

const EMPTY_ACTIVITY = { reports: [], replies: [], weather: null, rain: null };

export default function SocketFlow() {
  const [theme, changeTheme] = useTheme();
  const [motion, setMotion] = useState('on');
  const previous = useRef(null);
  const [activity, setActivity] = useState(EMPTY_ACTIVITY);
  const [selected, setSelected] = useState(null);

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
  const inspected = selected || latest;
  const weather = observedReport(reports, 'weather-01');
  const rain = observedReport(reports, 'rain-01');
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
          </div>
          <div className="flow-controls">
            <ThemeButton theme={theme} onThemeChange={changeTheme} />
            <label>
              封包動畫
              <select aria-label="封包動畫" value={motion} onChange={(event) => setMotion(event.target.value)}>
                <option value="on">播放</option>
                <option value="auto">跟隨系統</option>
                <option value="off">關閉</option>
              </select>
            </label>
            <div className={`flow-status${live && !error && !data?.mock ? ' live' : ''}`}>
              <i aria-hidden="true" />{status}
            </div>
          </div>
        </header>

        <Diagram weather={weather} rain={rain} activity={error ? EMPTY_ACTIVITY : activity} reports={reports} live={live && !error && !data?.mock} />

        <div className="flow-reports">
          <section className="flow-panel" aria-labelledby="flow-reports-title">
            <div className="flow-panel-heading">
              <h2 id="flow-reports-title">最新上報</h2>
              <span className="num">{latest ? `最後接收 ${formatTime(latest.received_at)}` : ''}</span>
            </div>
            <ul className="flow-report-list">
              {reports.slice(0, 12).map((report) => {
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
                      <time className="num" dateTime={report.received_at}>{formatTime(report.received_at)}</time>
                    </button>
                  </li>
                );
              })}
            </ul>
            {!latest && <p className="flow-note">{error ? '無法讀取上報紀錄。' : '等待伺服器接受第一筆上報。'}</p>}
          </section>

          <section className="flow-panel flow-detail" aria-labelledby="flow-detail-title">
            <div className="flow-panel-heading">
              <h2 id="flow-detail-title">伺服器接收紀錄</h2>
              {selected && <button className="flow-nav" type="button" onClick={() => setSelected(null)}>跟隨最新</button>}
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
      </div>
    </main>
  );
}
