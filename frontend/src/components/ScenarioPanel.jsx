import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { changeScenario } from '../api.js';
import { formatTime, SCENARIO_LABEL } from '../lib.js';
import './scenario-panel.css';

const SHOW_SECONDS = { normal: 10, rain: 10, drought: 18, watering: 10, disconnect: 25 };
const SCENARIO_DESCRIPTION = {
  normal: '回到氣象署觀測，農田模擬數值逐步回穩。',
  rain: '氣溫下降，空氣和土壤變濕，水箱收集雨水。',
  drought: '氣溫升高、土壤變乾、水位下降，越過門檻就會警示。',
  watering: '水量足夠時幫浦短暫供水，含水率回升，水位下降。',
  disconnect: 'B 暫停約 25 秒後自動重連，A 繼續上報。',
};
const ICON_PATHS = {
  normal: 'M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  rain: 'M5 14a4 4 0 1 1 .8-7.9 6 6 0 0 1 11.3 1.1 3.5 3.5 0 1 1 1.4 6.8H5Zm3 3-1 3m5-3-1 3m5-3-1 3',
  drought: 'M3 20h18M8 2c-3 3 3 4 0 8m4-8c-3 3 3 4 0 8m4-8c-3 3 3 4 0 8M3 14h5l3 6 4-6h6',
  watering: 'M12 2c-2.8 4.3-7 8-7 12a7 7 0 0 0 14 0c0-4-4.2-7.7-7-12Zm-3 13a3 3 0 0 0 3 3',
  disconnect: 'M3 3l18 18m-3.6-7.6A8 8 0 0 1 20 12M4 12a11 11 0 0 1 4.4-2.6M7 15a7.5 7.5 0 0 1 6.7-1.9M10 18a3 3 0 0 1 4 0',
};

function Icon({ path }) {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );
}

function secondsLeft(scenario) {
  if (!scenario) return 0;
  const { name, elapsed_seconds: elapsed, disconnect_seconds_remaining: disconnect } = scenario;
  const duration = SHOW_SECONDS[name] || 0;
  if (name === 'disconnect') return Math.max(0, Math.min(duration, Math.ceil(disconnect || 0)));
  return Number.isFinite(elapsed) ? Math.max(0, duration - Math.floor(elapsed)) : 0;
}

export function ScenarioStatus({ scenario, unavailable }) {
  if (!scenario) return null;
  const { name, profile, disconnect_until: disconnectUntil, started_at: startedAt } = scenario;
  return (
    <div className="scenario-status" aria-live="polite">
      <span className="scenario-status-label" data-scenario={name}>
        <Icon path={ICON_PATHS[name]} />{SCENARIO_LABEL[name] || name}
      </span>
      {startedAt && <time dateTime={startedAt}>{formatTime(startedAt)} 開始</time>}
      {disconnectUntil && <span>預計 {formatTime(disconnectUntil)} 恢復「{SCENARIO_LABEL[profile]}」</span>}
      {name === 'rain' && <span>水箱模擬收集雨水</span>}
      {unavailable && <span>顯示上次收到的情境</span>}
    </div>
  );
}

