# 前後端介面約定 v0.1

HTTP 前綴 `/api/v1`，JSON、UTF-8、ISO 8601 含時區。

| 方法 | 路徑 | 用途 |
|---|---|---|
| GET | /health | API 健康狀態 |
| GET | /dashboard | 首頁所有資料，每 5 秒輪詢 |
| GET | /devices | 所有設備 |
| GET | /devices/{device_id} | 單一設備 |
| GET | /alerts | 目前警示（選做） |
| GET | /reports?limit=10 | 最近有效上報（選做） |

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

## v0.2 來源資訊（相容擴充）

每個設備及上報紀錄可包含 source：kind（simulated/cwa）、station_id、station_name、county、town、dataset、observed_at、stale、measurement、simulation_speed。舊 Client 未提供時 source 為 null。

真實雨量讀數是 rainfall_past_hour（mm，過去一小時累積）；模擬雨量仍是 rainfall_rate（mm/h）。兩者不可混用。
資料時間以 source.observed_at 顯示觀測新鮮度；reported_at 仍表示設備上報，不表示官方觀測更新。
Dashboard refresh_interval_seconds 改為 1。Socket 格式與 API 路徑保持原樣。

## 十分鐘固定取樣

source 新增 sampled_at（產生本組讀數的時間）、sample_interval_seconds（600）、basis（government_weather/simulated_weather）。政府觀測仍使用 observed_at；上報仍使用 reported_at。所有感測值在兩次取樣間固定，每秒重送。土壤溫度以氣溫減 2°C 推估，來源明確標記 simulated。
