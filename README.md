# 智慧農田 IoT 設備模擬與監測平台

第一次作業以兩台 EC2、兩個 Docker 模擬 Client，展示 TCP 資料上報、狀態查詢與網頁監測。

## 分支與完成狀態

- `main`：共同規格與穩定整合版本。
- `Backend`：已實作 Python HTTP API、TCP Socket、模擬 Client、Docker 設定與整合測試。
- `Frontend`：React + Vite 監測儀表板，包含獨立的 mock API 與 Docker 設定。

各分支統一使用根目錄這份 README。程式依角色保留在各自分支，透過 Pull Request 合併至 main。
以下後端啟動指令請先切換至 `Backend` 分支執行；切換前先提交或保存自己的修改。
Docker 建置與兩台 EC2 部署尚未驗證。

## 系統架構

Client EC2（Docker A、B）→ TCP 5050 → Server EC2（Socket Server → 共用記憶體 → Web API）→ 瀏覽器。

- Client A：土壤、氣象；Client B：雨量、灌溉。
- Server：上報驗證、最新讀數、警示、在線判定、HTTP 查詢。
- 資料存在記憶體，重啟清除，最近上報紀錄最多保留 100 筆。
- AWS IoT Core、MQTT、DynamoDB、歷史曲線與遠端控制留到期末。
- 模擬讀數尚未實作雨量/土壤連動與水位逐步下降。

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
- Demo 每 5 秒上報，20 秒未有效上報後離線；正常模式需設定 Server `MODE=normal`，離線門檻為 180 秒。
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

## 前端 Monitor

前端位於 `Frontend` 分支根目錄。開發、Docker 啟動與後端串接方式請見 [前端 README](README.frontend.md)。

- 頂部：農田名稱、在線設備數、警示數、最後更新時間。
- 四類卡片：土壤含水率/溫度、氣溫/濕度、雨量、水位/幫浦/流量。
- 顯示設備編號、online/offline/never_reported 與上報時間。
- 每 5 秒呼叫 dashboard，避免請求重疊；提供手動重新整理。
- 顯示載入、錯誤、尚無資料；null 不當成 0。
- 離線保留最後讀數並標示過期。
- 最近紀錄為選做，不表示已完成永久歷史儲存。

警示門檻：土壤含水率 <30%、氣溫 >35°C、水位 <20%，僅供課堂模擬。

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

15 項測試涵蓋 HTTP、Socket/API 一致性、警示、離線恢復、錯誤不污染資料、TCP 分段/合併、無效 UTF-8、過大訊息、並行 Client、紀錄上限與模擬指令。
測試需要允許 localhost TCP 連線。Docker 與 EC2 需另行驗證。

後端開發規劃見 [docs/backend-plan.md](docs/backend-plan.md)。
