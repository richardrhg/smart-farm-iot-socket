// 智慧農田監測平台 mock API（零相依）
// GET /api/v1/dashboard、GET /api/v1/reports、GET /api/v1/health
// 情境：環境變數 SCENARIO、單次查詢參數 ?scenario=、或 GET /mock/scenario/<名稱> 於執行中切換
// 註：用動態 import，讓這支檔案不論被當成 ESM（專案內）或 CommonJS（容器內單獨掛載）都能執行

const PORT = Number(process.env.PORT) || 8000;
const SCENARIOS = ['normal', 'offline', 'never', 'empty', 'error', 'slow'];
let currentScenario = SCENARIOS.includes(process.env.SCENARIO) ? process.env.SCENARIO : 'normal';

const FIELD_ID = 'FARM-01';
const FIELD_NAME = '一號示範農田';
const REFRESH_SECONDS = 1;
const OFFLINE_TIMEOUT_SECONDS = 20; // demo 模式
const REPORT_PERIOD_MS = 1000;
const THRESHOLD = { soil: 30, air: 35, tank: 20 };

const START = Date.now();
// offline 情境：rain-01 的最後一次上報固定在啟動前 5 分鐘
const RAIN_LAST_REPORT = START - 5 * 60 * 1000;

const round1 = (n) => Math.round(n * 10) / 10;
// 0→1→0 的三角波
const tri = (t, period) => {
  const p = (((t % period) + period) % period) / period;
  return p < 0.5 ? p * 2 : 2 - p * 2;
};

// 依「上報時間」算出各設備讀數（同一個上報週期內讀數不變）
function simulate(reportMs) {
  const t = (reportMs - START) / 1000 + 20;
  const pumpPhase = (((t % 120) + 120) % 120) / 120; // 前半開幫浦、後半關
  const pumpOn = pumpPhase < 0.5;
  const rainPhase = ((t % 100) + 100) % 100;
  const raining = rainPhase >= 60 && rainPhase < 90;
  return {
    soil: {
      soil_moisture: round1(15 + 30 * tri(t, 90)), // 15–45 %
      soil_temperature: round1(24.5 + 1.5 * Math.sin(t / 40)),
    },
    weather: {
      air_temperature: round1(32.5 + 4.5 * Math.sin((t / 150) * 2 * Math.PI)), // 28–37 °C
      relative_humidity: round1(62 - 14 * Math.sin((t / 150) * 2 * Math.PI)),
    },
    rain: {
      rainfall_rate: raining ? round1(1 + 7 * Math.sin(((rainPhase - 60) / 30) * Math.PI)) : 0,
    },
    irrigation: {
      // 幫浦開：水位 40→10；幫浦關：水位 10→40
      tank_level: round1(pumpOn ? 40 - 60 * pumpPhase : 10 + 60 * (pumpPhase - 0.5)),
      pump_on: pumpOn,
      flow_rate: pumpOn ? round1(8.5 + 0.4 * Math.sin(t / 3)) : 0,
    },
  };
}

const DEVICES = [
  { device_id: 'soil-01', device_name: '土壤探針', device_type: 'soil' },
  { device_id: 'weather-01', device_name: '氣象站', device_type: 'weather' },
  { device_id: 'rain-01', device_name: '雨量計', device_type: 'rain' },
  { device_id: 'irrigation-01', device_name: '灌溉設備', device_type: 'irrigation' },
];

// 記錄每個讀數警示第一次成立的時間，當作 detected_at
const alertSince = new Map();

function readingAlerts(device, readings, nowMs) {
  const found = [];
  if (device.device_type === 'soil' && readings.soil_moisture < THRESHOLD.soil) {
    found.push({
      code: 'LOW_SOIL_MOISTURE',
      message: `土壤含水率 ${readings.soil_moisture}% 低於 ${THRESHOLD.soil}%`,
      value: readings.soil_moisture,
      threshold: THRESHOLD.soil,
    });
  }
  if (device.device_type === 'weather' && readings.air_temperature > THRESHOLD.air) {
    found.push({
      code: 'HIGH_AIR_TEMPERATURE',
      message: `氣溫 ${readings.air_temperature}°C 高於 ${THRESHOLD.air}°C`,
      value: readings.air_temperature,
      threshold: THRESHOLD.air,
    });
  }
  if (device.device_type === 'irrigation' && readings.tank_level < THRESHOLD.tank) {
    found.push({
      code: 'LOW_TANK_LEVEL',
      message: `水箱水位 ${readings.tank_level}% 低於 ${THRESHOLD.tank}%`,
      value: readings.tank_level,
      threshold: THRESHOLD.tank,
    });
  }
  const codes = ['LOW_SOIL_MOISTURE', 'HIGH_AIR_TEMPERATURE', 'LOW_TANK_LEVEL'];
  for (const code of codes) {
    const key = `${device.device_id}:${code}`;
    const active = found.some((a) => a.code === code);
    if (active && !alertSince.has(key)) alertSince.set(key, nowMs);
    if (!active) alertSince.delete(key);
  }
  return found.map((a) => ({
    device_id: device.device_id,
    code: a.code,
    severity: 'warning',
    message: a.message,
    value: a.value,
    threshold: a.threshold,
    detected_at: new Date(alertSince.get(`${device.device_id}:${a.code}`)).toISOString(),
  }));
}

function deviceStatus(scenario, deviceId) {
  if (scenario === 'empty' || (scenario === 'never' && deviceId === 'irrigation-01')) return 'never_reported';
  if (scenario === 'offline' && deviceId === 'rain-01') return 'offline';
  return 'online';
}

function latestReportTime(nowMs) {
  return START + Math.floor((nowMs - START) / REPORT_PERIOD_MS) * REPORT_PERIOD_MS;
}

