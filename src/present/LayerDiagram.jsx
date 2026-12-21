import { PRESENT } from './config.js';

// 五層拆解：由上（應用層）往下包，一層一層加上標頭。
const loopback = PRESENT.deploy === 'loopback';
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
    detail: '連線一次持續使用；序號、確認與重傳，在連線有效時依序交付資料',
  },
  {
    key: 'ip',
    name: '網路層',
    label: () => `IP　${PRESENT.clientIp} → ${PRESENT.serverIp}`,
    detail: () => (PRESENT.deploy === 'aws'
      ? '以來源與目的 IP 定址，透過 VPC 的私有網路傳送。'
      : loopback ? '同一台電腦內經由 127.0.0.1 回送，封包不離開主機。' : '同一台主機的 Docker 網路，用服務名稱找到 Server'),
  },
  {
    key: 'link',
    name: '資料連結層',
    label: loopback ? '本機回送介面' : '乙太網路訊框　來源 MAC → 下一跳 MAC',
    detail: () => (PRESENT.deploy === 'aws'
      ? 'EC2 網卡（ENI）的 MAC，由 AWS 虛擬網路轉送；ARP 找到下一跳'
      : loopback ? '本機回送不經過乙太網路，無須查詢下一跳的 MAC。' : 'Docker 虛擬網卡與橋接器，用 MAC 轉送訊框'),
  },
  {
    key: 'phy',
    name: '實體層',
    label: '訊號傳送　·　位元串流',
    detail: () => (PRESENT.deploy === 'aws'
      ? '資料中心裡光纖與網路線上的光與電訊號'
      : '在主機記憶體內傳遞；跨主機時才是網路線或 Wi-Fi'),
  },
];

const text = (v) => (typeof v === 'function' ? v() : v);

function jsonLine(report) {
  if (!report) {
    return '等待土壤探針上報…';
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
  const url = new URL(PRESENT.voteUrl, location.href);
  const transport = url.protocol === 'https:' ? 'HTTPS' : 'HTTP';
  const webPort = url.port || (transport === 'HTTPS' ? '443' : '80');
  return (
    <div className="pr-diagram" role="figure" aria-label="系統架構與五層封裝">
      <div className="pr-heading"><b>智慧農田</b><h2>一筆上報怎麼走過五層</h2><span>{votePath ? '觀眾投票' : sub ? '封裝　0'+sub+' / 05' : '系統架構'}</span></div>
      <div className="pr-arch">
        <div className={`pr-host pr-client${votePath ? ' pr-dim' : ''}`}>
          <span className="pr-host-name">{PRESENT.deploy === 'aws' ? 'Client EC2' : loopback ? '本機 Client' : '主機上的 Client 容器'}</span>
          <div className="pr-box pr-hot">Client A<small>土壤探針、氣象站</small></div>
          <div className="pr-box">Client B<small>雨量計、灌溉設備</small></div>
        </div>
        <div className={`pr-link pr-tcp-link${votePath ? ' pr-dim' : ''}`}>
          <span>TCP 5050</span>
          <i className="pr-dot" aria-hidden="true" />
          <small>{PRESENT.deploy === 'aws' ? 'VPC 私有網路' : loopback ? '本機回送' : 'Docker 網路'}</small>
        </div>
        <div className="pr-host pr-server">
          <span className="pr-host-name">{PRESENT.deploy === 'aws' ? 'Server EC2' : loopback ? '本機 Server' : 'Server 容器'}</span>
          <div className={`pr-box${votePath ? '' : ' pr-hot'}`}>TCP Server<small>:5050</small></div>
          <div className={`pr-box${votePath ? ' pr-hot' : ''}`}>Web API<small>HTTP :{loopback ? webPort : '8000'}</small></div>
          <div className="pr-box">{loopback ? '記憶體' : 'PostgreSQL'}<small>{loopback ? '本次預演' : '七天歷史'}</small></div>
        </div>
        <div className={`pr-side${votePath ? ' pr-on' : ''}`}>
          <div className="pr-box pr-phones">台下手機<small>HTTP POST /tap</small></div>
          <span className="pr-arrow">{transport} → Web API</span>
        </div>
        <div className="pr-side pr-push">
          <span className="pr-arrow">警示 → 推播</span>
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
              <p>從 Client A 經 TCP 5050 送到 Server。按 → 一層一層往下拆。</p><Packet depth={1} report={report} />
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
              <p>{loopback ? '本機投票頁送出' : '手機經 Wi-Fi 送出'} {transport} 請求，連到網頁入口的 {webPort} 埠。設備則用自訂格式上報至 TCP 5050。</p><div className="pr-http-example">觀眾手機　→　HTTP POST /api/v1/demo/tap　→　Web API</div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
