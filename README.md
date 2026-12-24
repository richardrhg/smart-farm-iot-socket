# 智慧農田 IoT 設備模擬與監測平台

以程式模擬土壤、氣象、雨量與灌溉四類設備，透過自訂 TCP 協定上報到 Server，提供網頁監測、警示、幫浦遠端控制與手機投票。可在本機執行，也可部署到 AWS。

## 目錄

| 目錄 | 內容 |
|---|---|
| `app/` | HTTP API、TCP Socket Server、資料保存、情境與投票 |
| `clients/` | 模擬設備（TCP 上報、MQTT 摘要） |
| `cloud/` | AWS Lambda 警示處理與 Telegram 通知 |
| `live/` | 手機投票頁 |
| `frontend/` | React 監測網頁與簡報模式，說明見 [frontend/README.md](frontend/README.md) |
| `infra/` | AWS 與 Cloudflare 部署，說明見 [infra/README.md](infra/README.md) |
| `tests/`、`docs/` | 自動化測試、API 約定與規劃文件 |

`main` 是整合後的完整版本，之後請從 `main` 開分支、用 Pull Request 合併回來。`Backend` 與 `Frontend` 是整合前的開發分支，保留作為紀錄。

## 系統架構

Client A／B → TCP 5050 → Socket Server → PostgreSQL → HTTP 8000 Web API → 瀏覽器。

- Client A：土壤、氣象；Client B：雨量、灌溉。
- Server：上報驗證、最新讀數、警示、在線判定、HTTP 查詢。
- 整合展示使用 PostgreSQL 保存逐筆上報。近期上報 API 最多回傳 100 筆，歷史查詢可跨最近 7 天。
- 部署到 AWS 時，Client 另以 MQTT 將摘要送到 IoT Core，並可遠端控制幫浦。
- 模擬土壤和水箱預設每秒取樣，採用課堂近似模型。氣象署觀測每 10 分鐘查詢一次。

## 後端目錄

```text
app/                    # API、Socket、共用狀態與驗證
clients/                # 模擬 Client 與 Client Dockerfile
tests/                  # 整合測試
docs/                   # API 約定、後端規劃與 OpenAPI
Dockerfile              # Server 映像
compose.server.yaml
compose.clients.yaml
requirements.txt
requirements-dev.lock
.env.example
README.md
```

後端模組分工：config 管理設定；models 驗證輸入；schemas 定義 OpenAPI 回應；store 保存狀態；services 處理業務；socket_server 處理 TCP；api 提供 HTTP；main 管理服務生命週期。

## 本機啟動後端

使用 Python 3.12，在專案根目錄執行：

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --log-level info
```

- [Swagger](http://localhost:8000/docs)
- [OpenAPI](http://localhost:8000/openapi.json)
- [儀表板 API](http://localhost:8000/api/v1/dashboard)
- TCP Port：5050。

只使用一個 worker，讓情境狀態與 TCP 監聽由單一程序管理。
`.env.example` 是設定範例，本機不會自動讀取 `.env`，需 export 環境變數。
前端開發時可設定 `export CORS_ORIGINS=http://localhost:5173` 後再啟動 Server。

## 模擬設備與 Socket 操作

在另外的終端機啟用同一虛擬環境，於專案根目錄執行：

```sh
source .venv/bin/activate
python -m clients.sim_client --host 127.0.0.1 --client a
```

```sh
source .venv/bin/activate
python -m clients.sim_client --host 127.0.0.1 --client b
```

查詢與錯誤展示：

```sh
python -m clients.sim_client --host 127.0.0.1 --status soil-01
python -m clients.sim_client --host 127.0.0.1 --invalid
```

- `REPORT_DATA`：驗證上報、更新讀數、回覆結果。
- `GET_STATUS`：查詢指定設備讀數、時間、在線與警示狀態。
- TCP 使用 UTF-8、每行一筆 JSON，處理分段及多筆合併到達。
- `--once` 上報一輪；`--interval 60` 改為每分鐘上報。
- Demo 預設每 1 秒上報，20 秒未有效上報後離線；正常模式需設定 Server `MODE=normal`，離線門檻為 180 秒。
- 跨 EC2 時 host 改為 Server EC2 私有 IP。

## HTTP API

前綴 `/api/v1`，JSON、UTF-8、時間為含時區的 ISO 8601。

| 方法 | 路徑 | 用途 |
|---|---|---|
| GET | /health | API 健康狀態 |
| GET | /dashboard | 儀表板主要資料 |
| GET | /devices | 所有設備 |
| GET | /devices/{device_id} | 單一設備 |
| GET | /alerts | 目前警示 |
| GET | /reports?limit=10 | 最近有效上報紀錄 |

`docs/openapi.json` 可匯入 Swagger Editor。共同介面約定見 [docs/api-contract.md](docs/api-contract.md)。
成功格式為 `{"success":true,"data":{}}`；錯誤格式為 `{"success":false,"error":{"code":"...","message":"..."}}`。

## 前端畫面

前端使用 React 與 Vite，程式在 `frontend/`。

- 頂部：農田名稱、在線設備數、警示數、最後更新時間。
- 四類卡片：土壤含水率/溫度、氣溫/濕度、雨量、水位/幫浦/流量。
- 顯示設備編號、online/offline/never_reported 與上報時間。
- 依 dashboard 的 refresh_interval_seconds（目前 1 秒）呼叫 dashboard，避免請求重疊；提供手動重新整理。
- 顯示載入、錯誤、尚無資料；null 不當成 0。
- 離線保留最後讀數並標示過期。
- 歷史圖表依時間窗口查詢 PostgreSQL，和即時趨勢使用相同的上報資料。

警示門檻：土壤含水率 <30%、氣溫 >35°C、水位 <20%，僅供課堂模擬。

