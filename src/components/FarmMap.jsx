import farmImage from '../assets/farm-overview.jpg';
import { ALERT_LABEL, DEVICE_STATUS, primaryMetric, formatByUnit, withUnit } from '../lib.js';

const POSITIONS = {
  'soil-01': [25, 29],
  'weather-01': [75, 26],
  'rain-01': [27, 76],
  'irrigation-01': [71, 79],
};

function FarmMarker({ device, stale }) {
  const [x, y] = POSITIONS[device.device_id];
  const status = DEVICE_STATUS[device.status] || DEVICE_STATUS.never_reported;
  const metric = primaryMetric(device);
  const value = device.readings?.[metric?.field];
  const alert = ALERT_LABEL[device.alert_codes?.[0]];
  const online = device.status === 'online';
  let detail = status.label;
  let tone = online ? 'online' : 'inactive';

  if (online && Number.isFinite(value)) {
    detail = withUnit(formatByUnit(value, metric.unit), metric.unit);
  }
  if (online && alert) {
    detail = alert;
    tone = 'warning';
  }
  if (device.source?.stale && online) {
    detail = '來源資料過期';
    tone = 'warning';
  }
  if (stale) {
    detail = `上次 ${detail}`;
    tone = 'inactive';
  }

  return (
    <a
      className={`farm-marker ${tone}`}
      href={`#device-${device.device_id}`}
      style={{ left: `${x}%`, top: `${y}%` }}
    >
      <span className="farm-marker-dot" aria-hidden="true" />
      <span className="farm-marker-text">
        <strong>{device.device_name}</strong>
        <span className="num">{detail}</span>
      </span>
    </a>
  );
}

export default function FarmMap({ data, stale }) {
  const { online_devices: online, total_devices: total, alert_count: alerts } = data.summary;
  const devices = data.devices.filter(({ device_id }) => Object.hasOwn(POSITIONS, device_id));

  return (
    <section className="field-overview" aria-labelledby="field-overview-title">
      <div className="field-overview-copy">
        <h2 id="field-overview-title">農田模擬圖</h2>
        <div className="field-overview-status">
          <div className="field-overview-count">
            <strong className="num">{online}<small> / {total}</small></strong>
            <span>{stale ? '上次在線' : '設備在線'}</span>
          </div>
          <p className={`field-overview-alert${alerts ? ' warning' : ''}`}>
            {stale ? '顯示上次資料' : alerts ? `${alerts} 項警示` : '無警示'}
          </p>
        </div>
        <p className="field-overview-note">設備位置為示意。點選標記查看詳情。</p>
      </div>
      <div className="farm-map">
        <img src={farmImage} alt="農田俯視圖，左側是作物與排水溝，右側是草地和灌溉水箱" width="1672" height="941" />
        {devices.map((device) => <FarmMarker key={device.device_id} device={device} stale={stale} />)}
      </div>
    </section>
  );
}
