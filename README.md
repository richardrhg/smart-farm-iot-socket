# 智慧農田 IoT 設備模擬與監測平台

第一次作業以兩台 EC2、兩個 Docker 模擬 Client，展示 TCP 資料上報、狀態查詢與網頁監測。

## 分支與完成狀態

- `main`：共同規格與穩定整合版本。
- `Backend`：已實作 Python HTTP API、TCP Socket、模擬 Client、Docker 設定與整合測試。
- `Frontend`：前端開發分支，目前只有共同文件，監測頁面尚未實作。

各分支統一使用根目錄這份 README。程式依角色保留在各自分支，透過 Pull Request 合併至 main。
以下後端啟動指令請先切換至 `Backend` 分支執行；切換前先提交或保存自己的修改。
Docker 建置與兩台 EC2 部署尚未驗證。

## 系統架構

Client EC2（Docker A、B）→ TCP 5050 → Server EC2（Socket Server → 共用記憶體 → Web API）→ 瀏覽器。

- Client A：土壤、氣象；Client B：雨量、灌溉。
- Server：上報驗證、最新讀數、警示、在線判定、HTTP 查詢。
- 資料存在記憶體，重啟清除，最近上報紀錄最多保留 100 筆。
- AWS IoT Core、MQTT、DynamoDB、歷史曲線與遠端控制留到期末。
- 模擬讀數已加入連續土壤與水位變化；土壤/灌溉為每 10 分鐘取樣一次的課堂近似模型，不代表實際農業預測。

## 後端目錄（Backend 分支）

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
git switch Backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --log-level info
```

- [Swagger](http://localhost:8000/docs)
- [OpenAPI](http://localhost:8000/openapi.json)
- [儀表板 API](http://localhost:8000/api/v1/dashboard)
- TCP Port：5050。

只使用一個 worker，避免 Socket 與 API 讀取不同記憶體，不要同時啟動多個後端程序。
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

`docs/openapi.json` 位於 Backend 分支，可匯入 Swagger Editor。共同介面約定見 [docs/api-contract.md](docs/api-contract.md)。
成功格式為 `{"success":true,"data":{}}`；錯誤格式為 `{"success":false,"error":{"code":"...","message":"..."}}`。

## 前端 Monitor 規劃

前端框架由前端負責人決定，檔案於 Frontend 分支根目錄建立，不保留空的 frontend 資料夾。

- 頂部：農田名稱、在線設備數、警示數、最後更新時間。
- 四類卡片：土壤含水率/溫度、氣溫/濕度、雨量、水位/幫浦/流量。
- 顯示設備編號、online/offline/never_reported 與上報時間。
- 依 dashboard 的 refresh_interval_seconds（目前 1 秒）呼叫 dashboard，避免請求重疊；提供手動重新整理。
- 顯示載入、錯誤、尚無資料；null 不當成 0。
- 離線保留最後讀數並標示過期。
- 最近紀錄為選做，不表示已完成永久歷史儲存。

警示門檻：土壤含水率 <30%、氣溫 >35°C、水位 <20%，僅供課堂模擬。

## 展示情境控制（Demo Scenarios）

期末作業新增的可展示情境功能，透過前端按鈕控制模擬資料變化，展示警示與離線機制。

### 情境類型

| 情境 | 說明 | 效果 |
|---|---|---|
| **normal/sunny** | 正常晴天 | 基準數據：氣溫 29°C、濕度 68%、土壤含水率 38% |
| **rain** | 下雨 | 濕度↑、土壤含水率↑、氣溫略降、光照↓（逐秒漸變） |
| **drought/heat** | 乾旱高溫 | 氣溫↑（可觸發 >35°C 警示）、土壤含水率↓（可觸發 <30% 警示） |
| **watering** | 澆水 | 強制開啟幫浦，土壤含水率回升，警示解除 |
| **disconnect** | 斷線 | 客戶端停止上報 10 秒後自動重連，展示設備離線狀態 |

所有數據變化皆為逐秒漸進式調整，適合展示與錄影。

### 操作方式

**前端操作（推薦）**：
1. 開啟前端監測頁面 `http://localhost:5173`
2. 在「展示情境控制」區塊點選情境按鈕
3. 數秒內觀察設備卡片、警示列表、即時趨勢圖的變化

**API 操作（測試用）**：

```sh
# 查詢目前情境
curl http://localhost:8000/api/v1/scenario

# 切換為下雨情境
curl -X POST http://localhost:8000/api/v1/scenario \
  -H "Content-Type: application/json" \
  -d '{"scenario":"rain"}'

# 切換為乾旱情境（可觸發警示）
curl -X POST http://localhost:8000/api/v1/scenario \
  -H "Content-Type: application/json" \
  -d '{"scenario":"drought"}'
```

