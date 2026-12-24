# 智慧農田監測平台（前端）

監測儀表板使用 React 18 和 Vite，讀取 `GET /api/v1/dashboard` 與 `GET /api/v1/reports`。
前端一律用相對路徑 `/api/...`，由 Vite（開發）或 nginx（Docker）代理到後端。
畫面每秒更新。趨勢圖載入各設備最近 12 筆上報，以伺服器收件時間作為橫軸。設備卡另顯示取樣或觀測時間。
模擬雨量顯示降雨強度（mm/h），氣象署雨量顯示近一小時累積值（mm）與測站觀測時間。

`/socket` 的動畫由 Web API 傳回的新增上報紀錄觸發。點選一筆上報後，可用完整 `request_id` 在兩個 Docker Client 的 SEND／RECV 日誌對照讀數和回覆。畫面呈現的是應用層 JSON 訊息流。

連接支援展示情境的真後端時，首頁和 `/socket` 都會顯示當前情境；趨勢圖以 Server 收件時間標出情境切換。前端保留現有 mock API 供元件開發，五個展示情境由真後端和兩個 TCP Client 執行。

整合展示的本機及公開首頁都能直接點選右下角的「情境控制」，切換後會同步顯示同一片農田的情境。`DEMO_CONTROL_TOKEN` 由 Web 代理傳給後端。啟用 PostgreSQL 後，首頁的「歷史圖表」可選指標與查詢時間，範圍最多 7 天。

## 本機開發

以下指令都在 `frontend/` 執行。

需要 Node.js 20 以上。

```bash
npm install
npm run mock     # 終端機 1：mock API，http://localhost:8000
npm run dev      # 終端機 2：前端，http://localhost:5173
```

開發伺服器會把 `/api` 代理到 `VITE_API_TARGET`（預設 `http://localhost:8000`）。

如果同一台 Windows 電腦已在 `127.0.0.1:8000` 執行真後端，可以直接使用 Vite 開發伺服器：

```powershell
npm ci
$env:VITE_API_TARGET = 'http://127.0.0.1:8000'
npm run dev -- --host 127.0.0.1 --strictPort
```

## Docker 啟動

```bash
docker compose up -d --build
```

- 儀表板：http://localhost:8080
- mock API：http://localhost:8000/api/v1/dashboard

停止：`docker compose down`

## mock 情境切換

| 情境 | 內容 |
| --- | --- |
| `normal` | 預設。讀數隨時間變化，警示會自然出現與消失 |
| `offline` | rain-01 離線，產生 DEVICE_OFFLINE |
| `never` | irrigation-01 尚未上報 |
| `empty` | 全部尚未上報，`latest_report_at` 為 null |
| `error` | 回 500 與錯誤格式 |
| `slow` | 延遲 6 秒才回應（前端 4 秒逾時） |

三種切換方式：

1. 執行中切換（不用重啟，儀表板下一次輪詢就生效）：瀏覽器開 `http://localhost:8000/mock/scenario/offline`，換回來開 `.../mock/scenario/normal`。
2. 啟動時指定：本機 `SCENARIO=offline npm run mock`（PowerShell：`$env:SCENARIO="offline"; npm run mock`）；Docker 在 `.env` 寫 `SCENARIO=offline` 後 `docker compose up -d`。
3. 單次請求：`http://localhost:8000/api/v1/dashboard?scenario=offline`（只影響這一次回應，適合直接看 JSON）。

## 把 API 從 mock 換成真後端

後端要提供 `GET /api/v1/dashboard`。網址結尾不要加斜線。

- 本機開發：在`frontend/`建 `.env.local`，寫 `VITE_API_TARGET=http://後端位址:埠號`，重啟 `npm run dev`。
- Docker：在`frontend/`建 `.env`，寫 `API_UPSTREAM=http://後端位址:埠號`，再 `docker compose up -d`（不用重新 build）。
  - 後端跑在同一台主機上（不在這個 compose 裡）：`API_UPSTREAM=http://host.docker.internal:8000`
  - 後端在別台機器：填它的 IP 或網域
  - 換成真後端後 mock 容器用不到，可以 `docker compose stop mock`

## 搬到 AWS EC2

1. EC2 安全群組開放 TCP 8080（或把 `docker-compose.yml` 的 `"8080:80"` 改成 `"80:80"` 後開放 80）。8000 是 mock 用的，不需要對外開放。
2. 在 EC2 安裝 Docker 與 Docker Compose 外掛。
3. 把 `frontend/` 資料夾放上去（git clone 或 scp；不用帶 `node_modules`、`dist`）。
4. 在`frontend/`建 `.env`，設定 `API_UPSTREAM` 指向真後端（見上一節）。
5. `docker compose up -d --build`
6. 瀏覽器開 `http://EC2 公開 IP:8080`。

## 檔案說明

```
src/api.js               fetchDashboard()：4 秒逾時、錯誤格式處理
src/hooks/usePolling.js  輪詢、避免請求重疊、手動重新整理
src/lib.js               共用常數與格式化（警示名稱、門檻、趨勢圖設定）
src/components/          Header、SummaryTiles、AlertList、DeviceCard、TrendChart、StatePanel
src/theme.css            色票（淺色／深色）、版面、動畫
mock/server.js           零相依的 mock API
nginx.conf.template      靜態檔、SPA fallback、/api/ 反向代理到 ${API_UPSTREAM}
```

## 期末簡報模式

網址加上 `?present=1`（例如 `http://localhost:5173/?present=1`）就會在首頁上疊一層簡報：框出區塊、浮出說明，五層段淡入架構圖。不加參數時完全不載入，平常使用不受影響。程式都在 `src/present/`，原本的元件沒有改動。

| 按鍵 | 作用 |
| --- | --- |
| → / 空白 / PageDown | 下一步（簡報筆的翻頁鍵也可以） |
| ← / PageUp | 上一步 |
| 點被框起來的區塊 | 下一步 |
| N | 顯示講稿 |
| Esc | 暫時隱藏簡報層 |
| S / E / R | 投票步驟：開始 15 秒、提早結算、重來（第一次要輸入展示控制碼） |

網址參數只有 `deploy=local`（改成單機 Docker 的說法）與 `seconds=`（投票秒數，5–120）。投票網址固定為同網域的 `/live/vote.html`；架構圖上的私有 IP 由後端 `/api/v1/demo/network` 依實際 TCP 連線自動提供，不從網址帶入。
經過 nginx 時，投票控制（`/api/v1/demo/admin/`）和情境控制一樣由 nginx 帶上 `DEMO_CONTROL_TOKEN`，主持人不用輸入；`/live/` 手機投票頁與 `/api/v1/demo/events` 即時事件也由 nginx 轉給後端。
開場動畫放在 `public/present/opening.mp4`，沒有檔案時會顯示標題卡。投票相關的 API 在 `../app/live_vote.py`。
