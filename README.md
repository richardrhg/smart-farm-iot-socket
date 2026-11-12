# 智慧農田 IoT 設備模擬與監測平台

第一次作業：兩台 EC2、兩個 Docker 模擬 Client、TCP 資料上報與查詢、網頁監測。

## 分支

- `main`：共同文件與穩定整合版本。
- `Backend`：Python Socket Server、Web API、模擬 Client、Docker 與後端測試。
- `Frontend`：一頁式 Monitor、API 串接與介面狀態。

各自從負責的分支開發，透過 Pull Request 合併至 main。API 欄位變更應先同步對方。

## 資料流程

Client EC2（Docker A、B）→ TCP 5050 → Server EC2（Socket Server → 共用狀態 → Web API）→ 瀏覽器。

第一次資料先存記憶體，重啟後清除；AWS IoT Core、DynamoDB、歷史曲線與遠端控制留到期末。

詳細規劃見 `docs/backend-plan.md`；前後端約定見 `docs/api-contract.md`。

## 完成狀態

目前為專案初始化與規格規劃，尚未完成資料通訊、API 或 EC2 部署。
