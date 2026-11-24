import { useId } from 'react';
import { formatByUnit, formatSampleTime, formatTime, SCENARIO_LABEL, withUnit } from '../lib.js';

const W = 320;
const H = 120;

// 依資料與門檻決定 Y 軸上下界，取整到好讀的刻度
function niceRange(values, threshold, def) {
  const all = threshold === undefined ? values : [...values, threshold];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = Math.max(max - min, 1);
  const step = [1, 2, 5, 10, 20, 50].find((s) => s >= span / 3) || 50;
  let lo = Math.floor((min - span * 0.1) / step) * step;
  let hi = Math.ceil((max + span * 0.1) / step) * step;
  if (def.percent) {
    lo = Math.max(0, lo);
    hi = Math.min(100, hi);
  }
  if (def.floorZero) lo = Math.max(0, lo);
  if (hi <= lo) hi = lo + step;
  return [lo, hi];
}

function describe(def, values, threshold, count) {
  const first = values[0];
  const last = values[values.length - 1];
  const fmt = (v) => withUnit(formatByUnit(v, def.unit), def.unit);
  let text =
    last === first
      ? `${def.label}最近 ${count} 筆維持在 ${fmt(last)}`
      : `${def.label}最近 ${count} 筆由 ${fmt(first)} ${last > first ? '上升' : '下降'}到 ${fmt(last)}`;
  if (threshold !== undefined) {
    const limit = withUnit(formatByUnit(threshold, '%'), def.unit);
    const crossed = def.side === '低於' ? last < threshold : last > threshold;
    text += crossed ? `，${def.side}${def.thresholdLabel} ${limit}` : `，${def.thresholdLabel} ${limit}`;
  }
  return text;
}

export default function TrendChart({ def, device, points, threshold, alerting, history }) {
  const clipId = `clip-${useId().replace(/:/g, '')}`;
  const online = history ? points.length > 0 : device?.status === 'online';
  const current = history ? points.at(-1)?.v : online ? device.readings?.[def.field] : undefined;
  const values = points.map((p) => p.v);
  const hasChart = values.length >= (history ? 1 : 2);

  let emptyText = points.length ? '已有 1 筆上報，等待下一筆' : '等待上報';
  if (!device) emptyText = '沒有這類設備';
  else if (device.source?.stale) emptyText = '來源資料過期，等待新觀測';
  else if (!online && values.length === 0) {
    emptyText = device.status === 'never_reported' ? '設備尚未上報，沒有資料' : '設備離線，沒有新資料';
  }
  if (history) emptyText = '這段時間沒有此指標的上報。';

  const [lo, hi] = hasChart ? niceRange(values, threshold, def) : [0, 1];
  const y = (v) => H - ((v - lo) / (hi - lo)) * H;
  const n = values.length;
  const firstAt = history ? Date.parse(history.start) : points[0]?.at;
  const lastAt = history ? Date.parse(history.end) : points.at(-1)?.at;
  const maxGap = history ? 2 * history.bucket_seconds * 1000 : 4000;
  const plotPoints = hasChart ? points.map((point) => ({
    ...point, x: W * (point.at - firstAt) / (lastAt - firstAt), y: y(point.v),
  })) : [];
  const changes = plotPoints.filter((point, i) => i > 0 && point.revision != null &&
    plotPoints[i - 1].revision != null && point.revision !== plotPoints[i - 1].revision);
  const path = plotPoints.map((point, i) => {
    const command = i === 0 || point.at - plotPoints[i - 1].at > maxGap ? 'M' : 'L';
    return `${command}${point.x.toFixed(1)},${point.y.toFixed(1)}`;
  }).join(' ');
  const firstTime = hasChart ? new Date(firstAt).toISOString() : null;
  const lastTime = n ? new Date(lastAt).toISOString() : null;
  const thresholdText =
    threshold !== undefined ? `虛線：${def.thresholdLabel} ${withUnit(formatByUnit(threshold, '%'), def.unit)}` : null;

  return (
    <figure className="trend">
      <figcaption>
        <div className="trend-name">
          <b>{def.label}</b>
          <span>{history ? '區間最後一點' : device?.device_id || '—'}</span>
        </div>
        <div className={`trend-value num${alerting ? ' warn' : ''}${online ? '' : ' muted'}`}>
          {typeof current === 'number' ? formatByUnit(current, def.unit) : '—'} {def.unit}
        </div>
      </figcaption>
      {hasChart ? (
        <div className="trend-plot">
          <div className="trend-axis num"><span>{hi}</span><span>{lo}</span></div>
          <svg role="img" aria-label={describe(def, values, threshold, n)} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
            <defs>
              <clipPath id={clipId}><rect x="-2" y="-6" width={W + 6} height={H + 12} /></clipPath>
            </defs>
            <line className="frame" x1="0" y1="0" x2={W} y2="0" vectorEffect="non-scaling-stroke" />
            <line className="frame" x1="0" y1={H} x2={W} y2={H} vectorEffect="non-scaling-stroke" />
            {threshold !== undefined && (
              <line className="threshold" x1="0" y1={y(threshold)} x2={W} y2={y(threshold)} vectorEffect="non-scaling-stroke" />
            )}
            {changes.map((point) => (
              <line key={point.at} className="trend-change" x1={point.x} y1="0" x2={point.x} y2={H} vectorEffect="non-scaling-stroke">
                <title>{SCENARIO_LABEL[point.scenario]} · {formatTime(point.at)}</title>
              </line>
            ))}
            <g clipPath={`url(#${clipId})`}>
              <path className={`series${alerting ? ' warn' : ''}`} d={path} vectorEffect="non-scaling-stroke" />
              {plotPoints.map((point) => (
                <line
                  key={point.at}
                  className={`trend-point${alerting ? ' warn' : ''}`}
                  x1={point.x} x2={point.x} y1={point.y} y2={point.y}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </g>
          </svg>
        </div>
      ) : (
        <div className="trend-empty">{emptyText}</div>
      )}
      <div className="trend-foot num">
        {firstTime && <time dateTime={firstTime} title={formatSampleTime(firstTime)}>{(history ? formatSampleTime : formatTime)(firstTime)}</time>}
        {thresholdText && <span>{thresholdText}</span>}
        {lastTime && <time dateTime={lastTime} title={formatSampleTime(lastTime)}>{(history ? formatSampleTime : formatTime)(lastTime)}</time>}
      </div>
      {changes.length > 0 && <p className="trend-scenario-note">直線標示情境切換後的首筆上報。</p>}
    </figure>
  );
}
