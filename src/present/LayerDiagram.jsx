import { PRESENT } from './config.js';

// 五層拆解：由上（應用層）往下包，一層一層加上標頭。
const loopback = PRESENT.deploy === 'loopback';
const LAYERS = [
  {
    key: 'app',
    name: '應用層',
    detail: '自訂協定上報讀數，伺服器按相同編號回覆',
  },
  {
    key: 'tcp',
    name: '傳輸層',
    label: 'TCP　來源埠（系統分配）→ 目的埠 5050',
    detail: '共用一條連線，靠序號、確認與重傳依序交付',
  },
  {
    key: 'ip',
    name: '網路層',
    label: () => `IP　${PRESENT.clientIp} → ${PRESENT.serverIp}`,
    detail: () =>
      PRESENT.deploy === 'aws'
        ? '依來源與目的 IP，在 VPC 私有網路傳送'
        : loopback
          ? '同一台電腦內經由 127.0.0.1 回送，封包不離開主機。'
          : '同一台主機的 Docker 網路，用服務名稱找到 Server',
  },
  {
    key: 'link',
    name: '資料連結層',
    label: loopback ? '本機回送介面' : '乙太網路訊框　來源 MAC → 下一跳 MAC',
    detail: () =>
      PRESENT.deploy === 'aws'
        ? 'EC2 網卡（ENI）的 MAC，由 AWS 虛擬網路轉送；ARP 找到下一跳'
        : loopback
          ? '本機回送不經過乙太網路，無須查詢下一跳的 MAC。'
          : 'Docker 虛擬網卡與橋接器，用 MAC 轉送訊框',
  },
  {
    key: 'phy',
    name: '實體層',
    label: '訊號傳送　·　位元串流',
    detail: () =>
      PRESENT.deploy === 'aws'
        ? '資料中心裡光纖與網路線上的光與電訊號'
        : '在主機記憶體內傳遞；跨主機時才是網路線或 Wi-Fi',
  },
];

const text = (v) => (typeof v === 'function' ? v() : v);

// Drop an exported diagram here to replace just the overview. Vite bundles it at build time.
const diagrams = import.meta.glob('./aws-architecture.{svg,png,webp,jpg}', { eager: true, import: 'default' });
const architecture = Object.values(diagrams)[0];

function Overview({ transport, webPort }) {
  const aws = PRESENT.deploy === 'aws';
  return (
    <section className="pr-diagram pr-overview" aria-label="系統架構">
      <div className="pr-heading">
        <b>智慧農田</b>
        <h2>{aws ? 'AWS 雲端架構' : '本機系統架構'}</h2>
      </div>
      {aws && architecture ? (
        <img className="pr-aws-image" src={architecture} alt="智慧農田 AWS 架構圖" />
      ) : (
        <div className="pr-arch">
          <div className="pr-host pr-client">
            <span className="pr-host-name">{aws ? 'Client EC2' : loopback ? '本機 Client' : 'Client 容器'}</span>
            <div className="pr-box pr-hot">
              Client A<small>土壤探針、氣象站</small>
            </div>
            <div className="pr-box">
              Client B<small>雨量計、灌溉設備</small>
            </div>
          </div>
          <div className="pr-link">
            <span>TCP 5050</span>
            <i className="pr-dot" aria-hidden="true" />
            <small>{aws ? 'VPC 私有網路' : loopback ? '本機回送' : 'Docker 網路'}</small>
          </div>
          <div className="pr-host pr-server">
            <span className="pr-host-name">{aws ? 'Server EC2' : loopback ? '本機 Server' : 'Server 容器'}</span>
            <div className="pr-box pr-hot">
              TCP Server<small>5050</small>
            </div>
            <div className="pr-box">
              Web API<small>HTTP {loopback ? webPort : '8000'}</small>
            </div>
            <div className="pr-box">
              {loopback ? '記憶體' : 'PostgreSQL'}
              <small>{loopback ? '本次預演' : '七天歷史'}</small>
            </div>
          </div>
          <div className="pr-side">
            <div className="pr-box">
              觀眾手機<small>投票</small>
            </div>
            <span className="pr-arrow">{transport} → Web API</span>
          </div>
          <div className="pr-side pr-push">
            <span className="pr-arrow">警示推播</span>
            <div className="pr-box">農夫手機</div>
          </div>
        </div>
      )}
    </section>
  );
}

function Packet({ depth, report }) {
  // depth 1 = 只有應用層，5 = 包到實體層
  const moisture = report?.readings?.soil_moisture;
  let inner = (
    <div className="pr-reading">
      <i aria-hidden="true" />
      土壤含水率 <strong>{Number.isFinite(moisture) ? moisture + '%' : '等待上報'}</strong>
      <small>JSON ＋ 換行</small>
    </div>
  );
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
  if (sub === 0) return <Overview transport={transport} webPort={webPort} />;
  return (
    <section className="pr-diagram pr-detail" aria-label="五層封裝">
      <div className="pr-heading">
        <b>智慧農田</b>
        <h2>一筆上報怎麼走過五層</h2>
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
          {layer && (
            <>
              <h3>{layer.name}</h3>
              <p>{text(layer.detail)}</p>
              <Packet depth={sub} report={report} />
            </>
          )}
          {votePath && (
            <>
              <h3>手機投票也走 TCP</h3>
              <p>
                {loopback ? '本機投票頁' : '手機經 Wi-Fi'}送出 {transport} 請求
              </p>
              <div className="pr-routes">
                <div>
                  <b>手機投票</b>
                  <span>
                    {transport} POST · {webPort}
                  </span>
                  <b>Web API</b>
                </div>
                <div>
                  <b>設備上報</b>
                  <span>自訂協定 · 5050</span>
                  <b>TCP Server</b>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
