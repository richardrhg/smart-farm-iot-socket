import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchDashboard, fetchRecentReports } from './api.js';
import { usePolling } from './hooks/usePolling.js';
import { useTheme } from './hooks/useTheme.js';
import { ALERT_READING, TRENDS, TREND_MAX_POINTS, formatTime, primaryMetric } from './lib.js';
import Header from './components/Header.jsx';
import FarmMap from './components/FarmMap.jsx';
import AlertList from './components/AlertList.jsx';
import DeviceCard from './components/DeviceCard.jsx';
import TrendChart from './components/TrendChart.jsx';
import StatePanel from './components/StatePanel.jsx';
import ScenarioPanel from './components/ScenarioPanel.jsx';
import CloudPanel from './components/CloudPanel.jsx';
import HistoryPanel from './components/HistoryPanel.jsx';

const REFRESH_SECONDS = 1;

function trendSeriesKey(device, metric) {
  const source = device?.source;
  if (device?.device_id === 'soil-01' || device?.device_id === 'irrigation-01') {
    return JSON.stringify([device.device_id, metric.field, source?.kind]);
  }
  return JSON.stringify([device?.device_id, metric.field, source?.kind, source?.basis, source?.station_id]);
}

function recentPoints(reports, device, metric) {
  if (!device || !reports) return [];
  const key = trendSeriesKey(device, metric);
  const points = [];
  const timestamps = new Set();
  for (const report of reports) {
    if (report.device_id !== device.device_id || trendSeriesKey(report, metric) !== key) continue;
    const at = Date.parse(report.received_at);
    const v = report.readings?.[metric.field];
    if (!Number.isFinite(at) || !Number.isFinite(v) || timestamps.has(at)) continue;
    timestamps.add(at);
    points.push({ at, v, scenario: report.source?.scenario, revision: report.source?.scenario_revision });
    if (points.length === TREND_MAX_POINTS) break;
  }
  return points.sort((a, b) => a.at - b.at);
}

export default function App() {
  const [theme, changeTheme] = useTheme();
  const [manualSpin, setManualSpin] = useState(false);
  const spinTimer = useRef(null);

  const { data, error, intervalSeconds, refresh } = usePolling(fetchDashboard, {
    defaultSeconds: REFRESH_SECONDS,
  });
  const { data: reports, error: reportsError, refresh: refreshReports } = usePolling(fetchRecentReports, {
    defaultSeconds: REFRESH_SECONDS,
  });

  const onRefresh = useCallback(() => {
    setManualSpin(true);
    clearTimeout(spinTimer.current);
    spinTimer.current = setTimeout(() => setManualSpin(false), 700);
    refresh();
    refreshReports();
  }, [refresh, refreshReports]);

  useEffect(() => () => clearTimeout(spinTimer.current), []);

  let view = 'ready';
  if (!data) view = error ? 'error' : 'loading';
  else if (data.latest_report_at === null || data.latest_report_at === undefined) view = 'empty';

  const alerts = data?.alerts || [];

  return (
    <div className="farm">
      <div className="farm-inner">
        <Header
          data={data}
          intervalSeconds={intervalSeconds}
          spinning={manualSpin}
          onRefresh={onRefresh}
          theme={theme}
          onThemeChange={changeTheme}
        />

        {data && error && (
          <div role="alert" className="conn-banner">
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M12 7.5v5.5" />
              <path d="M12 16.3v.3" />
            </svg>
            <span>
              連線失敗，目前顯示的是 {formatTime(data.server_time)} 的資料。系統每 {intervalSeconds} 秒會自動重試。
            </span>
          </div>
        )}

        {view === 'loading' && <StatePanel kind="loading" />}
        {view === 'error' && (
          <StatePanel kind="error" intervalSeconds={intervalSeconds} detail={error?.message} onRetry={onRefresh} />
        )}
        {data && (
          <>
            <FarmMap data={data} stale={Boolean(error)} />
            <ScenarioPanel scenario={data.scenario} unavailable={Boolean(error)} onChange={onRefresh} />
            {view === 'empty' && <StatePanel kind="empty" />}
            <AlertList alerts={alerts} devices={data.devices} />
            <section aria-label="設備" className="grid-2">
              {data.devices.map((device) => (
                <DeviceCard key={device.device_id} device={device} />
              ))}
            </section>
          </>
        )}

        {view === 'ready' && (
          <section aria-label="即時趨勢" className="trends">
            <div className="trends-head">
              <h2>即時趨勢</h2>
              <div>
                {reportsError ? '上報紀錄暫時無法更新' : `依 Server 收件時間 · 最近 ${TREND_MAX_POINTS} 筆`}
              </div>
            </div>
            <div className="grid-2">
              {TRENDS.map((fallback) => {
                const device = data.devices.find((x) => x.device_type === fallback.type);
                const def = primaryMetric(device, fallback);
                const alert = def.code && device
                  ? alerts.find((a) => a.code === def.code && a.device_id === device.device_id)
                  : undefined;
                const threshold = def.code
                  ? (typeof alert?.threshold === 'number' ? alert.threshold : ALERT_READING[def.code].threshold)
                  : undefined;
                return (
                  <TrendChart
                    key={def.type}
                    def={def}
                    device={device}
                    points={recentPoints(reports, device, def)}
                    threshold={threshold}
                    alerting={Boolean(alert)}
                  />
                );
              })}
            </div>
          </section>
        )}
        {data?.history_enabled && <HistoryPanel />}
        <CloudPanel />
      </div>
    </div>
  );
}
