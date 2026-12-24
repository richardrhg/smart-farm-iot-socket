import { formatTime } from '../lib.js';

const THEME_NEXT = { auto: 'light', light: 'dark', dark: 'auto' };
const THEME_NAME = { auto: '跟隨系統', light: '淺色', dark: '深色' };

function ThemeIcon({ theme }) {
  const common = {
    'aria-hidden': true, width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
  };
  if (theme === 'light') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
      </svg>
    );
  }
  if (theme === 'dark') {
    return (
      <svg {...common}>
        <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v18" />
      <path d="M12 7.5l6.2-2M12 12h9M12 16.5l6.2 2" />
    </svg>
  );
}

export function ThemeButton({ theme, onThemeChange }) {
  const next = THEME_NEXT[theme];
  return (
    <button
      type="button"
      className="btn-icon"
      onClick={() => onThemeChange(next)}
      aria-label={`佈景主題：${THEME_NAME[theme]}，按一下切換為${THEME_NAME[next]}`}
      title={`佈景主題：${THEME_NAME[theme]}`}
    >
      <ThemeIcon theme={theme} />
    </button>
  );
}

export default function Header({ data, intervalSeconds, spinning, onRefresh, theme, onThemeChange }) {
  // Keep the presentation in its original tab when exploring the socket view.
  const presenting = new URLSearchParams(window.location.search).has('present');
  return (
    <header className="farm-header">
      <div className="farm-title">
        <div className="farm-eyebrow">{data ? `${data.field_name} · ${data.field_id}` : '農田'}</div>
        <h1>智慧農田監測平台</h1>
      </div>
      <div className="farm-actions">
        <div className="farm-updated">
          <div className="farm-updated-time">
            最後更新 <strong className="num">{formatTime(data?.server_time)}</strong>
          </div>
          <div className="farm-updated-every">每 {intervalSeconds} 秒自動更新</div>
        </div>
        <div className="farm-buttons">
          <a className="flow-nav" href="/socket" target={presenting ? '_blank' : undefined} rel="noopener">Socket 資料流</a>
          <ThemeButton theme={theme} onThemeChange={onThemeChange} />
          <button type="button" className="btn-primary" onClick={onRefresh}>
            <svg aria-hidden="true" className={spinning ? 'spinning' : undefined} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 4v5h-5" />
            </svg>
            重新整理
          </button>
        </div>
      </div>
    </header>
  );
}
