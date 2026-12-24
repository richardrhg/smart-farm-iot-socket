# AWS 部署（CloudFormation）

用兩個 CloudFormation stack 把智慧農田平台部署到 AWS（預設 us-east-1），全部由 `infra/farm.sh` 操作。

| 檔案 | 內容 |
|---|---|
| `build.yaml` | stack `smart-farm-build`：3 個 ECR repo（tag 不可變、刪 stack 時自動清空）、存放原始碼與 Lambda 的 S3 bucket、ARM64 CodeBuild |
| `farm.yaml` | stack `smart-farm`：VPC、ALB、NAT、私有 EC2、IAM、SSM、IoT Core、DynamoDB、Lambda、SNS、CloudWatch、Flow Logs |
| `farm.sh` | `check` / `plan` / `build` / `deploy` / `verify` / `outputs` / `telegram` / `https` / `destroy` / `leftovers` |
| `telegram_setup.py` | `farm.sh telegram` 用：輸入 bot token、選聊天室、發測試訊息 |

## 架構

```
瀏覽器 ──HTTP:80──> ALB（public a/b）──> Server EC2（private，t4g.small）
                                          ├─ farm-web      nginx + React :80
                                          ├─ farm-server   FastAPI :8000、TCP Socket :5050
                                          └─ farm-postgres 不對外
Client EC2（private，t4g.micro）
  ├─ farm-client-a  soil-01、weather-01 ──TCP 5050──> Server
  └─ farm-client-b  rain-01、irrigation-01
        └─ MQTT mTLS :8883 ──> AWS IoT Core ──Rule──> DynamoDB（7 天）
                                   │                 └> Lambda ──> SNS（警示信）
                                   └─ Device Shadow（幫浦遠端控制）
```

- 兩台 EC2 都沒有公有 IP、沒有 SSH，管理只走 SSM Session Manager；對外出口是一個 NAT Gateway。
- Security group：Server 只接受 ALB 的 80，以及 Client 的 5050、8000；PostgreSQL 不對外。
- 每台 Client 有自己的 IoT 憑證與最小權限 policy；Server 用 IAM role 發布離線／恢復事件、讀寫幫浦 Shadow。
- 容器開機由 systemd（`smart-farm.service`）自動啟動，日誌送 CloudWatch（`/smart-farm/server`、`/smart-farm/client`）。

## 事前準備

1. **AWS CLI v2**，並登入：

   ```bash
   brew install awscli
   aws login --region us-east-1      # 或 aws configure sso
   aws sts get-caller-identity       # 確認登入成功
   ```

   帳號需要能建立 CloudFormation、IAM、EC2/VPC、IoT、DynamoDB、Lambda、SNS、SQS、ECR、CodeBuild、S3、SSM 資源。

2. **前端 repo** 與後端放在同一層目錄（或設定 `FRONTEND_DIR`）：

   ```
   資訊網路/
   ├─ smart-farm-iot-socket/                    後端（本 repo，分支 Backend）
   └─ smart-farm-iot-socket-frontend-aws/       前端（同一個 GitHub repo，分支 Frontend）
   ```

   ```bash
   git clone -b Backend git@github.com:richardrhg/smart-farm-iot-socket.git smart-farm-iot-socket
   cd smart-farm-iot-socket
   git worktree add ../smart-farm-iot-socket-frontend-aws Frontend
   ```

3. 本機需要 `git`、`openssl`、`python3`、`zip`、`curl`。**不需要 Docker**：映像檔在 CodeBuild（ARM64）上建置。

4. 兩個 repo 的修改都要先 commit。`farm.sh` 只打包 `git archive HEAD`，`.env` 和未追蹤檔案不會進映像檔。

5. 該 region 的 VPC 數量要有空位（預設上限 5 個）。

## 部署

```bash
infra/farm.sh check      # 工具、登入、git 狀態、模板驗證（不收費）
infra/farm.sh plan       # 列出要建立的資源與費用（不建立任何東西）
infra/farm.sh build      # 建 ARM64 映像檔推上 ECR，約 5–10 分鐘
infra/farm.sh deploy     # 建立／更新 smart-farm stack，約 5–8 分鐘
infra/farm.sh verify     # 等容器開機後跑自動檢查
```

`build`、`deploy` 會產生費用，執行時要輸入 `yes`（自動化時可設 `FARM_CONFIRM=yes`）。部署完成後 `outputs` 會列出網址：

```bash
infra/farm.sh outputs    # Url、Instance ID、資料表名稱等
```

### 選項（環境變數）

| 變數 | 預設 | 說明 |
|---|---|---|
| `AWS_REGION` | `us-east-1` | 部署 region |
| `ALERT_EMAIL` | 空 | 收警示信的信箱；部署後要到信箱點 SNS 確認信 |
| `ALLOWED_CIDR` | `0.0.0.0/0` | 誰可以開網頁，例如 `ALLOWED_CIDR=140.112.0.0/16` |
| `WEATHER_SOURCE` | `simulated` | `cwa` 時讀本機 `.env` 的 `CWA_API_KEY` 存進 SSM |
| `SERVER_TYPE` / `CLIENT_TYPE` | `t4g.small` / `t4g.micro` | EC2 規格 |
| `FRONTEND_DIR` | `../smart-farm-iot-socket-frontend-aws` | 前端 repo 位置 |

例：`ALERT_EMAIL=me@example.com infra/farm.sh deploy`

### Telegram 告警（選用）

