import { useCallback, useEffect, useRef, useState } from 'react';

// 輪詢：載入後立刻抓一次，之後每 N 秒抓一次（N 由 getIntervalSeconds(data) 決定）。
// 回傳 data（最後一次成功的資料）、error（最近一次失敗，成功後清空）、refresh（立刻抓並重新計時）。
export function usePolling(fetchFn, { defaultSeconds = 5, getIntervalSeconds, onSuccess } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [fetching, setFetching] = useState(false);
  const [intervalSeconds, setIntervalSeconds] = useState(defaultSeconds);

  const latest = useRef({});
  latest.current = { fetchFn, getIntervalSeconds, onSuccess, defaultSeconds };
  const session = useRef(null);

  useEffect(() => {
    // 每次掛載一個獨立的 session，卸載後它的請求與計時器全部作廢
    const s = { alive: true, inFlight: false, timer: null, seconds: defaultSeconds, controller: new AbortController() };

    const schedule = () => {
      clearTimeout(s.timer);
      if (s.alive) s.timer = setTimeout(run, s.seconds * 1000);
    };

    async function run() {
      if (!s.alive || s.inFlight) return; // 避免請求重疊
      s.inFlight = true;
      clearTimeout(s.timer);
      setFetching(true);
      try {
        const result = await latest.current.fetchFn({ signal: s.controller.signal });
        if (!s.alive) return;
        const wanted = Number(latest.current.getIntervalSeconds?.(result));
        s.seconds = Number.isFinite(wanted) && wanted >= 1 ? wanted : latest.current.defaultSeconds;
        setIntervalSeconds(s.seconds);
        setData(result);
        setError(null);
        latest.current.onSuccess?.(result);
      } catch (err) {
        if (!s.alive) return;
        setError(err);
      } finally {
        s.inFlight = false;
        if (s.alive) {
          setFetching(false);
          schedule();
        }
      }
    }

    s.run = run;
    session.current = s;
    run();

    return () => {
      s.alive = false;
      clearTimeout(s.timer);
      s.controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 手動重新整理：立刻抓；若正好有請求在路上，就等它回來（它結束後會重新計時）
  const refresh = useCallback(() => {
    session.current?.run();
  }, []);

  return { data, error, fetching, intervalSeconds, refresh };
}
