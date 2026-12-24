import { ALERT_LABEL, DEVICE_STATUS, SCENARIO_LABEL, formatDecimal, formatPercent, formatSampleTime, formatTime, primaryMetric } from '../lib.js';

// 依設備類型列出要顯示的讀數
function readingItems(device) {
  const r = device.readings || {};
  switch (device.device_type) {
    case 'soil':
      return [
        { label: '含水率', value: r.soil_moisture, unit: '%', bar: true, alert: 'LOW_SOIL_MOISTURE' },
        { label: '土壤溫度', value: r.soil_temperature, unit: '°C' },
      ];
    case 'weather':
      return [
        { label: '氣溫', value: r.air_temperature, unit: '°C', alert: 'HIGH_AIR_TEMPERATURE' },
        { label: '相對濕度', value: r.relative_humidity, unit: '%', bar: true },
      ];
    case 'rain': {
      const metric = primaryMetric(device);
      const rain = { label: metric.label, value: r[metric.field], unit: metric.unit };
      if (metric.field === 'rainfall_past_hour') return [rain];
      return [
        rain,
        { label: '降雨狀態', text: typeof r.rainfall_rate === 'number' ? (r.rainfall_rate > 0 ? '下雨中' : '未降雨') : '—' },
      ];
    }
    case 'irrigation':
      return [
        { label: '水箱水位', value: r.tank_level, unit: '%', bar: true, alert: 'LOW_TANK_LEVEL' },
        { label: '幫浦', text: typeof r.pump_on === 'boolean' ? (r.pump_on ? '運轉中' : '已停止') : '—', ok: r.pump_on === true },
        { label: '流量', value: r.flow_rate, unit: 'L/min' },
      ];
    default:
      return [];
  }
}

function SourceNote({ source }) {
  if (!source) return null;
  const official = source.kind === 'cwa';
  const title = official ? '中央氣象署' : '模擬資料';
  const detail = official
    ? [source.county, source.town, source.station_name].filter(Boolean).join(' ')
    : source.basis === 'government_weather' ? '參考氣象署觀測' : SCENARIO_LABEL[source.scenario];
  const time = official ? source.observed_at : source.sampled_at;
  return (
    <div className="device-note">
      {[title, detail, time && `${official ? '觀測' : '取樣'} ${formatSampleTime(time)}`].filter(Boolean).join(' · ')}
      {source.stale && <span className="device-source-stale">來源資料過期</span>}
    </div>
  );
}

function Reading({ item, offline, alertCodes }) {
  const warn = !offline && item.alert && alertCodes.includes(item.alert);
  const cls = `reading${warn ? ' warn' : ''}${offline ? ' muted' : ''}`;
  if (item.text !== undefined) {
    return (
      <div className={cls}>
        <div className="reading-label">{item.label}</div>
        <div className={`reading-text${item.ok && !offline ? ' ok' : ''}`}>
          <span key={item.text} className="tick">{item.text}</span>
        </div>
      </div>
    );
  }
  const text = item.unit === '%' ? formatPercent(item.value) : formatDecimal(item.value);
  const width = typeof item.value === 'number' ? Math.min(100, Math.max(0, item.value)) : 0;
  return (
    <div className={cls}>
      <div className="reading-label">{item.label}</div>
      <div className="reading-value num">
        <span key={text} className="tick">{text}</span>
        <small> {item.unit}</small>
      </div>
      {item.bar && (
        <div aria-hidden="true" className="bar"><div style={{ width: `${width}%` }} /></div>
      )}
      {warn && <div className="tag-warn">{ALERT_LABEL[item.alert]}</div>}
    </div>
  );
}

export default function DeviceCard({ device }) {
  const status = DEVICE_STATUS[device.status] || DEVICE_STATUS.never_reported;
  const offline = device.status === 'offline';
  const never = device.status === 'never_reported' || !device.readings;
  const alertCodes = device.alert_codes || [];
  return (
    <article className="device" id={`device-${device.device_id}`} tabIndex={-1}>
      <div className="device-head">
        <div className="device-title">
          <h2>{device.device_name}</h2>
          <div className="device-meta">
            {device.device_id} · 最後接收 <span className="num">{formatTime(device.received_at)}</span>
          </div>
        </div>
        <div className={`pill ${status.cls}`}><i aria-hidden="true" />{status.label}</div>
      </div>
      {never ? (
        <div className="device-empty">
          <strong>尚未上報</strong>
          <span>Server 還沒有收到這台設備的資料。</span>
        </div>
      ) : (
        <div className="readings">
          {readingItems(device).map((item) => (
            <Reading key={item.label} item={item} offline={offline} alertCodes={alertCodes} />
          ))}
        </div>
      )}
      {!never && <SourceNote source={device.source} />}
      {offline && !never && <div className="device-note">設備離線，顯示的是最後一次上報的讀數。</div>}
    </article>
  );
}
