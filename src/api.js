const DASHBOARD_URL = '/api/v1/dashboard';
const RECENT_REPORTS_URL = '/api/v1/reports?limit=64';
const SCENARIO_URL = '/api/v1/scenario';
const TIMEOUT_MS = 4000;

export class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

async function fetchCollection(url, field, { signal } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok || (body && body.success === false)) {
      throw new ApiError(body?.error?.message || `伺服器回應 ${res.status}`, body?.error?.code || 'HTTP_ERROR');
    }
    // 接受直接回傳的物件或 { success: true, data: {...} }。
    const data = body && body.success === true && body.data ? body.data : body;
    if (!Array.isArray(data?.[field])) {
      throw new ApiError('回應格式不符', 'BAD_RESPONSE');
    }
    return data;
  } catch (err) {
    if (timedOut) throw new ApiError(`請求超過 ${TIMEOUT_MS / 1000} 秒沒有回應`, 'TIMEOUT');
    if (err instanceof ApiError || err?.name === 'AbortError') throw err;
    throw new ApiError('無法連線到伺服器', 'NETWORK');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}

export function fetchDashboard(options) {
  return fetchCollection(DASHBOARD_URL, 'devices', options);
}

export async function fetchRecentReports(options) {
  const { reports } = await fetchReportBatch(options);
  return reports;
}

export function fetchReportBatch(options) {
  return fetchCollection(RECENT_REPORTS_URL, 'reports', options);
}

export async function fetchScenario(options) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const signal = options?.signal;
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  try {
    const res = await fetch(SCENARIO_URL, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok || (body && body.success === false)) {
      throw new ApiError(body?.error?.message || `伺服器回應 ${res.status}`, body?.error?.code || 'HTTP_ERROR');
    }
    const data = body && body.success === true && body.data ? body.data : body;
    return data?.scenario || 'normal';
  } catch (err) {
    if (timedOut) throw new ApiError(`請求超過 ${TIMEOUT_MS / 1000} 秒沒有回應`, 'TIMEOUT');
    if (err instanceof ApiError || err?.name === 'AbortError') throw err;
    throw new ApiError('無法連線到伺服器', 'NETWORK');
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }
}

export async function setScenario(scenario) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);

  try {
    const res = await fetch(SCENARIO_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ scenario }),
    });
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok || (body && body.success === false)) {
      throw new ApiError(body?.error?.message || `伺服器回應 ${res.status}`, body?.error?.code || 'HTTP_ERROR');
    }
    const data = body && body.success === true && body.data ? body.data : body;
    return data?.scenario || scenario;
  } catch (err) {
    if (timedOut) throw new ApiError(`請求超過 ${TIMEOUT_MS / 1000} 秒沒有回應`, 'TIMEOUT');
    if (err instanceof ApiError || err?.name === 'AbortError') throw err;
    throw new ApiError('無法連線到伺服器', 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
}