1. 用 @BotFather 建立機器人，加進群組後在群組傳 `/start@機器人帳號`（或私訊它 `/start`）。
2. 執行 `infra/farm.sh telegram`，貼上 token（不會顯示）、選聊天室，會收到測試訊息。

token 與聊天室以 SecureString 存在 SSM `/smart-farm/alerts/telegram`，不進 Git、日誌或 CloudFormation。設定後立即生效，不用重新部署。連線失敗會自動重試，最多試 3 次，仍失敗才記在 Lambda 日誌，不影響 Email。`destroy` 會一併刪除，重新部署後要再設定一次。

### HTTPS（選用，Cloudflare Workers）

```bash
npx wrangler@4 login      # 第一次才需要
infra/farm.sh https       # 發布後印出 https://smart-farm.<帳號>.workers.dev
```

Worker（`cloudflare/worker.js`）提供 HTTPS，再轉送到 ALB；不用網域，也不改 AWS。Cloudflare 到 ALB 仍是 HTTP，原本的 HTTP 網址也照樣開放。免費方案每天 100,000 次請求，儀表板每秒輪詢，不看時請關分頁。ALB 重建後網址會變，要重跑一次。移除：`npx wrangler@4 delete --name smart-farm`。

### verify 檢查項目

ALB → nginx → API、網頁、4 台設備在線、PostgreSQL 歷史、AWS 整合啟用、跨來源寫入被擋（403）、幫浦 Shadow 往返確認、恢復自動、DynamoDB 7 天查詢、SSM 註冊、主機無公有 IP、CloudWatch 日誌、IoT Rule 無錯誤、Lambda DLQ 為空。

SNS 警示信需要人工確認：切到「乾旱」應收到警示信，「Client B 斷線」應收到離線與恢復信。

## 更新

改完程式並 commit 後，重跑：

```bash
infra/farm.sh build && infra/farm.sh deploy && infra/farm.sh verify
```

- 映像檔 tag = `<後端最後一次改到映像內容的 commit>-<前端 commit>`；只改文件或 infra 不會重建。
- 新 tag 會產生新版 launch template，CloudFormation 會**替換**兩台 EC2，讓主機用新映像重新開機。替換期間網站會中斷數分鐘，Server 上的 PostgreSQL 本機歷史會清空；DynamoDB 的雲端紀錄不受影響。

## 刪除（Demo 結束後務必執行）

```bash
infra/farm.sh destroy      # 刪兩個 stack、ECR 映像、S3、日誌群組、/smart-farm/* SSM 參數
infra/farm.sh leftovers    # 每一列都應為空
```

## 費用（us-east-1，估算）

| 項目 | 每小時 |
|---|---|
| NAT Gateway | $0.045（+$0.045/GB） |
| ALB | $0.0225（+LCU） |
| 公有 IPv4 × 3 | $0.015 |
| EC2 t4g.small + t4g.micro | $0.025 |
| EBS、CloudWatch、Flow Logs、IoT、DynamoDB、Lambda、SNS | ≈ $0.012 |
| **合計** | **≈ $0.12/h**（約 $2.9/天，忘記刪一個月約 $85） |

每次 `build` 另約 $0.02–0.05。價格以 AWS Pricing Calculator 為準。

## 機密處理

- 機密只存在 SSM Parameter Store（SecureString）：`/smart-farm/server/demo-token`、`/smart-farm/server/postgres-password`（隨機產生）、`/smart-farm/client/iot-key-a|b`、`/smart-farm/client/cwa-api-key`（選用）。
- IoT 私鑰由 `farm.sh` 在本機產生後直接寫進 SSM、刪掉本機檔案；只有 CSR 留在 `infra/.state/`（已 gitignore）。
- EC2 開機時把機密讀到 tmpfs（`/run/smart-farm`），不寫進映像檔、Git 或日誌；`farm.sh` 不會印出任何機密值。

## 除錯

```bash
aws ssm start-session --target <ServerInstanceId>
sudo systemctl status smart-farm
sudo docker ps
sudo docker logs farm-server --tail 50
sudo systemctl restart smart-farm        # 重新讀取 SSM 機密並重建容器
```

封包觀察（QA 用）：

```bash
sudo dnf install -y tcpdump
sudo tcpdump -i any -nn -A 'tcp port 5050' -c 20     # Client → Server 的 JSON
sudo tcpdump -i any -nn 'tcp port 8883' -c 20        # Client 主機上的 MQTT TLS
```

VPC Flow Logs：CloudWatch `/smart-farm/vpc-flow`（保留 3 天）。

| 現象 | 處理 |
|---|---|
| `deploy` 失敗、stack 為 `ROLLBACK_COMPLETE` | 看 `farm.sh` 印出的失敗事件，修正後先 `destroy` 再 `deploy` |
| `The maximum number of VPCs has been reached` | 刪除沒用的 VPC、換 region，或申請提高配額 |
| `verify` 卡在等 ALB | SSM 進 Server 看 `journalctl -u smart-farm` |
| 雲端面板顯示異常 | Server 日誌搜尋 `AWS call ... failed`；TCP 與網頁不受影響 |

## 已知限制

- ALB 只開 HTTP；要 HTTPS 需另加網域與 ACM 憑證（nginx 已依 `X-Forwarded-Proto` 判斷來源）。
- 展示控制碼由 nginx 代為加上，任何能開網頁的人都能切換情境、控制幫浦；正式環境需要登入授權。
- 單一 NAT、單台 Server，不是高可用架構。
- SNS 與 DynamoDB 不是同一筆交易，警示信是「至少一次」，偶爾可能重複。
