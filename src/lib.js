// 共用的常數與格式化工具

export const SCENARIO_LABEL = {
  normal: '正常',
  rain: '下雨',
  drought: '乾旱／高溫',
  watering: '澆水',
  disconnect: 'Client B 斷線',
};

export const ALERT_LABEL = {
  LOW_SOIL_MOISTURE: '土壤偏乾',
  HIGH_AIR_TEMPERATURE: '氣溫過高',
  LOW_TANK_LEVEL: '水位過低',
  HEAVY_RAIN: '大雨',
  DEVICE_OFFLINE: '設備離線',
};

export const DEVICE_STATUS = {
  online: { label: '在線', cls: 'online' },
  offline: { label: '離線', cls: 'offline' },
  never_reported: { label: '尚未上報', cls: 'never' },
};

// 讀數警示：對應的讀數名稱、單位與預設門檻（API 的 alert.threshold 有值時以它為準）
export const ALERT_READING = {
  LOW_SOIL_MOISTURE: { label: '含水率', unit: '%', threshold: 30 },
  HIGH_AIR_TEMPERATURE: { label: '氣溫', unit: '°C', threshold: 35 },
  LOW_TANK_LEVEL: { label: '水箱水位', unit: '%', threshold: 20 },
  HEAVY_RAIN: { label: '降雨強度', unit: 'mm/h', threshold: 40 },
};

export const TREND_MAX_POINTS = 12;

// 四張趨勢圖：type 對應 device_type，field 對應 readings 欄位
export const TRENDS = [
  { type: 'soil', field: 'soil_moisture', label: '土壤含水率', unit: '%', percent: true, code: 'LOW_SOIL_MOISTURE', thresholdLabel: '偏乾門檻', side: '低於' },
  { type: 'weather', field: 'air_temperature', label: '氣溫', unit: '°C', code: 'HIGH_AIR_TEMPERATURE', thresholdLabel: '過高門檻', side: '高於' },
  { type: 'rain', field: 'rainfall_rate', label: '降雨強度', unit: 'mm/h', floorZero: true, code: 'HEAVY_RAIN', thresholdLabel: '大雨門檻', side: '達到' },
  { type: 'irrigation', field: 'tank_level', label: '水箱水位', unit: '%', percent: true, code: 'LOW_TANK_LEVEL', thresholdLabel: '過低門檻', side: '低於' },
];

const OBSERVED_RAIN = {
  type: 'rain', field: 'rainfall_past_hour', label: '近一小時累積雨量', unit: 'mm', floorZero: true,
};

export function primaryMetric(device, fallback = TRENDS.find(({ type }) => type === device?.device_type)) {
  const observedRain = device?.device_type === 'rain' && (
    Number.isFinite(device.readings?.rainfall_past_hour) || device.source?.measurement === 'past_hour_precipitation'
  );
  return observedRain ? OBSERVED_RAIN : fallback;
}

const pad2 = (n) => String(n).padStart(2, '0');

// ISO 時間 → 本地 HH:MM:SS；沒有值或無法解析時回傳「—」
export function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

const sampleDateFormat = new Intl.DateTimeFormat('zh-TW', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatSampleTime(iso) {
  const timestamp = Date.parse(iso);
  return Number.isFinite(timestamp) ? sampleDateFormat.format(timestamp) : '—';
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// 百分比：整數就不帶小數，否則一位小數
export function formatPercent(v) {
  if (!isNum(v)) return '—';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

// 溫度、雨量、流量：固定一位小數
export function formatDecimal(v) {
  if (!isNum(v)) return '—';
  return v.toFixed(1);
}

export function formatByUnit(v, unit) {
  return unit === '%' ? formatPercent(v) : formatDecimal(v);
}

// 單位前是否留空白：% 與 °C 緊貼數字，其餘留空白
export function withUnit(text, unit) {
  return unit === '%' || unit === '°C' ? `${text}${unit}` : `${text} ${unit}`;
}
