# Python 後端

已完成 HTTP API、TCP Socket Server、四類模擬設備與兩組 Client。
單一程序共用記憶體；資料在重啟後清除，尚未整合 AWS IoT Core 或 DynamoDB。

## 本機啟動

在專案根目錄執行，使用 Python 3.12：

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.app.main:app --host 0.0.0.0 --port 8000 --workers 1 --log-level info
```

- Swagger：http://localhost:8000/docs
- OpenAPI：http://localhost:8000/openapi.json
- 儀表板資料：http://localhost:8000/api/v1/dashboard
- TCP：5050

只能用一個 worker，避免 Socket 與 API 讀取不同記憶體。請勿同時啟動多個後端程序。
`backend/.env.example` 是設定範例，本機需自行 export 環境變數，不會自動讀取 .env。
例如前端本機開發可設定 `export CORS_ORIGINS=http://localhost:5173`。

## 啟動模擬 Client

另外開兩個終端機，在專案根目錄執行：

```sh
python -m backend.clients.sim_client --host 127.0.0.1 --client a
python -m backend.clients.sim_client --host 127.0.0.1 --client b
```

跨 EC2 時將 host 改成 Server EC2 私有 IP。
查詢與錯誤展示：

```sh
python -m backend.clients.sim_client --host 127.0.0.1 --status soil-01
python -m backend.clients.sim_client --host 127.0.0.1 --invalid
```

`--once` 只上報一輪；`--interval 60` 改為每分鐘上報。
正常模式 Server 同時需設定 `MODE=normal`，離線門檻才會改為 180 秒。
模擬讀數供資料交換展示，尚未實作雨量/土壤連動與水位逐步下降。

## Docker 與兩台 EC2

Server EC2，在專案根目錄：

```sh
docker compose -f compose.server.yaml up --build -d
```

Client EC2，在專案根目錄（請替換 IP）：

```sh
export SERVER_HOST=10.0.1.10
docker compose -f compose.clients.yaml up --build -d
docker compose -f compose.clients.yaml logs -f
```

請使用實際 Server EC2 私有 IP 取代範例 IP。
Server TCP 5050 僅允許 Client EC2 的 Security Group。HTTP 8000 開放給展示者或前端來源。
本次未提供登入與 TLS，TCP 服務應維持在受控私有網路內。

## API

已實作 `/api/v1/health`、`/dashboard`、`/devices`、`/devices/{device_id}`、`/alerts`、`/reports?limit=10`。
規格可見 `docs/openapi.json`，可直接匯入 Swagger Editor。
前端每 5 秒讀 dashboard 即可，不需直接連 TCP。

## 測試

```sh
pip install -r backend/requirements-dev.lock
python -m pytest backend/tests -q
```

測試使用真實 localhost TCP 連線與測試用 HTTP client，包含分段/合併訊息、兩 Client 並行、錯誤不污染資料、離線/恢復、紀錄上限與模擬 Client 指令。
Docker 與 EC2 部署需在目標環境另外驗證。
