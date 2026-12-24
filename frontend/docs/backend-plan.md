# Python 後端開發規劃

## 架構

建議 Python 3.11+、FastAPI、Uvicorn、asyncio 與 Pydantic。
依賴版本於實作時安裝驗證後鎖定。

單一後端程序同時執行 HTTP API 與 asyncio TCP Server；以 FastAPI lifespan 管理 TCP 啟停。
只使用一個 Uvicorn worker；多 worker 的記憶體不共用，會造成 API 與 Socket 狀態不一致。

| 模組 | 責任 |
|---|---|
| config.py | 環境變數、設備清單、Demo 與正常模式 |
| models.py | 請求與回應格式、欄位與讀數驗證 |
| store.py | 最新狀態、最近 100 筆紀錄、並行存取 |
| services.py | 上報、查詢、警示與在線判定 |
| socket_server.py | 換行 framing、連線、指令派送、回覆 |
| api.py | HTTP 路由與錯誤映射 |
| main.py | 建立應用與服務生命週期 |
| clients/sim_client.py | Client A/B 模擬、上報、接收回覆、重連 |

路由及 Socket 不各自保存狀態，皆呼叫同一 services 與 store。
Socket 客戶端使用 asyncio streams，不假設一次讀取就是完整訊息；限制單筆大小、處理無換行與錯誤 UTF-8。

## 開發順序與驗收

1. 設備與模型：定義四類設備、必要欄位、型別、時間與讀數範圍。
2. Store 與 service：有效上報才更新；未知設備與錯誤資料不污染既有狀態。
3. Socket：完成 REPORT_DATA、GET_STATUS、同時連線、錯誤回覆與斷線清理。
4. Client：A 模擬土壤/氣象，B 模擬雨量/灌溉；每 5 秒上報，正常模式 60 秒。
5. HTTP：實作 health、dashboard、devices 與單設備查詢；自動產生 OpenAPI。
6. 整合：同一筆資料可經 Socket 查詢與 HTTP 查詢得到一致結果。
7. Docker 與 EC2：兩個 Client 容器連 Server 私有 IP；5050 僅允許 Client Security Group。
8. 展示：錄下兩種操作、一次錯誤輸入、離線狀態與跨主機往返。

## 狀態規則

- Demo 超過 20 秒未有效上報為 offline；正常模式為 180 秒。
- 使用 Server received_at 判斷在線狀態，採 UTC aware datetime 儲存。
- never_reported 保留空讀數；offline 保留最後讀數並標示過期。
- 土壤含水率 <30%、氣溫 >35°C、水位 <20% 為課堂模擬警示。
- 離線時顯示離線警示，不將舊讀數視為目前的讀數警示。

## 必要測試

- 兩個 Client 同時連線與上報。
- 半筆 JSON 分兩次傳送、多筆 JSON 一次傳送。
- 錯誤 JSON、未知指令/設備、型別與範圍錯誤不使 Server 崩潰。
- GET_STATUS 與 HTTP 回傳一致；錯誤上報不更新有效資料。
- 逾時離線、重連恢復、重啟清空。

## 本次不實作

AWS IoT Core、MQTT、DynamoDB、登入、幫浦遠端控制與永久歷史資料。
