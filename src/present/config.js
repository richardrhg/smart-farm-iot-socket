// 簡報模式設定。網址只接受不影響安全的 deploy（架構圖說法）與 seconds（投票秒數）。
// 投票網址、主機 IP、影片都不能從網址帶入：避免他人做出連結，把 QR Code 換成別的網站或在畫面上顯示假資料。
const q = new URLSearchParams(window.location.search);

const deploy = ['local', 'loopback'].includes(q.get('deploy')) ? q.get('deploy') : 'aws';
const hostLabel = deploy === 'loopback' ? '127.0.0.1' : null;

export const PRESENT = {
  // 手機投票頁網址（QR Code 指向這裡），固定為同網域的 /live/vote.html。
  voteUrl: `${window.location.origin}/live/vote.html`,
  // 架構圖上的位址由後端 /api/v1/demo/network 依實際 TCP 連線提供；取不到時顯示說明文字。
  clientIp: hostLabel || (deploy === 'aws' ? 'Client EC2 私有 IP' : 'Client 容器 IP'),
  serverIp: hostLabel || (deploy === 'aws' ? 'Server EC2 私有 IP' : 'Server 容器 IP'),
  // aws：兩台 EC2 在同一個 VPC；local：同一台主機的 Docker 網路；loopback：本機程序直接連線。
  deploy,
  // 開場動畫檔，放在 public/present/ 底下。
  openingVideo: '/present/opening.mp4',
  voteSeconds: Math.min(120, Math.max(5, Number(q.get('seconds')) || 15)),
};
