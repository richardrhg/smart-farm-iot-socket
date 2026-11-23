import { ALERT_LABEL, ALERT_READING, formatByUnit, formatTime, withUnit } from '../lib.js';

const svgProps = {
  'aria-hidden': true, width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
};

function detailText(alert, device) {
  const who = device ? `${device.device_name} ${alert.device_id}` : alert.device_id;
  if (alert.code === 'DEVICE_OFFLINE') {
    return device?.received_at ? `${who} · 最後上報 ${formatTime(device.received_at)}` : who;
  }
  const reading = ALERT_READING[alert.code];
  if (!reading) return alert.message ? `${who} · ${alert.message}` : who;
  const parts = [];
  if (alert.value !== null && alert.value !== undefined) {
    parts.push(`${reading.label} ${withUnit(formatByUnit(alert.value, reading.unit), reading.unit)}`);
  }
  if (alert.threshold !== null && alert.threshold !== undefined) {
    const t = `門檻 ${withUnit(formatByUnit(alert.threshold, '%'), reading.unit)}`;
    parts.push(parts.length ? `（${t}）` : t);
  }
  return parts.length ? `${who} · ${parts.join('')}` : who;
}

export default function AlertList({ alerts, devices }) {
  if (!alerts || alerts.length === 0) return null;
  const byId = new Map(devices.map((d) => [d.device_id, d]));
  return (
    <section aria-label="警示" className="alerts">
      {alerts.map((alert) => {
        const offline = alert.code === 'DEVICE_OFFLINE';
        return (
          <div key={`${alert.device_id}:${alert.code}`} className={`alert-row${offline ? ' offline' : ''}`}>
            {offline ? (
              <svg {...svgProps}><circle cx="12" cy="12" r="9" /><path d="M5.6 5.6l12.8 12.8" /></svg>
            ) : (
              <svg {...svgProps}><path d="M12 3 2.5 20h19L12 3z" /><path d="M12 10v4" /><path d="M12 17.2v.3" /></svg>
            )}
            <div className="alert-name">{ALERT_LABEL[alert.code] || alert.code}</div>
            <div className="alert-detail num">{detailText(alert, byId.get(alert.device_id))}</div>
          </div>
        );
      })}
    </section>
  );
}