function buildDashboard(scenario) {
  const nowMs = Date.now();
  const reportMs = latestReportTime(nowMs);
  const sim = simulate(reportMs);
  const devices = [];
  const alerts = [];
  let latest = null;

  for (const base of DEVICES) {
    const status = deviceStatus(scenario, base.device_id);

    const device = {
      field_id: FIELD_ID,
      ...base,
      status,
      reported_at: null,
      received_at: null,
      readings: null,
      alert_codes: [],
    };

    if (status === 'online') {
      const received = reportMs + 120;
      device.reported_at = new Date(reportMs).toISOString();
      device.received_at = new Date(received).toISOString();
      device.readings = sim[base.device_type];
      const found = readingAlerts(base, device.readings, nowMs);
      device.alert_codes = found.map((a) => a.code);
      alerts.push(...found);
      latest = Math.max(latest ?? 0, received);
    } else if (status === 'offline') {
      // 離線：保留最後有效讀數，只出 DEVICE_OFFLINE
      const received = RAIN_LAST_REPORT + 120;
      device.reported_at = new Date(RAIN_LAST_REPORT).toISOString();
      device.received_at = new Date(received).toISOString();
      device.readings = { rainfall_rate: 0 };
      device.alert_codes = ['DEVICE_OFFLINE'];
      alerts.push({
        device_id: base.device_id,
        code: 'DEVICE_OFFLINE',
        severity: 'warning',
        message: `${base.device_name}超過 ${OFFLINE_TIMEOUT_SECONDS} 秒沒有上報`,
        value: null,
        threshold: null,
        detected_at: new Date(received + OFFLINE_TIMEOUT_SECONDS * 1000).toISOString(),
      });
      latest = Math.max(latest ?? 0, received);
    }
    devices.push(device);
  }

  return {
    field_id: FIELD_ID,
    field_name: FIELD_NAME,
    mode: 'demo',
    refresh_interval_seconds: REFRESH_SECONDS,
    offline_timeout_seconds: OFFLINE_TIMEOUT_SECONDS,
    server_time: new Date(nowMs).toISOString(),
    latest_report_at: latest === null ? null : new Date(latest).toISOString(),
    summary: {
      total_devices: devices.length,
      online_devices: devices.filter((d) => d.status === 'online').length,
      alert_count: alerts.length,
    },
    devices,
    alerts,
  };
}

function reportRecord(deviceId, reportMs, readings) {
  return {
    request_id: `${deviceId}:${reportMs}`,
    field_id: FIELD_ID,
    device_id: deviceId,
    reported_at: new Date(reportMs).toISOString(),
    received_at: new Date(reportMs + 120).toISOString(),
    readings,
  };
}

function buildReports(scenario, limit) {
  const devices = DEVICES.filter(({ device_id }) => deviceStatus(scenario, device_id) === 'online');
  const reports = [];
  if (!devices.length) return reports;

  for (let at = latestReportTime(Date.now()); at >= START && reports.length < limit; at -= REPORT_PERIOD_MS) {
    const readings = simulate(at);
    for (const device of devices) reports.push(reportRecord(device.device_id, at, readings[device.device_type]));
  }
  if (scenario === 'offline' && reports.length < limit) {
    reports.push(reportRecord('rain-01', RAIN_LAST_REPORT, { rainfall_rate: 0 }));
  }
  return reports.slice(0, limit);
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(text);
}

const errorBody = (code, message) => ({ success: false, error: { code, message } });

import('node:http').then(({ default: http }) => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (req.method !== 'GET') {
      return sendJson(res, 400, errorBody('INVALID_REQUEST', '只支援 GET'));
    }

    // 執行中切換情境：/mock/scenario/offline；不帶名稱則回報目前情境
    if (path === '/mock/scenario' || path.startsWith('/mock/scenario/')) {
      const name = path.split('/')[3];
      if (name && !SCENARIOS.includes(name)) {
        return sendJson(res, 400, errorBody('INVALID_REQUEST', `未知的情境：${name}`));
      }
      if (name) currentScenario = name;
      return sendJson(res, 200, { scenario: currentScenario, available: SCENARIOS });
    }

    if (path === '/api/v1/health') {
      return sendJson(res, 200, { status: 'ok', server_time: new Date().toISOString() });
    }

    if (path === '/api/v1/dashboard' || path === '/api/v1/reports') {
      const asked = url.searchParams.get('scenario');
      if (asked && !SCENARIOS.includes(asked)) {
        return sendJson(res, 400, errorBody('INVALID_REQUEST', `未知的情境：${asked}`));
      }
      const scenario = asked || currentScenario;
      if (scenario === 'error') {
        return sendJson(res, 500, errorBody('INTERNAL_ERROR', '模擬的伺服器內部錯誤'));
      }
      const limit = url.searchParams.get('limit') ?? '10';
      const isReports = path === '/api/v1/reports';
      if (isReports && (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 100)) {
        return sendJson(res, 400, errorBody('INVALID_REQUEST', 'limit 必須是 1 到 100 的整數'));
      }
      const body = (activeScenario) => isReports
        ? { success: true, data: { mock: true, reports: buildReports(activeScenario, Number(limit)) } }
        : buildDashboard(activeScenario);
      if (scenario === 'slow') {
        const timer = setTimeout(() => sendJson(res, 200, body('normal')), 6000);
        res.on('close', () => clearTimeout(timer));
        return undefined;
      }
      return sendJson(res, 200, body(scenario));
    }

    return sendJson(res, 404, errorBody('INVALID_REQUEST', `找不到路徑：${path}`));
  });

  server.listen(PORT, () => {
    console.log(`mock API 已啟動：http://localhost:${PORT}/api/v1/dashboard（情境：${currentScenario}）`);
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => server.close(() => process.exit(0)));
  }
});
