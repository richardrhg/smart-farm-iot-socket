# 台下投票 API（期末 Live Demo）

觀眾手機走 HTTP（應用層）→ `/api/v1/demo/tap` 累計 → 時間到決定贏家 → `Service.change_scenario`
→ Client A／B 從 `GET /api/v1/scenario` 取得新情境 → 讀數經 **TCP 5050** 上報 → Server 驗證、判斷警示
→ SSE 推給大螢幕，並用 ntfy 推播到農夫手機。投票不經過 TCP 5050，Socket 協定沒有改動。

## 設定

| 變數 | 用途 |
|---|---|
| `MODE=demo`、`DEMO_CONTROL_TOKEN` | 必填，主持人開始／結束／重來要帶 `X-Demo-Token` 標頭（與情境控制同一個碼） |
| `NTFY_TOPIC` | 推播主題名稱，手機安裝 ntfy App 訂閱同一主題；不設就不推播 |
| `NTFY_SERVER` | 預設 `https://ntfy.sh` |
| `LIVE_DIR` | 前端靜態檔資料夾，預設 `live/`，掛在 `/live/` |

Client 啟動時要加 `--scenario-url http://<server>:8000/api/v1/scenario` 才會跟著情境改變讀數。

## 端點（前綴 `/api/v1/demo`）

成功 `{"success":true,"data":{...}}`；錯誤 `{"success":false,"error":{"code","message"}}`；時間為 ISO 8601。

| 方法 | 路徑 | 內容 |
|---|---|---|
| GET | `/state` | 目前回合 |
| POST | `/join` | `{"client_id","side":"rain"\|"drought"}` |
| POST | `/tap` | `{"client_id","side","taps":1-30}` |
| GET | `/events` | SSE：`state`、`join`、`tap`、`scenario`、`report`、`alert`、`push` |
| POST | `/admin/start` | `{"duration_s":5-120}`，需 `X-Demo-Token` |
| POST | `/admin/close` | 提早結算，需 `X-Demo-Token` |
| POST | `/admin/reset` | 回到 idle 並把情境切回 normal，需 `X-Demo-Token` |

錯誤碼：`VOTE_NOT_OPEN`（409）、`SIDE_LOCKED`（409）、`TOO_FAST`（429，每支手機每秒最多 5 個請求）、
`INVALID_REQUEST`（400）、`DEMO_CONTROL_DENIED`（403）、`DEMO_CONTROL_DISABLED`（404）。

## 警示

新增 `HEAVY_RAIN`：`rainfall_rate` ≥ 40 mm/h（中央氣象署大雨標準為時雨量 40 毫米）。
下雨情境的降雨強度目標由 18 改為 45 mm/h，約 5 秒越過門檻；乾旱情境約 9 秒出現土壤偏乾。
`alert` 事件只在警示剛出現時送一次，同一種推播 60 秒內不重複。
