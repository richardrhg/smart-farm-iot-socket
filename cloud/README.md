# AWS 應用整合

本目錄是 Lambda 與雲端合約；AWS 資源由 infra/ 的 CloudFormation 建立。區域預設 us-east-1。

## Server 設定

- AWS_REGION=us-east-1
- IOT_ENDPOINT：IoT ATS 主機名稱，不含路徑
- PUMP_THING：幫浦 Shadow 的 Thing 名稱（IaC 預設 smart-farm-pump；TCP 設備 ID 仍是 irrigation-01）
- TELEMETRY_TABLE、ALERTS_TABLE：DynamoDB 資料表名稱
- DEMO_CONTROL_TOKEN：由主機上的機密設定載入，同時提供給 nginx
- DATABASE_URL：既有 PostgreSQL 連線

AWS SDK 使用 EC2 instance role，不在映像檔內放 access key。DynamoDB 兩表皆使用 device_id 字串分區鍵、ts 字串排序鍵，以及 expires_at 數字 TTL。TTL 實體刪除非即時。

## Client 設定

IOT_ENDPOINT、IOT_CLIENT_ID_A / IOT_CLIENT_ID_B、IOT_CA_FILE、IOT_CERT_FILE、IOT_KEY_FILE、PUMP_THING。
各容器掛載自己的唯讀憑證與私鑰；client ID 必須不同。私鑰不得寫進 Git、Docker image 或前端。

TCP 每秒上報，成功回覆後每台設備最多每 10 秒發布一次 MQTT 摘要，兩路共用 request_id。AWS MQTT 中斷時不阻止 TCP；網路恢復後傳新摘要，不保證補送離線期間全部資料。

Client B 訂閱幫浦 Shadow 的 get/accepted、update/accepted、update/delta；每次（重新）連線先 get 完整文件，並以 version 丟棄較舊訊息。desired.pump_on：true / false 為手動指令，null 表示交還情境控制。Client B 在實際狀態改變時立即回報 reported（作為操作確認），其餘每 10 秒刷新。水位 <=5% 時拒絕啟動；desired 與 reported 不一致代表尚未達成，HTTP 回 200 只代表 Shadow 已收到指令。切換情境（revision 改變）時重設手動澆灌造成的水位與土壤差異。請勿直接接實體幫浦。

## API

- GET /api/v1/cloud/status
- GET /api/v1/cloud/telemetry?device_id=soil-01&limit=20
- GET /api/v1/cloud/alerts?device_id=irrigation-01&limit=20
- GET /api/v1/cloud/pump
- POST /api/v1/cloud/pump，JSON {"pump_on":true|false|null}，需 X-Demo-Token（null = 恢復自動）

nginx 只替同來源請求加入 token。ALB 目前採 HTTP，網域來源限制由 nginx 檢查。這不是使用者登入機制，公眾可開啟展示頁面並操作；正式環境須加登入授權。

## IoT Rules / Lambda 合約

Topic: farm/field-01/+/telemetry。
Rule SQL: SELECT * FROM 'farm/field-01/+/telemetry'。
一項 action 使用 DynamoDBv2 寫入 TELEMETRY_TABLE；另一項 action 呼叫 alert_handler.handler。
Lambda 設 ALERTS_TABLE、ALERT_TOPIC_ARN；IAM 僅允許該表及 SNS topic。必須讓正常摘要也呼叫 Lambda，才會重置警示，讓復發時可再次通知。

SNS Email 需要收件人點確認信。IoT Rule 失敗需 error action / CloudWatch；Lambda 失敗需重試及失敗目的地，由 IaC 補上。

Lambda 依警示組合（signature）變化通知：新警示或組合改變寄「alert」，回到無警示寄「recovered」，持續相同組合不重複寄。時間戳一律正規化為 UTC 毫秒；較舊（亂序）事件不改變狀態；格式錯誤事件記錄後忽略（重試也無法修正）。SNS 成功後才保存抑制狀態；失敗會拋出供 Lambda 重試。SNS 與 DynamoDB 非同一交易，極端重試或並行仍可能重複寄信，採至少一次通知，不是 exactly-once。Server 每 5 秒檢查設備狀態，離線與恢復各發布一次事件（發布失敗下次重試）；Server 自身停止由 ALB 健康檢查的 CloudWatch alarm 監測。

## 前端修改

../smart-farm-iot-socket-frontend-aws 是獨立 worktree，分支 feature/aws-integration-frontend，包含 CloudPanel 與 nginx HTTP / pump proxy 修改。尚未提交或推送。

本機以 docker compose -f compose.local.yaml up --build 啟動；POSTGRES_PASSWORD 請使用 URL-safe 隨機字串，避免連線 URL 特殊字元。此設定的 Client 預設不啟用 MQTT，實際 AWS 部署需要注入憑證掛載、各自 client ID 與 IOT_ENDPOINT。Docker 未安裝的環境只能執行 Python 測試，不能視為容器整合驗收完成。

## Verification

見 docs/architecture/runbook.md 的驗收清單。單元測試以 mock 驗證邏輯，不取代 AWS 上的 mTLS、IoT Policy、Rule、Lambda、SNS、DynamoDB 與 Shadow 實測。