## Docker 與 EC2

完整的 AWS 部署見 [infra/README.md](infra/README.md)。以下是用 Docker Compose 手動在兩台主機執行的方式。

Server 主機，在專案根目錄：

```sh
docker compose -f compose.server.yaml up --build -d
```

Client 主機，在專案根目錄，將範例 IP 換成 Server 私有 IP：

```sh
export SERVER_HOST=10.0.1.10
docker compose -f compose.clients.yaml up --build -d
docker compose -f compose.clients.yaml logs -f
```

Server TCP 5050 僅允許 Client EC2 Security Group 連入；HTTP 8000 開放給展示者或前端來源。
本次未實作登入與 TLS，TCP 應放在受控私有網路。

## 測試

在專案根目錄：

```sh
pip install -r requirements-dev.lock
python -m pytest tests -q
```

測試涵蓋 HTTP、Socket/API 一致性、警示、離線恢復、錯誤不污染資料、TCP 分段/合併、無效 UTF-8、過大訊息、並行 Client、紀錄上限、氣象快取與情境切換。
測試需要允許 localhost TCP 連線。Docker 與 EC2 需另行驗證。

後端開發規劃見 [docs/backend-plan.md](docs/backend-plan.md)。

## 雲林縣真實天氣與每秒上報

1. 在專案根目錄 `.env` 設定以下內容；`.env` 已被 Git 忽略，請勿提交授權碼。

```dotenv
CWA_API_KEY=你的氣象署授權碼
CWA_COUNTY=雲林縣
CWA_STATION_ID=
CWA_REFRESH_SECONDS=600
REPORT_INTERVAL=1
```

2. 在兩個終端機分別執行：

```sh
python -m clients.sim_client --client a --source cwa --interval 1
python -m clients.sim_client --client b --source cwa --interval 1
```

只提供縣市時，自動選擇該縣市具有同站有效氣溫、濕度及雨量的測站，優先選擇氣象及雨量都在 30 分鐘內且觀測較新的站，同時間依測站代碼排序，選定後固定；不是全縣平均，也不保證是農田最近測站。API 的 `source` 顯示實際站名、鄉鎮與測站代碼，可再用 CWA_STATION_ID 固定選站。

- 氣溫/濕度：氣象署 O-A0003-001。
- 雨量：O-A0002-001，讀數為 `rainfall_past_hour`（過去一小時累積 mm），不沿用模擬的 `rainfall_rate`（mm/h）。前端需顯示不同標籤，不能用它判斷此刻是否下雨。
- `reported_at` 是 Client 上報時間；`source.observed_at` 才是官方觀測時間。每秒重送快取不代表官方每秒有新觀測。
- 每個 Client 背景每 600 秒擷取兩個官方資料集；Socket 每秒傳送，不每秒打外部 API。
- 異常值/缺值不當成 0。選定測站後，氣象與雨量分別使用自己的快取；更新失敗時標為 `stale`，觀測或擷取時間超過 30 分鐘後暫停對應上報。土壤與灌溉持續使用模擬值。
- 有氣象署氣溫時，模擬土壤溫度使用「測站氣溫減 2°C」這個教學假設。資料仍標示 `simulated`，`basis` 為 `government_weather`。
- 沒有授權碼時，`--source cwa` 仍會上報模擬土壤和水箱；要讓四類設備都使用模擬資料，可明確指定 `--source simulated`。

官方參考：[氣象觀測](https://opendata.cwa.gov.tw/dataset/observation/O-A0003-001)、[雨量觀測](https://opendata.cwa.gov.tw/dataset/observation/O-A0002-001)、[API 文件](https://opendata.cwa.gov.tw/dist/opendata-swagger.html)。

## 展示情境與斷線測試

在展示環境設定 `MODE=demo` 和私有且非空的 `DEMO_CONTROL_TOKEN`，並讓兩個 Client 使用同一個 `SCENARIO_URL=http://server:8000/api/v1/scenario`（CLI 也可用 `--scenario-url`）。本機與公開首頁都可直接點選情境。Web 代理把控制碼加到後端請求，所有展示頁面同步更新。

| 情境 | 行為 |
|---|---|
| 正常 | 政府氣象和雨量保持原值，土壤與水箱以預設一秒間隔模擬上報。 |
| 下雨 | 逐步提高雨量、濕度、土壤含水率與集雨水箱水位，降低氣溫。 |
| 乾旱／高溫 | 約 18 秒內降低土壤含水率與水位、提高氣溫，由 Server 原規則檢查偏乾、低水位與高溫。水位降低代表展示中持續用水。 |
| 澆水 | 接續前一情境的水位、濕度等狀態。幫浦以加速展示耗水、提升土壤含水率，停止後含水率慢慢回落。 |
| Client B 斷線 | 暫停 Client B 的 TCP 連線約 25 秒，Client A 持續上報，之後自動返回原情境。 |

完整順序可用「正常 → 乾旱約 18 秒 → 澆水 → Client B 斷線」。正常情境約 24 秒內回到起始水位。每筆動畫以實際的 `request_id`、`received_at`、`reply_sent_at` 對照 Client 的 SEND／RECV。

整合用 `compose.local.yaml` 以專案專屬 PostgreSQL volume 保存每筆有效上報。先在本機 `.env` 設定隨機的 `POSTGRES_PASSWORD`，再啟動整合服務。資料庫保留最近 7 天，每 15 分鐘清理逾期紀錄。`/api/v1/reports` 仍只回傳最近最多 100 筆，`/api/v1/history` 依指標、起訖時間查詢。獨立執行 Server 時也可用 `DATABASE_URL` 接入 PostgreSQL，未設定時保留記憶體模式供開發測試。
