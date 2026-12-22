# Live Demo 前端放這裡

把手機投票頁與大螢幕的靜態檔案（HTML、CSS、JS、字型、圖片）放在這個資料夾。
Server 啟動時會把它掛在 `/live/`，和 API 同一個網址，不需要另外處理跨網域：

- 手機投票頁：`http://<server>:8000/live/vote.html`（QR Code 指向這裡）
- 大螢幕：`http://<server>:8000/live/screen.html`

API 規格見 `docs/live-vote.md`。換資料夾可設定環境變數 `LIVE_DIR`。