export default function ScenarioPanel({ scenario: reported, onChange, unavailable }) {
  const panelId = useId();
  const headingId = useId();
  const dock = useRef(null);
  const trigger = useRef(null);
  const submitting = useRef(false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [queued, setQueued] = useState(null);
  const [confirmed, setConfirmed] = useState(null);
  const scenario = reported && Date.parse(confirmed?.started_at) > Date.parse(reported.started_at) ? confirmed : reported;
  const { name, revision, profile, started_at: startedAt } = scenario || {};
  const remaining = secondsLeft(scenario);
  const sameScene = queued?.revision === revision && queued?.startedAt === startedAt;
  const rejoined = queued?.from === 'disconnect' && revision === queued.revision + 1 && name === queued.profile;
  const nextScene = sameScene || rejoined ? queued?.to : undefined;

  const apply = useCallback(async next => {
    if (submitting.current) return;
    submitting.current = true;
    setPending(next);
    setQueued(null);
    setError('');
    try {
      const accepted = await changeScenario(next);
      setConfirmed(accepted);
      onChange();
    } catch (err) {
      setError(err.message);
    } finally {
      submitting.current = false;
      setPending('');
    }
  }, [onChange]);

  useEffect(() => {
    if (nextScene && !unavailable && !pending && (rejoined || (name !== 'disconnect' && remaining === 0))) {
      if (nextScene === name) setQueued(null);
      else void apply(nextScene);
    }
  }, [nextScene, unavailable, pending, rejoined, name, remaining, apply]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event) => {
      if (!dock.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  if (!scenario?.control_enabled) return null;

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  function select(next) {
    if (unavailable || pending || next === name) return;
    setError('');
    if (remaining > 0 || name === 'disconnect') {
      setQueued({ to: next, from: name, profile, revision, startedAt });
      return;
    }
    void apply(next);
  }

  return (
    <aside ref={dock} className="scenario-dock" onKeyDown={(event) => {
      if (open && event.key === 'Escape') {
        event.stopPropagation();
        close();
      }
    }}>
      <button ref={trigger} type="button" className="scenario-trigger" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <span className="scenario-trigger-icon"><Icon path="M4 7h16M4 17h16M8 4v6m8 4v6" /></span>
        <span className="scenario-trigger-label"><strong>情境控制</strong><small>{SCENARIO_LABEL[name]}{remaining > 0 ? ` · ${remaining} 秒` : ''}</small></span>
        <span className="scenario-trigger-chevron"><Icon path="m6 15 6-6 6 6" /></span>
      </button>

      <section id={panelId} className="scenario-drawer" data-open={open} aria-labelledby={headingId} inert={open ? undefined : ''}>
        <header>
          <h2 id={headingId}>展示情境</h2>
          <button type="button" className="scenario-close" aria-label="關閉情境控制" onClick={close}><Icon path="m7 7 10 10M17 7 7 17" /></button>
        </header>
        {(remaining > 0 || nextScene) && (
          <div className="scenario-playback">
            {remaining > 0 && (
              <>
                <span role="timer">展示中 · 剩 {remaining} 秒</span>
                <progress aria-label="情境展示進度" value={SHOW_SECONDS[name] - remaining} max={SHOW_SECONDS[name]} />
              </>
            )}
            {nextScene && (
              <div className="scenario-next">
                <span>接著播放 <strong>{SCENARIO_LABEL[nextScene]}</strong></span>
                <button type="button" onClick={() => setQueued(null)}>取消</button>
              </div>
            )}
          </div>
        )}
        <div className="scenario-options" role="group" aria-label="選擇展示情境" aria-busy={Boolean(pending)}>
          {Object.entries(SCENARIO_LABEL).map(([value, label]) => (
            <button key={value} type="button" className="scenario-choice" data-scenario={value} data-next={nextScene === value} aria-pressed={name === value} aria-labelledby={`${panelId}-${value}`} aria-describedby={`${panelId}-${value}-desc`} disabled={unavailable || Boolean(pending)} onClick={() => select(value)}>
              <span className="scenario-choice-icon"><Icon path={ICON_PATHS[value]} /></span>
              <span className="scenario-choice-copy">
                <strong id={`${panelId}-${value}`}>{label}</strong>
                <small id={`${panelId}-${value}-desc`}>{SCENARIO_DESCRIPTION[value]}</small>
              </span>
              {pending === value ? <span className="scenario-spinner" aria-label="切換中" /> : name === value ? <Icon path="m5 12 4 4 10-10" /> : nextScene === value && <Icon path="M5 12h14m-6-6 6 6-6 6" />}
            </button>
          ))}
        </div>
        {unavailable && <p className="scenario-error">連線中斷，暫時無法切換。</p>}
        {error && <p className="scenario-error" role="alert">{error}</p>}
      </section>
    </aside>
  );
}
