# 前後端介面約定 v0.1

HTTP 前綴 `/api/v1`，JSON、UTF-8、ISO 8601 含時區。

| 方法 | 路徑 | 用途 |
|---|---|---|
| GET | /health | API 健康狀態 |
| GET | /dashboard | 首頁所有資料，每 1 秒輪詢 |
| GET | /devices | 所有設備 |
| GET | /devices/{device_id} | 單一設備 |
| GET | /alerts | 目前警示（選做） |
| GET | /reports?limit=10 | 最近有效上報（選做） |
| GET | /scenario | 讀取目前展示情境 |
| POST | /scenario | 切換共享展示情境，Web 代理提供後端控制碼 |
| GET | /history | 依指標及起訖時間讀取 PostgreSQL 歷史 |

`GET /api/v1/reports` 可選填 `start` 和 `end` 查詢原始上報，使用含時區的 ISO 8601 收件時間（包含開始，不包含結束），區間長度為 10 秒至 7 天。結果由新到舊，回傳 `next_cursor` 時可在下一次請求帶上 `cursor` 並沿用起訖時間。省略起訖時間時維持原本的即時查詢。

成功格式：`{"success": true, "data": {}}`。
錯誤格式：`{"success": false, "error": {"code": "DEVICE_NOT_FOUND", "message": "找不到指定設備"}}`。

設備包含 field_id、device_id、device_name、device_type、status、reported_at、received_at、readings、alert_codes。
status 為 online、offline、never_reported。未上報的 readings 與時間為 null，不可顯示為 0。

設備：soil-01、weather-01（Client A）；rain-01、irrigation-01（Client B）。

讀數：
- soil：soil_moisture (%)、soil_temperature (°C)。
- weather：air_temperature (°C)、relative_humidity (%)。
- rain：rainfall_rate (mm/h)。
- irrigation：tank_level (%)、pump_on (boolean)、flow_rate (L/min)。

dashboard 包含 field_id、field_name、mode、refresh_interval_seconds、offline_timeout_seconds、server_time、latest_report_at、summary、devices、alerts。
summary 包含 total_devices、online_devices、alert_count。

## Socket 介面

私有 IP、TCP 5050，每行一筆 JSON。request_id 用來對應請求與回覆。

```json
{"request_id":"demo-001","action":"REPORT_DATA","field_id":"field-01","device_id":"soil-01","timestamp":"2026-11-20T14:30:00+08:00","data":{"soil_moisture":18,"soil_temperature":26}}
```

```json
{"request_id":"demo-002","action":"GET_STATUS","device_id":"soil-01"}
```

Socket 與 HTTP 共用同一份設備狀態。Socket 不屬於 HTTP API。

`GET /api/v1/reports` 的 `reply_sent_at` 記錄伺服器寫出該筆上報的 TCP 回覆並完成 `drain()` 的時間。未記錄寫出時間時為 `null`。

## v0.2 來源資訊（相容擴充）

每個設備及上報紀錄可包含 source：kind（simulated/cwa）、station_id、station_name、county、town、dataset、observed_at、stale、measurement、simulation_speed。舊 Client 未提供時 source 為 null。

真實雨量讀數是 rainfall_past_hour（mm，過去一小時累積）；模擬雨量仍是 rainfall_rate（mm/h）。兩者不可混用。
資料時間以 source.observed_at 顯示觀測新鮮度；reported_at 仍表示設備上報，不表示官方觀測更新。
Dashboard refresh_interval_seconds 改為 1。Socket 格式與 API 路徑保持原樣。

## 資料取樣與情境

source 的 sampled_at 表示 Client 取得或生成讀數的時間，sample_interval_seconds 表示取樣頻率，basis 表示使用政府氣象或模擬天氣。正常情境的 CWA 資料以 600 秒查詢，預設每秒上報可用快取；CWA 的 observed_at 仍為原始觀測時間。土壤、水箱與展示情境預設每秒取樣。趨勢圖使用 Server 的 received_at。

`dashboard` 與 `reports` 同時回傳 `data.scenario`，包含目前情境 `name`、農田 `profile`、`revision`、開始時間與可選的斷線截止時間。Client 讀取 GET `/scenario` 的同一份狀態，用 `baseline` 和 `elapsed_seconds` 計算此次 TCP 上報的讀數。

POST 以 `{"name":"drought"}` 指定 `normal`、`rain`、`drought`、`watering` 或 `disconnect`。只有 Demo 模式設定 `DEMO_CONTROL_TOKEN` 時啟用，請求須帶 `X-Demo-Token`。GET 不需控制碼，也不回傳控制碼。

上報可帶 `source.scenario` 與 `source.scenario_revision`。舊 Client 可以省略；帶版本時應與當前情境一致。斷線情境期間 Client B 暫停連線，Server 也會拒絕 B 裝置尚未停送的上報。離線警示依未上報時間判定。
