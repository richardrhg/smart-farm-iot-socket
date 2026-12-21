// 簡報模式設定。全部可用網址參數覆蓋，例如：
// /?present=1&vote=https://example.org/live/vote.html&client=10.0.1.20&server=10.0.1.10
const q = new URLSearchParams(window.location.search);

export const PRESENT = {
  // 手機投票頁網址（QR Code 指向這裡）。預設同網域的 /live/vote.html。
  voteUrl: q.get('vote') || `${window.location.origin}/live/vote.html`,
  // 架構圖上顯示的位址；沒填就顯示說明文字，不假裝知道實際 IP。
  clientIp: q.get('client') || 'Client EC2 私有 IP',
  serverIp: q.get('server') || 'Server EC2 私有 IP',
  // aws：兩台 EC2 在同一個 VPC；local：同一台主機的 Docker 網路。
  deploy: q.get('deploy') === 'local' ? 'local' : 'aws',
  // 開場動畫檔，放在 public/present/ 底下。
  openingVideo: q.get('video') || '/present/opening.mp4',
  voteSeconds: Number(q.get('seconds')) || 30,
};