### TCP 通訊協定

當情境切換時，Server 透過既有 TCP 連線廣播以下格式給所有連接的客戶端：

```json
{"type": "scenario", "name": "rain"}
```

客戶端收到後立即調整模擬邏輯，數據變化在後續上報中體現。
此機制展示 Server 主動推送指令給 Client 的雙向通訊能力。

### 本地完整測試流程

1. 啟動後端 Server（Backend 分支）：
```sh
git switch Backend
source .venv/bin/activate
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

2. 啟動模擬 Client（Backend 分支，另一終端機）：
```sh
source .venv/bin/activate
python -m clients.sim_client --client a --interval 1
# 可再開一個 Client B
python -m clients.sim_client --client b --interval 1
```

3. 啟動前端（Frontend 分支，第三個終端機）：
```sh
git switch Frontend
npm install  # 首次需要
npm run dev
```

4. 開啟瀏覽器 `http://localhost:5173`，點選情境按鈕觀察變化。

### 注意事項

- 情境功能不影響 CWA 真實天氣模式，模擬模式與 CWA 模式可並存。
- 感測數據變化受 10 分鐘取樣保持機制影響，完整效果需等待下一次取樣週期。
- 模擬客戶端的 `--simulation-speed` 可設為較大值（如 60）加速時間流逝，但展示時建議用 1（實時）。
- 離線門檻在 demo 模式為 20 秒，disconnect 情境 10 秒斷線可能不會觸發離線狀態，可調整設定或延長斷線時間驗證。

## Docker 與 EC2

Server EC2，在 Backend 分支根目錄：

```sh
docker compose -f compose.server.yaml up --build -d
```

Client EC2，在 Backend 分支根目錄，將範例 IP 換成 Server 私有 IP：

```sh
export SERVER_HOST=10.0.1.10
docker compose -f compose.clients.yaml up --build -d
docker compose -f compose.clients.yaml logs -f
```

Server TCP 5050 僅允許 Client EC2 Security Group 連入；HTTP 8000 開放給展示者或前端來源。
本次未實作登入與 TLS，TCP 應放在受控私有網路。

## 測試

在 Backend 分支根目錄：

```sh
pip install -r requirements-dev.lock
python -m pytest tests -q
```

28 項測試涵蓋 HTTP、Socket/API 一致性、警示、離線恢復、錯誤不污染資料、TCP 分段/合併、無效 UTF-8、過大訊息、並行 Client、紀錄上限與模擬指令。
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
- 異常值/缺值不當成 0；快取遇錯標示 stale。超過 30 分鐘未成功擷取、或觀測本身超過 30 分鐘，停止氣象/雨量上報，讓 Server 後續顯示離線；不假造真實資料。
- 土壤與灌溉永遠標示 simulated。預設依實際時間計算，每次擷取才更新模擬值（1 倍），`--simulation-speed 1` 使用實際秒數。水箱採 500 L，流量影響水位；低含水率開泵、含水率回升或低水位關泵。
- 土壤用過去一小時雨量推估平均入滲，屬近似模型。兩個 Client 的虛擬農田狀態獨立，不代表 Client B 的真實幫浦控制回傳給 Client A。
- 沒有授權碼時，可用 `--source simulated --interval 1` 明確啟動純模擬模式。使用 cwa 模式而未設定 key 會停止並提示，不自動以亂數冒充。

官方參考：[氣象觀測](https://opendata.cwa.gov.tw/dataset/observation/O-A0003-001)、[雨量觀測](https://opendata.cwa.gov.tw/dataset/observation/O-A0002-001)、[API 文件](https://opendata.cwa.gov.tw/dist/opendata-swagger.html)。

## 固定十分鐘取樣模式（目前預設）

- 啟動後取得有效政府觀測，產生一組四類設備讀數。
- 每 600 秒擷取政府資料並重新產生一組農田讀數；期間每 1 秒重送相同感測值。
- 土壤溫度以「測站氣溫減 2°C」作為教學假設，不是土壤實測或經校準的農業模型。source.kind 仍為 simulated，basis 為 government_weather。
- 土壤含水率、水位、幫浦及流量也固定到下一次取樣才更新，不再逐秒變化。這是定期取樣模擬，不能宣稱為連續即時感測。
- 每秒的 request_id、reported_at、received_at 會更新；source.sampled_at 在同一次取樣期間不變，sample_interval_seconds 為 600。
- 政府原始觀測時間仍是 source.observed_at；政府新發布的數值也可能與上一筆相同。
- CWA 模式固定 600 秒，忽略 CWA_REFRESH_SECONDS 的其他值；初次或失效時等待有效政府資料，不產生假政府讀數。
- 純模擬模式也每 600 秒才重算一次。資料庫未啟用，目前最近 100 筆紀錄會含重送的資料。
