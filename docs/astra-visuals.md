# 智慧農田｜第 21 組簡報模式

從 `feature/present-mode-v2` 的 `bdb7645` 整合。首頁原有的 `src/main.jsx` 會在網址含 `?present=1` 時載入 `src/present/Present.jsx`。一般首頁不會載入簡報層。全程使用平台首頁，無獨立的投影頁。

## 檔案位置

| 路徑 | 用途 |
| --- | --- |
| `public/present/opening.mp4` | H.264、1920×1080、18 秒。最後 0.8 秒淡到牛皮紙色，播放器在 ended 後淡出。 |
| `public/present/012.jpg`、`118.jpg` | 開場封面、農夫收尾圖。 |
| `public/present/wenkai*.woff2`、`fonts.css`、`files/` | 霞鶩文楷 TC、Noto Sans TC 與授權。 |
| `src/present/Present.jsx` | 播放與轉場、追蹤框選區域、說明卡、即時上報收據、QR Code、拔河條、投票控制及快捷鍵。 |
| `src/present/present.css` | 簡報的剪紙外觀、框線、紙條、色票、信封及定格動畫。 |
| `src/present/steps.js` | 8 段流程、首頁選擇器、說明文字及講稿。 |
| `src/present/LayerDiagram.jsx` | 架構總覽、五層封裝與觀眾 HTTP 路線。 |
| `src/present/AudienceLayer.jsx` | 事件串流、狀態輪詢、倒數、藍橘封包、警示與推播紀錄。 |
| `src/present/config.js` | 投票網址、開場路徑、架構圖的主機與投票秒數。 |
| `live/vote.html`、`vote.js` | 觀眾手機頁、等待預選、鎖定陣營、連點與結果。 |
| `live/live.js` | API 前綴、HTTP、SSE、伺服器校時、每秒備援輪詢。 |
| `live/art.js`、`common.css`、`material.css`、`vote.css` | 原創天氣角色、農田景物、紙張質感與手機版面。 |
| `live/fonts.css`、`live/files/` | 手機頁自己的離線字型及授權，可整包放到後端。 |
| `Dockerfile` | 建置前將 public 複製進前端容器，讓影片及字型隨網站發布。 |

## 接到平台

1. 前端用這個分支。後端使用支援投票的 `feature/live-vote` 或已整合相同 API 的版本。把本分支的整個 `live/` 複製至後端根目錄，或在後端指定 `LIVE_DIR` 指向該目錄。Docker 後端可掛載至 `/srv/live`。原有 Vite 和 nginx 都會將 `/live/` 及 `/api/` 轉至後端。
2. 後端使用 `MODE=demo`、非空白的 `DEMO_CONTROL_TOKEN` 及單一 worker。兩個 Client 啟動時均帶 `--scenario-url http://<server>:8000/api/v1/scenario`，上報走 TCP 5050。真機推播須設定 `NTFY_TOPIC` 並由農夫手機訂閱該主題。
3. 本機開發執行 `npm ci`、`npm run dev`。Vite 預設轉至 localhost 的 8000 埠，其他位址以 `VITE_API_TARGET` 設定。正式建置執行 `npm run build`。用 V2 nginx 時設定相同的控制碼及正確的 `API_UPSTREAM`，並沿用其同源限制。直連開發環境若回傳 403，請在投票卡輸入控制碼，按 Enter 再按 S。勿把控制碼寫進網址、程式或 Git。
4. 用手機可連線的網址開啟 `/?present=1`，QR Code 預設指向同網域的 `/live/vote.html`。若平台只在 127.0.0.1，請在同一台電腦開另一個分頁測試，實體手機無法使用該回送網址。用 `vote` 參數可指定另一個完整投票網址，必須連到同一個投票後端。
5. 預設圖示為兩台 EC2，可用 `client` 與 `server` 指定實際的私有 IP。單機 Docker 加 `&deploy=local`，兩個本機程序直接連線加 `&deploy=loopback`。講稿仍以正式展示環境為主，請依實際部署調整。

## 操作

- 按 →、Page Down、空白鍵或點開場標題開始。播完自動露出首頁，接著按 → 或點框選區域。← 或 Page Up 返回，N 顯示講稿，Esc 隱藏或還原簡報層。
- 點「最後接收」展開架構圖，再逐層前進。深綠信封代表設備的 TCP 5050 上報。藍橘標籤代表觀眾每 400 毫秒彙整一次的 HTTP 點擊。
- 到投票步驟按 S 開始 30 秒、E 提早結束、R 重設。結算後按 → 觀看情境、讀數、警示與推播。SSE 中斷時可輪詢狀態，離線期間漏掉的事件不會回放。
- 兩支觀眾手機請使用不同裝置或獨立的瀏覽器環境。同一個瀏覽器的分頁沿用相同 client_id。
