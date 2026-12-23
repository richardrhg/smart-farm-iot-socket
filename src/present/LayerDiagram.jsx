import { useEffect, useState } from 'react';
import { PRESENT } from './config.js';

const loopback = PRESENT.deploy === 'loopback';
const aws = PRESENT.deploy === 'aws';
// Each action names the outgoing or incoming data unit. The physical layer
// changes the representation of bits without adding another protocol header.
const LAYERS = [
  {
    key: 'app',
    name: '應用層',
    send: ['訊息', '讀數寫成一行 JSON，以換行分隔'],
    receive: ['讀數', '按換行分筆，解析 JSON，依編號回覆'],
  },
  {
    key: 'tcp',
    name: '傳輸層',
    send: ['TCP 區段', '加上 TCP 標頭，標記連接埠與序號'],
    receive: ['位元組串流', '移除 TCP 標頭，按序重組資料'],
    label: 'TCP　來源埠（系統分配）→ 目的埠 5050',
  },
  {
    key: 'ip',
    name: '網路層',
    send: ['IP 封包', '加上 IP 標頭，指定來源與目的位址'],
    receive: ['TCP 區段', '確認目的 IP，移除 IP 標頭，交給 TCP'],
    label: () => `IP　${network.client || PRESENT.clientIp} → ${network.server || PRESENT.serverIp}`,
  },
  {
    key: 'link',
    name: '資料連結層',
    send: loopback
      ? ['回送介面', '本機回送，不需要乙太網路訊框']
      : ['乙太網路訊框', aws ? '加上 MAC 標頭與檢查碼，送往下一跳' : '虛擬網卡加上 MAC 標頭，經橋接器轉送'],
    receive: loopback
      ? ['IP 封包', '回送介面直接交付 IP 封包']
      : ['IP 封包', aws ? '檢查訊框，移除標頭與尾端檢查碼' : '虛擬網卡移除訊框標頭，交付 IP 封包'],
    label: loopback ? '本機回送介面' : '乙太網路訊框　來源 MAC → 下一跳 MAC',
  },
  {
    key: 'phy',
    name: '實體層',
    send: aws ? ['訊號', '把位元轉成光或電訊號送出'] : ['本機傳遞', '透過主機記憶體傳遞，不經實體線路'],
    receive: aws ? ['位元串流', '從光或電訊號還原位元，交給資料連結層'] : ['本機接收', '從主機記憶體接收資料'],
    label: aws ? '訊號傳送　·　位元串流' : '主機記憶體內傳遞',
  },
];

const text = (v) => (typeof v === 'function' ? v() : v);

// Real addresses of the TCP 5050 link, read from the backend (never from the URL).
const network = { client: null, server: null };

// Drop an exported diagram here to replace just the overview. Vite bundles it at build time.
const diagrams = import.meta.glob('./aws-architecture.{svg,png,webp,jpg}', { eager: true, import: 'default' });
const architecture = Object.values(diagrams)[0];

// Close-ups of the 16:9 AWS diagram, in its 3200×1800 pixels: each hugs one group box
// (VPC, build and deploy, IoT Core, data and operations), and everything else is masked.
const px = (x0, y0, x1, y1) => ({ x: x0 / 3200, y: y0 / 1800, w: (x1 - x0) / 3200, h: (y1 - y0) / 1800 });
const ZOOMS = [
  { title: 'VPC 網路：ALB、NAT、兩台 EC2', ...px(376, 304, 1832, 1246) },
  { title: '部署與建置：CloudFormation → CodeBuild → ECR', ...px(418, 1262, 1832, 1732) },
  { title: 'AWS IoT Core：MQTT、Device Shadow、IoT Rule', ...px(1848, 304, 3112, 798) },
  { title: '雲端資料、警示與監控', ...px(1848, 804, 3112, 1732) },
];

// The network-flow diagram: the first four paths into AWS (see docs/architecture/aws-network-flow.html).
const flows = import.meta.glob('./aws-network-flow.{svg,png,webp,jpg}', { eager: true, import: 'default' });
const flow = Object.values(flows)[0];

// Overview pages before the five-layer walk: the architecture and its four close-ups,
// then the network flow on a single page.
const PAGES = aws && architecture ? [
  { src: architecture },
  ...ZOOMS.map((zoom, i) => ({ src: architecture, zoom, tag: `${i + 1} / ${ZOOMS.length}　${zoom.title}` })),
  ...(flow ? [{ src: flow }] : []),
] : [null];
export const OVERVIEW_STEPS = PAGES.length;

// Scale the region to fit the frame and centre it; the window marks the region's place in the frame.
function zoomLayout(zoom) {
  if (!zoom) return { image: { transform: 'none' }, window: { left: '0%', top: '0%', width: '100%', height: '100%' } };
  const scale = Math.min(1 / zoom.w, 1 / zoom.h);
  const tx = 0.5 - scale * (zoom.x + zoom.w / 2);
  const ty = 0.5 - scale * (zoom.y + zoom.h / 2);
  const pct = (v) => `${v * 100}%`;
  return {
    image: { transform: `translate(${pct(tx)}, ${pct(ty)}) scale(${scale})` },
    window: { left: pct(tx + scale * zoom.x), top: pct(ty + scale * zoom.y), width: pct(scale * zoom.w), height: pct(scale * zoom.h) },
  };
}

