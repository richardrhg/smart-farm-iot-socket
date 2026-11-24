import farmImage from '../assets/farm-overview.jpg';
import { ALERT_LABEL, DEVICE_STATUS, primaryMetric, formatByUnit, withUnit } from '../lib.js';
import { ScenarioStatus } from './ScenarioPanel.jsx';
import './farm-scene.css';

const POSITIONS = {
  'soil-01': [25, 29],
  'weather-01': [75, 26],
  'rain-01': [27, 76],
  'irrigation-01': [71, 79],
};

const RAIN_STREAKS = Array.from({ length: 36 }, (_, index) => (index * 37) % 101);
const CLIENT_B_DEVICES = ['rain-01', 'irrigation-01'];

function FarmEffect({ profile, pumping }) {
  if (profile === 'rain') {
    return (
      <div className="farm-effect farm-rain" aria-hidden="true">
        {RAIN_STREAKS.map((left, index) => (
          <i key={left} style={{ left: `${left}%`, animationDelay: `${-(index * .29 % 1)}s`, animationDuration: `${.72 + index % 6 * .09}s` }} />
        ))}
      </div>
    );
  }
  if (profile === 'drought') return <div className="farm-effect farm-heat" aria-hidden="true" />;
  if (profile === 'watering') {
    return (
      <div className="farm-effect farm-watering" data-pumping={pumping} aria-hidden="true">
        <div className="farm-watercourse"><i /><i /><i /></div>
        {pumping && <div className="farm-ripples"><i /><i /><i /></div>}
      </div>
    );
  }
  return null;
}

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
      data-device={device.device_id}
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
  const { scenario, summary } = data;
  const { online_devices: online, total_devices: total, alert_count: alerts } = summary;
  const devices = data.devices.filter(({ device_id }) => Object.hasOwn(POSITIONS, device_id));
  const irrigation = devices.find(({ device_id }) => device_id === 'irrigation-01');
  const currentIrrigation = !stale && irrigation?.status === 'online' && irrigation.source?.scenario_revision === scenario?.revision;
  const pumping = currentIrrigation && irrigation.readings?.pump_on === true;
  let sceneNote;
  if (!stale && scenario?.name === 'disconnect') {
    const offline = CLIENT_B_DEVICES.every(id => devices.some(device => device.device_id === id && device.status === 'offline'));
    sceneNote = offline ? '雨量計與灌溉設備已離線' : 'Client B 暫停上報，等待離線判定';
  } else if (!stale && scenario?.profile === 'watering') {
    sceneNote = pumping ? '正在供水' : currentIrrigation ? '幫浦已停止' : '等待灌溉設備上報';
  }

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
        <ScenarioStatus scenario={scenario} unavailable={stale} />
        <p className="field-overview-note">設備位置為示意。點選標記查看詳情。</p>
      </div>
      <div className="farm-map" data-profile={scenario?.profile} data-scenario={scenario?.name}>
        <img src={farmImage} alt="農田俯視圖，左側是作物與排水溝，右側是草地和灌溉水箱" width="1672" height="941" />
        <FarmEffect profile={scenario?.profile} pumping={pumping} />
        {scenario?.revision > 0 && <div key={scenario.revision} className="farm-scene-transition" aria-hidden="true" />}
        {devices.map((device) => <FarmMarker key={device.device_id} device={device} stale={stale} />)}
        {sceneNote && <span className="farm-scene-note" role="status">{sceneNote}</span>}
      </div>
    </section>
  );
}
