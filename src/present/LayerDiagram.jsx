import { PRESENT } from './config.js';

// 五層拆解：由上（應用層）往下包，一層一層加上標頭。
const LAYERS = [
  {
    key: 'app',
    name: '應用層',
    label: '自訂協定：一行 JSON + 換行',
    detail: 'action REPORT_DATA、request_id、讀數；Server 回覆同一個 request_id',
  },
  {
    key: 'tcp',
    name: '傳輸層',
    label: 'TCP　來源埠（系統分配）→ 目的埠 5050',
    detail: '連線一次持續使用；序號、確認與重傳，保證不掉、不亂序',
  },
  {
    key: 'ip',
    name: '網路層',
    label: () => `IP　${PRESENT.clientIp} → ${PRESENT.serverIp}`,
    detail: () => (PRESENT.deploy === 'aws'
      ? '同一個 VPC 子網內路由；Security Group 只允許 Client 連 5050；容器位址轉成 EC2 的位址'
      : '同一台主機的 Docker 網路，用服務名稱找到 Server'),
  },
  {
    key: 'link',
    name: '資料連結層',
    label: '乙太網路訊框　來源 MAC → 下一跳 MAC',
    detail: () => (PRESENT.deploy === 'aws'
      ? 'EC2 網卡（ENI）的 MAC，由 AWS 虛擬網路轉送；ARP 找到下一跳'
      : 'Docker 虛擬網卡與橋接器，用 MAC 轉送訊框'),
  },
  {
    key: 'phy',
    name: '實體層',
    label: '訊號',
    detail: () => (PRESENT.deploy === 'aws'
      ? '資料中心裡光纖與網路線上的光與電訊號'
      : '在主機記憶體內傳遞；跨主機時才是網路線或 Wi-Fi'),
  },
];

const text = (v) => (typeof v === 'function' ? v() : v);

function jsonLine(report) {
  if (!report) {
    return '{"request_id":"…","action":"REPORT_DATA","device_id":"soil-01","data":{"soil_moisture":…}}\\n';
  }
  const msg = {
    request_id: report.request_id,
    action: 'REPORT_DATA',
    device_id: report.device_id,
    data: report.readings,
  };
  return `${JSON.stringify(msg)}\\n`;
}

function Packet({ depth, report }) {
  // depth 1 = 只有應用層，5 = 包到實體層
  let inner = <code className="pr-json">{jsonLine(report)}</code>;
  for (let i = 1; i < Math.min(depth, 5); i += 1) {
    const layer = LAYERS[i];
    inner = (
      <div className={`pr-wrap pr-${layer.key}${i === depth - 1 ? ' pr-new' : ''}`}>
        <span className="pr-head">{text(layer.label)}</span>
        {inner}
      </div>
    );
  }
  return <div className={`pr-packet${depth >= 5 ? ' pr-signal' : ''}`}>{inner}</div>;
}

export default function LayerDiagram({ sub, report }) {
  const layer = sub >= 1 && sub <= 5 ? LAYERS[sub - 1] : null;
  const votePath = sub === 6;
  return (
    <div className="pr-diagram" role="figure" aria-label="系統架構與五層封裝">
      <div className="pr-arch">
        <div className={`pr-host pr-client${votePath ? ' pr-dim' : ''}`}>
          <span className="pr-host-name">{PRESENT.deploy === 'aws' ? 'Client EC2' : '主機上的 Client 容器'}</span>
          <div className="pr-box pr-hot">Client A<small>土壤探針、氣象站</small></div>
          <div className="pr-box">Client B<small>雨量計、灌溉設備</small></div>
        </div>
        <div className={`pr-link pr-tcp-link${votePath ? ' pr-dim' : ''}`}>
          <span>TCP 5050</span>
          <i className="pr-dot" aria-hidden="true" />
          <small>{PRESENT.deploy === 'aws' ? 'VPC 私有網路' : 'Docker 網路'}</small>
        </div>
        <div className="pr-host pr-server">
          <span className="pr-host-name">{PRESENT.deploy === 'aws' ? 'Server EC2' : 'Server 容器'}</span>
          <div className={`pr-box${votePath ? '' : ' pr-hot'}`}>TCP Server<small>:5050</small></div>
          <div className={`pr-box${votePath ? ' pr-hot' : ''}`}>Web API<small>HTTP :8000</small></div>
          <div className="pr-box">PostgreSQL<small>七天歷史</small></div>
        </div>
        <div className={`pr-side${votePath ? ' pr-on' : ''}`}>
          <div className="pr-box pr-phones">台下手機<small>HTTP POST /api/v1/demo/tap</small></div>
          <span className="pr-arrow">Wi-Fi → 網際網路 → TCP 443 →</span>
        </div>
        <div className="pr-side pr-push">
          <span className="pr-arrow">警示 → 推播 →</span>
          <div className="pr-box">農夫手機</div>
        </div>
      </div>

      <div className="pr-layers">
        <ol className="pr-stack">
          {LAYERS.map((l, i) => (
            <li key={l.key} className={`${sub - 1 === i ? 'on' : ''}${sub - 1 > i ? ' done' : ''}`}>
              <b>{l.name}</b>
            </li>
          ))}
        </ol>
        <div className="pr-explain">
          {sub === 0 && (
            <>
              <h3>土壤探針的這一筆上報</h3>
              <p>從 Client A 經 TCP 5050 送到 Server。按 → 一層一層往下拆。</p>
            </>
          )}
          {layer && (
            <>
              <h3>{layer.name}</h3>
              <p>{text(layer.detail)}</p>
              <Packet depth={sub} report={report} />
            </>
          )}
          {votePath && (
            <>
              <h3>對照：台下投票的封包</h3>
              <p>同樣跑在 TCP 上，但應用層是 HTTP、目的埠 443，經 Wi-Fi 與網際網路進到 Web API，不經過 5050。</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