function Overview({ transport, webPort, page = 0 }) {
  const current = PAGES[page];
  if (current) {
    const layout = zoomLayout(current.zoom);
    const mask = current.zoom ? ' on' : '';
    // The diagrams carry their own titles, so they take the whole screen.
    return (
      <section className="pr-aws-full" aria-label={current.src === flow ? '網路流量怎麼跑進 AWS' : 'AWS 雲端架構'}>
        <div className="pr-aws-frame">
          <img key={current.src} className="pr-aws-image" src={current.src}
            alt={current.src === flow ? '網路流量怎麼跑進 AWS' : '智慧農田 AWS 架構圖'} style={layout.image} />
          <div className={`pr-zoom-window${mask}`} style={layout.window} aria-hidden="true" />
        </div>
        {current.tag && <span className="pr-zoom-tag">{current.tag}</span>}
      </section>
    );
  }
  return (
    <section className="pr-diagram pr-overview" aria-label="系統架構">
      <div className="pr-heading">
        <b>智慧農田</b>
        <h2>{aws ? 'AWS 雲端架構' : '本機系統架構'}</h2>
      </div>
      {(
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

function Packet({ depth, report, receiving }) {
  // depth 1 = 只有應用層，5 = 包到實體層
  const moisture = report?.readings?.soil_moisture;
  let inner = (
    <div className="pr-reading">
      <i aria-hidden="true" />
      土壤含水率 <strong>{Number.isFinite(moisture) ? moisture + '%' : '等待上報'}</strong>
      <small>{depth === 0 ? '已解析' : 'JSON ＋ 換行'}</small>
    </div>
  );
  for (let i = 1; i < Math.min(depth, 5); i += 1) {
    const layer = LAYERS[i];
    inner = (
      <div className={`pr-wrap pr-${layer.key}${i === depth - 1 && !receiving ? ' pr-new' : ''}`}>
        <span className="pr-head">{text(layer.label)}</span>
        {inner}
      </div>
    );
  }
  // At the receiver, peel off the previous outer label to reveal the payload.
  const removed = receiving && depth > 0 ? LAYERS[depth] : null;
  return (
    <div className="pr-packet">
      {removed && (
        <div className={`pr-wrap pr-peel pr-${removed.key}`} aria-hidden="true">
          {text(removed.label)}
        </div>
      )}
      {inner}
    </div>
  );
}

export default function LayerDiagram({ sub: page, report }) {
  // Pages 0 … OVERVIEW_STEPS-1 are the architecture overview; the layer walk follows.
  const sub = Math.max(0, page - (OVERVIEW_STEPS - 1));
  const [, setNetworkVersion] = useState(0);
  useEffect(() => {
    let stopped = false;
    fetch('/api/v1/demo/network', { cache: 'no-store' })
      .then((response) => response.json())
      .then((body) => {
        if (stopped || !body?.success) return;
        network.client = body.data.client_ip;
        network.server = body.data.server_ip;
        setNetworkVersion((n) => n + 1);
      })
      .catch(() => { /* keep the descriptive labels */ });
    return () => { stopped = true; };
  }, []);
  // Follow one actual reading through both stacks even as the live farm updates.
  const [sample, setSample] = useState(report);
  useEffect(() => {
    if (!sample && report) setSample(report);
  }, [report, sample]);
  const votePath = sub === 2 * LAYERS.length + 1;
  const receiving = !votePath && sub > LAYERS.length;
  const active = receiving ? 2 * LAYERS.length - sub : sub - 1;
  const layer = LAYERS[active];
  const [unit, action] = layer ? (receiving ? layer.receive : layer.send) : [];
  const url = new URL(PRESENT.voteUrl, location.href);
  const transport = url.protocol === 'https:' ? 'HTTPS' : 'HTTP';
  const webPort = url.port || (transport === 'HTTPS' ? '443' : '80');
  if (page < OVERVIEW_STEPS) return <Overview transport={transport} webPort={webPort} page={page} />;
  return (
    <section className="pr-diagram pr-detail" aria-label="五層封裝與解封裝">
      <div className="pr-heading">
        <b>智慧農田</b>
        <h2>一筆上報怎麼走過五層</h2>
        {!votePath && (
          <span className={`pr-direction${receiving ? ' receiving' : ''}`}>
            {receiving ? 'Server　↑ 解封裝' : 'Client A　↓ 封裝'}
          </span>
        )}
      </div>
      <div className="pr-layers">
        <ol className="pr-stack">
          {LAYERS.map((l, i) => (
            <li
              key={l.key}
              className={`${active === i ? 'on' : ''}${(receiving ? i > active : i < active) ? ' done' : ''}`}
            >
              <b>{l.name}</b>
            </li>
          ))}
        </ol>
        <div className="pr-explain">
          {layer && (
            <>
              <h3>
                {layer.name} <span className="pr-unit">{unit}</span>
              </h3>
              <p>{action}</p>
              <Packet key={sub} depth={receiving ? active : active + 1} report={sample} receiving={receiving} />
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
