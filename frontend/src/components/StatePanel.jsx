// 載入中（骨架）、尚無資料、連線失敗三種整頁狀態
export default function StatePanel({ kind, intervalSeconds, detail, onRetry }) {
  if (kind === 'loading') {
    return (
      <section aria-label="載入中" className="loading">
        <div role="status" className="loading-text">載入中…</div>
        <div aria-hidden="true" className="grid-2 skeleton-grid">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton"><div /><div /><div /></div>
          ))}
        </div>
      </section>
    );
  }
  if (kind === 'empty') {
    return (
      <section aria-label="尚無資料" className="panel">
        <svg aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 13h5l1.5 3h5L16 13h5" />
          <path d="M5.5 5h13L21 13v6H3v-6l2.5-8z" />
        </svg>
        <h2>尚無資料</h2>
        <p>Server 還沒有收到任何設備上報。Client 連線並送出第一筆資料後，這裡會自動顯示。</p>
      </section>
    );
  }
  return (
    <section role="alert" className="panel error">
      <svg aria-hidden="true" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5" />
        <path d="M12 16.3v.3" />
      </svg>
      <h2>連線失敗</h2>
      <p>無法取得設備資料，系統會在 {intervalSeconds} 秒後自動重試。也可以立即重試。</p>
      {detail && <p className="panel-detail">{detail}</p>}
      <button type="button" className="btn-secondary" onClick={onRetry}>立即重試</button>
    </section>
  );
}
