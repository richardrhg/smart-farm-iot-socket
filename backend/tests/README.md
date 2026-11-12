# 後端測試

執行 `python -m pytest backend/tests -q`。

目前 15 項測試涵蓋 HTTP 初始狀態、六個端點、Socket/HTTP 一致性、警示、離線恢復、錯誤資料不污染狀態、TCP 分段與合併、無效 UTF-8、過大訊息、兩 Client 並行、紀錄上限、模擬 Client CLI 與正常模式逾時。

測試需要允許本機 TCP 監聽與連線。Docker 與 EC2 不包含在本機測試範圍。
