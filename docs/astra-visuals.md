# 智慧農田｜第 21 組簡報模式

剪紙簡報第二版從 `feature/astra-visuals` 的 `f163445` 分出。首頁原有的 `src/main.jsx` 會在網址含 `?present=1` 時載入 `src/present/Present.jsx`。一般首頁不會載入簡報層。全程使用平台首頁，無獨立的投影頁。

## 檔案位置

| 路徑 | 用途 |
| --- | --- |
| `public/present/opening.mp4` | H.264、1920×1080、18 秒。最後 0.8 秒淡到牛皮紙色，播放器在 ended 後淡出。 |
| `public/present/012.jpg`、`118.jpg` | 開場封面、農夫收尾圖。 |
| `public/present/Chiron.woff2`、`Fraunces.woff2` | 投影用 Chiron GoRound TC 圓體和 Fraunces 數字，取自 Google Fonts，依簡報用字製作離線子集。 |
| `public/present/chirongoroundtc-OFL.txt`、`fraunces-OFL.txt` | 上述字型的授權。新增字元可由 `fonts.css` 和 `files/` 的 Noto Sans TC 補足。 |
| `src/present/Closing.jsx`、`field.js` | 本輪點擊總數、農夫原句、每秒 12 格的田間動畫。 |
| `src/present/Present.jsx` | 播放與轉場、追蹤框選區域、說明卡、即時上報收據、QR Code、拔河條、投票控制及快捷鍵。 |
| `src/present/present.css` | 簡報的剪紙外觀、框線、紙條、色票、信封及定格動畫。 |
| `src/present/steps.js` | 含首頁自由瀏覽的 9 段流程、首頁選擇器、說明文字及講稿。 |
| `src/present/LayerDiagram.jsx` | 架構總覽、五層封裝與解封裝、觀眾 HTTP 路線。 |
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
4. 用手機可連線的網址開啟 `/?present=1`，QR Code 預設指向同網域的 `/live/vote.html`。若平台只在 127.0.0.1，請在同一台電腦開另一個分頁測試，實體手機無法使用該回送網址。投票網址固定為同網域，不能用網址參數改。
5. 預設圖示為兩台 EC2。架構圖上的私有 IP 由後端 `/api/v1/demo/network` 依實際 TCP 5050 連線自動提供（只回傳私有位址），不從網址帶入。單機 Docker 加 `&deploy=local`，兩個本機程序直接連線加 `&deploy=loopback`。講稿仍以正式展示環境為主，請依實際部署調整。

## 操作

- 按 →、Page Down、空白鍵或點開場標題開始。播完或略過動畫後進入自由瀏覽，首頁不顯示浮字、框線或操作提示，也不會自動開始報告。
- 自由瀏覽時可以捲動、點設備或使用平台控制項。Socket 資料流在簡報模式會另開分頁，切回原分頁即可繼續。按 → 或 Page Down 才顯示第一張說明卡。← 或 Page Up 返回封面。
- 進入報告後按 → 或點框選區域繼續。← 或 Page Up 返回，N 顯示講稿，Esc 隱藏或還原簡報層。第一張卡按 ← 會回到自由瀏覽。
- 點「最後接收」先看獨立架構頁。再按 → 進入五層頁。綠標是 Client A 從應用層向下封裝，藍標是 Server 從實體層向上解封裝，每端各五步，之後對照手機投票。深綠信封代表設備的 TCP 5050 上報。藍橘標籤代表觀眾每 400 毫秒彙整一次的 HTTP 點擊。
- 到投票步驟按 S 開始 30 秒、E 提早結束、R 重設。結算後按 → 觀看情境、讀數、警示與推播。SSE 中斷時可輪詢狀態，離線期間漏掉的事件不會回放。
- 兩支觀眾手機請使用不同裝置或獨立的瀏覽器環境。同一個瀏覽器的分頁沿用相同 client_id。

## 第二版的圖片與結尾

- AWS 架構頁目前沿用既有系統總覽。正式圖放到 `src/present/aws-architecture.png` 後重新建置即可替換，也支援同名 SVG、WebP 或 JPG，只放一張。使用預設 `/?present=1` 查看。指定 `deploy=local` 或 `deploy=loopback` 仍會顯示對應的本機架構。
- 五層頁會在進入架構圖時取一筆土壤含水率，整段封裝及解封裝都使用同一筆，技術細節可按 N 查看。時間和講者資訊已移除。
- 結算後按 →，畫面頂端的事件列依序顯示情境、上報、警示與推播。下方保留首頁的實際警示和設備讀數。再按 → 看上雲改進，接著進片尾。片尾使用最後一次收到的雨、旱點擊數總和，不再呼叫投票 API。2.4 秒後顯示農夫與原句，5.5 秒後回到農田。大雨時疏通水溝，乾旱時澆水。未投票預演顯示 0 次，接澆水場景。按 ← 再按 → 可重播。

## 投影時的觀眾封包

- 在簡報的投票步驟按 S，QR Code、兩邊的點擊數、拔河條及按鈕移到上方。畫面中央是綠色的剪紙收件箱。待機和結算後會回到原本的投票卡。
- 下雨的藍色水滴信封由左側飛入，乾旱的橘色太陽信封由右側飛入。信封從畫面外近處進場，沿不同高度的弧線縮小，最後匯入正中央。這是依陣營安排的透視效果，沒有蒐集座位或手機位置。
- `src/present/AudienceLayer.jsx` 的 `FlyingPackets` 消費既有的 `lastTap`。同一側兩次發射至少相隔 310 毫秒，期間累積的點擊合成一封信。信封上方保留原本的 `HTTP POST /tap`，下方的 `+N` 是這封信代表的點擊數，並非人數。每封飛行 1.21 秒。系統開啟減少動態效果時保留比分，不播放飛入動畫。
- `src/present/Present.jsx` 控制動畫顯示。結算後保留 1.6 秒讓最後一批抵達，按 R 重來或離開投票步驟會立即清場。`src/present/present.css` 控制投影卡、信封、尾跡與收件效果。
- 後端計票、即時事件、投票操作與片尾總數均沿用原本流程。若要改飛行節奏，請一併檢查 `FLIGHT_MS`、`LAUNCH_GAP` 與結算後保留時間。
